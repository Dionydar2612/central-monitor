# =====================================================================
# CentralMonitor.psm1 - Central Monitor (agentless Windows monitoring)
#
# Read-only functions exposed through the JEA endpoint "CentralMonitor".
# Central (puller) connects over WinRM HTTPS as the local user cm-monitor
# (not an administrator) and may ONLY call the Get-CM* functions below.
#
# Rules this module follows (do not break them when editing):
#   - never starts a process, never changes settings; the ONLY write is its own diagnostic log
#     (cm-monitor-YYYYMMDD.log, folder from log-dir.txt chosen by setup, 5 MB per day, kept 14 days)
#   - no WMI/CIM except the hotfix list (a non-admin JEA session is often refused by WMI):
#     RAM from .NET ComputerInfo (GlobalMemoryStatusEx), OS / hardware from the registry,
#     processes / service process ids from CentralMonitor.Native.<version>.dll (compiled by setup; read-only
#     NtQuerySystemInformation / EnumServicesStatusEx), scheduled tasks from COM Schedule.Service (read-only)
#   - Get-CMDir lists names / size / time of ONE folder (Settings > Log: choose a file); never opens a file
#   - fast functions (metrics / services) do not use WMI/CIM
#     (.NET PerformanceCounter created once per session + Service Control Manager)
#   - log files are opened with FileShare ReadWrite + Delete (the owner can
#     rotate / delete them while we read) and closed right away
#   - log files are readable only when they match allowed-paths.txt
#     (editable by local administrators only)
#   - the session lowers its own priority to BelowNormal
#   - every result is ONE compact JSON string
#   - JEA (RestrictedRemoteServer) replaces Select-Object / Measure-Object / Get-Command / Get-Help /
#     Out-Default / Get-FormatData with limited proxies (no -First ...): call the real cmdlet by its
#     module-qualified name, e.g. Microsoft.PowerShell.Utility\Select-Object
#
# ASCII only: Windows PowerShell 5.1 reads files without a BOM as ANSI.
# =====================================================================
Set-StrictMode -Version 2.0

$script:CMVersion   = '1.1.7'
$script:DataDir     = Join-Path $env:ProgramData 'CentralMonitor'
$script:AllowFile   = Join-Path $script:DataDir 'allowed-paths.txt'
$script:MaxText     = 2048          # max characters per event message
$script:Counters    = $null         # list of counter entries (created once, refreshed every 10 min)
$script:CountersAt  = [datetime]::MinValue
$script:TotalRamMB  = 0
$script:RamTriedAt  = [datetime]::MinValue
$script:Self        = $null
$script:StartedAt   = [datetime]::UtcNow
$script:ProcPrev    = $null         # previous process CPU sample (Get-CMProcesses)
$script:Native      = $null         # $true / $false once CentralMonitor.Native.<version>.dll was tried
$script:CpuPrev     = $null         # previous CpuTimes() sample (Get-CMMetrics)
$script:FileInfo    = @{}           # exe path -> description / company (file version resource, cached per session)
$script:LogDir      = $null         # diagnostic log folder ('' = no log) from log-dir.txt (written by setup, admins only)
$script:LogStarted  = $false
$script:LogSeen     = @{}           # message -> last time written (repeat suppression)
$script:LogMaxBytes = 5MB           # per day
$script:LogKeepDays = 14
$script:SlowSeconds = 5             # a Get-CM* call slower than this is logged
$script:RamWarnMB   = 100           # session memory logged above this (setup limits the shell to 150 MB)
$script:RamWarnAt   = [datetime]::MinValue

# ---------------------------------------------------------------- helpers (not visible to the caller)
function Initialize-CMSession {
    if ($null -ne $script:Self) { return }
    $script:Self = [System.Diagnostics.Process]::GetCurrentProcess()
    try { $script:Self.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal } catch { }
}

function Get-CMRegValue([string]$Key, [string]$Name) {
    # HKLM read with .NET (no registry provider needed inside the JEA session)
    try {
        $k = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($Key)
        if ($null -eq $k) { return $null }
        try { return $k.GetValue($Name) } finally { $k.Close() }
    } catch { return $null }
}

function Get-CMTotalRamMB {
    # .NET ComputerInfo = GlobalMemoryStatusEx (no WMI). CIM only as a fallback. Retried every 10 min if both fail.
    if ($script:TotalRamMB -gt 0) { return $script:TotalRamMB }
    if (([datetime]::UtcNow - $script:RamTriedAt).TotalMinutes -lt 10) { return $script:TotalRamMB }
    $script:RamTriedAt = [datetime]::UtcNow
    try {
        [void][System.Reflection.Assembly]::Load('Microsoft.VisualBasic, Version=10.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
        $ci = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
        $script:TotalRamMB = [Math]::Round([double]$ci.TotalPhysicalMemory / 1MB, 0)
    } catch {
        try {
            $cs = Get-CimInstance -ClassName Win32_ComputerSystem -Property TotalPhysicalMemory -ErrorAction Stop
            $script:TotalRamMB = [Math]::Round($cs.TotalPhysicalMemory / 1MB, 0)
        } catch { $script:TotalRamMB = -1 }
    }
    return $script:TotalRamMB
}

function Test-CMNative {
    # CentralMonitor.Native.<version>.dll: compiled by setup (administrator) into the module folder, read-only for
    # everyone else. Read-only Win32 calls that need no process handle (works for a non-admin user):
    #   NtQuerySystemInformation(SystemProcessInformation / SystemProcessIdInformation) = what Task Manager shows
    #   EnumServicesStatusEx = process id of every service
    # Missing / not loadable -> $false and the functions fall back to Get-Process (fewer details).
    if ($null -ne $script:Native) { return $script:Native }
    $script:Native = $false
    try {
        if ($null -ne ('CentralMonitorNative.Win' -as [type])) { $script:Native = $true; return $true }
        $dll = Join-Path $PSScriptRoot ('CentralMonitor.Native.' + $script:CMVersion + '.dll')
        if ([System.IO.File]::Exists($dll)) {
            Add-Type -Path $dll -ErrorAction Stop
            $script:Native = $true
        }
    } catch { $script:Native = $false }
    return $script:Native
}

function Get-CMFileInfo([string]$Path) {
    # description / company from the exe's version resource (cached: same file = same answer)
    if ([string]::IsNullOrEmpty($Path)) { return $null }
    if ($script:FileInfo.ContainsKey($Path)) { return $script:FileInfo[$Path] }
    $r = $null
    try {
        if ([System.IO.File]::Exists($Path)) {
            $vi = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
            $r = [ordered]@{ desc = [string]$vi.FileDescription; company = [string]$vi.CompanyName; ver = [string]$vi.FileVersion }
        }
    } catch { }
    if ($script:FileInfo.Count -gt 2000) { $script:FileInfo = @{} }
    $script:FileInfo[$Path] = $r
    return $r
}

function ConvertTo-CMUnix($Date) {
    # DateTime (local) -> unix seconds; "never" (year < 2000) -> $null
    try {
        if ($null -eq $Date) { return $null }
        $d = [datetime]$Date
        if ($d.Year -lt 2000) { return $null }
        return [long]([DateTimeOffset]$d).ToUnixTimeSeconds()
    } catch { return $null }
}

function ConvertTo-CMJson($Object) {
    return (ConvertTo-Json -InputObject $Object -Depth 6 -Compress)
}

function Get-CMUnixTime {
    return [long][Math]::Floor(([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds)
}

function Get-CMSelf {
    Initialize-CMSession
    $script:Self.Refresh()
    return [ordered]@{
        pid      = $script:Self.Id
        ws_mb    = [Math]::Round($script:Self.WorkingSet64 / 1MB, 1)
        cpu_s    = [Math]::Round($script:Self.TotalProcessorTime.TotalSeconds, 3)
        age_s    = [long]([datetime]::UtcNow - $script:StartedAt).TotalSeconds
        priority = [string]$script:Self.PriorityClass
    }
}

function New-CMCounter([string]$Category, [string]$Name, [string]$Instance) {
    try {
        $c = New-Object System.Diagnostics.PerformanceCounter($Category, $Name, $Instance, $true)
        [void]$c.NextValue()   # first read primes rate counters
        return $c
    } catch {
        return $null
    }
}

function Get-CMInstances([string]$Category) {
    try {
        $cat = New-Object System.Diagnostics.PerformanceCounterCategory($Category)
        return @($cat.GetInstanceNames() | Where-Object { $_ -ne '_Total' } | Sort-Object)
    } catch {
        return @()
    }
}

function Get-CMCounterSet {
    $now = [datetime]::UtcNow
    if ($null -ne $script:Counters -and ($now - $script:CountersAt).TotalMinutes -lt 10) {
        return $script:Counters
    }
    if ($null -ne $script:Counters) {
        foreach ($e in $script:Counters) { try { $e.C.Dispose() } catch { } }
    }
    $list = New-Object System.Collections.ArrayList

    # key, category, counter, instance
    $global = @(
        @('cpu_pct',        'Processor', '% Processor Time',            '_Total'),
        @('cpu_user_pct',   'Processor', '% User Time',                 '_Total'),
        @('cpu_priv_pct',   'Processor', '% Privileged Time',           '_Total'),
        @('ctx_switch_s',   'System',    'Context Switches/sec',        ''),
        @('processes',      'System',    'Processes',                   ''),
        @('mem_committed_b','Memory',    'Committed Bytes',             ''),
        @('mem_limit_b',    'Memory',    'Commit Limit',                ''),
        @('mem_cache_b',    'Memory',    'Cache Bytes',                 ''),
        @('mem_pagein_s',   'Memory',    'Pages Input/sec',             ''),
        @('mem_pageout_s',  'Memory',    'Pages Output/sec',            ''),
        @('mem_fault_s',    'Memory',    'Page Reads/sec',              ''),
        @('tcp_estab',      'TCPv4',     'Connections Established',     ''),
        @('tcp_fail',       'TCPv4',     'Connection Failures',         ''),
        @('tcp_reset',      'TCPv4',     'Connections Reset',           ''),
        @('cpu_queue',      'System',    'Processor Queue Length',      ''),
        @('uptime_s',       'System',    'System Up Time',              ''),
        @('mem_avail_mb',   'Memory',    'Available MBytes',            ''),
        @('mem_commit_pct', 'Memory',    '% Committed Bytes In Use',    ''),
        @('mem_pages_s',    'Memory',    'Pages/sec',                   ''),
        @('tcp_retrans_s',  'TCPv4',     'Segments Retransmitted/sec',  ''),
        @('tcp_sent_s',     'TCPv4',     'Segments Sent/sec',           '')
    )
    foreach ($d in $global) {
        $c = New-CMCounter $d[1] $d[2] $d[3]
        if ($null -ne $c) { [void]$list.Add([pscustomobject]@{ K = $d[0]; I = ''; C = $c }) }
    }

    foreach ($inst in (Get-CMInstances 'Processor')) {
        $c = New-CMCounter 'Processor' '% Processor Time' $inst
        if ($null -ne $c) { [void]$list.Add([pscustomobject]@{ K = 'core_pct'; I = $inst; C = $c }) }
    }

    $disk = @(
        @('disk_read_lat_s',  'Avg. Disk sec/Read'),
        @('disk_write_lat_s', 'Avg. Disk sec/Write'),
        @('disk_queue',       'Current Disk Queue Length'),
        @('disk_idle_pct',    '% Idle Time'),
        @('disk_reads_s',     'Disk Reads/sec'),
        @('disk_writes_s',    'Disk Writes/sec'),
        @('disk_read_bps',    'Disk Read Bytes/sec'),
        @('disk_write_bps',   'Disk Write Bytes/sec'),
        @('disk_avg_queue',   'Avg. Disk Queue Length')
    )
    foreach ($inst in (Get-CMInstances 'PhysicalDisk')) {
        foreach ($d in $disk) {
            $c = New-CMCounter 'PhysicalDisk' $d[1] $inst
            if ($null -ne $c) { [void]$list.Add([pscustomobject]@{ K = $d[0]; I = $inst; C = $c }) }
        }
    }

    # error / discard counters are running totals (central computes the rate)
    $net = @(
        @('net_rx_bps',       'Bytes Received/sec'),
        @('net_tx_bps',       'Bytes Sent/sec'),
        @('net_bw_bps',       'Current Bandwidth'),
        @('net_rx_err',       'Packets Received Errors'),
        @('net_tx_err',       'Packets Outbound Errors'),
        @('net_rx_discard',   'Packets Received Discarded'),
        @('net_tx_discard',   'Packets Outbound Discarded')
    )
    foreach ($inst in (Get-CMInstances 'Network Interface')) {
        foreach ($d in $net) {
            $c = New-CMCounter 'Network Interface' $d[1] $inst
            if ($null -ne $c) { [void]$list.Add([pscustomobject]@{ K = $d[0]; I = $inst; C = $c }) }
        }
    }

    $script:Counters = $list
    $script:CountersAt = $now
    return $list
}

function Get-CMAllowList {
    if (-not (Test-Path -LiteralPath $script:AllowFile)) { return @() }
    $out = New-Object System.Collections.ArrayList
    foreach ($line in [System.IO.File]::ReadAllLines($script:AllowFile)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#')) { continue }
        [void]$out.Add($t)
    }
    return @($out)
}

function Test-CMNoReparse([string]$FullPath) {
    # reject symlinks / junctions anywhere on the path (no escaping the allow list)
    $p = $FullPath
    while ($p -and $p.Length -gt 3) {
        try {
            $attr = [System.IO.File]::GetAttributes($p)
            if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { return $false }
        } catch {
            return $false
        }
        $p = [System.IO.Path]::GetDirectoryName($p)
    }
    return $true
}

function Resolve-CMAllowedPath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw 'Path is empty.' }
    if ($Path.Contains('..') -or $Path.StartsWith('\\') -or $Path.Contains('*') -or $Path.Contains('?')) {
        throw 'Path is not allowed.'
    }
    if ($Path -notmatch '^[A-Za-z]:\\[^:]+$') { throw 'Path is not allowed.' }   # local drive, no alternate data streams
    $full = [System.IO.Path]::GetFullPath($Path)
    $ok = $false
    foreach ($rule in (Get-CMAllowList)) {
        if ($rule.EndsWith('\')) {
            if ($full.StartsWith($rule, [System.StringComparison]::OrdinalIgnoreCase)) { $ok = $true; break }
        } elseif ($full -like $rule) {
            $ok = $true; break
        }
    }
    if (-not $ok) { throw 'Path is not in allowed-paths.txt on this machine.' }
    if (-not (Test-CMNoReparse $full)) { throw 'Path goes through a link / junction.' }
    return $full
}

function Get-CMFingerprint([System.IO.FileStream]$Stream) {
    # SHA1 of the first 1 KB: changes when the file is replaced (rotation) even if the new file is bigger
    $n = [int][Math]::Min(1024, $Stream.Length)
    if ($n -le 0) { return '' }
    $buf = New-Object byte[] $n
    [void]$Stream.Seek(0, [System.IO.SeekOrigin]::Begin)
    $read = 0
    while ($read -lt $n) {
        $r = $Stream.Read($buf, $read, $n - $read)
        if ($r -le 0) { break }
        $read += $r
    }
    $sha = [System.Security.Cryptography.SHA1]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($buf, 0, $read))).Replace('-', '') }
    finally { $sha.Dispose() }
}

# ---------------------------------------------------------------- visible functions
function Get-CMVersionCore {
    [CmdletBinding()] param()
    Initialize-CMSession
    return (ConvertTo-CMJson ([ordered]@{
        v      = $script:CMVersion
        host   = $env:COMPUTERNAME
        ps     = $PSVersionTable.PSVersion.ToString()
        ts     = (Get-CMUnixTime)
        self   = (Get-CMSelf)
    }))
}

function Get-CMMetricsCore {
    [CmdletBinding()] param()
    Initialize-CMSession
    [void](Get-CMTotalRamMB)

    $values = New-Object System.Collections.ArrayList
    foreach ($e in (Get-CMCounterSet)) {
        try {
            $v = $e.C.NextValue()
            [void]$values.Add([ordered]@{ k = $e.K; i = $e.I; v = [Math]::Round([double]$v, 4) })
        } catch { }
    }

    # CPU from the native helper: cumulative time per logical processor (exact, no performance-counter permission
    # problems). Seconds since boot -> central uses them as node_cpu_seconds_total directly. The percentages since the
    # previous call of this session replace the performance-counter values (cpu_pct / core_pct / user / privileged).
    $cpuTimes = $null
    if (Test-CMNative) {
        try {
            $raw = [CentralMonitorNative.Win]::CpuTimes()
            $n = [int]($raw.Length / 5)
            if ($n -gt 0) {
                $rows = New-Object System.Collections.ArrayList
                for ($i = 0; $i -lt $n; $i++) {
                    $idle = $raw[$i * 5]; $kern = $raw[$i * 5 + 1]; $user = $raw[$i * 5 + 2]; $dpc = $raw[$i * 5 + 3]; $irq = $raw[$i * 5 + 4]
                    [void]$rows.Add([ordered]@{ i = $i; idle = $idle / 1e7; user = $user / 1e7
                                                system = [Math]::Max(0, $kern - $idle - $dpc - $irq) / 1e7; softirq = $dpc / 1e7; irq = $irq / 1e7 })
                }
                $cpuTimes = $rows.ToArray()
                $prev = $script:CpuPrev
                if ($null -ne $prev -and $prev.Length -eq $raw.Length) {
                    $keep = New-Object System.Collections.ArrayList
                    foreach ($x in $values) { if (@('cpu_pct', 'core_pct', 'cpu_user_pct', 'cpu_priv_pct') -notcontains $x.k) { [void]$keep.Add($x) } }
                    $values = $keep
                    $tAll = 0.0; $tIdle = 0.0; $tUser = 0.0
                    for ($i = 0; $i -lt $n; $i++) {
                        $dIdle = [double]($raw[$i * 5] - $prev[$i * 5])
                        $dAll = [double](($raw[$i * 5 + 1] - $prev[$i * 5 + 1]) + ($raw[$i * 5 + 2] - $prev[$i * 5 + 2]))   # kernel + user
                        $dUser = [double]($raw[$i * 5 + 2] - $prev[$i * 5 + 2])
                        if ($dAll -le 0) { continue }
                        [void]$values.Add([ordered]@{ k = 'core_pct'; i = [string]$i; v = [Math]::Round([Math]::Min(100, [Math]::Max(0, (1 - $dIdle / $dAll) * 100)), 4) })
                        $tAll += $dAll; $tIdle += $dIdle; $tUser += $dUser
                    }
                    if ($tAll -gt 0) {
                        $busy = [Math]::Min(100, [Math]::Max(0, (1 - $tIdle / $tAll) * 100))
                        $userPct = [Math]::Min($busy, [Math]::Max(0, $tUser / $tAll * 100))
                        [void]$values.Add([ordered]@{ k = 'cpu_pct'; i = ''; v = [Math]::Round($busy, 4) })
                        [void]$values.Add([ordered]@{ k = 'cpu_user_pct'; i = ''; v = [Math]::Round($userPct, 4) })
                        [void]$values.Add([ordered]@{ k = 'cpu_priv_pct'; i = ''; v = [Math]::Round($busy - $userPct, 4) })
                    }
                }
                $script:CpuPrev = $raw
            }
        } catch { $cpuTimes = $null }
    }

    $drives = New-Object System.Collections.ArrayList
    foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
        try {
            if ($d.DriveType -ne [System.IO.DriveType]::Fixed -or -not $d.IsReady) { continue }
            [void]$drives.Add([ordered]@{
                drive   = $d.Name.TrimEnd('\')
                label   = $d.VolumeLabel
                size_gb = [Math]::Round($d.TotalSize / 1GB, 2)
                free_gb = [Math]::Round($d.AvailableFreeSpace / 1GB, 2)
            })
        } catch { }
    }

    return (ConvertTo-CMJson ([ordered]@{
        v            = $script:CMVersion
        host         = $env:COMPUTERNAME
        ts           = (Get-CMUnixTime)
        mem_total_mb = $script:TotalRamMB
        values       = @($values.ToArray())
        cpu_times    = $cpuTimes
        drives       = $drives.ToArray()
        self         = (Get-CMSelf)
    }))
}

function Get-CMServicesCore {
    [CmdletBinding()]
    param(
        [ValidateCount(0, 200)]
        [string[]]$Name,
        [switch]$All,                     # every service (Settings: choose services to watch)
        [switch]$Detail                   # + exe path / run-as account / description / process id (machine details page)
    )
    Initialize-CMSession
    $out = New-Object System.Collections.ArrayList
    if ($null -eq $Name -or $Name.Count -eq 0) {
        $pids = @{}
        if ($Detail -and (Test-CMNative)) { try { $pids = [CentralMonitorNative.Win]::ServicePids() } catch { $pids = @{} } }
        # default: services set to start automatically (a stopped one is a problem)
        foreach ($s in @(Get-Service -ErrorAction SilentlyContinue)) {
            try { $st = [string]$s.StartType } catch { $st = '' }
            if (-not $All -and $st -ne 'Automatic') { continue }
            $row = [ordered]@{ name = $s.Name; display = $s.DisplayName; status = [string]$s.Status; start = $st }
            if ($Detail) {
                # registry of the service (readable by every user; no WMI)
                $key = 'SYSTEM\CurrentControlSet\Services\' + $s.Name
                $desc = [string](Get-CMRegValue $key 'Description')
                if ($desc.StartsWith('@')) { $desc = '' }          # resource reference (@file.dll,-123): not resolved
                $row.path    = [string](Get-CMRegValue $key 'ImagePath')
                $row.account = [string](Get-CMRegValue $key 'ObjectName')
                $row.desc    = $(if ($desc.Length -gt 300) { $desc.Substring(0, 300) } else { $desc })
                $row.delayed = ([int](Get-CMRegValue $key 'DelayedAutostart') -eq 1)
                $row.pid     = $(if ($pids.ContainsKey($s.Name) -and $pids[$s.Name] -gt 0) { $pids[$s.Name] } else { $null })
            }
            [void]$out.Add($row)
        }
    } else {
        foreach ($n in $Name) {
            if ([string]::IsNullOrWhiteSpace($n) -or $n.Length -gt 256 -or $n.Contains('*') -or $n.Contains('?') -or $n.Contains('[')) {
                [void]$out.Add([ordered]@{ name = $n; display = ''; status = 'Invalid'; start = '' })
                continue
            }
            $s = Get-Service -Name $n -ErrorAction SilentlyContinue
            if ($null -eq $s) {
                [void]$out.Add([ordered]@{ name = $n; display = ''; status = 'NotFound'; start = '' })
                continue
            }
            try { $st = [string]$s.StartType } catch { $st = '' }
            [void]$out.Add([ordered]@{ name = $s.Name; display = $s.DisplayName; status = [string]$s.Status; start = $st })
        }
    }
    return (ConvertTo-CMJson ([ordered]@{
        v = $script:CMVersion; host = $env:COMPUTERNAME; ts = (Get-CMUnixTime); services = $out.ToArray()
        native = [bool]$script:Native
    }))
}

function Get-CMEventsCore {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidatePattern('^[A-Za-z0-9 ._/\-]{1,200}$')]
        [string]$LogName,
        [long]$AfterRecordId = -1,       # -1 = first call: return only the current newest record id (no history)
        [ValidateRange(1, 500)]
        [int]$MaxEvents = 200,
        [ValidateRange(1, 5)]
        [int]$MaxLevel = 3               # 1 Critical, 2 Error, 3 Warning, 4 Information
    )
    Initialize-CMSession
    $newest = 0
    try {
        $last = Get-WinEvent -LogName $LogName -MaxEvents 1 -ErrorAction Stop
        if ($null -ne $last) { $newest = [long]$last.RecordId }
    } catch {
        if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { throw }
    }

    $events = New-Object System.Collections.ArrayList
    if ($AfterRecordId -ge 0 -and $newest -gt $AfterRecordId) {
        $levels = (1..$MaxLevel | ForEach-Object { "Level=$_" }) -join ' or '
        $xp = "*[System[($levels) and (EventRecordID > $AfterRecordId)]]"
        $found = @()
        try {
            $found = @(Get-WinEvent -LogName $LogName -FilterXPath $xp -Oldest -MaxEvents $MaxEvents -ErrorAction Stop)
        } catch {
            if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { throw }
        }
        foreach ($e in $found) {
            $msg = ''
            try { $msg = [string]$e.Message } catch { }
            if ([string]::IsNullOrEmpty($msg)) { $msg = '(no message text)' }
            if ($msg.Length -gt $script:MaxText) { $msg = $msg.Substring(0, $script:MaxText) + ' ...' }
            [void]$events.Add([ordered]@{
                rid      = [long]$e.RecordId
                time     = $e.TimeCreated.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
                level    = [int]$e.Level
                id       = [int]$e.Id
                provider = [string]$e.ProviderName
                msg      = $msg
            })
        }
    }

    return (ConvertTo-CMJson ([ordered]@{
        v      = $script:CMVersion
        host   = $env:COMPUTERNAME
        ts     = (Get-CMUnixTime)
        log    = $LogName
        newest = $newest              # newest < AfterRecordId = log was cleared -> central restarts from newest
        more   = ($events.Count -ge $MaxEvents)
        events = $events.ToArray()
    }))
}

function Get-CMLogTailCore {
    [CmdletBinding(DefaultParameterSetName = 'Tail')]
    param(
        [Parameter(ParameterSetName = 'List', Mandatory = $true)]
        [switch]$List,                   # list files matching allowed-paths.txt changed in the last -Days days

        [Parameter(ParameterSetName = 'List')]
        [ValidateRange(1, 30)]
        [int]$Days = 2,

        [Parameter(ParameterSetName = 'Tail', Mandatory = $true)]
        [ValidateLength(4, 400)]
        [string]$Path,

        [Parameter(ParameterSetName = 'Tail')]
        [long]$Offset = -1,              # -1 = first call: start at the end of the file (no history)

        [Parameter(ParameterSetName = 'Tail')]
        [ValidateRange(1024, 1048576)]
        [int]$MaxBytes = 262144,

        [Parameter(ParameterSetName = 'Tail')]
        [ValidateSet('utf8', 'unicode', 'default')]
        [string]$Encoding = 'utf8',

        [Parameter(ParameterSetName = 'Tail')]
        [string]$Fingerprint = ''        # fingerprint from the previous call (rotation check)
    )
    Initialize-CMSession

    if ($PSCmdlet.ParameterSetName -eq 'List') {
        $since = [datetime]::Now.AddDays(-$Days)
        $files = New-Object System.Collections.ArrayList
        foreach ($rule in (Get-CMAllowList)) {
            if ($files.Count -ge 200) { break }
            if ($rule.EndsWith('\')) { $dir = $rule; $filter = '*' }
            else { $dir = [System.IO.Path]::GetDirectoryName($rule); $filter = [System.IO.Path]::GetFileName($rule) }
            if (-not $dir -or $dir.Contains('*') -or $dir.Contains('?')) { continue }   # wildcards only in the file name
            if (-not [System.IO.Directory]::Exists($dir) -or -not (Test-CMNoReparse $dir)) { continue }
            try {
                foreach ($f in ([System.IO.DirectoryInfo]$dir).EnumerateFiles($filter)) {   # this folder only, not recursive
                    if ($files.Count -ge 200) { break }
                    if ($f.LastWriteTime -lt $since) { continue }
                    [void]$files.Add([ordered]@{
                        path  = $f.FullName
                        size  = [long]$f.Length
                        mtime = $f.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ssZ')
                    })
                }
            } catch { }
        }
        return (ConvertTo-CMJson ([ordered]@{
            v = $script:CMVersion; host = $env:COMPUTERNAME; ts = (Get-CMUnixTime); files = $files.ToArray()
        }))
    }

    $full = Resolve-CMAllowedPath $Path
    $share = [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete
    $fs = New-Object System.IO.FileStream($full, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share, 4096)
    try {
        $len = [long]$fs.Length
        $fp = Get-CMFingerprint $fs
        $rotated = $false
        $start = $Offset
        if ($Offset -lt 0) {
            $start = $len
        } elseif ($Offset -gt $len -or ($Fingerprint -ne '' -and $Offset -ge 1024 -and $Fingerprint -ne $fp)) {
            $start = 0; $rotated = $true
        }
        $n = [int][Math]::Min([long]$MaxBytes, $len - $start)
        $used = 0
        $text = ''
        if ($n -gt 0) {
            $buf = New-Object byte[] $n
            [void]$fs.Seek($start, [System.IO.SeekOrigin]::Begin)
            $read = 0
            while ($read -lt $n) {
                $r = $fs.Read($buf, $read, $n - $read)
                if ($r -le 0) { break }
                $read += $r
            }
            # stop after the last complete line (the rest is read next time)
            $cut = -1
            if ($read -gt 0) { $cut = [Array]::LastIndexOf($buf, [byte]10, $read - 1) }
            if ($cut -ge 0) {
                $used = $cut + 1
                if ($Encoding -eq 'unicode' -and $used -lt $read) { $used += 1 }   # UTF-16LE: 0A 00
            } elseif ($read -ge $MaxBytes) {
                $used = $read                                                      # one huge line: take it
            }
            switch ($Encoding) {
                'unicode' { $enc = [System.Text.Encoding]::Unicode }
                'default' { $enc = [System.Text.Encoding]::Default }
                default   { $enc = New-Object System.Text.UTF8Encoding($false) }
            }
            if ($used -gt 0) { $text = $enc.GetString($buf, 0, $used) }
        }
        return (ConvertTo-CMJson ([ordered]@{
            v           = $script:CMVersion
            host        = $env:COMPUTERNAME
            ts          = (Get-CMUnixTime)
            path        = $full
            size        = $len
            start       = $start
            next_offset = $start + $used
            rotated     = $rotated
            fingerprint = $fp
            more        = (($start + $used) -lt $len)
            text        = $text
        }))
    } finally {
        $fs.Dispose()
    }
}

function Get-CMProcessesCore {
    # top processes by CPU (over -SampleSeconds) and by RAM. No WMI.
    # With the native helper (setup 1.1.4+): CPU time of EVERY process from NtQuerySystemInformation (no process
    # handle -> also services / other users' processes, like Task Manager). Without it: Get-Process (own processes only).
    # -All: every process + exe path / description / company / services hosted (machine details "Programs" tab).
    [CmdletBinding()]
    param(
        [ValidateRange(1, 50)]
        [int]$Top = 10,
        [ValidateRange(1, 5)]
        [int]$SampleSeconds = 1,
        [switch]$All
    )
    Initialize-CMSession
    $cores = [Environment]::ProcessorCount
    $native = Test-CMNative
    $first = @{}
    if ($native) {
        foreach ($p in [CentralMonitorNative.Win]::Processes()) { $first[$p.Pid] = $p.Cpu100ns }
    } else {
        foreach ($p in @(Get-Process -ErrorAction SilentlyContinue)) {
            try { $first[$p.Id] = [long]($p.TotalProcessorTime.Ticks) } catch { }
        }
    }
    $t0 = [datetime]::UtcNow
    Start-Sleep -Seconds $SampleSeconds
    $span = ([datetime]::UtcNow - $t0).TotalSeconds
    $rows = New-Object System.Collections.ArrayList
    $svcByPid = @{}
    if ($All -and $native) {
        try {
            foreach ($kv in [CentralMonitorNative.Win]::ServicePids().GetEnumerator()) {
                if ($kv.Value -le 0) { continue }
                if (-not $svcByPid.ContainsKey($kv.Value)) { $svcByPid[$kv.Value] = New-Object System.Collections.ArrayList }
                [void]$svcByPid[$kv.Value].Add($kv.Key)
            }
        } catch { }
    }
    if ($native) {
        foreach ($p in [CentralMonitorNative.Win]::Processes()) {
            if ($p.Pid -eq 0) { continue }                      # System Idle Process
            $cpu = 0.0
            if ($first.ContainsKey($p.Pid)) { $cpu = ($p.Cpu100ns - $first[$p.Pid]) / 1e7 / $span / $cores * 100 }
            $name = [string]$p.Name
            if ($name.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) { $name = $name.Substring(0, $name.Length - 4) }
            $r = [ordered]@{ pid = $p.Pid; name = $name; cpu = [Math]::Round([Math]::Max(0, $cpu), 2)
                             ws_mb = [Math]::Round($p.WorkingSet / 1MB, 1); threads = $p.Threads }
            if ($All) {
                $path = $null
                try { $path = [CentralMonitorNative.Win]::ImagePath($p.Pid) } catch { }
                $fi = Get-CMFileInfo $path
                $r.ppid       = $p.ParentPid
                $r.session    = $p.Session
                $r.private_mb = [Math]::Round($p.Private / 1MB, 1)
                $r.handles    = $p.Handles
                $r.started    = $(if ($p.Created -gt 116444736000000000) { [long](($p.Created - 116444736000000000) / 10000000) } else { $null })
                $r.path       = $path
                $r.desc       = $(if ($fi) { $fi.desc } else { $null })
                $r.company    = $(if ($fi) { $fi.company } else { $null })
                $r.services   = $(if ($svcByPid.ContainsKey($p.Pid)) { @($svcByPid[$p.Pid].ToArray()) } else { @() })
            }
            [void]$rows.Add([pscustomobject]$r)
        }
    } else {
        foreach ($p in @(Get-Process -ErrorAction SilentlyContinue)) {
            if ($p.Id -eq 0) { continue }
            $cpu = 0.0
            try {
                if ($first.ContainsKey($p.Id)) { $cpu = ($p.TotalProcessorTime.Ticks - $first[$p.Id]) / 1e7 / $span / $cores * 100 }
            } catch { }
            $th = 0
            try { $th = $p.Threads.Count } catch { }
            $r = [ordered]@{ pid = $p.Id; name = $p.ProcessName; cpu = [Math]::Round([Math]::Max(0, $cpu), 2)
                             ws_mb = [Math]::Round([long]$p.WorkingSet64 / 1MB, 1); threads = $th }
            if ($All) {
                $path = $null
                try { $path = $p.Path } catch { }               # only own processes without the native helper
                $fi = Get-CMFileInfo $path
                $r.session  = $p.SessionId
                $r.path     = $path
                $r.desc     = $(if ($fi) { $fi.desc } else { $null })
                $r.company  = $(if ($fi) { $fi.company } else { $null })
                $r.services = @()
            }
            [void]$rows.Add([pscustomobject]$r)
        }
    }
    $res = [ordered]@{
        v = $script:CMVersion; host = $env:COMPUTERNAME; ts = (Get-CMUnixTime)
        cores = $cores; count = $rows.Count; interval = [Math]::Round($span, 2); native = [bool]$native
        self_pid = $script:Self.Id
    }
    if ($All) {
        $res.processes = @($rows | Sort-Object -Property @{ Expression = 'cpu'; Descending = $true }, @{ Expression = 'ws_mb'; Descending = $true })
    } else {
        $res.top_cpu = @($rows | Sort-Object cpu -Descending | Microsoft.PowerShell.Utility\Select-Object -First $Top)
        $res.top_ram = @($rows | Sort-Object ws_mb -Descending | Microsoft.PowerShell.Utility\Select-Object -First $Top)
    }
    return (ConvertTo-CMJson $res)
}

function Test-CMAllowedFile([string]$FullPath) {
    # true = central may already read this file (allowed-paths.txt), same rules as Resolve-CMAllowedPath
    foreach ($rule in (Get-CMAllowList)) {
        if ($rule.EndsWith('\')) {
            if ($FullPath.StartsWith($rule, [System.StringComparison]::OrdinalIgnoreCase) -and
                -not $FullPath.Substring($rule.Length).Contains('\')) { return $true }
        } elseif ($FullPath -like $rule) {
            return $true
        }
    }
    return $false
}

function Get-CMDirCore {
    # Folder browser for Settings > Log (choose a log file): names / size / time of ONE local folder.
    # Nothing is opened or read. No -Path = fixed drives. allowed = central may already read the file (allowed-paths.txt).
    [CmdletBinding()]
    param(
        [ValidateLength(0, 400)]
        [string]$Path = ''
    )
    Initialize-CMSession
    $res = [ordered]@{ v = $script:CMVersion; host = $env:COMPUTERNAME; path = ''; parent = $null; denied = $false
                       dirs = @(); files = @(); allow = @(Get-CMAllowList) }
    if ([string]::IsNullOrWhiteSpace($Path)) {
        $drives = New-Object System.Collections.ArrayList
        foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
            try { if ($d.DriveType -eq [System.IO.DriveType]::Fixed -and $d.IsReady) { [void]$drives.Add([ordered]@{ name = $d.Name; path = $d.Name }) } } catch { }
        }
        $res.dirs = $drives.ToArray()
        return (ConvertTo-CMJson $res)
    }
    if ($Path.Contains('..') -or $Path -notmatch '^[A-Za-z]:\\[^:*?"<>|]*$') { throw 'Path is not allowed (use a local folder such as D:\App\logs).' }
    $full = [System.IO.Path]::GetFullPath($Path)
    if ($full.Length -gt 3) { $full = $full.TrimEnd('\') }
    if (-not [System.IO.Directory]::Exists($full)) { throw ('Folder not found: ' + $full) }
    if (-not (Test-CMNoReparse $full)) { throw 'Folder is a link / junction.' }
    $res.path = $full
    if ($full.Length -gt 3) { $res.parent = [System.IO.Path]::GetDirectoryName($full) } else { $res.parent = '' }
    $skip = [System.IO.FileAttributes]::Hidden -bor [System.IO.FileAttributes]::System -bor [System.IO.FileAttributes]::ReparsePoint
    $di = New-Object System.IO.DirectoryInfo $full
    $dirs = New-Object System.Collections.ArrayList
    $files = New-Object System.Collections.ArrayList
    try {
        foreach ($d in $di.EnumerateDirectories()) {
            if ($dirs.Count -ge 500) { break }
            if (($d.Attributes -band $skip) -ne 0) { continue }
            [void]$dirs.Add([ordered]@{ name = $d.Name; path = $d.FullName })
        }
    } catch { $res.denied = $true }
    try {
        foreach ($f in $di.EnumerateFiles()) {
            if ($files.Count -ge 500) { break }
            if (($f.Attributes -band $skip) -ne 0) { continue }
            [void]$files.Add([ordered]@{
                name    = $f.Name
                path    = $f.FullName
                size    = [long]$f.Length
                mtime   = $f.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ssZ')
                allowed = (Test-CMAllowedFile $f.FullName)
            })
        }
    } catch { $res.denied = $true }
    $res.dirs = $dirs.ToArray()
    $res.files = $files.ToArray()
    return (ConvertTo-CMJson $res)
}

function Get-CMTasksCore {
    # Task Scheduler: every task this account may read (COM Schedule.Service, read-only; no WMI, nothing is changed).
    # Tasks whose security does not allow cm-monitor to read them are not listed (count in "denied").
    [CmdletBinding()]
    param(
        [switch]$IncludeMicrosoft,          # also \Microsoft\... (built-in Windows tasks, ~200)
        [ValidateRange(1, 3000)]
        [int]$Max = 1500
    )
    Initialize-CMSession
    $trig = @{ 0 = 'event'; 1 = 'time'; 2 = 'daily'; 3 = 'weekly'; 4 = 'monthly'; 5 = 'monthly-dow'; 6 = 'idle'
               7 = 'registration'; 8 = 'boot'; 9 = 'logon'; 11 = 'session' }
    $states = @{ 0 = 'Unknown'; 1 = 'Disabled'; 2 = 'Queued'; 3 = 'Ready'; 4 = 'Running' }
    $out = New-Object System.Collections.ArrayList
    $denied = 0
    $skipped = 0
    $svc = New-Object -ComObject 'Schedule.Service'
    try {
        $svc.Connect()
        $stack = New-Object System.Collections.Stack
        $stack.Push($svc.GetFolder('\'))
        while ($stack.Count -gt 0 -and $out.Count -lt $Max) {
            $f = $stack.Pop()
            $fp = [string]$f.Path
            $ms = $fp.StartsWith('\Microsoft', [StringComparison]::OrdinalIgnoreCase)
            if ($ms -and -not $IncludeMicrosoft) { $skipped++; continue }
            try { foreach ($sf in @($f.GetFolders(0))) { $stack.Push($sf) } } catch { $denied++ }
            $tasks = @()
            try { $tasks = @($f.GetTasks(1)) } catch { $denied++; continue }      # 1 = include hidden
            foreach ($t in $tasks) {
                if ($out.Count -ge $Max) { break }
                $row = [ordered]@{ path = [string]$t.Path; name = [string]$t.Name; folder = $fp; ms = $ms
                                   state = $states[[int]$t.State]; enabled = [bool]$t.Enabled
                                   last_run = $null; last_result = $null; next_run = $null; missed = $null
                                   user = $null; highest = $false; author = $null; desc = $null; triggers = @(); actions = @() }
                try { $row.last_run = ConvertTo-CMUnix $t.LastRunTime } catch { }
                try { $row.last_result = ('0x{0:X8}' -f [int]$t.LastTaskResult) } catch { }
                try { $row.next_run = ConvertTo-CMUnix $t.NextRunTime } catch { }
                try { $row.missed = [int]$t.NumberOfMissedRuns } catch { }
                try {
                    $d = $t.Definition
                    $pr = $d.Principal
                    $row.user = $(if ($pr.UserId) { [string]$pr.UserId } elseif ($pr.GroupId) { [string]$pr.GroupId } else { $null })
                    $row.highest = ([int]$pr.RunLevel -eq 1)
                    $row.author = [string]$d.RegistrationInfo.Author
                    $ds = [string]$d.RegistrationInfo.Description
                    if ($ds.StartsWith('$(@')) { $ds = '' }
                    $row.desc = $(if ($ds.Length -gt 300) { $ds.Substring(0, 300) } else { $ds })
                    $tr = New-Object System.Collections.ArrayList
                    foreach ($x in @($d.Triggers)) {
                        $n = $trig[[int]$x.Type]
                        if (-not $n) { $n = 'type' + [int]$x.Type }
                        if (-not $x.Enabled) { $n += ' (off)' }
                        [void]$tr.Add($n)
                    }
                    $row.triggers = @($tr.ToArray())
                    $ac = New-Object System.Collections.ArrayList
                    foreach ($x in @($d.Actions)) {
                        if ([int]$x.Type -eq 0) {
                            [void]$ac.Add([ordered]@{ exe = [string]$x.Path; args = [string]$x.Arguments; dir = [string]$x.WorkingDirectory })
                        } elseif ([int]$x.Type -eq 5) {
                            [void]$ac.Add([ordered]@{ com = [string]$x.ClassId })
                        } else {
                            [void]$ac.Add([ordered]@{ other = [int]$x.Type })
                        }
                    }
                    $row.actions = @($ac.ToArray())
                } catch { }
                [void]$out.Add($row)
            }
        }
    } finally {
        try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($svc) } catch { }
    }
    return (ConvertTo-CMJson ([ordered]@{
        v = $script:CMVersion; host = $env:COMPUTERNAME; ts = (Get-CMUnixTime)
        tasks = $out.ToArray(); denied = $denied; microsoft_skipped = $skipped; truncated = ($out.Count -ge $Max)
    }))
}

function Get-CMInventoryCore {
    [CmdletBinding()] param()
    Initialize-CMSession
    $inv = [ordered]@{ v = $script:CMVersion; host = $env:COMPUTERNAME; ts = (Get-CMUnixTime) }
    # registry + .NET (no WMI)
    $cv = 'SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    try {
        $build = [string](Get-CMRegValue $cv 'CurrentBuild')
        $ubr = Get-CMRegValue $cv 'UBR'
        $ver = [Environment]::OSVersion.Version
        $boot = $null
        try {
            $up = New-Object System.Diagnostics.PerformanceCounter('System', 'System Up Time', '', $true)
            [void]$up.NextValue(); $sec = $up.NextValue(); $up.Dispose()
            $boot = [datetime]::UtcNow.AddSeconds(-$sec).ToString('yyyy-MM-ddTHH:mm:ssZ')
        } catch { }
        $inst = Get-CMRegValue $cv 'InstallDate'
        $inv.os = [ordered]@{
            caption   = [string](Get-CMRegValue $cv 'ProductName')
            edition   = [string](Get-CMRegValue $cv 'EditionID')
            release   = [string](Get-CMRegValue $cv 'DisplayVersion')
            version   = ('{0}.{1}.{2}' -f $ver.Major, $ver.Minor, $build)
            build     = $(if ($null -ne $ubr) { $build + '.' + $ubr } else { $build })
            boot_time = $boot
            install   = $(if ($inst) { ([datetime]'1970-01-01').AddSeconds([double]$inst).ToString('yyyy-MM-ddTHH:mm:ssZ') } else { $null })
        }
    } catch { $inv.os = $null }
    try {
        $bios = 'HARDWARE\DESCRIPTION\System\BIOS'
        $dom = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().DomainName
        $inv.system = [ordered]@{
            manufacturer = [string](Get-CMRegValue $bios 'SystemManufacturer')
            model        = [string](Get-CMRegValue $bios 'SystemProductName')
            domain       = [string]$dom
            in_domain    = -not [string]::IsNullOrEmpty($dom)
            ram_mb       = (Get-CMTotalRamMB)
            logical_cpu  = [Environment]::ProcessorCount
        }
    } catch { $inv.system = $null }
    $cpuName = Get-CMRegValue 'HARDWARE\DESCRIPTION\System\CentralProcessor\0' 'ProcessorNameString'
    $inv.cpu = @($(if ($cpuName) { ([string]$cpuName).Trim() }))
    # sockets / physical cores: written by setup (administrator, WMI) to hardware.json - read-only here
    $inv.cpu_info = $null
    try {
        $hwFile = Join-Path $script:DataDir 'hardware.json'
        if ([System.IO.File]::Exists($hwFile)) {
            $hw = [System.IO.File]::ReadAllText($hwFile) | ConvertFrom-Json
            $inv.cpu_info = [ordered]@{ sockets = [int]$hw.sockets; cores = [int]$hw.cores; logical = [int]$hw.logical
                                        max_mhz = [int]$hw.max_mhz; updated = [string]$hw.updated }
        }
    } catch { }
    $nics = New-Object System.Collections.ArrayList
    try {
        foreach ($ni in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
            if ($ni.NetworkInterfaceType -eq [System.Net.NetworkInformation.NetworkInterfaceType]::Loopback) { continue }
            $ips = @($ni.GetIPProperties().UnicastAddresses | ForEach-Object { $_.Address.ToString() })
            [void]$nics.Add([ordered]@{ name = $ni.Name; status = [string]$ni.OperationalStatus; speed = [long]$ni.Speed; ips = $ips })
        }
    } catch { }
    $inv.nics = $nics.ToArray()
    try {
        $inv.hotfix = @(Get-HotFix -ErrorAction Stop | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending |
            Microsoft.PowerShell.Utility\Select-Object -First 5 | ForEach-Object { [ordered]@{ id = $_.HotFixID; date = $_.InstalledOn.ToString('yyyy-MM-dd') } })
    } catch { $inv.hotfix = @() }
    $inv.ps = $PSVersionTable.PSVersion.ToString()
    $inv.tz = [System.TimeZoneInfo]::Local.Id
    $inv.self = (Get-CMSelf)
    return (ConvertTo-CMJson $inv)
}

# ---------------------------------------------------------------- diagnostic log (for the administrator of this machine)
# One line per problem: time, level, process id, what failed and the likely cause. Nothing is logged when all is well
# except one line per new WinRM session. Never throws: logging must not break a Get-CM* call.
function Get-CMLogDir {
    if ($null -ne $script:LogDir) { return $script:LogDir }
    $script:LogDir = ''
    try {
        $f = Join-Path $script:DataDir 'log-dir.txt'
        if ([System.IO.File]::Exists($f)) {
            $d = ([System.IO.File]::ReadAllText($f)).Trim()
            if ($d -and [System.IO.Directory]::Exists($d)) { $script:LogDir = $d }
        }
    } catch { }
    return $script:LogDir
}

function Write-CMLog([string]$Level, [string]$Message) {
    try {
        $d = Get-CMLogDir
        if (-not $d) { return }
        $now = [datetime]::Now
        $f = Join-Path $d ('cm-monitor-' + $now.ToString('yyyyMMdd') + '.log')
        $fi = New-Object System.IO.FileInfo $f
        if ($fi.Exists -and $fi.Length -gt $script:LogMaxBytes) { return }
        $procId = [System.Diagnostics.Process]::GetCurrentProcess().Id
        $msg = ($Message -replace '\s*\r?\n\s*', ' | ')
        if ($Level -eq 'ERROR' -or $Level -eq 'WARN') {
            # the same problem every round (every 30 s - 2 min): once per 30 minutes is enough
            $key = $Level + ($msg -replace '[0-9.]+', '#')
            $nowU = [datetime]::UtcNow
            if ($script:LogSeen.ContainsKey($key) -and ($nowU - $script:LogSeen[$key]).TotalMinutes -lt 30) { return }
            if ($script:LogSeen.Count -gt 500) { $script:LogSeen.Clear() }
            $script:LogSeen[$key] = $nowU
            $msg += ' (same message not repeated for 30 min)'
        }
        if ($msg.Length -gt 1500) { $msg = $msg.Substring(0, 1500) + ' ...' }
        $line = $now.ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $Level.PadRight(5) + ' [pid ' + $procId + '] ' + $msg + "`r`n"
        [System.IO.File]::AppendAllText($f, $line, (New-Object System.Text.UTF8Encoding($true)))
    } catch { }
}

function Get-CMHint([string]$Text) {
    # likely cause in plain words (same wording as the alerts on central)
    $t = ([string]$Text).ToLowerInvariant()
    if ($t -match 'maxmemorypershellmb|803381a6|2150859174|memory quota|quota') {
        return ' => CAUSE: the session used more memory than MaxMemoryPerShellMB, Windows closed the shell (central opens a new one)' }
    if ($t -match 'maxshellsperuser|concurrent shells|2150859046') {
        return ' => CAUSE: too many open shells for this user (MaxShellsPerUser) - old shells close after the idle timeout' }
    if ($t -match 'wsmprovhost' -and $t -match 'fault|crash|stopped working|exception') {
        return ' => CAUSE: the WinRM session process (wsmprovhost.exe) crashed' }
    if ($t -match 'access is denied|unauthorized|logon failure|unknown user name or bad password|password has expired|account is disabled|locked out') {
        return ' => CAUSE: login or permission problem (wrong / expired password, account disabled, or no right)' }
    if ($t -match 'certificate|ssl|tls|schannel') {
        return ' => CAUSE: certificate / TLS problem on the WinRM HTTPS listener' }
    if ($t -match 'idle|80338029|2150858793|timed out|timeout') {
        return ' => CAUSE: timeout (the machine was too busy, or no command within the idle timeout)' }
    if ($t -match 'not recognized|cannot find|could not find|does not exist|path') {
        return ' => CAUSE: file / path / command not found (check LogPaths in cm-monitor-config.txt)' }
    return ''
}

function Format-CMError($Err) {
    try {
        $m = [string]$Err.Exception.Message
        $where = ''
        $ii = $Err.InvocationInfo
        if ($null -ne $ii -and $ii.ScriptLineNumber -gt 0) {
            $code = ([string]$ii.Line).Trim()
            if ($code.Length -gt 160) { $code = $code.Substring(0, 160) + '...' }
            $where = ' (CentralMonitor.psm1 line ' + $ii.ScriptLineNumber + ': ' + $code + ')'
        }
        return ($Err.Exception.GetType().Name + ': ' + $m + $where + (Get-CMHint $m))
    } catch { return [string]$Err }
}

function Format-CMArgs($Params) {
    $parts = @()
    foreach ($k in @($Params.Keys)) {
        $v = $Params[$k]
        if ($v -is [System.Management.Automation.SwitchParameter]) { $parts += ('-' + $k); continue }
        $sv = (@($v) -join ',')
        if ($sv.Length -gt 120) { $sv = $sv.Substring(0, 120) + '...' }
        $parts += ('-' + $k + ' ' + $sv)
    }
    if ($parts.Count -eq 0) { return '' }
    return (' ' + ($parts -join ' '))
}

function Write-CMRecentEvents([datetime]$Since) {
    # why the previous session ended: warnings / errors of WinRM + crashes of wsmprovhost.exe since the last log line
    $found = 0
    try {
        $evs = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-WinRM/Operational'; Level = @(1, 2, 3); StartTime = $Since } -MaxEvents 30 -ErrorAction Stop)
        [array]::Reverse($evs)
        foreach ($e in $evs) {
            $msg = [string]$e.Message
            Write-CMLog 'EVENT' ('WinRM event ' + $e.Id + ' (' + $e.LevelDisplayName + ') at ' + $e.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + ': ' + $msg + (Get-CMHint $msg))
            $found++
        }
    } catch {
        if ($_.Exception.Message -notmatch 'No events were found') { Write-CMLog 'WARN' ('cannot read the WinRM event log: ' + $_.Exception.Message) }
    }
    try {
        $evs = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = @('Application Error', 'Windows Error Reporting'); StartTime = $Since } -MaxEvents 50 -ErrorAction Stop)
        [array]::Reverse($evs)
        foreach ($e in $evs) {
            $msg = [string]$e.Message
            if ($msg -notmatch 'wsmprovhost') { continue }
            Write-CMLog 'EVENT' ('Application event ' + $e.Id + ' at ' + $e.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + ': ' + $msg + (Get-CMHint ('wsmprovhost crash ' + $msg)))
            $found++
        }
    } catch { }
    return $found
}

function Start-CMLog {
    # first Get-CM* call of a new WinRM session: one INFO line + what happened since the previous session
    if ($script:LogStarted) { return }
    $script:LogStarted = $true
    $d = Get-CMLogDir
    if (-not $d) { return }
    $since = [datetime]::Now.AddHours(-24)
    $prev = $null
    try {
        foreach ($x in @([System.IO.Directory]::GetFiles($d, 'cm-monitor-*.log'))) {
            $t = [System.IO.File]::GetLastWriteTime($x)
            if ($t -lt [datetime]::Now.AddDays(-$script:LogKeepDays)) { [System.IO.File]::Delete($x); continue }
            if ($null -eq $prev -or $t -gt $prev) { $prev = $t }
        }
    } catch { }
    if ($null -ne $prev -and $prev -gt $since) { $since = $prev }
    Write-CMLog 'INFO' ('new WinRM session: module ' + $script:CMVersion + ', user ' + [Environment]::UserDomainName + '\' + [Environment]::UserName +
                        ', PowerShell ' + $PSVersionTable.PSVersion + ' (events since ' + $since.ToString('yyyy-MM-dd HH:mm:ss') + ' follow, if any)')
    [void](Write-CMRecentEvents $since)
}

function Test-CMSessionRam([string]$Name) {
    try {
        $script:Self.Refresh()
        $mb = [Math]::Round($script:Self.WorkingSet64 / 1MB, 0)
        if ($mb -lt $script:RamWarnMB -or ([datetime]::UtcNow - $script:RamWarnAt).TotalMinutes -lt 10) { return }
        $script:RamWarnAt = [datetime]::UtcNow
        $age = [Math]::Round(([datetime]::UtcNow - $script:StartedAt).TotalMinutes, 0)
        Write-CMLog 'WARN' ('session memory ' + $mb + ' MB after ' + $Name + ', session age ' + $age +
                            ' min (Windows closes the shell at MaxMemoryPerShellMB = 150 MB; central opens a new session at 100 MB / 60 min by default)')
    } catch { }
}

function Invoke-CMTracked([string]$Name, [string]$Core, $Params) {
    # runs <Name>Core exactly as before; only adds the diagnostic log (errors / slow calls / session memory)
    Initialize-CMSession
    Start-CMLog
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $errs = $null
    try {
        $out = & $Core @Params -ErrorVariable errs
    } catch {
        Write-CMLog 'ERROR' ($Name + (Format-CMArgs $Params) + ' failed after ' + [Math]::Round($sw.Elapsed.TotalSeconds, 1) + ' s: ' + (Format-CMError $_))
        throw
    }
    $sec = [Math]::Round($sw.Elapsed.TotalSeconds, 1)
    foreach ($er in @($errs)) {
        if ($null -ne $er) { Write-CMLog 'ERROR' ($Name + (Format-CMArgs $Params) + ': ' + (Format-CMError $er)) }
    }
    if ($sec -ge $script:SlowSeconds) { Write-CMLog 'WARN' ($Name + (Format-CMArgs $Params) + ' slow: ' + $sec + ' s (machine busy?)') }
    Test-CMSessionRam $Name
    return $out
}

# ---------------------------------------------------------------- functions visible to central (logged wrappers)
function Get-CMVersion {
    [CmdletBinding()] param()
    return (Invoke-CMTracked 'Get-CMVersion' 'Get-CMVersionCore' $PSBoundParameters)
}

function Get-CMMetrics {
    [CmdletBinding()] param()
    return (Invoke-CMTracked 'Get-CMMetrics' 'Get-CMMetricsCore' $PSBoundParameters)
}

function Get-CMServices {
    [CmdletBinding()]
    param(
        [ValidateCount(0, 200)]
        [string[]]$Name,
        [switch]$All,                     # every service (Settings: choose services to watch)
        [switch]$Detail                   # + exe path / run-as account / description / process id (machine details page)
    )
    return (Invoke-CMTracked 'Get-CMServices' 'Get-CMServicesCore' $PSBoundParameters)
}

function Get-CMEvents {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [ValidatePattern('^[A-Za-z0-9 ._/\-]{1,200}$')]
        [string]$LogName,
        [long]$AfterRecordId = -1,       # -1 = first call: return only the current newest record id (no history)
        [ValidateRange(1, 500)]
        [int]$MaxEvents = 200,
        [ValidateRange(1, 5)]
        [int]$MaxLevel = 3               # 1 Critical, 2 Error, 3 Warning, 4 Information
    )
    return (Invoke-CMTracked 'Get-CMEvents' 'Get-CMEventsCore' $PSBoundParameters)
}

function Get-CMLogTail {
    [CmdletBinding(DefaultParameterSetName = 'Tail')]
    param(
        [Parameter(ParameterSetName = 'List', Mandatory = $true)]
        [switch]$List,                   # list files matching allowed-paths.txt changed in the last -Days days

        [Parameter(ParameterSetName = 'List')]
        [ValidateRange(1, 30)]
        [int]$Days = 2,

        [Parameter(ParameterSetName = 'Tail', Mandatory = $true)]
        [ValidateLength(4, 400)]
        [string]$Path,

        [Parameter(ParameterSetName = 'Tail')]
        [long]$Offset = -1,              # -1 = first call: start at the end of the file (no history)

        [Parameter(ParameterSetName = 'Tail')]
        [ValidateRange(1024, 1048576)]
        [int]$MaxBytes = 262144,

        [Parameter(ParameterSetName = 'Tail')]
        [ValidateSet('utf8', 'unicode', 'default')]
        [string]$Encoding = 'utf8',

        [Parameter(ParameterSetName = 'Tail')]
        [string]$Fingerprint = ''        # fingerprint from the previous call (rotation check)
    )
    return (Invoke-CMTracked 'Get-CMLogTail' 'Get-CMLogTailCore' $PSBoundParameters)
}

function Get-CMInventory {
    [CmdletBinding()] param()
    return (Invoke-CMTracked 'Get-CMInventory' 'Get-CMInventoryCore' $PSBoundParameters)
}

function Get-CMProcesses {
    [CmdletBinding()]
    param(
        [ValidateRange(1, 50)]
        [int]$Top = 10,
        [ValidateRange(1, 5)]
        [int]$SampleSeconds = 1,
        [switch]$All
    )
    return (Invoke-CMTracked 'Get-CMProcesses' 'Get-CMProcessesCore' $PSBoundParameters)
}

function Get-CMTasks {
    [CmdletBinding()]
    param(
        [switch]$IncludeMicrosoft,          # also \Microsoft\... (built-in Windows tasks, ~200)
        [ValidateRange(1, 3000)]
        [int]$Max = 1500
    )
    return (Invoke-CMTracked 'Get-CMTasks' 'Get-CMTasksCore' $PSBoundParameters)
}

function Get-CMDir {
    [CmdletBinding()]
    param(
        [ValidateLength(0, 400)]
        [string]$Path = ''
    )
    return (Invoke-CMTracked 'Get-CMDir' 'Get-CMDirCore' $PSBoundParameters)
}

Export-ModuleMember -Function Get-CMVersion, Get-CMMetrics, Get-CMServices, Get-CMEvents, Get-CMLogTail, Get-CMInventory, Get-CMProcesses, Get-CMTasks, Get-CMDir
