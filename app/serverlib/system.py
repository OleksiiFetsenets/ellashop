"""Operating-system glue: folder windows and process restart.

Owns: Finder/Explorer focus scripts, opening the exports folder, and the delayed server restart hook.
Must not: know about routes, storage, settings or HTTP; it only receives a path or the server object.
Callers: http_api (/api/open-folder, /api/update) and tests.
"""

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import config

# Finder: raise the window already showing `wanted` instead of opening a second one.
FINDER_FOCUS = """
on run argv
  set wanted to item 1 of argv
  tell application "Finder"
    repeat with i from 1 to count of windows
      try
        set p to POSIX path of (target of window i as alias)
        if p is wanted or p is wanted & "/" then
          set collapsed of window i to false
          set index of window i to 1
          activate
          return "focused"
        end if
      end try
    end repeat
  end tell
  return "missing"
end run
"""

# Explorer: find the window whose folder is `target` and bring it to the front.
EXPLORER_FOCUS = """
$target = [IO.Path]::GetFullPath($env:ELLASHOP_FOLDER)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Win32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@
$shell = New-Object -ComObject Shell.Application
foreach ($w in $shell.Windows()) {
  try {
    $p = $w.Document.Folder.Self.Path
    if ($p -and ([IO.Path]::GetFullPath($p) -ieq $target)) {
      $h = [IntPtr]$w.HWND
      [Win32]::ShowWindow($h, 9) | Out-Null
      [Win32]::SetForegroundWindow($h) | Out-Null
      exit 0
    }
  } catch {}
}
exit 1
"""


# True when the file manager already shows `path` and was raised; False when a new window is needed.
def focus_existing(path):
    if sys.platform == "darwin":
        try:
            # Finder reports the real path (e.g. /private/tmp for /tmp).
            result = subprocess.run(["osascript", "-e", FINDER_FOCUS, os.path.realpath(path)],
                                    capture_output=True, text=True, timeout=5)
            return result.stdout.strip() == "focused"
        except (OSError, subprocess.SubprocessError):
            return False
    if os.name == "nt":
        try:
            result = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", EXPLORER_FOCUS],
                                    capture_output=True, text=True, timeout=8,
                                    env={**os.environ, "ELLASHOP_FOLDER": str(path)})
            return result.returncode == 0
        except (OSError, subprocess.SubprocessError):
            return False
    return False


def open_folder(path):
    path = Path(path)
    with config.OPEN_FOLDER_LOCK:
        if focus_existing(path):
            return
        if sys.platform == "darwin":
            subprocess.Popen(["open", str(path)])
        elif os.name == "nt":
            os.startfile(str(path))
        else:
            subprocess.Popen(["xdg-open", str(path)])


# Stop the server shortly after the response is sent; main() then re-executes the process.
def schedule_restart(server):
    server.restart_requested = True

    def stop():
        time.sleep(0.25)
        server.shutdown()
        if hook := getattr(server, "restart_hook", None):
            hook()

    threading.Thread(target=stop, daemon=True).start()
