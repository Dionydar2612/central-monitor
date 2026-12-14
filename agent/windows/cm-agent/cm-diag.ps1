# =====================================================================
# cm-diag.ps1 (Central Monitor cm-agent) - diagnostic log for the administrator of THIS machine
# Scheduled task "CentralMonitorDiag" (SYSTEM, low priority) every 10 minutes. Reads only; changes nothing
# except its own files. Writes a line ONLY when something is wrong (and once when it is fixed):
#   - service cm-agent / cm-exporter not running (+ Service Control Manager events: crash / exit code)
#   - new [error] / [warn] lines of Fluent Bit (fluent-bit.log), grouped, with the likely cause
#   - central not reachable (push mode: TCP <CentralIP>:<Port>)
#   - windows_exporter not answering on 127.0.0.1:<ExporterPort>
#   - data waiting on disk (buffer folder) / Fluent Bit or windows_exporter using a lot of RAM
#   - inventory / logs task failed (last result)
# -> <log folder>\cm-agent-YYYYMMDD.log  (folder from diag.json written by the installer:
#    the logs folder next to install-cm-agent.bat, or ProgramData\central-monitor-agent\logs)
#    5 MB per day, kept 14 days. An ongoing problem is repeated once per hour.
# No WMI. ASCII only.
# =====================================================================
$ErrorActionPreference = 'SilentlyContinue'
$Dir     = Join-Path $env:ProgramData 'central-monitor-agent'
$ConfF   = Join-Path $Dir 'diag.json'
$StateF  = Join-Path $Dir 'diag-state.json'
$FbLog   = Join-Path $Dir 'fluent-bit.log'
$MaxDay  = 5MB
$KeepDays = 14
$RepeatMin = 60

$conf = $null
try { $conf = Get-Content -LiteralPath $ConfF -Raw | ConvertFrom-Json } catch { }
if ($null -eq $conf -or -not $conf.log_dir) { exit 0 }
$LogDir = [string]$conf.log_dir
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$now = Get-Date

function Write-Line([string]$Level, [string]$Msg) {
    try {
        $f = Join-Path $LogDir ('cm-agent-' + $now.ToString('yyyyMMdd') + '.log')
        $fi = New-Object System.IO.FileInfo $f
        if ($fi.Exists -and $fi.Length -gt $MaxDay) { return }
        $m = ($Msg -replace '\s*\r?\n\s*', ' | ')
        if ($m.Length -gt 1500) { $m = $m.Substring(0, 1500) + ' ...' }
        [System.IO.File]::AppendAllText($f, ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $Level.PadRight(5) + ' ' + $m + "`r`n"),
                                        (New-Object System.Text.UTF8Encoding($true)))
    } catch { }
}

function Get-Hint([string]$Text) {
    $t = ([string]$Text).ToLowerInvariant()
    if ($t -match 'http status=401|http status=403|unauthorized|forbidden') { return ' => CAUSE: central rejected the token (token changed on central? install again from the web page)' }
    if ($t -match 'certificate|tls|ssl|handshake') { return ' => CAUSE: TLS / certificate problem with central (central-ca.pem changed? install again)' }
    if ($t -match 'connection refused|no upstream|connection timed out|timeout|could not connect|getaddrinfo|network is unreachable|broken connection') {
        return ' => CAUSE: central not reachable (central down, or firewall blocks the port) - data is kept on disk and sent later' }
    if ($t -match 'http status=4|http status=5') { return ' => CAUSE: central answered with an error (see central-agent-gw on central)' }
    if ($t -match 'chunk|storage|buffer|no space') { return ' => CAUSE: disk buffer problem (disk full? buffer limit 256 MB reached?)' }
    if ($t -match 'winevtlog|channel|event log') { return ' => CAUSE: an Event Log channel in Channels= cannot be read (name wrong?)' }
    if ($t -match 'tail|cannot open|no such file|permission') { return ' => CAUSE: a log file in LogPaths= cannot be read (path / permission)' }
    if ($t -match 'scrape|9182|exporter') { return ' => CAUSE: windows_exporter (service cm-exporter) does not answer' }
    return ''
}

# ---------------------------------------------------------------- state (problems already written + read offset)
$state = @{ problems = @{}; fb_offset = 0 }
try {
    $s = Get-Content -LiteralPath $StateF -Raw | ConvertFrom-Json
    if ($s.problems) { $s.problems.PSObject.Properties | ForEach-Object { $state.problems[$_.Name] = [datetime]$_.Value } }
    $state.fb_offset = [int64]$s.fb_offset
} catch { }
$seen = @{}

function Problem([string]$Key, [string]$Level, [string]$Msg) {
    # write a problem once, then once per $RepeatMin while it lasts
    $seen[$Key] = $true
    if ($state.problems.ContainsKey($Key) -and ($now - $state.problems[$Key]).TotalMinutes -lt $RepeatMin) { return }
    $again = ''
    if ($state.problems.ContainsKey($Key)) { $again = ' (still)' }
    Write-Line $Level ($Msg + $again)
    $state.problems[$Key] = $now
}

# ---------------------------------------------------------------- services
$scmSince = $now.AddMinutes(-15)
foreach ($svc in @($conf.services)) {
    if (-not $svc) { continue }
    $s = Get-Service -Name $svc -ErrorAction SilentlyContinue
    if ($null -eq $s) { Problem "svc-missing-$svc" 'ERROR' "service $svc not found => CAUSE: removed or install not finished - run install-cm-agent.bat again"; continue }
    if ($s.Status -ne 'Running') {
        $why = ''
        try {
            $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; StartTime = $now.AddDays(-1) } -MaxEvents 200 |
                    Where-Object { [string]$_.Message -match [regex]::Escape($s.DisplayName) -and $_.Level -le 3 })
            if ($ev.Count -gt 0) { $why = ' | last Service Control Manager event ' + $ev[0].Id + ' at ' + $ev[0].TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + ': ' + [string]$ev[0].Message }
        } catch { }
        $cause = ' => CAUSE: stopped by someone, or crashed (see event above / fluent-bit.log)'
        if ($svc -eq 'cm-agent') { $cause = ' => CAUSE: Fluent Bit stopped or crashed - nothing is sent to central (see fluent-bit.log lines below)' }
        Problem "svc-$svc" 'ERROR' ("service $svc is " + $s.Status + $why + $cause)
    } else {
        # running now but restarted recently (crash + recovery)
        try {
            $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; Id = @(7031, 7034, 7024, 7023); StartTime = $scmSince } -MaxEvents 50 |
                    Where-Object { [string]$_.Message -match [regex]::Escape($s.DisplayName) })
            foreach ($e in $ev) { Problem ("svc-crash-$svc-" + $e.RecordId) 'ERROR' ("service $svc stopped unexpectedly at " + $e.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + ' (event ' + $e.Id + '): ' + [string]$e.Message + ' => CAUSE: the program crashed, Windows restarted it') }
        } catch { }
    }
}

# ---------------------------------------------------------------- Fluent Bit log: new [error] / [warn] lines, grouped
try {
    if (Test-Path -LiteralPath $FbLog) {
        $fs = New-Object System.IO.FileStream($FbLog, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, ([System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete))
        try {
            if ($state.fb_offset -gt $fs.Length) { $state.fb_offset = 0 }            # the installer starts a new file
            $start = [Math]::Max($state.fb_offset, $fs.Length - 1MB)
            [void]$fs.Seek($start, [System.IO.SeekOrigin]::Begin)
            $buf = New-Object byte[] ($fs.Length - $start)
            $n = $fs.Read($buf, 0, $buf.Length)
            $state.fb_offset = $start + $n
        } finally { $fs.Close() }
        $groups = [ordered]@{}
        foreach ($line in ([System.Text.Encoding]::UTF8.GetString($buf, 0, $n) -split "`r?`n")) {
            if ($line -notmatch '\[\s*(error|warn)\s*\]') { continue }
            $body = ($line -replace '^\[[^\]]*\]\s*', '')                            # drop the time stamp
            $key = ($body -replace '[0-9]+', '#')
            if ($groups.Contains($key)) { $groups[$key].n++; $groups[$key].last = $line }
            else { $groups[$key] = @{ n = 1; first = $line; last = $line } }
        }
        foreach ($k in $groups.Keys) {
            $g = $groups[$k]
            $lvl = 'WARN'; if ($g.first -match '\[\s*error\s*\]') { $lvl = 'ERROR' }
            $txt = 'Fluent Bit: ' + $g.last
            if ($g.n -gt 1) { $txt = 'Fluent Bit (' + $g.n + ' times, first ' + ($g.first -replace '^\[([^\]]*)\].*$', '$1') + '): ' + $g.last }
            Write-Line $lvl ($txt + (Get-Hint $g.last))
        }
    }
} catch { Write-Line 'WARN' ('cannot read fluent-bit.log: ' + $_.Exception.Message) }

# ---------------------------------------------------------------- central reachable? (push mode)
if ($conf.central -and [int]$conf.port -gt 0) {
    $ok = $false
    try {
        $c = New-Object Net.Sockets.TcpClient
        $iar = $c.BeginConnect([string]$conf.central, [int]$conf.port, $null, $null)
        $ok = ($iar.AsyncWaitHandle.WaitOne(5000) -and $c.Connected)
        $c.Close()
    } catch { }
    if (-not $ok) { Problem 'central' 'ERROR' ('cannot connect to central ' + $conf.central + ':' + $conf.port + ' => CAUSE: central down, or a firewall between this machine and central blocks the port - data is kept on disk and sent later') }
}

# ---------------------------------------------------------------- windows_exporter answering?
if ([int]$conf.exporter_port -gt 0 -and @($conf.services) -contains 'cm-exporter') {
    $ok = $false
    try {
        $req = [System.Net.WebRequest]::Create('http://127.0.0.1:' + $conf.exporter_port + '/health')
        $req.Proxy = $null; $req.Timeout = 10000
        $resp = $req.GetResponse(); $ok = ([int]$resp.StatusCode -lt 500); $resp.Close()
    } catch [System.Net.WebException] { if ($null -ne $_.Exception.Response) { $ok = $true } } catch { }
    if (-not $ok) { Problem 'exporter' 'ERROR' ('windows_exporter does not answer on 127.0.0.1:' + $conf.exporter_port + ' => CAUSE: service cm-exporter hung / stopped, or the port is used by another program') }
}

# ---------------------------------------------------------------- data waiting on disk / RAM of our programs
try {
    $bd = Join-Path $Dir 'buffer'
    if (Test-Path -LiteralPath $bd) {
        $sum = 0; foreach ($f in @(Get-ChildItem -LiteralPath $bd -Recurse -File)) { $sum += $f.Length }
        $mb = [Math]::Round($sum / 1MB, 0)
        if ($mb -ge 50) { Problem 'buffer' 'WARN' ("$mb MB of data waiting on disk to be sent (limit 256 MB, oldest dropped after that) => CAUSE: central not reachable or too slow") }
    }
} catch { }
foreach ($p in @(@('fluent-bit', 200), @('windows_exporter', 200))) {
    foreach ($proc in @(Get-Process -Name $p[0] -ErrorAction SilentlyContinue)) {
        $mb = [Math]::Round($proc.WorkingSet64 / 1MB, 0)
        if ($mb -ge $p[1]) { Problem ('ram-' + $p[0]) 'WARN' ($p[0] + " uses $mb MB RAM (pid " + $proc.Id + ') => CAUSE: many log lines / events to process, or a leak - consider a longer interval in cm-agent-config.txt') }
    }
}

# ---------------------------------------------------------------- our scheduled tasks (COM, read-only)
try {
    $ts = New-Object -ComObject Schedule.Service
    $ts.Connect()
    foreach ($tn in @($conf.tasks)) {
        if (-not $tn) { continue }
        try {
            $t = $ts.GetFolder('\').GetTask($tn)
            $rc = [int64]$t.LastTaskResult
            # 0 = ok, 0x41301 = running, 0x41303 = not run yet
            if ($rc -ne 0 -and $rc -ne 0x41301 -and $rc -ne 0x41303) {
                Problem "task-$tn" 'WARN' ("task $tn last result 0x" + $rc.ToString('X') + ' at ' + ([datetime]$t.LastRunTime).ToString('yyyy-MM-dd HH:mm:ss') + ' => CAUSE: the script failed or was stopped after its time limit')
            }
        } catch { Problem "task-$tn" 'WARN' ("task $tn not found => CAUSE: removed - run install-cm-agent.bat again") }
    }
} catch { }

# ---------------------------------------------------------------- fixed problems / cleanup / save state
foreach ($k in @($state.problems.Keys)) {
    if (-not $seen.ContainsKey($k)) {
        if ($k -notlike 'svc-crash-*') { Write-Line 'INFO' ("OK again: $k (problem since " + $state.problems[$k].ToString('yyyy-MM-dd HH:mm:ss') + ' gone)') }
        $state.problems.Remove($k)
    }
}
try {
    foreach ($f in @(Get-ChildItem -LiteralPath $LogDir -Filter 'cm-agent-*.log' -File)) {
        if ($f.LastWriteTime -lt $now.AddDays(-$KeepDays)) { Remove-Item -LiteralPath $f.FullName -Force }
    }
} catch { }
$out = @{ fb_offset = $state.fb_offset; problems = @{} }
foreach ($k in $state.problems.Keys) { $out.problems[$k] = $state.problems[$k].ToString('o') }
try { [System.IO.File]::WriteAllText($StateF, ($out | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false))) } catch { }
exit 0
