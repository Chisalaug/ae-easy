"""AE EASY 教程视频解析流水线。

python tools/tutorial_analyze.py --video <mp4> --out <dir> [--status data/plugins_status.json] [--registry registry/plugins.json] [--max-frames 60]

输出：outDir 下 manifest.json、关键帧 jpg、motion.json、plan_template.md
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FFMPEG = os.path.join(ROOT, ".tools", "ffmpeg", "bin", "ffmpeg.exe")
FFPROBE = os.path.join(ROOT, ".tools", "ffmpeg", "bin", "ffprobe.exe")


def run(cmd, timeout=600):
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    return proc.returncode, proc.stdout, proc.stderr


def probe(path):
    code, out, err = run([FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path], timeout=60)
    if code != 0:
        raise RuntimeError(f"ffprobe 失败：{err[-500:]}")
    data = json.loads(out)
    vs = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if not vs:
        raise RuntimeError("没有视频流")
    fps = vs.get("avg_frame_rate") or "30/1"
    try:
        num, den = fps.split("/")
        fps_val = float(num) / float(den or 1)
    except Exception:
        fps_val = 30.0
    return {
        "duration": float(data.get("format", {}).get("duration") or vs.get("duration") or 0),
        "width": int(vs.get("width") or 0),
        "height": int(vs.get("height") or 0),
        "fps": round(fps_val, 3),
        "codec": vs.get("codec_name"),
    }


def scene_times(video, threshold=4.0):
    """ffmpeg scdet 的优点：只在真正的硬切处报时间点。"""
    code, _, err = run([FFMPEG, "-i", video, "-vf", f"scdet=threshold={threshold}", "-f", "null", "-"])
    return [float(m) for m in re.findall(r"lavfi\.scd\.time: ([0-9.]+)", err)]


def extract_at_times(video, times, workdir):
    os.makedirs(workdir, exist_ok=True)
    frames = []
    for idx, t in enumerate(times):
        dst = os.path.join(workdir, f"scene_{idx:05d}.jpg")
        code, _, err = run([
            FFMPEG, "-y", "-ss", f"{t:.3f}", "-i", video,
            "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", dst,
        ], timeout=120)
        if code == 0 and os.path.exists(dst):
            frames.append((t, dst))
    return frames


def extract_uniform_frames(video, workdir, step=2.0, duration=0.0):
    os.makedirs(workdir, exist_ok=True)
    pattern = os.path.join(workdir, "uniform_%05d.jpg")
    code, _, err = run([
        FFMPEG, "-y", "-i", video,
        "-vf", f"fps=1/{step},scale=1280:-2",
        "-q:v", "3", pattern,
    ])
    files = sorted(f for f in os.listdir(workdir) if f.startswith("uniform_") and f.endswith(".jpg"))
    return [(i * step, os.path.join(workdir, f)) for i, f in enumerate(files)]


def pick_frames(scene, uniform, max_frames=60):
    merged = []
    seen = []
    for t, p in sorted(scene + uniform):
        if any(abs(t - s) < 0.6 for s in seen):
            continue
        seen.append(t)
        merged.append((t, p))
    if len(merged) <= max_frames:
        return merged
    stride = len(merged) / float(max_frames)
    return [merged[int(i * stride)] for i in range(max_frames)]


def copy_named(frames, outdir):
    os.makedirs(outdir, exist_ok=True)
    named = []
    for t, src in frames:
        name = f"f_{t:07.2f}s.jpg"
        dst = os.path.join(outdir, name)
        with open(src, "rb") as fsrc, open(dst, "wb") as fdst:
            fdst.write(fsrc.read())
        named.append({"t": round(t, 2), "path": name, "abs": dst})
    return named


def ocr_frames(named):
    try:
        from rapidocr_onnxruntime import RapidOCR
    except Exception as exc:  # noqa: BLE001
        return [], f"OCR 不可用：{exc}"
    engine = RapidOCR()
    for frame in named:
        texts = []
        try:
            res, _ = engine(frame["abs"])
            for item in res or []:
                text = str(item[1]).strip()
                score = float(item[2])
                if score >= 0.45 and text:
                    texts.append(text)
        except Exception:
            pass
        frame["ocr"] = texts
    return named, None


PARAM_PATTERNS = [
    re.compile(r"(?i)(intensity|opacity|scale|position|rotation|blur|glow|radius|amount|speed|frequency|size)\s*[:=]?\s*[0-9]+(?:\.[0-9]+)?"),
    re.compile(r"(?i)(x|y)\s*[:=]?\s*[0-9]+"),
]


def extract_params(texts):
    found = []
    for text in texts:
        for pattern in PARAM_PATTERNS:
            found.extend(m.group(0) for m in pattern.finditer(text))
    seen = []
    for item in found:
        if item.lower() not in [s.lower() for s in seen]:
            seen.append(item)
    return seen


def transcribe(video):
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception:
        return None, "faster-whisper 未安装，跳过语音转文字"
    try:
        model = WhisperModel("small", device="cpu", compute_type="int8")
        segments, _info = model.transcribe(video, language=None)
        return [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segments], None
    except Exception as exc:  # noqa: BLE001
        return None, f"转写失败：{exc}"


def motion_analysis(named, outdir):
    try:
        import numpy as np
        from PIL import Image
    except Exception as exc:  # noqa: BLE001
        return [], f"motion 依赖缺失：{exc}"
    result = []
    prev = None
    for frame in named:
        img = Image.open(frame["abs"]).convert("L").resize((320, 180))
        arr = np.asarray(img, dtype=np.int16)
        if prev is not None:
            diff = np.abs(arr - prev)
            mask = diff > 18
            ratio = float(mask.mean())
            if ratio > 0.01:
                ys, xs = np.where(mask)
                box = [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]
            else:
                box = None
            result.append({"t": frame["t"], "changedRatio": round(ratio, 4), "bbox": box, "meanDiff": round(float(diff.mean()), 2)})
        prev = arr
    with open(os.path.join(outdir, "motion.json"), "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
    return result, None


def load_registry(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def detect_plugins(texts, registry, statuses):
    installed_blobs = []
    if statuses:
        for s in statuses.get("plugins", []):
            if s.get("status") == "installed":
                installed_blobs.append(s["name"].lower())
                installed_blobs.extend(str(e).lower() for e in (s.get("matchedEffects") or []))
    installed_blob = " | ".join(installed_blobs)
    detected = []
    missing = []
    rules = list(registry.get("plugins", [])) + list(registry.get("tutorial_common", []))
    blob = "\n".join(texts).lower()
    for rule in rules:
        keywords = [k.lower() for k in rule.get("keywords", [])]
        if not any(k in blob for k in keywords):
            continue
        name = rule["name"]
        if name not in detected:
            detected.append(name)
        installed = any(k in installed_blob for k in keywords)
        if not installed and name not in missing:
            missing.append(name)
    return detected, missing


def vision_describe(named, config):
    endpoint = (config or {}).get("vision_endpoint")
    key = (config or {}).get("vision_key")
    if not endpoint:
        return "未配置 vision_endpoint"
    import base64
    import urllib.request

    for frame in named:
        try:
            with open(frame["abs"], "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode()
            body = json.dumps({
                "model": (config or {}).get("vision_model", "gpt-4o-mini"),
                "messages": [{"role": "user", "content": [
                    {"type": "text", "text": "描述这张 After Effects 教程截图的界面、面板、参数值与可见插件名，中文，120 字以内。"},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                ]}],
            }).encode()
            req = urllib.request.Request(endpoint, data=body, headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode())
            frame["describe"] = data["choices"][0]["message"]["content"]
        except Exception as exc:  # noqa: BLE001
            frame["describe"] = f"(vision 调用失败: {exc})"
    return None


PLAN_TEMPLATE = """# 效果拆解表（Agent 填完才允许操作 AE）

视频：{video}
时长：{duration}s / {width}x{height} @ {fps}fps

| 时间点 | 图层 | 效果或属性 | 数值 | 关键帧与曲线 | 表达式 | 需要的插件 |
| --- | --- | --- | --- | --- | --- | --- |
{rows}

## 参考信息
- 检测到的插件：{detected}
- 缺失插件：{missing}
- 关键帧文件：见 manifest.json 的 frames[].path
- 运动分析：motion.json（changedRatio 越高表示画面变化越大）
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--status", default=os.path.join(ROOT, "data", "plugins_status.json"))
    parser.add_argument("--registry", default=os.path.join(ROOT, "registry", "plugins.json"))
    parser.add_argument("--config", default=os.path.join(ROOT, "data", "config.json"))
    parser.add_argument("--max-frames", type=int, default=60)
    args = parser.parse_args()

    video = os.path.abspath(args.video)
    outdir = os.path.abspath(args.out)
    frames_dir = os.path.join(outdir, "frames")
    os.makedirs(frames_dir, exist_ok=True)

    info = probe(video)
    raw_dir = os.path.join(outdir, "_raw")
    scene_ts = scene_times(video)
    scene = extract_at_times(video, scene_ts, os.path.join(raw_dir, "scene"))
    uniform = extract_uniform_frames(video, os.path.join(raw_dir, "uniform"), 2.0, info["duration"])
    picked = pick_frames(scene, uniform, args.max_frames)
    named = copy_named(picked, frames_dir)

    named, ocr_error = ocr_frames(named)
    transcript, transcript_note = transcribe(video)
    motion, motion_error = motion_analysis(named, outdir)

    all_text = []
    for frame in named:
        all_text.extend(frame.get("ocr", []))
    for seg in transcript or []:
        all_text.append(seg["text"])
    detected, missing = detect_plugins(all_text, load_registry(args.registry), _read_json(args.status))

    config = _read_json(args.config) or {}
    vision_note = None
    if config.get("vision_endpoint"):
        vision_note = vision_describe(named, config)

    for frame in named:
        frame.pop("abs", None)
        frame["params"] = extract_params(frame.get("ocr", []))

    manifest = {
        "video": video,
        "duration": round(info["duration"], 2),
        "width": info["width"],
        "height": info["height"],
        "fps": info["fps"],
        "frames": named,
        "frameCount": len(named),
        "transcript": transcript,
        "detected_plugins": detected,
        "missing_plugins": missing,
        "generatedAt": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
        "notes": [n for n in [ocr_error, transcript_note, motion_error, vision_note] if n],
    }
    with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)

    rows = []
    for frame in named:
        param_text = " / ".join(frame.get("params", [])) or "待填"
        ocr_text = " ".join(frame.get("ocr", [])[:4]) or "（无 OCR 文本）"
        rows.append(f"| {frame['t']}s | 待填 | {ocr_text} | {param_text} | 待填 | 待填 | {', '.join(detected) or '待填'} |")
    with open(os.path.join(outdir, "plan_template.md"), "w", encoding="utf-8") as fh:
        fh.write(PLAN_TEMPLATE.format(
            video=video, duration=manifest["duration"], width=info["width"], height=info["height"],
            fps=info["fps"], rows="\n".join(rows) or "| - | - | - | - | - | - | - |",
            detected=", ".join(detected) or "无", missing=", ".join(missing) or "无",
        ))

    print(json.dumps({
        "ok": True,
        "data": {
            "outDir": outdir,
            "manifest": os.path.join(outdir, "manifest.json"),
            "planTemplate": os.path.join(outdir, "plan_template.md"),
            "frameCount": len(named),
            "detectedPlugins": detected,
            "missingPlugins": missing,
            "transcript": "ok" if transcript else None,
            "notes": manifest["notes"],
        },
        "error": None,
    }, ensure_ascii=False))


def _read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "data": None, "error": {"type": type(exc).__name__, "message": str(exc)}}, ensure_ascii=False))
        sys.exit(1)
