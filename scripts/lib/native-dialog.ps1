# Answers a native Windows dialog (message, open, save, folder) of one process. For throwaway test machines; used by
# scripts/desktop-app-test.mjs. Works on the dialog's own controls (window messages), and through UI Automation, the
# interface of screen readers, for buttons that have no window of their own.
#   -Path <p>      types a path into the file or folder name field first
#   -Press <name>  presses the button with this name; without it the default button of a file dialog
#   -Shot <png>    a picture of the whole screen with the dialog in it
#   -Dismiss       closes every open dialog instead
#   -Windows       lists the visible windows of the process instead: { handle, title, width, height }
#   -CloseWindow <handle>  closes one of them like its X button does
# Prints { title } as JSON.
param([Parameter(Mandatory)][int]$ProcessId, [string]$Path, [string]$Press, [string]$Shot, [int]$Wait = 30, [switch]$Dismiss, [switch]$Windows, [long]$CloseWindow)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
# the test keeps one PowerShell, so the types may be there already
if (-not ('Win' -as [type])) { Add-Type @'
using System; using System.Collections.Generic; using System.Text; using System.Runtime.InteropServices;
public static class Win {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  public class Control { public IntPtr Handle; public string Class; public string Text; public int Id; }
  static Control Read(IntPtr h) {
    var c = new StringBuilder(256); GetClassNameW(h, c, 256);
    var t = new StringBuilder(2048); SendMessageW(h, 0x000D, (IntPtr)2048, t); // WM_GETTEXT
    return new Control { Handle = h, Class = c.ToString(), Text = t.ToString(), Id = GetDlgCtrlID(h) };
  }
  public static List<Control> Dialogs(int pid) {
    var list = new List<Control>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassNameW(h, c, 64);
      if (c.ToString() == "#32770") list.Add(Read(h));
      return true;
    }, IntPtr.Zero);
    return list;
  }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, int[] r);
  public class Top { public long handle; public string title; public int width; public int height; }
  public static List<Top> Tops(int pid) {
    var list = new List<Top>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var r = new int[4]; GetWindowRect(h, r);
      if (r[2] - r[0] > 1 && r[3] - r[1] > 1) list.Add(new Top { handle = (long)h, title = Read(h).Text, width = r[2] - r[0], height = r[3] - r[1] });
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static void Cross(IntPtr h) { PostMessageW(h, 0x0112, (IntPtr)0xF060, IntPtr.Zero); } // WM_SYSCOMMAND, SC_CLOSE
  public static List<Control> Controls(IntPtr dialog) {
    var list = new List<Control>();
    EnumChildWindows(dialog, (h, l) => { if (IsWindowVisible(h)) list.Add(Read(h)); return true; }, IntPtr.Zero);
    return list;
  }
  // as if typed over the selected text (EM_SETSEL, EM_REPLACESEL): a text that is only set (WM_SETTEXT) is ignored
  public static void SetText(IntPtr h, string text) { SendMessageW(h, 0x00B1, IntPtr.Zero, (IntPtr)(-1)); SendMessageW(h, 0x00C2, (IntPtr)1, text); }
  public static void Click(IntPtr h) { PostMessageW(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); } // BM_CLICK
  public static void Close(IntPtr h) { PostMessageW(h, 0x0010, IntPtr.Zero, IntPtr.Zero); } // WM_CLOSE
}
'@
}
if ($Dismiss) { foreach ($d in [Win]::Dialogs($ProcessId)) { [Win]::Close($d.Handle) }; '{}'; return }

if ($Windows) { ConvertTo-Json -Compress @([Win]::Tops($ProcessId)); return }
if ($CloseWindow) { [Win]::Cross([IntPtr]$CloseWindow); '{}'; return }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms

function Wait-For($what, [scriptblock]$find) {
  $end = (Get-Date).AddSeconds($Wait)
  do { $hit = & $find; if ($hit) { return $hit }; Start-Sleep -Milliseconds 200 } while ((Get-Date) -lt $end)
  $seen = if ($dialog) { ([Win]::Controls($dialog.Handle) | ForEach-Object { "$($_.Class) $($_.Id) '$($_.Text)'" }) -join '; ' }
  throw "$what not found within $Wait s. $seen"
}
$dialog = $null
$dialog = Wait-For 'native dialog' { [Win]::Dialogs($ProcessId) | Select-Object -First 1 }
Start-Sleep -Milliseconds 500
if ($Path) {
  $field = Wait-For 'name field' { [Win]::Controls($dialog.Handle) | Where-Object { $_.Class -eq 'Edit' } | Sort-Object { $_.Id -notin 1001, 1148, 1152 } | Select-Object -First 1 }
  [Win]::SetText($field.Handle, $Path)
  Start-Sleep -Milliseconds 300
}
if ($Shot) {
  $b = [Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
  [Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $bmp.Save($Shot)
}
$button = Wait-For 'button' {
  $hit = [Win]::Controls($dialog.Handle) | Where-Object { $_.Class -eq 'Button' -and $(if ($Press) { ($_.Text -replace '&', '') -eq $Press } else { $_.Id -eq 1 }) } | Select-Object -First 1
  if ($hit -or -not $Press) { return $hit }
  $is = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty), ([Windows.Automation.ControlType]::Button)
  [Windows.Automation.AutomationElement]::FromHandle($dialog.Handle).FindAll([Windows.Automation.TreeScope]::Descendants, $is) | Where-Object { ($_.Current.Name -replace '&', '') -eq $Press } | Select-Object -First 1
}
if ($button -is [Windows.Automation.AutomationElement]) { $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } else { [Win]::Click($button.Handle) }
# pressed means gone; a second question such as "replace the file?" stays open and shows here
$end = (Get-Date).AddSeconds(10)
while ([Win]::Dialogs($ProcessId).Handle -contains $dialog.Handle) {
  if ((Get-Date) -gt $end) { throw "the dialog '$($dialog.Text)' stays open" }
  Start-Sleep -Milliseconds 100
}
@{ title = $dialog.Text } | ConvertTo-Json -Compress
