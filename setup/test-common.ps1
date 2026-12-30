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
  [DllImport("kernel32.dll")] public static extern uint SetErrorMode(uint how);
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

# Puts the setup into a folder full of foreign files: libraries with the names of all it loads, and a foreign notepad.exe and
# explorer.exe. Each of them writes its name into a file when it is loaded or started. Two controls show that this would be noticed.
function New-Planted([string]$Exe) {
  $folder = Join-Path $env:TEMP "of-planted-$(Get-Random)"
  New-Item -ItemType Directory -Force "$folder\with", "$folder\made" | Out-Null
  $env:OPENFINI_PLANTED = "$folder\loaded.txt"
  $write = 'use std::io::Write; fn note(s: &str) { if let Some(p) = std::env::var_os("OPENFINI_PLANTED") { if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(p) { let _ = writeln!(f, "{s}"); } } }'
  [IO.File]::WriteAllText("$folder\made\planted.rs", $write + ' #[no_mangle] pub extern "system" fn DllMain(_: *mut u8, why: u32, _: *mut u8) -> i32 { if why == 1 { note("library"); } 1 }')
  [IO.File]::WriteAllText("$folder\made\program.rs", $write + ' extern "system" { fn LoadLibraryW(n: *const u16) -> *mut u8; } fn main() { match std::env::args().nth(1).filter(|a| a.ends_with("planted.dll")) { Some(d) => { let w: Vec<u16> = d.encode_utf16().chain([0]).collect(); unsafe { LoadLibraryW(w.as_ptr()); } } None => note("program") } }')

  # what the file says about itself: processor, and where Windows may look for its libraries (DependentLoadFlags)
  $bytes = [IO.File]::ReadAllBytes($Exe)
  $pe = [BitConverter]::ToInt32($bytes, 0x3C)
  $target = if ([BitConverter]::ToUInt16($bytes, $pe + 4) -eq 0xAA64) { 'aarch64-pc-windows-msvc' } else { 'x86_64-pc-windows-msvc' }
  $table = $pe + 24 + [BitConverter]::ToUInt16($bytes, $pe + 20)
  $rva = [BitConverter]::ToUInt32($bytes, $pe + 24 + 112 + 80)
  $flags = 0
  for ($i = 0; $i -lt [BitConverter]::ToUInt16($bytes, $pe + 6); $i++) {
    $at = $table + 40 * $i
    $start = [BitConverter]::ToUInt32($bytes, $at + 12)
    if ($rva -ge $start -and $rva -lt $start + [BitConverter]::ToUInt32($bytes, $at + 8)) { $flags = $rva - $start + [BitConverter]::ToUInt32($bytes, $at + 20) + 78 }
  }
  $value = if ($flags) { [BitConverter]::ToUInt16($bytes, $flags) } else { 0 }
  Test-That 'the program asks for libraries from System32 only' ($value -eq 0x800) ('0x{0:X}' -f $value)

  # rustc writes warnings to the error stream, which PowerShell would take for a failure
  $null = cmd /c "rustc --edition 2021 --target $target -C target-feature=+crt-static --crate-type cdylib -o `"$folder\made\planted.dll`" `"$folder\made\planted.rs`" 2>&1"
  if ($LASTEXITCODE) { throw 'rustc made no library' }
  $null = cmd /c "rustc --edition 2021 --target $target -C target-feature=+crt-static -o `"$folder\made\program.exe`" `"$folder\made\program.rs`" 2>&1"
  if ($LASTEXITCODE) { throw 'rustc made no program' }

  # the names: everything the running window has loaded, and what is often misused
  $p = Open-Setup $Exe '--preview options --lang en --scale 1'
  Start-Sleep -Seconds 1
  $names = @('d2d1', 'dwrite', 'dwmapi', 'bcrypt', 'bcryptprimitives', 'uiautomationcore', 'uxtheme', 'version', 'cryptbase', 'propsys', 'd3d11', 'dxgi', 'textshaping', 'profapi', 'userenv', 'comctl32', 'windowscodecs', 'cryptsp', 'wintypes', 'apphelp') | ForEach-Object { "$_.dll" }
  try { $names += @((Get-Process -Id $p.Id).Modules | ForEach-Object { $_.ModuleName.ToLower() } | Where-Object { $_ -like '*.dll' }) } catch {}
  $names = @($names | Sort-Object -Unique)
  Stop-Process -Id $p.Id; $p.WaitForExit()
  foreach ($n in $names) { Copy-Item "$folder\made\planted.dll" "$folder\with\$n" }
  foreach ($n in 'notepad.exe', 'explorer.exe') { Copy-Item "$folder\made\program.exe" "$folder\with\$n" }

  # control 1: the library does write its name when somebody loads it
  & "$folder\made\program.exe" "$folder\made\planted.dll" | Out-Null
  Test-That 'control: a loaded library is noticed' (Test-Path $env:OPENFINI_PLANTED) ''
  Remove-Item $env:OPENFINI_PLANTED -ErrorAction SilentlyContinue
  # control 2: the same setup without the protection takes the foreign libraries and cannot start (0xC0000139: a function is missing)
  if ($flags) { $bytes[$flags] = 0; $bytes[$flags + 1] = 0 }
  [IO.File]::WriteAllBytes("$folder\with\unprotected.exe", $bytes)
  $old = [Win]::SetErrorMode(0x8003) # no message window of Windows
  $info = New-Object Diagnostics.ProcessStartInfo "$folder\with\unprotected.exe", '--preview options'
  $info.UseShellExecute = $false
  $c = [Diagnostics.Process]::Start($info)
  $ended = $c.WaitForExit(20000)
  if (-not $ended) { $c.Kill() }
  [void][Win]::SetErrorMode($old)
  Test-That 'control: without the protection the foreign libraries are taken' ($ended -and $c.ExitCode -eq -1073741511) ('exit code 0x{0:X8}' -f $c.ExitCode)
  Remove-Item "$folder\with\unprotected.exe", $env:OPENFINI_PLANTED -Force -ErrorAction SilentlyContinue

  $copy = "$folder\with\$(Split-Path $Exe -Leaf)"
  Copy-Item $Exe $copy
  @{ folder = "$folder\with"; exe = $copy; names = $names }
}
# What was loaded or started from that folder; nothing when all is well
function Get-Planted($Place, $P) {
  $seen = @()
  if (Test-Path $env:OPENFINI_PLANTED) { $seen += Get-Content $env:OPENFINI_PLANTED }
  Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($Place.folder, 'OrdinalIgnoreCase') } | ForEach-Object {
    if ($_.Path -ne $Place.exe) { $seen += $_.Path }
    try { $seen += @($_.Modules | Where-Object { $_.FileName -like "$($Place.folder)\*.dll" } | ForEach-Object { $_.ModuleName }) } catch {}
  }
  $seen -join ' '
}
