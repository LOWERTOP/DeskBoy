param(
  [int]$procId = 0,
  [long]$hwnd = 0,
  [string]$out = "shot.png",
  [int]$zoom = 2,
  [string]$keys = "",
  [int]$waitMs = 220
)
# Capture the pet window area of a process (pet = smallest visible non-console window).
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class WinUtil {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int L; public int T; public int R; public int B; }
  public static List<string> List(uint pid) {
    List<string> res = new List<string>();
    EnumWindows(new EnumProc(delegate(IntPtr h, IntPtr l) {
      uint p2 = 0;
      GetWindowThreadProcessId(h, out p2);
      if (p2 == pid && IsWindowVisible(h)) {
        RECT r;
        if (GetWindowRect(h, out r)) {
          int w = r.R - r.L, hh = r.B - r.T;
          if (w > 8 && hh > 8) {
            StringBuilder sb = new StringBuilder(256);
            GetClassName(h, sb, 256);
            res.Add(h.ToInt64() + "|" + sb.ToString() + "|" + r.L + "|" + r.T + "|" + w + "|" + hh);
          }
        }
      }
      return true;
    }), IntPtr.Zero);
    return res;
  }
}
"@
$list = @()
if ($hwnd -ne 0) {
  $r = New-Object WinUtil+RECT
  [WinUtil]::GetWindowRect([IntPtr]$hwnd, [ref]$r) | Out-Null
  $list = @($hwnd.ToString() + "|direct|" + $r.L + "|" + $r.T + "|" + ($r.R - $r.L) + "|" + ($r.B - $r.T))
} else {
  $list = [WinUtil]::List([uint32]$procId)
}
$list | ForEach-Object { Write-Output $_ }
$cands = @()
foreach ($it in $list) {
  $f = $it.Split('|')
  if ($f[1] -notmatch 'Console' -and [int]$f[4] -lt 900) {
    $cands += [pscustomobject]@{ HWnd = [long]$f[0]; X = [int]$f[2]; Y = [int]$f[3]; W = [int]$f[4]; H = [int]$f[5] }
  }
}
if ($cands.Count -eq 0) { Write-Output "NO-PET-WINDOW"; exit 0 }
$pet = $cands[0]
if ($keys -ne "") {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
  Add-Type -AssemblyName System.Windows.Forms
  [WinFocus]::SetForegroundWindow([IntPtr]$pet.HWnd) | Out-Null
  Start-Sleep -Milliseconds 120
  [System.Windows.Forms.SendKeys]::SendWait($keys)
  Start-Sleep -Milliseconds $waitMs
  Write-Output ("foreground=" + [WinFocus]::GetForegroundWindow())
}
$pad = 6
$x0 = [Math]::Max(0, $pet.X - $pad)
$y0 = [Math]::Max(0, $pet.Y - $pad)
$w0 = $pet.W + $pad * 2
$h0 = $pet.H + $pad * 2
$bmp = New-Object System.Drawing.Bitmap $w0, $h0
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x0, $y0, 0, 0, (New-Object System.Drawing.Size $w0, $h0))
$g.Dispose()
$bw = [int]($w0 * $zoom)
$bh = [int]($h0 * $zoom)
$big = New-Object System.Drawing.Bitmap $bw, $bh
$g2 = [System.Drawing.Graphics]::FromImage($big)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g2.DrawImage($bmp, 0, 0, $bw, $bh)
$g2.Dispose()
$big.Save($out)
$big.Dispose(); $bmp.Dispose()
Write-Output ("PET " + $pet.X + "," + $pet.Y + " " + $pet.W + "x" + $pet.H + " -> " + $out)
