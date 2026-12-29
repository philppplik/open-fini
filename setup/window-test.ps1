# Opens the test window of the setup on a throwaway runner, looks at it and uses it as a screen reader and the keyboard do.
# powershell -File setup/window-test.ps1 -Exe <openfini-setup.exe> -Out <folder>
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
[void][Win]::SetProcessDPIAware()
New-Item -ItemType Directory -Force $Out | Out-Null
$script:failed = 0
function Test-That([string]$What, [bool]$Ok, [string]$Seen) {
  Write-Output ("{0} {1}  {2}" -f $(if ($Ok) { 'ok  ' } else { 'FAIL' }), $What, $Seen)
  if (-not $Ok) { $script:failed++ }
}
function Open-Window([string[]]$With) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $Exe -ArgumentList $With -PassThru
  while ($p.MainWindowHandle -eq 0) {
    if ($p.HasExited -or $clock.Elapsed.TotalSeconds -gt 20) { throw "no window, exit code $($p.ExitCode)" }
    Start-Sleep -Milliseconds 10
    $p.Refresh()
  }
  $script:opened = $clock.ElapsedMilliseconds
  Start-Sleep -Milliseconds 400
  $p
}
function Save-Picture($P, [string]$Name) {
  $r = New-Object Win+R
  [void][Win]::GetWindowRect($P.MainWindowHandle, [ref]$r)
  $b = New-Object Drawing.Bitmap ($r.Rt - $r.L), ($r.B - $r.T)
  $g = [Drawing.Graphics]::FromImage($b)
  $g.CopyFromScreen($r.L, $r.T, 0, 0, $b.Size)
  $b.Save((Join-Path $Out "$Name.png"))
  $g.Dispose()
  $b
}
function Get-Parts($P) {
  $w = [Windows.Automation.AutomationElement]::FromHandle($P.MainWindowHandle)
  $w.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
}
function Get-Kind($E) { $E.Current.ControlType.ProgrammaticName -replace 'ControlType\.', '' }

# how it looks: both themes and languages, two scales, start and middle
foreach ($theme in 'light', 'dark') {
  foreach ($scale in '1', '1.5') {
    foreach ($progress in $null, '0.62') {
      $lang = if ($theme -eq 'light') { 'de' } else { 'en' }
      $with = @('--theme', $theme, '--lang', $lang, '--scale', $scale, '--seconds', '30')
      if ($progress) { $with += '--progress', $progress }
      $p = Open-Window $with
      $name = "$theme-$lang-$([int]([double]$scale * 100))$(if ($progress) { '-progress' })"
      $b = Save-Picture $p $name
      $colors = @{}
      for ($x = 0; $x -lt $b.Width; $x += 5) { for ($y = 0; $y -lt $b.Height; $y += 5) { $colors[$b.GetPixel($x, $y).ToArgb()] = 1 } }
      Test-That "picture $name" (($b.Width -eq [int](760 * [double]$scale)) -and $colors.Count -gt 5) "$($b.Width)x$($b.Height), $($colors.Count) colors, open after $script:opened ms, $([int]($p.PrivateMemorySize64 / 1MB)) MB"
      Stop-Process -Id $p.Id
    }
  }
}

# a screen reader: names and roles, press the button, follow the progress
$p = Open-Window @('--theme', 'light', '--lang', 'en', '--seconds', '60')
$parts = Get-Parts $p
$parts | ForEach-Object { Write-Output ("     {0}: {1}" -f (Get-Kind $_), $_.Current.Name) }
$install = $parts | Where-Object { (Get-Kind $_) -eq 'Button' -and $_.Current.Name -eq 'Install' }
Test-That 'the button Install is found' ($null -ne $install) ''
$box = $install.Current.BoundingRectangle
Test-That 'it has a place on the screen' ($box.Width -gt 200 -and $box.Height -gt 40) "$box"
$install.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
$seen = @()
for ($i = 0; $i -lt 40 -and ($seen.Count -eq 0 -or $seen[-1] -lt 100); $i++) {
  Start-Sleep -Milliseconds 100
  $bar = Get-Parts $p | Where-Object { (Get-Kind $_) -eq 'ProgressBar' }
  if ($bar) { $seen += $bar.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value }
}
Test-That 'the progress is told and reaches 100' ($seen.Count -gt 2 -and $seen[-1] -eq 100) ($seen -join ' ')
$ready = Get-Parts $p | Where-Object { $_.Current.Name -eq 'OpenFini is ready' }
Test-That 'the end is told' ($null -ne $ready) ''
[void](Save-Picture $p 'ready')

# the keyboard: Tab moves the focus, Escape closes
[void][Win]::SetForegroundWindow($p.MainWindowHandle)
[Windows.Forms.SendKeys]::SendWait('{TAB}')
Start-Sleep -Milliseconds 300
$focus = [Windows.Automation.AutomationElement]::FocusedElement.Current.Name
Test-That 'Tab moves the focus' ($focus -eq 'Minimize') $focus
[void](Save-Picture $p 'keyboard')
[Windows.Forms.SendKeys]::SendWait('{ESC}')
$ended = $p.WaitForExit(5000)
Test-That 'Escape closes the window' ($ended -and $p.ExitCode -eq 0) "exit code $($p.ExitCode)"
Write-Output "program: $([int]((Get-Item $Exe).Length / 1KB)) KB"
exit $script:failed
