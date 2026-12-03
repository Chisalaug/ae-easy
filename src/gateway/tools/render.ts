import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand } from "../bridge.js";
import { PROJECT_ROOT } from "../paths.js";
import { ok, fail, AeeResult } from "../result.js";

const FFMPEG = path.join(PROJECT_ROOT, ".tools", "ffmpeg", "bin", "ffmpeg.exe");
const FFPROBE = path.join(PROJECT_ROOT, ".tools", "ffmpeg", "bin", "ffprobe.exe");
const ROUNDS_FILE = path.join(PROJECT_ROOT, "data", "compare_rounds.json");
const WORK_DIR = path.join(PROJECT_ROOT, "work", "render");

function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function run(args: string[]): { code: number; out: string; err: string } {
  const proc = spawnSync(FFMPEG, args, { encoding: "utf8", timeout: 600_000, windowsHide: true });
  const err = [proc.stderr ?? "", proc.error ? String(proc.error) : ""].filter(Boolean).join("\n");
  return { code: proc.status ?? 1, out: proc.stdout ?? "", err };
}

function probeSize(file: string): { width: number; height: number } | null {
  try {
    const out = execFileSync(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file], { encoding: "utf8" });
    const parsed = JSON.parse(out) as { streams?: Array<{ width: number; height: number }> };
    const s = parsed.streams?.[0];
    return s ? { width: s.width, height: s.height } : null;
  } catch {
    return null;
  }
}

function loadRounds(): Record<string, number> {
  try {
    return JSON.parse(fs.readFileSync(ROUNDS_FILE, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

function bumpRound(key: string): number {
  const rounds = loadRounds();
  rounds[key] = (rounds[key] ?? 0) + 1;
  ensureDir(path.dirname(ROUNDS_FILE));
  fs.writeFileSync(ROUNDS_FILE, JSON.stringify(rounds, null, 2), "utf8");
  return rounds[key];
}

defineTool({
  name: "aee_render_frames",
  description: "渲染合成指定时间点的单帧 PNG（comp.saveFrameToPng）。返回每帧绝对路径与尺寸。",
  schema: {
    comp: z.union([z.string(), z.number()]).optional(),
    times: z.array(z.number()).min(1).max(60),
    outDir: z.string().optional().describe("默认 work/render/<comp>_<时间戳>"),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const outDir = args.outDir ?? path.join(WORK_DIR, `${String(args.comp ?? "comp")}_${stamp()}`);
    ensureDir(outDir);
    const result = await sendCommand<Record<string, unknown>>(
      "aee_render_frames",
      { comp: args.comp, times: args.times, outDir },
      { timeoutMs: 120_000 },
    );
    return result;
  },
});

defineTool({
  name: "aee_compare",
  description:
    "用 ffmpeg ssim 比较参考帧与渲染帧，生成左右并排对比图。默认阈值 0.8；同一对图最多迭代 5 轮，超限返回 ITERATION_LIMIT。",
  schema: {
    ref: z.string().describe("参考图（教程关键帧）绝对路径"),
    out: z.string().describe("渲染图绝对路径"),
    ssimMin: z.number().min(0).max(1).optional(),
    label: z.string().optional(),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    if (!fs.existsSync(args.ref) || !fs.existsSync(args.out)) {
      return fail("NOT_FOUND", "参考图或渲染图不存在", "先 aee_render_frames 出图，再核对 ref 路径。");
    }
    const key = `${path.basename(args.ref)}|${path.basename(args.out)}`;
    const rounds = bumpRound(key);
    if (rounds > 5) {
      return fail("ITERATION_LIMIT", `同一对图已超过 5 轮迭代上限（本次第 ${rounds} 次）`, "停止迭代，把 SSIM 与差异图交给用户，说明还差在哪里（构图/颜色/特效强度）。");
    }
    const size = probeSize(args.out) ?? probeSize(args.ref) ?? { width: 1280, height: 720 };
    const w = size.width - (size.width % 2);
    const h = size.height - (size.height % 2);
    const ssimLog = path.join(path.dirname(args.out), `ssim_${stamp()}.log`);
    const cmp = run([
      "-hide_banner", "-y", "-i", args.ref, "-i", args.out,
      "-filter_complex",
      `[0:v]scale=${w}:${h},format=yuv420p,setsar=1[a];[1:v]scale=${w}:${h},format=yuv420p,setsar=1[b];[a][b]ssim`,
      "-f", "null", "-",
    ]);
    const text = `${cmp.out}\n${cmp.err}`;
    const match = text.match(/All:([0-9.]+)/);
    const ssim = match ? Number(match[1]) : null;
    fs.writeFileSync(ssimLog, text, "utf8");
    const diffImage = path.join(path.dirname(args.out), `${path.basename(args.out, path.extname(args.out))}_compare.png`);
    const stack = run([
      "-hide_banner", "-v", "error", "-y", "-i", args.ref, "-i", args.out,
      "-filter_complex",
      `[0:v]scale=${w}:${h},format=yuv420p,setsar=1[a];[1:v]scale=${w}:${h},format=yuv420p,setsar=1[b];[a][b]hstack=inputs=2`,
      "-frames:v", "1", diffImage,
    ]);
    const threshold = args.ssimMin ?? 0.8;
    const passed = ssim !== null && ssim >= threshold;
    return ok({
      ssim,
      threshold,
      passed,
      round: rounds,
      roundsLeft: Math.max(0, 5 - rounds),
      diffImage: fs.existsSync(diffImage) ? diffImage : null,
      ssimLog,
      stackOk: stack.code === 0,
      note: passed ? "达到阈值" : "未达标：可调整构图/颜色/特效强度后再渲染，最多 5 轮。",
    });
  },
});

defineTool({
  name: "aee_render_preview",
  description: "低分辨率整段预览：按 0.5s 采样渲染，再合成 mp4，用于确认动画节奏。",
  schema: {
    comp: z.union([z.string(), z.number()]).optional(),
    scale: z.number().min(0.1).max(1).optional().describe("缩放，默认 0.5"),
    sampleStep: z.number().min(0.1).max(5).optional().describe("采样间隔秒，默认 0.5"),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const scale = args.scale ?? 0.5;
    const step = args.sampleStep ?? 0.5;
    const dir = ensureDir(path.join(WORK_DIR, `preview_${String(args.comp ?? "comp")}_${stamp()}`));
    // 采样时间由网关算：先取合成时长
    const dump = await sendCommand<{ comp: { duration: number; frameRate: number } }>("aee_comp_dump", { comp: args.comp, depth: 0 }, { timeoutMs: 30_000 });
    if (!dump.ok || !dump.data) return dump;
    const duration = Number(dump.data.comp.duration);
    const times: number[] = [];
    for (let t = 0; t < duration && times.length < 120; t += step) times.push(Number(t.toFixed(2)));
    const frames = await sendCommand<{ comp: string; width: number; height: number; frames: Array<{ time: number; path: string; exists: boolean }> }>(
      "aee_render_frames",
      { comp: args.comp, times, outDir: dir },
      { timeoutMs: 180_000 },
    );
    if (!frames.ok || !frames.data) return frames;
    const outMp4 = path.join(dir, "preview.mp4");
    const w = Math.max(2, Math.round((frames.data.width * scale) / 2) * 2);
    const listFile = path.join(dir, "frames.txt");
    const ordered = [...frames.data.frames].sort((a, b) => a.time - b.time);
    fs.writeFileSync(listFile, ordered.map((f) => `file '${f.path.replace(/\\/g, "/")}'`).join("\n") + "\n", "utf8");
    const concat = run([
      "-y", "-f", "concat", "-safe", "0", "-i", listFile,
      "-vf", `scale=${w}:-2`, "-r", String(Math.round(1 / step)), "-c:v", "libx264", "-pix_fmt", "yuv420p", outMp4,
    ]);
    if (concat.code !== 0 || !fs.existsSync(outMp4)) {
      return fail("RENDER_FAILED", `预览编码失败：${concat.err.slice(-400)}`, "检查 ffmpeg 是否能读 PNG 序列。");
    }
    return ok({ preview: outMp4, framesDir: dir, frameCount: frames.data.frames.length, scale, sampleStep: step, duration });
  },
});



