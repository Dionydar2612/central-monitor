# =====================================================================
# check-cm-monitor.ps1 - READ-ONLY health check of Central Monitor agentless monitoring
# Run it through check-cm-monitor.bat. Changes nothing (only saves this report to logs\check-*.log next to it).
# Shows: endpoint + limits, listener, firewall, user + groups, allowed paths + permissions,
#        resource use of the WinRM session process (wsmprovhost) of cm-monitor,
#        recent logons of cm-monitor, why WinRM sessions ended (last 24 h: WinRM event log + wsmprovhost
#        crashes, with the likely cause), the last lines of the diagnostic log, disk used by our files.
# =====================================================================
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Continue'

$EpName   = 'CentralMonitor'
$UserName = 'cm-monitor'
$DataDir  = Join-Path $env:ProgramData 'CentralMonitor'
$ModDir   = Join-Path $env:ProgramFiles 'WindowsPowerShell\Modules\CentralMonitor'
$RuleName = 'CentralMonitor-WinRM-HTTPS'
$script:Bad = 0

# the whole report is also saved next to this file (keep the 10 newest)
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepDir = Join-Path $Here 'logs'
$RepFile = Join-Path $RepDir ('check-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
try {
    New-Item -ItemType Directory -Path $RepDir -Force | Out-Null
    Get-ChildItem -Path $RepDir -Filter 'check-*.log' | Sort-Object Name -Descending | Microsoft.PowerShell.Utility\Select-Object -Skip 9 | Remove-Item -Force -ErrorAction SilentlyContinue
    Start-Transcript -Path $RepFile -Force | Out-Null
} catch { $RepFile = '' }

function Get-Hint([string]$Text) {
    # same wording as CentralMonitor.psm1 (Get-CMHint) and the alerts on central
    $t = ([string]$Text).ToLowerInvariant()
    if ($t -match 'maxmemorypershellmb|803381a6|2150859174|memory quota|quota') { return 'CAUSE: the session used more memory than MaxMemoryPerShellMB, Windows closed the shell' }
    if ($t -match 'maxshellsperuser|concurrent shells|2150859046') { return 'CAUSE: too many open shells for this user (MaxShellsPerUser)' }
    if ($t -match 'wsmprovhost') { return 'CAUSE: the WinRM session process (wsmprovhost.exe) crashed' }
    if ($t -match 'access is denied|unauthorized|logon failure|unknown user name or bad password|password has expired|account is disabled|locked out') { return 'CAUSE: login or permission problem (wrong / expired password, account disabled)' }
    if ($t -match 'certificate|ssl|tls|schannel') { return 'CAUSE: certificate / TLS problem on the WinRM HTTPS listener' }
    if ($t -match 'idle|80338029|2150858793|timed out|timeout') { return 'CAUSE: timeout (machine busy, or no command within the idle timeout)' }
    return ''
}

function Show-Event($e, [string]$Src) {
    $msg = ([string]$e.Message -replace '\s*\r?\n\s*', ' | ')
    if ($msg.Length -gt 400) { $msg = $msg.Substring(0, 400) + ' ...' }
    Info ($e.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss') + "  $Src " + $e.Id + ' ' + $e.LevelDisplayName + ': ' + $msg)
    $h = Get-Hint ($Src + ' ' + $msg)
    if ($h) { Write-Host "         => $h" -ForegroundColor Yellow }
}

function Ok([string]$m)   { Write-Host "[ OK ] $m" -ForegroundColor Green }
function Info([string]$m) { Write-Host "       $m" }
function Bad([string]$m)  { Write-Host "[WARN] $m" -ForegroundColor Yellow; $script:Bad++ }
function Head([string]$m) { Write-Host ''; Write-Host "--- $m" -ForegroundColor Cyan }

Write-Host '=== Central Monitor - check (read-only) ===' -ForegroundColor Cyan
Info ("computer: $env:COMPUTERNAME   PowerShell: " + $PSVersionTable.PSVersion)

Head 'WinRM'
$w = Get-Service WinRM -ErrorAction SilentlyContinue
if ($null -ne $w -and $w.Status -eq 'Running') { Ok 'WinRM running' } else { Bad 'WinRM is not running' }
try {
    foreach ($l in @(Get-ChildItem WSMan:\localhost\Listener)) {
        $port = ''; $th = ''
        foreach ($i in @(Get-ChildItem ('WSMan:\localhost\Listener\' + $l.Name))) {
            if ($i.Name -eq 'Port') { $port = $i.Value }
            if ($i.Name -eq 'CertificateThumbprint') { $th = $i.Value }
        }
        Info ("listener: " + ($l.Keys -join ' ') + "  port $port  $th")
    }
    foreach ($n in @('AllowUnencrypted', 'Auth\Basic')) {
        $v = (Get-Item ("WSMan:\localhost\Service\" + $n)).Value
        if ($v -eq 'true') { Bad "Service\$n = true (not needed by Central Monitor)" } else { Ok "Service\$n = $v" }
    }
} catch { Bad "cannot read WinRM settings: $($_.Exception.Message)" }

Head 'ExecutionPolicy / module file'
foreach ($sc in @('MachinePolicy', 'UserPolicy', 'LocalMachine')) { Info ("ExecutionPolicy $sc = " + (Get-ExecutionPolicy -Scope $sc)) }
if ([string](Get-ExecutionPolicy -Scope MachinePolicy) -eq 'AllSigned') { Bad 'Group Policy forces AllSigned - the module must be code-signed' }
$psm = Join-Path $ModDir 'CentralMonitor.psm1'
if (Test-Path $psm) {
    $zone = Get-Item -LiteralPath $psm -Stream Zone.Identifier -ErrorAction SilentlyContinue
    if ($null -ne $zone) { Bad 'CentralMonitor.psm1 is marked as downloaded from the internet (blocked) - run setup-cm-monitor.bat again' }
    else { Ok 'module file not blocked' }
    $sig = Get-AuthenticodeSignature -FilePath $psm
    if ($sig.Status -eq 'Valid') { Ok ("module signature valid (" + $sig.SignerCertificate.Subject + ")") }
    else { Bad ("module signature: " + $sig.Status + " - run setup-cm-monitor.bat again") }
    $dlls = @(Get-ChildItem -LiteralPath $ModDir -Filter 'CentralMonitor.Native.*.dll' -File -ErrorAction SilentlyContinue)
    if ($dlls.Count -gt 0) { Ok ('native helper: ' + (($dlls | ForEach-Object { $_.Name }) -join ', ') + ' (process list / exe path / service PIDs)') }
    else { Info 'native helper DLL not found (module 1.1.4+ compiles it in setup) - Programs tab shows less detail' }
}

Head 'JEA endpoint'
$ep = Get-PSSessionConfiguration -Name $EpName -ErrorAction SilentlyContinue
if ($null -eq $ep) { Bad 'endpoint CentralMonitor not registered' }
else {
    Ok "endpoint registered (session type $($ep.SessionType), language $($ep.LanguageMode))"
    Info ("permission: " + $ep.Permission)
    foreach ($q in @('MaxMemoryPerShellMB', 'MaxShellsPerUser', 'MaxShells', 'MaxConcurrentUsers', 'IdleTimeoutms')) {
        try { Info ("$q = " + (Get-Item ("WSMan:\localhost\Plugin\$EpName\Quotas\$q")).Value) } catch { }
    }
}
if (Test-Path (Join-Path $ModDir 'RoleCapabilities\CentralMonitor.psrc')) { Ok "module + role capability present" } else { Bad "module missing: $ModDir" }

Head 'Firewall'
$r = Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue
if ($null -eq $r) { Bad 'firewall rule not found (or firewall off)' }
else {
    $a = $r | Get-NetFirewallAddressFilter; $p = $r | Get-NetFirewallPortFilter
    Ok ("rule enabled=" + $r.Enabled + "  TCP " + $p.LocalPort + "  from " + ($a.RemoteAddress -join ','))
}

Head 'User'
# Account= in setup: an existing account is used instead of cm-monitor (manifest.json existing_account / existing_sid)
$extName = $null
try {
    $mj = Get-Content -LiteralPath (Join-Path $DataDir 'manifest.json') -Raw | ConvertFrom-Json
    if ($mj.created.PSObject.Properties['existing_sid']) {
        $extName = [string]$mj.created.existing_account
        $u = [pscustomobject]@{ SID = (New-Object System.Security.Principal.SecurityIdentifier([string]$mj.created.existing_sid)); Enabled = '?'; LastLogon = '?' }
        $UserName = $extName.Split('\')[-1]
    }
} catch { }
if (-not $extName) { $u = Get-LocalUser -Name $UserName -ErrorAction SilentlyContinue }
if ($null -eq $u) { Bad 'user cm-monitor not found' }
else {
    if ($extName) { Ok "existing account $extName (not created by setup, password not managed by setup)" }
    else { Ok ("user enabled=" + $u.Enabled + "  last logon " + $u.LastLogon) }
    foreach ($g in @(Get-LocalGroup)) {
        $mem = @(Get-LocalGroupMember -Group $g -ErrorAction SilentlyContinue | Where-Object { $_.SID.Value -eq $u.SID.Value })
        if ($mem.Count -gt 0) {
            if ($g.SID.Value -eq 'S-1-5-32-544') {
                if ($extName) { Info "$extName is an administrator - central stores its password: keep central secure (a non-admin account is safer)" }
                else { Bad "cm-monitor is in Administrators - remove it!" }
            } else { Info ("member of " + $g.Name) }
        }
    }
}

Head 'Service Control Manager'
if ($null -ne $u) {
    $scm = @(& sc.exe sdshow scmanager | Where-Object { $_ -match '^D:' })[0]
    if ($scm -and $scm.Contains($u.SID.Value)) { Ok 'cm-monitor may list services (read-only)' }
    else { Bad 'cm-monitor cannot list services over WinRM - run setup-cm-monitor.bat again' }
}

Head 'Allowed log paths'
$allow = Join-Path $DataDir 'allowed-paths.txt'
if (Test-Path $allow) {
    $rules = @(Get-Content $allow | Where-Object { $_.Trim() -ne '' -and -not $_.Trim().StartsWith('#') })
    if ($rules.Count -eq 0) { Info '(none - Event Log only)' }
    foreach ($x in $rules) {
        $d = $x; if (-not $x.EndsWith('\')) { $d = [System.IO.Path]::GetDirectoryName($x) }
        if (-not [System.IO.Directory]::Exists($d)) { Bad "$x  (folder not found)"; continue }
        $has = $false
        if ($null -ne $u) { $has = @((Get-Acl $d).Access | Where-Object { $_.IdentityReference.Value -like "*\$UserName" }).Count -gt 0 }
        Info ("$x   permission for cm-monitor: " + $(if ($has) { 'yes' } else { 'inherited / none' }))
    }
} else { Bad 'allowed-paths.txt not found' }

Head 'Session process (wsmprovhost of cm-monitor)'
$found = 0
foreach ($p in @(Get-Process -Name wsmprovhost -IncludeUserName -ErrorAction SilentlyContinue)) {
    if ($p.UserName -notlike "*\$UserName") { continue }
    $found++
    $age = (Get-Date) - $p.StartTime
    $cpuPct = 0
    if ($age.TotalSeconds -gt 0) { $cpuPct = [Math]::Round($p.TotalProcessorTime.TotalSeconds / $age.TotalSeconds * 100, 3) }
    $msg = ("pid {0}  RAM {1} MB (peak {2} MB)  CPU time {3} s over {4:N1} h = {5}% of one core  priority {6}" -f $p.Id, [Math]::Round($p.WorkingSet64 / 1MB, 1), [Math]::Round($p.PeakWorkingSet64 / 1MB, 1), [Math]::Round($p.TotalProcessorTime.TotalSeconds, 1), $age.TotalHours, $cpuPct, $p.PriorityClass)
    if ($p.PeakWorkingSet64 -gt 150MB) { Bad $msg } else { Ok $msg }
}
if ($found -eq 0) { Info 'no session open right now (central not connected, or idle-closed)' }

Head 'Open WinRM sessions (shells) of cm-monitor'
try {
    $sh = @(Get-WSManInstance -ResourceURI shell -Enumerate -ErrorAction Stop | Where-Object { [string]$_.Owner -like "*$UserName" })
    $lim = 5
    try { $lim = [int](Get-Item ("WSMan:\localhost\Plugin\$EpName\Quotas\MaxShellsPerUser")).Value } catch { }
    if ($sh.Count -ge $lim) { Bad "open: $($sh.Count) of $lim allowed - quota full (old sessions expire by themselves, or run setup-cm-monitor.bat again)" }
    else { Ok "open: $($sh.Count) of $lim allowed" }
    foreach ($x in $sh) { Info ("  shell " + $x.ShellId + "  running " + $x.ShellRunTime + "  idle " + $x.ShellInactivity) }
} catch { Info "cannot list WinRM shells: $($_.Exception.Message)" }

Head 'Recent logons of cm-monitor (Security log, last 24 h)'
try {
    $xp = "*[System[(EventID=4624 or EventID=4625) and TimeCreated[timediff(@SystemTime) <= 86400000]] and EventData[Data[@Name='TargetUserName']='$UserName']]"
    $ev = @(Get-WinEvent -LogName Security -FilterXPath $xp -MaxEvents 200 -ErrorAction Stop)
    $okN = @($ev | Where-Object { $_.Id -eq 4624 }).Count
    $badN = @($ev | Where-Object { $_.Id -eq 4625 }).Count
    Info ("successful: $okN   failed: $badN   (max 200 read)")
    if ($ev.Count -gt 0) { Info ("latest: " + $ev[0].TimeCreated) }
    if ($badN -gt 0) { Bad 'failed logons found - wrong password in central, or someone is guessing' }
} catch {
    if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') { Info 'no logons in the last 24 h' } else { Info "cannot read Security log: $($_.Exception.Message)" }
}

Head 'Why WinRM sessions ended (last 24 h)'
$evN = 0
try {
    $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-WinRM/Operational'; Level = @(1, 2, 3); StartTime = (Get-Date).AddHours(-24) } -MaxEvents 40 -ErrorAction Stop)
    [array]::Reverse($ev)
    foreach ($e in $ev) { Show-Event $e 'WinRM'; $evN++ }
} catch { if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { Info "cannot read the WinRM event log: $($_.Exception.Message)" } }
try {
    $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = @('Application Error', 'Windows Error Reporting'); StartTime = (Get-Date).AddHours(-24) } -MaxEvents 100 -ErrorAction Stop |
            Where-Object { [string]$_.Message -match 'wsmprovhost' })
    [array]::Reverse($ev)
    foreach ($e in $ev) { Show-Event $e 'wsmprovhost'; $evN++ }
    if ($ev.Count -gt 0) { Bad "wsmprovhost.exe crashed $($ev.Count) time(s)" }
} catch { }
if ($evN -eq 0) { Ok 'no WinRM warnings / errors and no wsmprovhost crash' }

Head 'Diagnostic log of the session (written by the module while central reads this machine)'
$ld = ''
try { $ld = ([System.IO.File]::ReadAllText((Join-Path $DataDir 'log-dir.txt'))).Trim() } catch { }
if (-not $ld) { Info 'not set up (module 1.1.6+ / run setup-cm-monitor.bat again)' }
elseif (-not [System.IO.Directory]::Exists($ld)) { Bad "folder not found: $ld (moved or deleted? run setup-cm-monitor.bat again)" }
else {
    Ok "folder: $ld"
    $lf = @(Get-ChildItem -LiteralPath $ld -Filter 'cm-monitor-*.log' -File -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
    if ($lf.Count -eq 0) { Info '(no log yet - nothing went wrong, or central has not connected since setup)' }
    else {
        Info ("newest: " + $lf[0].Name + "  (" + $lf.Count + " file(s)) - last 20 lines:")
        foreach ($l in @(Get-Content -LiteralPath $lf[0].FullName -Tail 20 -ErrorAction SilentlyContinue)) { Info ("  " + $l) }
        $errN = @(Select-String -LiteralPath $lf[0].FullName -Pattern ' (ERROR|EVENT) ' -ErrorAction SilentlyContinue).Count
        if ($errN -gt 0) { Bad "$errN ERROR / EVENT line(s) today - see the lines above" }
    }
}

Head 'Disk used by Central Monitor on this machine'
$sum = 0
foreach ($d in @($DataDir, $ModDir)) {
    if (Test-Path $d) { $sum += (Get-ChildItem $d -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum }
}
Ok ("{0:N1} KB (module + settings; no data is stored here)" -f ($sum / 1KB))

Write-Host ''
if ($RepFile) { Write-Host "report saved: $RepFile" }
$rc = 0
if ($script:Bad -gt 0) { Write-Host "RESULT: $($script:Bad) WARNING(S)" -ForegroundColor Yellow; $rc = 2 }
else { Write-Host 'RESULT: OK' -ForegroundColor Green }
if ($RepFile) { try { Stop-Transcript | Out-Null } catch { } }
exit $rc
