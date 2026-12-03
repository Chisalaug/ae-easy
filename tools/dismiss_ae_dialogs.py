"""Dismiss After Effects modal dialogs (class #32770) safely.

Usage: python dismiss_ae_dialogs.py [seconds]
Clicks the most harmless button: 继续 / 确定 / OK, never 以安全模式启动 or 重置首选项.
"""
import sys
import time

import win32con
import win32gui
import win32process

SAFE_WORDS = ("继续", "确定", "OK", "Ok", "好的")
BAD_WORDS = ("安全模式", "重置", "退出", "取消", "Cancel")


def ae_pids():
    import ctypes
    from ctypes import wintypes

    ps = ctypes.windll.kernel32
    total = 1024
    arr = (wintypes.DWORD * total)()
    used = wintypes.DWORD()
    ps.K32EnumProcesses(ctypes.byref(arr), ctypes.sizeof(arr), ctypes.byref(used))
    pids = []
    for i in range(used.value // ctypes.sizeof(wintypes.DWORD)):
        pid = arr[i]
        if not pid:
            continue
        h = ps.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            continue
        buf = ctypes.create_unicode_buffer(512)
        sz = wintypes.DWORD(512)
        ps.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(sz))
        ps.CloseHandle(h)
        if buf.value.lower().endswith("afterfx.exe"):
            pids.append(pid)
    return pids


def children_texts(hwnd):
    out = []

    def cb(child, _):
        try:
            out.append((child, win32gui.GetWindowText(child), win32gui.GetClassName(child)))
        except Exception:
            pass
        return True

    win32gui.EnumChildWindows(hwnd, cb, None)
    return out


def click_button(hwnd):
    for child, text, cls in children_texts(hwnd):
        if cls != "Button" or not text:
            continue
        t = text.strip()
        if any(b in t for b in BAD_WORDS):
            continue
        if any(s in t for s in SAFE_WORDS):
            try:
                win32gui.SendMessage(child, win32con.BM_CLICK, 0, 0)
                return t
            except Exception:
                pass
    # fallback: default button id
    try:
        win32gui.SendMessage(hwnd, win32con.WM_COMMAND, win32con.IDOK, 0)
        return "IDOK"
    except Exception:
        return None


def main():
    seconds = float(sys.argv[1]) if len(sys.argv) > 1 else 30
    pids = set(ae_pids())
    deadline = time.time() + seconds
    handled = []
    while time.time() < deadline:
        found = []

        def cb(hwnd, _):
            try:
                if win32gui.GetClassName(hwnd) != "#32770" or not win32gui.IsWindowVisible(hwnd):
                    return True
                _, pid = win32process.GetWindowThreadProcessId(hwnd)
                if pid in pids:
                    found.append(hwnd)
            except Exception:
                pass
            return True

        win32gui.EnumWindows(cb, None)
        for h in found:
            label = win32gui.GetWindowText(h)
            clicked = click_button(h)
            if clicked:
                handled.append(f"{label} -> {clicked}")
                print(f"[dialog] {label!r} clicked {clicked}", flush=True)
            time.sleep(0.8)
        time.sleep(0.5)
    print(f"done, handled={len(handled)}", flush=True)


if __name__ == "__main__":
    main()
