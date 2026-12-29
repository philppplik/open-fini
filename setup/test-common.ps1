# Helpers for window-test.ps1 and install-test.ps1: open the setup, look at its window, use it as a screen reader does.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  public static IntPtr Find(string cls) { return FindWindowEx(IntPtr.Zero, IntPtr.Zero, cls, null); }
  public static int Count(string cls) { int n = 0; IntPtr h = IntPtr.Zero; while ((h = FindWindowEx(IntPtr.Zero, h, cls, null)) != IntPtr.Zero) n++; return n; }
  [StructLayout(LayoutKind.Sequential)] public struct HC { public int Size, Flags; public IntPtr Scheme; }
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint what, uint p, ref HC hc, uint how);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint what, uint p, IntPtr v, uint how);
  // does not wait between two looks: the files are copied within a second
  public static bool WaitForFile(string path, int ms) { var t = System.Diagnostics.Stopwatch.StartNew(); while (t.ElapsedMilliseconds < ms) if (System.IO.File.Exists(path)) return true; return false; }
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint how);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int h2, uint how);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint what, uint x, uint y, uint data, IntPtr extra);
}
'@
[void][Win]::SetProcessDPIAware()
$script:failed = 0
$script:rows = @()
function Test-That([string]$What, [bool]$Ok, [string]$Seen) {
  Write-Host ("{0} {1}  {2}" -f $(if ($Ok) { 'ok  ' } else { 'FAIL' }), $What, $Seen)
  $script:rows += "| $What | $(if ($Ok) { 'passed' } else { '**failed**' }) | $($Seen -replace '[|\r\n]+', ' ') |"
  if (-not $Ok) { $script:failed++ }
}
function Wait-Until([scriptblock]$Is, [double]$Seconds = 30) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  do { if (& $Is) { return $true }; Start-Sleep -Milliseconds 100 } while ($clock.Elapsed.TotalSeconds -lt $Seconds)
  $false
}
$class = 'OpenFiniSetup'
# Starts the setup and waits for its window. Start-Process passes a string on as it is.
function Open-Setup([string]$Exe, [string]$With) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $p = if ($With) { Start-Process -FilePath $Exe -ArgumentList $With -PassThru } else { Start-Process -FilePath $Exe -PassThru }
  $null = $p.Handle # without it PowerShell forgets the exit code
  while (($h = [Win]::Find($class)) -eq [IntPtr]::Zero) {
    if ($clock.Elapsed.TotalSeconds -gt 40) { throw "no window for $With; exit code $($p.ExitCode)" }
    Start-Sleep -Milliseconds 10
  }
  $script:opened = $clock.ElapsedMilliseconds
  $script:window = $h
  $p
}
function Save-Picture([string]$Name) {
  $r = New-Object Win+R
  if (-not [Win]::GetWindowRect($script:window, [ref]$r) -or $r.Rt -le $r.L) { return $null }
  $b = New-Object Drawing.Bitmap ($r.Rt - $r.L), ($r.B - $r.T)
  $g = [Drawing.Graphics]::FromImage($b)
  # the window's own picture (2: with everything the graphics card draws): the runner may show something in front of it
  $dc = $g.GetHdc()
  [void][Win]::PrintWindow($script:window, $dc, 2)
  $g.ReleaseHdc($dc)
  $b.Save((Join-Path $Out "$Name.png"))
  $g.Dispose()
  $b
}
function Get-Parts {
  try {
    $w = [Windows.Automation.AutomationElement]::FromHandle($script:window)
    $w.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
  } catch { @() }
}
function Get-Kind($E) { $E.Current.ControlType.ProgrammaticName -replace 'ControlType\.', '' }
# Everything the window says, titles and texts
function Get-Words { (Get-Parts | ForEach-Object { try { $_.Current.Name } catch {} }) -join ' / ' }
function Get-Part([string]$Name) { Get-Parts | Where-Object { try { $_.Current.Name -eq $Name } catch { $false } } | Select-Object -First 1 }
function Press([string]$Name) {
  # the parts are asked for one by one: a page that is just changing can miss one
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while (-not ($e = Get-Part $Name) -and $clock.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 100 }
  if (-not $e) { throw "no control '$Name' in: $(Get-Words)" }
  $how = $null
  if ($e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$how)) { $how.Invoke(); return }
  $how = $e.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
  if ("$($how.Current.ExpandCollapseState)" -eq 'Expanded') { $how.Collapse() } else { $how.Expand() }
}
function Flip([string]$Name) { (Get-Part $Name).GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle() }
# A control by its number in setup/src/page.rs, at once: for what is only there for a moment
function Send-Press([int]$Id) { [void][Win]::PostMessage($script:window, 0x8001, [IntPtr]$Id, [IntPtr]1) }
function Send-Key([int]$Code) { [void][Win]::PostMessage($script:window, 0x100, [IntPtr]$Code, [IntPtr]::Zero); Start-Sleep -Milliseconds 250 }
