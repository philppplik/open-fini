# Opens every page of the setup on a throwaway runner, looks at it and uses it as a screen reader and the keyboard do.
# It installs nothing.
# powershell -File setup/window-test.ps1 -Exe <openfini-setup.exe> -Out <folder>
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Out)
. (Join-Path $PSScriptRoot 'test-common.ps1')
New-Item -ItemType Directory -Force $Out | Out-Null

$pages = 'welcome', 'options', 'update', 'working', 'done', 'space', 'failed', 'canceled', 'remove', 'removing', 'removed'
function Show([string]$Page, [string]$Theme, [string]$Lang, [string]$Scale) {
  $p = Open-Setup $Exe "--preview $Page $(if ($Theme) { "--theme $Theme" }) --lang $Lang --scale $Scale"
  $null = Wait-Until { [Win]::IsWindowVisible($script:window) } 5
  Start-Sleep -Milliseconds 250
  $name = "$Page-$(if ($Theme) { $Theme } else { 'contrast' })-$Lang-$([int]([double]$Scale * 100))"
  $b = Save-Picture $name
  $colors = @{}
  for ($x = 0; $x -lt $b.Width; $x += 5) { for ($y = 0; $y -lt $b.Height; $y += 5) { $colors[$b.GetPixel($x, $y).ToArgb()] = 1 } }
  Test-That "picture $name" (($b.Width -eq [int](820 * [double]$Scale)) -and $colors.Count -gt 3) "$($b.Width)x$($b.Height), $($colors.Count) colors, open after $script:opened ms, $([int]($p.PrivateMemorySize64 / 1MB)) MB"
  $p
}
function Close-It($P) {
  if (-not $P.HasExited) { Stop-Process -Id $P.Id; $P.WaitForExit() }
}

# how it looks: every page in both languages and themes; the larger scales with the fullest pages
foreach ($page in $pages) { foreach ($look in @('light', 'de'), @('dark', 'en')) { Close-It (Show $page $look[0] $look[1] '1') } }
foreach ($scale in '1.25', '1.5', '2') { foreach ($page in 'options', 'working', 'failed') { Close-It (Show $page 'light' 'de' $scale) } }

# high contrast: the colors come from Windows. On a computer of its own the setting may be changed; it is put back.
$hc = New-Object Win+HC
$hc.Size = [Runtime.InteropServices.Marshal]::SizeOf($hc)
[void][Win]::SystemParametersInfo(0x42, $hc.Size, [ref]$hc, 0)
$before = $hc.Flags
$hc.Flags = $before -bor 1
[void][Win]::SystemParametersInfo(0x43, $hc.Size, [ref]$hc, 0)
Start-Sleep -Seconds 2
foreach ($page in 'options', 'working', 'failed', 'remove') { Close-It (Show $page '' 'de' '1') }
$hc.Flags = $before
[void][Win]::SystemParametersInfo(0x43, $hc.Size, [ref]$hc, 0)
Start-Sleep -Seconds 1

# a screen reader: kinds, names, places and states
$p = Show 'options' 'light' 'en' '1'
$parts = Get-Parts
$parts | ForEach-Object { Write-Output ("     {0}: {1}" -f (Get-Kind $_), $_.Current.Name) }
$boxes = @($parts | Where-Object { (Get-Kind $_) -eq 'CheckBox' })
Test-That 'six boxes with a name' ($boxes.Count -eq 6 -and -not ($boxes | Where-Object { -not $_.Current.Name })) "$($boxes.Count)"
$toggle = [Windows.Automation.TogglePattern]::Pattern
$first = $boxes[0].Current.Name
$old = (Get-Part $first).GetCurrentPattern($toggle).Current.ToggleState
Flip $first
Start-Sleep -Milliseconds 300
Test-That 'a box can be switched' ((Get-Part $first).GetCurrentPattern($toggle).Current.ToggleState -ne $old) $first
$install = Get-Part 'Install'
$box = $install.Current.BoundingRectangle
Test-That 'the button Install has its place on the screen' ($box.Width -gt 200 -and $box.Height -gt 40) "$box"
Press 'Options'
Start-Sleep -Milliseconds 300
Test-That 'the options fold away' (@(Get-Parts | Where-Object { (Get-Kind $_) -eq 'CheckBox' }).Count -eq 0) (Get-Words)
Close-It $p

$p = Show 'working' 'light' 'en' '1'
$bar = Get-Parts | Where-Object { (Get-Kind $_) -eq 'ProgressBar' }
$value = $bar.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value
Test-That 'the progress is told' ($value -eq 62) "$value"
Close-It $p

# the keyboard alone. The keys go to the window as messages, because Windows may keep another window in front on a runner.
$p = Show 'welcome' 'light' 'en' '1'
Send-Key 9
[void](Save-Picture 'keyboard-focus')
Send-Key 32
Test-That 'Tab and Space open the options' (@(Get-Parts | Where-Object { (Get-Kind $_) -eq 'CheckBox' }).Count -eq 6) (Get-Words)
[void](Save-Picture 'keyboard-options')
Send-Key 27
Test-That 'Escape closes the window' ($p.WaitForExit(5000)) "exit code $($p.ExitCode)"
Close-It $p

$p = Show 'remove' 'light' 'en' '1'
$off = (Get-Parts | Where-Object { (Get-Kind $_) -eq 'CheckBox' }).GetCurrentPattern($toggle).Current.ToggleState
Test-That 'deleting settings and drafts is off' ("$off" -eq 'Off') "$off"
Close-It $p

# a foreign library beside the program, as it could lie in the download folder
$place = New-Planted $Exe
$p = Open-Setup $place.exe '--preview options --lang en --scale 1'
Start-Sleep -Seconds 1
Test-That 'libraries beside the program are not loaded' (-not (Get-Planted $place $p)) "$($place.names.Count) planted: $($place.names -join ' '); loaded: $(Get-Planted $place $p)"
Close-It $p

Write-Output "program: $([int]((Get-Item $Exe).Length / 1KB)) KB"
exit $script:failed
