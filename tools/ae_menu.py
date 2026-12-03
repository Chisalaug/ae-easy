"""Drive After Effects' native menu bar through Win32 messages.

AE 2025 keeps a real HMENU on its main window (class AE_CApplication_*), so menu
commands can be fired with WM_COMMAND instead of fighting pyautogui hover/arrow
navigation (which kept jumping to the wrong top-level menu).

Usage:
  python ae_menu.py list [depth]
  python ae_menu.py click "文件>脚本>运行脚本文件..."
  python ae_menu.py click --id 12345
"""
import ctypes
import sys
import time

import win32api
import win32con
import win32gui
import win32process

MF_BYPOSITION = 0x400
_user32 = ctypes.windll.user32


def menu_text(hmenu, pos):
    buf = ctypes.create_unicode_buffer(512)
    _user32.GetMenuStringW(hmenu, pos, buf, 512, MF_BYPOSITION)
    return buf.value


def ae_main_hwnd():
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

    found = []

    def cb(hwnd, _):
        try:
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            cls = win32gui.GetClassName(hwnd)
            if pid in pids and cls.startswith("AE_CApplication") and win32gui.IsWindowVisible(hwnd):
                found.append(hwnd)
        except Exception:
            pass
        return True

    win32gui.EnumWindows(cb, None)
    return found[0] if found else None


def walk(hmenu, prefix="", depth=0, maxdepth=2, out=None):
    out = out if out is not None else []
    count = win32gui.GetMenuItemCount(hmenu)
    for i in range(count):
        state = win32gui.GetMenuState(hmenu, i, MF_BYPOSITION)
        text = menu_text(hmenu, i)
        ident = win32gui.GetMenuItemID(hmenu, i)
        sub = win32gui.GetSubMenu(hmenu, i)
        label = (text or "").replace("&", "").strip()
        out.append((depth, prefix, label, ident, bool(sub), state))
        if sub and depth + 1 <= maxdepth:
            walk(sub, prefix + label + ">", depth + 1, maxdepth, out)
    return out


def find_item(hmenu, path):
    parts = [p for p in path.replace("\n", ">").split(">") if p.strip()]
    cur = hmenu
    ident = None
    matched = ""
    for part in parts:
        want = part.strip().replace("&", "")
        n = win32gui.GetMenuItemCount(cur)
        hit = None
        for i in range(n):
            text = (menu_text(cur, i) or "").replace("&", "").strip()
            if not text:
                continue
            if want in text or text in want:
                hit = i
                break
        if hit is None:
            # loose match: ignore trailing dots / ellipsis
            for i in range(n):
                text = (menu_text(cur, i) or "").replace("&", "").strip()
                if want.rstrip(".…") and want.rstrip(".…") in text:
                    hit = i
                    break
        if hit is None:
            raise RuntimeError(f"menu item not found: {part!r} (matched so far: {matched})")
        text = (menu_text(cur, hit) or "").replace("&", "").strip()
        matched += text + ">"
        ident = win32gui.GetMenuItemID(cur, hit)
        sub = win32gui.GetSubMenu(cur, hit)
        if sub:
            cur = sub
        else:
            cur = None
    return ident, matched


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    hwnd = ae_main_hwnd()
    if not hwnd:
        raise SystemExit("AE main window not found")
    hmenu = win32gui.GetMenu(hwnd)
    if not hmenu:
        raise SystemExit("AE main window has no native menu")

    if cmd == "list":
        depth = int(sys.argv[2]) if len(sys.argv) > 2 else 1
        for d, prefix, label, ident, has_sub, state in walk(hmenu, "", 0, depth):
            if label:
                print(f"{'  ' * d}{label}  [id={ident}]{' (sub)' if has_sub else ''}")
        return

    if cmd == "click":
        if sys.argv[2] == "--id":
            ident = int(sys.argv[3])
            matched = "id"
        else:
            ident, matched = find_item(hmenu, sys.argv[2])
        if not ident:
            raise SystemExit(f"item has no command id: {matched}")
        win32gui.PostMessage(hwnd, win32con.WM_COMMAND, ident, 0)
        print(f"sent WM_COMMAND id={ident} path={matched}")
        time.sleep(0.6)
        return

    raise SystemExit(f"unknown command: {cmd}")


if __name__ == "__main__":
    main()

