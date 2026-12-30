# Uses the finished setup on a throwaway runner: install, options, silent, upgrade, the call of the updater, cancel, faults,
# running app, remove. Every part starts without OpenFini and leaves none.
# powershell -File setup/install-test.ps1 -Setup <setup.exe> -Old <setup.exe of an earlier version> -Version 1.4.0 -Out <folder>
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Old, [Parameter(Mandatory)][string]$Version, [Parameter(Mandatory)][string]$Out)
if (-not $env:CI) { throw 'This test installs software: it runs only on a CI runner.' }
. (Join-Path $PSScriptRoot 'test-common.ps1')
New-Item -ItemType Directory -Force $Out | Out-Null
$Setup = (Resolve-Path $Setup).Path; $Old = (Resolve-Path $Old).Path

$root = Join-Path $env:LOCALAPPDATA 'OpenFini'
$app = Join-Path $root 'openfini.exe'
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenFini'
$memory = 'HKCU:\Software\OpenFini contributors\OpenFini'
$data = Join-Path $env:APPDATA 'io.github.philppplik.openfini'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'OpenFini.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'OpenFini.lnk'
function Get-Entry { Get-ItemProperty $entry -ErrorAction SilentlyContinue }
function Get-UserPath { [Environment]::GetEnvironmentVariable('Path', 'User') }
# folders with an unpacked installer; while a window is open its guard has an empty one
function Get-Temp { @(Get-ChildItem $env:TEMP -Directory -Filter 'openfini-setup-*' -ErrorAction SilentlyContinue | Where-Object { Test-Path "$($_.FullName)\*.exe" }).Count }
# The ordinary pages of NSIS: a window of the unpacked installer or of uninstall.exe
function Wait-Plain([string]$Process) { Wait-Until { Get-Process $Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } } 40 }
function Get-Log { try { [IO.File]::ReadAllText((Join-Path $env:TEMP 'OpenFini-setup.log')) -replace '\s+', ' ' } catch { 'no log' } }
function Test-Clean([string]$Folder = $root) {
  $left = @()
  if (Test-Path (Join-Path $Folder '*')) { $left += "files: $((Get-ChildItem $Folder -Recurse -Name) -join ' ')" }
  if (Test-Path $entry) { $left += 'entry' }
  foreach ($k in 'Software\Classes\OpenFini.File', 'Software\OpenFini', 'Software\Classes\Directory\shell\OpenFini') { if (Test-Path "HKCU:\$k") { $left += $k } }
  foreach ($f in $menu, $desktop) { if (Test-Path $f) { $left += $f } }
  if ((Get-UserPath) -match 'OpenFini') { $left += 'PATH' }
  if (Get-Temp) { $left += 'temporary files' }
  $left -join ', '
}
function Remove-All {
  # a setup whose window has just closed still tidies up: killing it then would leave its folder
  $null = Wait-Until { -not (Get-Process 'openfini-setup*', 'OpenFini_*' -ErrorAction SilentlyContinue) } 5
  Get-Process openfini, 'openfini-setup*', 'OpenFini_*' -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 500
  $e = Get-Entry
  if ($e) {
    $dir = $e.InstallLocation.Trim('"')
    if (Test-Path "$dir\uninstall.exe") { Start-Process "$dir\uninstall.exe" -ArgumentList "/S _?=$dir" -Wait }
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
  }
  foreach ($k in $entry, $memory) { Remove-Item $k -Recurse -Force -ErrorAction SilentlyContinue }
}
# Waits for a title and takes the values of the progress on the way
function Follow([string]$Title, [string]$Picture, [double]$Seconds = 180) {
  $script:values = @(); $script:said = @()
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $taken = $false
  while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
    $parts = Get-Parts
    foreach ($e in $parts) {
      try {
        if ($e.Current.Name -eq $Title) { return $true }
        switch (Get-Kind $e) {
          'ProgressBar' { $script:values += [int]$e.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value }
          'Text' { if ($script:said -notcontains $e.Current.Name) { $script:said += $e.Current.Name } }
        }
      } catch {}
    }
    if ($Picture -and -not $taken -and $script:values.Count -and $script:values[-1] -gt 35) { [void](Save-Picture $Picture); $taken = $true }
    Start-Sleep -Milliseconds 30
  }
  $false
}
function Close-Window($P, [string]$With = 'Close') { Press $With; $null = $P.WaitForExit(10000); $P.ExitCode }
function Part([string]$Name, [scriptblock]$Do) {
  Write-Output "--- $Name"
  try { Remove-All; & $Do } catch {
    [void](Save-Picture "fault-$($Name -replace '\W+', '-')")
    Test-That $Name $false "$_ (line $($_.InvocationInfo.ScriptLineNumber))"
  }
}
$german = (Get-UICulture).TwoLetterISOLanguageName -eq 'de'
if ($german) { throw 'the test reads the English window' }

Part 'New installation' {
  $p = Open-Setup $Setup
  Test-That 'The window opens' ((Wait-Until { (Get-Words) -match 'Install OpenFini' } 10)) "$script:opened ms: $(Get-Words)"
  [void](Save-Picture 'install-1-welcome')
  Press 'Install'
  $done = Follow 'OpenFini is ready' 'install-2-working'
  $up = $true; for ($i = 1; $i -lt $script:values.Count; $i++) { if ($script:values[$i] -lt $script:values[$i - 1]) { $up = $false } }
  Test-That 'Install' $done "$($script:said -join '; ')"
  Test-That 'The progress only goes up' ($up -and $script:values.Count -gt 3) ($script:values -join ' ')
  Start-Sleep -Milliseconds 300
  [void](Save-Picture 'install-3-ready')
  $e = Get-Entry
  Test-That 'Windows lists the version' ($e.DisplayVersion -eq $Version) "$($e.DisplayVersion); $($e.UninstallString)"
  $have = @{ app = (Test-Path $app); menu = (Test-Path $menu); desktop = -not (Test-Path $desktop); type = [bool](Get-Item 'HKCU:\Software\Classes\.ofini' -ErrorAction SilentlyContinue).GetValue(''); folder = (Test-Path 'HKCU:\Software\Classes\Directory\shell\OpenFini'); openwith = (Test-Path 'HKCU:\Software\Classes\OpenFini.File'); path = ((Get-UserPath) -match 'OpenFini') }
  Test-That 'The defaults are there' (-not ($have.Values -contains $false)) (($have.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' ')
  $code = Close-Window $p
  Test-That 'Close ends with 0 and leaves no temporary files' ($code -eq 0 -and (Get-Temp) -eq 0) "exit code $code, $(Get-Temp) folders"

  $p = Open-Setup $Setup
  Test-That 'The same version says so' (Wait-Until { (Get-Words) -match 'Install OpenFini again' } 10) (Get-Words)
  $null = Close-Window $p 'Close window'
}

Part 'Everything switched off, folder with a space and an umlaut' {
  $dir = Join-Path $env:USERPROFILE "Eigene Büro Apps\OpenFini"
  $p = Open-Setup $Setup "/D=$dir"
  Press 'Options'
  $null = Wait-Until { Get-Part 'Start menu' } 5
  Get-Parts | Where-Object { (Get-Kind $_) -eq 'CheckBox' } | ForEach-Object { $_.Current.Name } | ForEach-Object {
    if ("$((Get-Part $_).GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState)" -eq 'On') { Flip $_; Start-Sleep -Milliseconds 150 }
  }
  [void](Save-Picture 'options-off')
  Press 'Install'
  $done = Follow 'OpenFini is ready'
  $on = @()
  if (Test-Path $menu) { $on += 'start menu' }; if (Test-Path $desktop) { $on += 'desktop' }
  if (Test-Path 'HKCU:\Software\Classes\OpenFini.File') { $on += 'open with' }; if (Test-Path 'HKCU:\Software\Classes\Directory\shell\OpenFini') { $on += 'folder menu' }
  # the type opens with nothing when its default value is empty; removing an earlier installation leaves the empty value
  $type = Get-Item 'HKCU:\Software\Classes\.ofini' -ErrorAction SilentlyContinue
  if (($type -and $type.GetValue('')) -or (Test-Path 'HKCU:\Software\Classes\OpenFini.Document\shell')) { $on += ".ofini ($(if ($type) { $type.GetValue('') }))" }
  if ((Get-UserPath) -match 'OpenFini') { $on += 'PATH' }
  Test-That 'Nothing that was switched off is there' ($done -and (Test-Path "$dir\openfini.exe") -and -not $on.Count) "$dir; on: $($on -join ', ')"
  $null = Close-Window $p
  Start-Process $Setup -ArgumentList '/S' -Wait
  Test-That 'An update keeps the choices and the folder' ((Test-Path "$dir\openfini.exe") -and -not (Test-Path $menu) -and -not ((Get-UserPath) -match 'OpenFini')) ''
}

Part 'Silent' {
  $p = Start-Process $Setup -ArgumentList '/S' -PassThru
  $null = $p.Handle
  $seen = 0
  while (-not $p.HasExited) { $seen = [Math]::Max($seen, [Win]::Count($class)); Start-Sleep -Milliseconds 20 }
  Test-That 'Silent: no window, exit code 0, installed' ($seen -eq 0 -and $p.ExitCode -eq 0 -and (Get-Entry).DisplayVersion -eq $Version) "windows $seen, exit code $($p.ExitCode)"
  $quiet = (Get-Entry).QuietUninstallString
  $null = cmd /c "`"$quiet`""
  Test-That 'Silent removal' (Wait-Until { -not (Test-Clean) } 60) "$quiet; left: $(Test-Clean)"
}

Part 'Upgrade' {
  Start-Process $Old -ArgumentList '/S' -Wait
  $was = (Get-Entry).DisplayVersion
  New-Item -ItemType Directory -Force $data | Out-Null
  Set-Content (Join-Path $data 'keep.txt') 'mine'
  $p = Open-Setup $Setup
  $null = Wait-Until { (Get-Words) -match 'Update OpenFini' } 10
  Test-That 'The window offers the update' ((Get-Words) -match [regex]::Escape($was)) (Get-Words)
  [void](Save-Picture 'upgrade')
  Press 'Update'
  $done = Follow 'OpenFini is ready' 'upgrade-working'
  Test-That "Upgrade from $was" ($done -and (Get-Entry).DisplayVersion -eq $Version -and (Test-Path $menu) -and (Test-Path (Join-Path $data 'keep.txt'))) "$((Get-Entry).DisplayVersion); $($script:said -join '; ')"
  $null = Close-Window $p
}

Part 'The updater of the app' {
  Start-Process $Old -ArgumentList '/S' -Wait
  Start-Process $app; $null = Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 20
  # exactly the arguments of the updater plugin (docs/updates.md)
  $p = Start-Process $Setup -ArgumentList '/P /R /UPDATE /ARGS' -PassThru
  $null = $p.Handle
  $most = 0; $asked = $false; $clock = [Diagnostics.Stopwatch]::StartNew(); $pictured = $false
  while (-not $p.HasExited -and $clock.Elapsed.TotalSeconds -lt 180) {
    $n = [Win]::Count($class); $most = [Math]::Max($most, $n)
    if ($n -and -not $pictured) { $script:window = [Win]::Find($class); Start-Sleep -Milliseconds 700; if ((Get-Words) -match 'Try again|Install$') { $asked = $true }; [void](Save-Picture 'updater'); $pictured = $true }
    Start-Sleep -Milliseconds 20
  }
  Test-That 'Updater: one window, no question, ends by itself with 0' ($p.HasExited -and $p.ExitCode -eq 0 -and $most -eq 1 -and -not $asked) "windows $most, exit code $($p.ExitCode), $([int]$clock.Elapsed.TotalSeconds) s"
  $again = Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 20
  Test-That 'Updater: the new version is there and the app is open again' ($again -and (Get-Entry).DisplayVersion -eq $Version) "$((Get-Entry).DisplayVersion)"
}

Part 'Cancel' {
  $p = Open-Setup $Setup
  $null = Wait-Until { Get-Part 'Install' } 10
  Send-Press 10; Send-Press 11
  $said = Wait-Until { (Get-Words) -match 'Canceled' } 30
  Test-That 'Cancel at once: nothing is left' ($said -and -not (Test-Clean)) "$(Get-Words); left: $(Test-Clean)"
  [void](Save-Picture 'canceled')
  for ($i = 1; $i -le 5; $i++) {
    Press 'Try again'
    $null = [Win]::WaitForFile($app, 60000)
    Send-Press 11
    $null = Wait-Until { (Get-Words) -match 'Canceled|OpenFini is ready' } 60
    if ((Get-Words) -match 'Canceled') { break }
    # it was faster: take it away and try once more
    $null = Close-Window $p; Remove-All; $p = Open-Setup $Setup; $null = Wait-Until { Get-Part 'Install' } 10
    Send-Press 10; Send-Press 11; $null = Wait-Until { Get-Part 'Try again' } 30
  }
  $words = Get-Words
  Test-That 'Cancel while copying: taken back, and it says so' ($words -match 'deleted again' -and -not (Test-Clean)) "try $i; $words; left: $(Test-Clean)"
  $code = Close-Window $p
  Test-That 'A canceled setup ends with 1' ($code -eq 1) "exit code $code"
}

Part 'A folder that may not be written' {
  $dir = Join-Path $env:TEMP 'of-locked'
  New-Item -ItemType Directory -Force $dir | Out-Null
  $null = icacls $dir /deny "$($env:USERNAME):(W,AD,WD)"
  $p = Open-Setup $Setup "/D=$dir\OpenFini"
  $null = Wait-Until { Get-Part 'Install' } 10
  Press 'Install'
  $said = Wait-Until { (Get-Words) -match 'cannot be used' } 20
  Test-That 'It says so before it starts and offers another folder' ($said -and (Get-Words) -match 'Nothing was changed' -and (Get-Part 'Choose another folder')) (Get-Words)
  [void](Save-Picture 'fault-folder')
  $code = Close-Window $p
  Test-That 'A failed setup ends with 2' ($code -eq 2) "exit code $code"
  $null = icacls $dir /remove:d $env:USERNAME
  Remove-Item $dir -Recurse -Force
}

Part 'No space' {
  $vhd = Join-Path $env:TEMP 'of-small.vhd'
  Set-Content "$vhd.txt" "create vdisk file=`"$vhd`" maximum=30 type=fixed`nselect vdisk file=`"$vhd`"`nattach vdisk`ncreate partition primary`nformat fs=ntfs quick`nassign letter=V"
  $null = diskpart /s "$vhd.txt"
  if (-not (Wait-Until { Test-Path V:\ } 20)) { throw 'the runner made no small drive' }
  $free = [int]((Get-PSDrive V).Free / 1MB)
  if ($free -gt 12) { $f = [IO.File]::Create('V:\full'); $f.SetLength(($free - 8) * 1MB); $f.Close() }
  $p = Open-Setup $Setup '/D=V:\OpenFini'
  $null = Wait-Until { Get-Part 'Install' } 10
  Press 'Install'
  $said = Wait-Until { (Get-Words) -match 'Not enough space on drive V:' } 20
  Test-That 'Not enough space: says how much' ($said -and -not (Test-Path V:\OpenFini)) (Get-Words)
  [void](Save-Picture 'fault-space')
  $null = Close-Window $p
  Set-Content "$vhd.txt" "select vdisk file=`"$vhd`"`ndetach vdisk"
  $null = diskpart /s "$vhd.txt"
}

Part 'A file in use' {
  Start-Process $Old -ArgumentList '/S' -Wait
  $hold = [IO.File]::Open((Join-Path $root 'ofini.exe'), 'Open', 'Read', 'Read')
  $p = Open-Setup $Setup
  $null = Wait-Until { Get-Part 'Update' } 10
  Press 'Update'
  $said = Follow 'A file is in use'
  Test-That 'A file in use: says what is new and what stays' ($said -and (Get-Words) -match 'Some files are new already') (Get-Words)
  [void](Save-Picture 'fault-file')
  $hold.Close()
  Press 'Try again'
  Test-That 'Try again finishes it' ((Follow 'OpenFini is ready') -and (Get-Entry).DisplayVersion -eq $Version) (Get-Words)
  $code = Close-Window $p
  Test-That 'Then it ends with 0' ($code -eq 0) "exit code $code"
}

Part 'The app is open' {
  Start-Process $Setup -ArgumentList '/S' -Wait
  Start-Process $app; $null = Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 20
  Start-Sleep -Seconds 3
  $p = Open-Setup $Setup
  $said = Wait-Until { (Get-Words) -match 'OpenFini is open' } 10
  Test-That 'It says that the app is open' $said (Get-Words)
  [void](Save-Picture 'app-open')
  Press 'Install'
  $done = Follow 'OpenFini is ready'
  Test-That 'It closes the app and installs' ($done -and -not (Get-Process openfini -ErrorAction SilentlyContinue)) (Get-Words)
  Press 'Open OpenFini'
  Test-That 'Open OpenFini starts it' ((Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 30) -and $p.WaitForExit(10000)) "exit code $($p.ExitCode)"
}

Part 'Remove through the window' {
  Start-Process $Setup -ArgumentList '/S' -Wait
  New-Item -ItemType Directory -Force $data | Out-Null
  Set-Content (Join-Path $data 'keep.txt') 'mine'
  $null = (Get-Entry).UninstallString -match '^"(.+)" (.+)$'
  $exe = $Matches[1]; $with = $Matches[2]
  $null = Open-Setup $exe $with
  $null = Wait-Until { (Get-Words) -match 'Remove OpenFini\?' } 20
  [void](Save-Picture 'remove-1')
  Send-Key 13
  $gone = Wait-Until { [Win]::Count($class) -eq 0 } 10
  Test-That 'Enter keeps the app' ($gone -and (Test-Path $app) -and (Test-Path $entry)) ''
  $null = Open-Setup $exe $with
  $null = Wait-Until { Get-Part 'Remove' } 20
  Press 'Remove'
  $done = Follow 'OpenFini is removed'
  $down = $true; for ($i = 1; $i -lt $script:values.Count; $i++) { if ($script:values[$i] -gt $script:values[$i - 1]) { $down = $false } }
  [void](Save-Picture 'remove-2')
  Test-That 'Remove: nothing is left, the line goes back' ($done -and $down -and -not (Test-Clean)) "left: $(Test-Clean); $($script:values -join ' '); $($script:said -join '; ')"
  Test-That 'Settings and drafts stay' (Test-Path (Join-Path $data 'keep.txt')) $data
  Press 'Close'
  $null = Wait-Until { [Win]::Count($class) -eq 0 } 10
}

Part 'An incomplete download' {
  $short = Join-Path $env:TEMP 'short-setup.exe'
  $bytes = [IO.File]::ReadAllBytes($Setup)
  [IO.File]::WriteAllBytes($short, $bytes[0..($bytes.Length - 300000)])
  $p = Open-Setup $short
  $null = Wait-Until { Get-Part 'Install' } 10
  Press 'Install'
  Test-That 'An incomplete download is not run' ((Wait-Until { (Get-Words) -match 'damaged' } 20) -and -not (Test-Clean)) "$(Get-Words); left: $(Test-Clean)"
  $null = Close-Window $p
  $s = Start-Process $short -ArgumentList '/S' -Wait -PassThru
  Test-That 'Silent: it ends with 2' ($s.ExitCode -eq 2 -and -not (Test-Path $app)) "exit code $($s.ExitCode)"
  Remove-Item $short
}

Part 'The window breaks down' {
  $env:OPENFINI_SETUP_FAULT = 'open'
  $p = Start-Process $Setup -PassThru; $null = $p.Handle
  Test-That 'The window cannot open: the ordinary pages come' (Wait-Plain 'OpenFini-setup') (Get-Log)
  Get-Process 'OpenFini-setup' -ErrorAction SilentlyContinue | Stop-Process -Force
  $null = $p.WaitForExit(20000)

  Start-Process $Old -ArgumentList '/S' -Wait
  $p = Start-Process $Setup -ArgumentList '/P /R /UPDATE /ARGS' -PassThru; $null = $p.Handle
  $null = $p.WaitForExit(180000)
  Test-That 'The same for the updater: it still updates and opens the app' ($p.ExitCode -eq 0 -and (Get-Entry).DisplayVersion -eq $Version -and (Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 20)) "exit code $($p.ExitCode); $(Get-Log)"

  Remove-All
  $env:OPENFINI_SETUP_FAULT = 'start'
  $p = Open-Setup $Setup
  $null = Wait-Until { Get-Part 'Install' } 10
  Send-Press 10
  Test-That 'It breaks down before the first file: the ordinary pages come' ((Wait-Plain 'OpenFini-setup') -and -not (Test-Path $app)) (Get-Log)
  Get-Process 'OpenFini-setup' -ErrorAction SilentlyContinue | Stop-Process -Force
  $null = $p.WaitForExit(20000)

  Remove-All
  $env:OPENFINI_SETUP_FAULT = 'copy'
  $p = Open-Setup $Setup
  $null = Wait-Until { Get-Part 'Install' } 10
  Send-Press 10
  $ended = $p.WaitForExit(120000)
  Test-That 'It breaks down while copying: the installation is finished' ($ended -and $p.ExitCode -eq 0 -and (Get-Entry).DisplayVersion -eq $Version -and (Test-Path $menu) -and (Get-Temp) -eq 0) "exit code $($p.ExitCode); $(Get-Log)"

  $env:OPENFINI_SETUP_FAULT = 'open'
  $null = (Get-Entry).UninstallString -match '^"(.+)" (.+)$'
  Start-Process $Matches[1] -ArgumentList $Matches[2]
  # the uninstaller of NSIS runs a copy of itself with another name (Un.exe, Un_A.exe)
  $come = Wait-Until { Get-Process | Where-Object { $_.MainWindowTitle -match 'OpenFini' -and $_.Name -match '^Un|^uninstall' } } 40
  Test-That 'Removing without the window: the ordinary pages come' $come "$((Get-Process | Where-Object { $_.MainWindowTitle -or $_.Name -match '^Un' } | ForEach-Object { "$($_.Name)=$($_.MainWindowTitle)" }) -join ', '); $(Get-Log)"
  Get-Process | Where-Object { $_.Name -match '^Un([._]|$)|^uninstall$' } | Stop-Process -Force
  Remove-Item Env:OPENFINI_SETUP_FAULT
}

Part 'Foreign files beside the setup' {
  $place = New-Planted $Setup
  $there = Get-Location
  Set-Location $place.folder # as after a double click in the download folder
  try {
    $p = Open-Setup $place.exe
    $null = Wait-Until { Get-Part 'Install' } 10
    Press 'MIT license'
    $shown = Wait-Until { Get-Process notepad -ErrorAction SilentlyContinue } 20
    Test-That 'The license opens in the editor of Windows' ($shown -and -not (Get-Planted $place $p)) "started: $((Get-Process notepad -ErrorAction SilentlyContinue).Path); foreign: $(Get-Planted $place $p)"
    Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force
    Press 'Install'
    $done = Follow 'OpenFini is ready'
    Test-That 'Installing loads no library from beside the setup' ($done -and -not (Get-Planted $place $p)) "$($place.names.Count) planted: $($place.names -join ' '); loaded: $(Get-Planted $place $p)"
    Press 'Open OpenFini'
    $runs = Wait-Until { Get-Process openfini -ErrorAction SilentlyContinue } 30
    Test-That 'The app opens through the Explorer of Windows' ($runs -and -not (Get-Planted $place $p)) "foreign: $(Get-Planted $place $p)"
    $null = $p.WaitForExit(10000)
    Remove-All
    $s = Start-Process $place.exe -ArgumentList '/S' -Wait -PassThru
    Test-That 'Silent: no library from beside the setup either' ($s.ExitCode -eq 0 -and (Test-Path $app) -and -not (Get-Planted $place $s)) "exit code $($s.ExitCode); loaded: $(Get-Planted $place $s)"
  } finally { Set-Location $there }
}

Part 'What Windows sees' {
  Start-Process $Setup -ArgumentList '/S' -Wait
  $own = Join-Path $root 'openfini-setup.exe'
  foreach ($f in $Setup, $own) {
    $v = (Get-Item $f).VersionInfo
    Test-That "Publisher and version: $(Split-Path $f -Leaf)" ($v.CompanyName -eq 'OpenFini contributors' -and $v.ProductVersion -eq $Version -and $v.ProductName -eq 'OpenFini') "$($v.CompanyName), $($v.FileDescription) $($v.ProductVersion)"
    $scan = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'
    $said = if (Test-Path $scan) { (& $scan -Scan -ScanType 3 -File $f -DisableRemediation 2>&1 | Out-String) -replace '\s+', ' ' } else { 'Defender is not on this runner' }
    # 2 with "Threat" is a finding; anything else that is not 0 means that the runner cannot scan
    Test-That "Defender: $(Split-Path $f -Leaf)" ($said -notmatch 'Threat\s+information|found [1-9]\d* threat') "exit code ${LASTEXITCODE}: $said"
  }
}

Part 'No animations in Windows' {
  [void][Win]::SystemParametersInfo(0x1043, 0, [IntPtr]::Zero, 0)
  $p = Open-Setup $Setup
  $null = Wait-Until { Get-Part 'Install' } 10
  Press 'Install'
  Test-That 'Reduced motion: installs' (Follow 'OpenFini is ready') ($script:values -join ' ')
  $null = Close-Window $p
  [void][Win]::SystemParametersInfo(0x1043, 0, [IntPtr]1, 0)
}

Remove-All
$folders = @(Get-ChildItem $env:TEMP -Directory -Filter 'openfini-setup-*')
Test-That 'No temporary folder is left' ($folders.Count -eq 0) (($folders | ForEach-Object { "$($_.CreationTime.ToString('HH:mm:ss')): $((Get-ChildItem $_.FullName -Name) -join ' ')" }) -join '; ')
Test-That 'The runner is clean for the next test' (-not (Test-Clean)) (Test-Clean)
$table = @("### Setup ${Version}: $(if ($script:failed) { "$script:failed failed" } else { 'passed' })", '', '| Check | Result | Details |', '| --- | --- | --- |') + $script:rows
$table -join "`n" | Out-File (Join-Path $Out 'setup.md') -Encoding utf8
if ($env:GITHUB_STEP_SUMMARY) { $table -join "`n" | Out-File $env:GITHUB_STEP_SUMMARY -Append -Encoding utf8 }
exit $script:failed
