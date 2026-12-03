"""Run a .jsx inside the ALREADY RUNNING After Effects — no mouse, no menus by hand.

Why: pyautogui menu navigation inside AE was unreliable (hover did not expand
submenus, arrow keys jumped between top-level menus, and every startup modal
swallowed the click). AE 2025 exposes a real HMENU, so the script command can be
posted with WM_COMMAND (id 917505 = 文件 > 脚本 > 运行脚本文件...), and the file
dialog is filled through Win32 too.

Usage:
  python ae_run_jsx.py "D:\\AE\\build\\build_v3.jsx" [--no-dismiss]
"""
import ctypes
import os
import sys
import time

import win32con
import win32gui
import win32process

RUN_SCRIPT_ID = 917505
MAIN_CLASS_PREFIX = "AE_CApplication"


def ae_pids():
    ps = ctypes.windll.kernel32
    arr = (ctypes.c_ulong * 1024)()
    used = ctypes.c_ulong()
    ps.K32EnumProcesses(ctypes.byref(arr), ctypes.sizeof(arr), ctypes.byref(used))
    pids = []
    for i in range(used.value // ctypes.sizeof(ctypes.c_ulong)):
        pid = arr[i]
        if not pid:
            continue
        h = ps.OpenProcess(0x1000, False, pid)
        if not h:
            continue
        buf = ctypes.create_unicode_buffer(512)
        sz = ctypes.c_ulong(512)
        ps.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(sz))
        ps.CloseHandle(h)
        if buf.value.lower().endswith("afterfx.exe"):
            pids.append(pid)
    return pids


def ae_main():
    pids = set(ae_pids())
    found = []

    def cb(hwnd, _):
        try:
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if pid in pids and win32gui.GetClassName(hwnd).startswith(MAIN_CLASS_PREFIX):
                found.append(hwnd)
        except Exception:
            pass
        return True

    win32gui.EnumWindows(cb, None)
    return found[0] if found else None


def dialogs(pids):
    out = []

    def cb(hwnd, _):
        try:
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if pid in pids and win32gui.IsWindowVisible(hwnd) and win32gui.GetClassName(hwnd) == "#32770":
                out.append(hwnd)
        except Exception:
            pass
        return True

    win32gui.EnumWindows(cb, None)
    return out


def dismiss(pids, rounds=12):
    """Close AE startup modals (duplicate plug-in warning, 'cannot run script')."""
    closed = 0
    for _ in range(rounds):
        dl = dialogs(pids)
        if not dl:
            break
        h = dl[-1]
        ctypes.windll.user32.SetForegroundWindow(h)
        time.sleep(0.45)
        # AE's warning dialogs are owner-drawn: Enter (or Tab+Enter when the
        # default is a destructive choice) is the reliable way to pick 确定.
        import pyautogui

        pyautogui.press("tab")
        time.sleep(0.15)
        pyautogui.press("enter")
        time.sleep(1.0)
        closed += 1
    return closed


def open_dialog_edit():
    dl = dialogs(set(ae_pids()))
    if not dl:
        return None, None
    d = dl[-1]
    if win32gui.GetWindowText(d) != "打开":
        return d, None
    hits = []

    def cb(h, _):
        if win32gui.GetClassName(h) == "Edit" and win32gui.GetDlgCtrlID(h) == 1148:
            hits.append(h)
        return True

    win32gui.EnumChildWindows(d, cb, None)
    return d, (hits[0] if hits else None)


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    if sys.argv[1] == "--dismiss-only":
        pids = set(ae_pids())
        print(f"dismissed {dismiss(pids)} modal(s)")
        return
    path = os.path.abspath(sys.argv[1])
    if not os.path.exists(path):
        raise SystemExit(f"jsx not found: {path}")

    main_hwnd = ae_main()
    if not main_hwnd:
        raise SystemExit("AE is not running — launch it first")

    pids = set(ae_pids())
    if "--no-dismiss" not in sys.argv:
        n = dismiss(pids)
        if n:
            print(f"dismissed {n} modal dialog(s)")

    win32gui.PostMessage(main_hwnd, win32con.WM_COMMAND, RUN_SCRIPT_ID, 0)
    time.sleep(1.5)
    d, edit = open_dialog_edit()
    if not d or not edit:
        raise SystemExit("'运行脚本文件' dialog did not open")
    win32gui.SendMessage(edit, win32con.WM_SETTEXT, 0, path)
    time.sleep(0.3)
    win32gui.PostMessage(d, win32con.WM_COMMAND, 1, 0)
    print(f"sent run-script request: {path}")


if __name__ == "__main__":
    main()
