import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { defineTool } from "../tools.js";
import { PROJECT_ROOT } from "../paths.js";
import { ok, fail, AeeResult } from "../result.js";
import { checkPlugins } from "../plugins.js";
import { appendMissingPlugin, officialUrlFor } from "../missing.js";

const SCRIPT = path.join(PROJECT_ROOT, "tools", "tutorial_analyze.py");

interface AnalyzePayload {
  outDir: string;
  manifest: string;
  planTemplate: string;
  frameCount: number;
  detectedPlugins: string[];
  missingPlugins: string[];
  transcript: string | null;
  notes: string[];
}

defineTool({
  name: "aee_tutorial_analyze",
  description:
    "解析 AE 教程视频：ffprobe → 场景关键帧+每2秒补帧（≤60张，宽1280）→ OCR → 可选语音转写/运动分析/视觉描述 → manifest.json + plan_template.md，并做插件预检。",
  schema: {
    video: z.string().describe("视频绝对路径"),
    outDir: z.string().optional().describe("输出目录，默认 work/tutorial/<视频名>"),
    maxFrames: z.number().int().min(1).max(60).optional(),
  },
  handler: async (args): Promise<AeeResult<AnalyzePayload>> => {
    if (!fs.existsSync(args.video)) return fail("NOT_FOUND", `视频不存在：${args.video}`, "确认路径后重试。");
    const outDir = args.outDir ?? path.join(PROJECT_ROOT, "work", "tutorial", path.basename(args.video, path.extname(args.video)));
    await checkPlugins(false).catch(() => undefined);
    let raw = "";
    try {
      raw = execFileSync(
        "python",
        [
          SCRIPT,
          "--video", args.video,
          "--out", outDir,
          "--status", path.join(PROJECT_ROOT, "data", "plugins_status.json"),
          "--registry", path.join(PROJECT_ROOT, "registry", "plugins.json"),
          "--max-frames", String(args.maxFrames ?? 60),
        ],
        { cwd: PROJECT_ROOT, encoding: "utf8", timeout: 900_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      );
    } catch (error) {
      return fail("TUTORIAL_FAILED", String(error), "检查 ffmpeg/ffprobe 是否在 .tools/ffmpeg/bin，OCR 依赖是否安装（pip install rapidocr-onnxruntime）。");
    }
    const last = raw.trim().split(/\r?\n/).pop() ?? "";
    let parsed: { ok: boolean; data: AnalyzePayload | null; error: { message?: string } | null };
    try {
      parsed = JSON.parse(last);
    } catch {
      return fail("TUTORIAL_FAILED", `解析器输出无法解析：${raw.slice(-500)}`);
    }
    if (!parsed.ok || !parsed.data) {
      return fail("TUTORIAL_FAILED", parsed.error?.message ?? "解析失败");
    }
    const data = parsed.data;
    if (data.missingPlugins.length) {
      for (const plugin of data.missingPlugins) {
        const official = officialUrlFor(plugin);
        appendMissingPlugin({
          plugin,
          purpose: "教程解析预检发现视频用到该插件",
          neededAt: "aee_tutorial_analyze",
          officialUrl: official.url,
        });
      }
      return {
        ok: false,
        data,
        error: {
          code: "PLUGIN_MISSING",
          message: `教程用到了未安装的插件：${data.missingPlugins.join("、")}`,
          hint: "先让用户安装并重启 AE，再 aee_plugin_check {refresh:true} 后重新解析；manifest.json 与关键帧已生成，可先看 plan_template.md。",
        },
        undo_id: null,
      };
    }
    return ok(data);
  },
});
