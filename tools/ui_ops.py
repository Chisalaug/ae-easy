"""AE EASY 系统级界面兜底（最后手段）。

用法（由 Gateway 调用，stdout 只输出一行 JSON）：
  python tools/ui_ops.py screenshot --out <png>
  python tools/ui_ops.py click --x 100 --y 100 [--relative]
  python tools/ui_ops.py hotkey --keys "ctrl+s"
  python tools/ui_ops.py type --text "hello"
  python tools/ui_ops.py info

依赖：pyautogui、pillow、pygetwindow。
"""
import argparse
import json
import os
import sys
import time

TITLE_HINTS = ["After Effects", "Adobe After Effects"]


def _result(ok, data=None, error=None):
    print(json.dumps({"ok": ok, "data": data, "error": error}, ensure_ascii=False))


def find_window():
    import pygetwindow as gw

    candidates = []
    for hint in TITLE_HINTS:
        candidates.extend(gw.getWindowsWithTitle(hint))
    for win in candidates:
        try:
            if win.visible and win.width > 200 and win.height > 200:
                return win
        except Exception:
            continue
    return candidates[0] if candidates else None


def activate(win):
    import pyautogui

    if win is None:
        return False
    try:
        if win.isMinimized:
            win.restore()
    except Exception:
        pass
    try:
        win.activate()
    except Exception:
        # pygetwindow 的 activate 在部分窗口上会失败，退化为点标题栏
        try:
            pyautogui.click(win.left + win.width // 2, win.top + 12)
        except Exception:
            return False
    time.sleep(0.6)
    return True


def cmd_info(_args):
    import pyautogui

    win = find_window()
    data = {
        "screen": list(pyautogui.size()),
        "window": None,
        "title": None,
    }
    if win is not None:
        data["title"] = win.title
        data["window"] = {"left": win.left, "top": win.top, "width": win.width, "height": win.height}
    _result(True, data)


def cmd_screenshot(args):
    import pyautogui

    win = find_window()
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    box = None
    if win is not None:
        box = (win.left, win.top, max(1, win.width), max(1, win.height))
    img = pyautogui.screenshot(region=box) if box else pyautogui.screenshot()
    img.save(args.out)
    _result(
        True,
        {
            "path": os.path.abspath(args.out),
            "bounds": {"left": box[0], "top": box[1], "width": box[2], "height": box[3]} if box else None,
            "windowTitle": win.title if win else None,
            "size": list(img.size),
        },
    )


def cmd_click(args):
    import pyautogui

    win = find_window()
    activate(win)
    x, y = args.x, args.y
    if args.relative and win is not None:
        x += win.left
        y += win.top
    pyautogui.moveTo(x, y, duration=0.15)
    pyautogui.click()
    time.sleep(args.wait)
    _result(True, {"x": x, "y": y, "relative": bool(args.relative), "activated": win is not None})


def cmd_hotkey(args):
    import pyautogui

    win = find_window()
    activate(win)
    parts = [p.strip() for p in args.keys.replace("+", " ").split() if p.strip()]
    pyautogui.hotkey(*parts)
    time.sleep(args.wait)
    _result(True, {"keys": parts, "activated": win is not None})


def cmd_type(args):
    import pyautogui

    win = find_window()
    activate(win)
    pyautogui.typewrite(args.text, interval=args.interval) if args.text.isascii() else pyautogui.write(args.text)
    time.sleep(args.wait)
    _result(True, {"typed": args.text, "activated": win is not None})


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_info = sub.add_parser("info")
    p_info.set_defaults(func=cmd_info)

    p_shot = sub.add_parser("screenshot")
    p_shot.add_argument("--out", required=True)
    p_shot.set_defaults(func=cmd_screenshot)

    p_click = sub.add_parser("click")
    p_click.add_argument("--x", type=int, required=True)
    p_click.add_argument("--y", type=int, required=True)
    p_click.add_argument("--relative", action="store_true")
    p_click.add_argument("--wait", type=float, default=0.8)
    p_click.set_defaults(func=cmd_click)

    p_hot = sub.add_parser("hotkey")
    p_hot.add_argument("--keys", required=True)
    p_hot.add_argument("--wait", type=float, default=0.8)
    p_hot.set_defaults(func=cmd_hotkey)

    p_type = sub.add_parser("type")
    p_type.add_argument("--text", required=True)
    p_type.add_argument("--interval", type=float, default=0.03)
    p_type.add_argument("--wait", type=float, default=0.5)
    p_type.set_defaults(func=cmd_type)

    args = parser.parse_args()
    try:
        args.func(args)
    except Exception as exc:  # noqa: BLE001
        _result(False, None, {"type": type(exc).__name__, "message": str(exc)})
        sys.exit(1)


if __name__ == "__main__":
    main()
