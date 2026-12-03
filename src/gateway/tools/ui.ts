import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand } from "../bridge.js";
import { PROJECT_ROOT } from "../paths.js";
import { ok, fail, AeeResult } from "../result.js";

const UI_LOG_DIR = path.join(PROJECT_ROOT, "data", "ui_log");
const UI_LOG_JSONL = path.join(UI_LOG_DIR, "ui_log.jsonl");
const COMMAND_IDS = path.join(PROJECT_ROOT, "data", "command_ids.json");
const UI_SCRIPT = path.join(PROJECT_ROOT, "tools", "ui_ops.py");

interface UiResult {
  ok: boolean;
  data: Record<string, unknown> | null;
  error: { type: string; message: string } | null;
}

function runUi(args: string[]): UiResult {
  try {
    const stdout = execFileSync("python", [UI_SCRIPT, ...args], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
    });
    const last = stdout.trim().split(/\r?\n/).pop() ?? "";
    return JSON.parse(last) as UiResult;
  } catch (error) {
    return { ok: false, data: null, error: { type: "PYTHON", message: String(error) } };
  }
}

function ensureLogDir(): void {
  fs.mkdirSync(UI_LOG_DIR, { recursive: true });
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function shot(tag: string): { path: string; bounds?: unknown } | null {
  ensureLogDir();
  const out = path.join(UI_LOG_DIR, `${stamp()}_${tag}.png`);
  const result = runUi(["screenshot", "--out", out]);
  if (!result.ok) return null;
  return { path: out, bounds: (result.data as Record<string, unknown>).bounds };
}

function writeUiLog(entry: Record<string, unknown>): void {
  ensureLogDir();
  fs.appendFileSync(UI_LOG_JSONL, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n", "utf8");
}

function commandIdCache(): Record<string, number> {
  try {
    const parsed = JSON.parse(fs.readFileSync(COMMAND_IDS, "utf8")) as { ids?: Record<string, number> };
    return parsed.ids ?? {};
  } catch {
    return {};
  }
}

function saveCommandIdCache(ids: Record<string, number>, language?: string): void {
  fs.mkdirSync(path.dirname(COMMAND_IDS), { recursive: true });
  fs.writeFileSync(
    COMMAND_IDS,
    JSON.stringify({ updatedAt: new Date().toISOString(), language: language ?? null, ids }, null, 2),
    "utf8",
  );
}

defineTool({
  name: "aee_ui_screenshot",
  description: "截取 AE 主窗口（先激活到前台），图片存到 data/ui_log/，返回绝对路径与窗口坐标。",
  schema: { tag: z.string().optional().describe("文件名后缀，便于识别") },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const info = runUi(["info"]);
    const captured = shot(args.tag ?? "shot");
    if (!captured) return fail("UI_ERROR", "截图失败", "确认已安装 pyautogui/pillow/pygetwindow，且 AE 正在运行。");
    writeUiLog({ action: "screenshot", ...captured });
    return ok({ path: captured.path, bounds: captured.bounds, window: info.data?.window ?? null, title: info.data?.title ?? null });
  },
});

defineTool({
  name: "aee_ui_click",
  description:
    "系统级点击（pyautogui，最后手段）。坐标默认是 AE 窗口内的相对坐标；操作前后各截一张图存入 data/ui_log/。destructive:true 且未 confirmed 时返回 NEED_CONFIRM。",
  schema: {
    x: z.number(),
    y: z.number(),
    relative: z.boolean().optional().describe("true=窗口内相对坐标（默认 true）"),
    destructive: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    if (args.destructive && !args.confirmed) {
      return fail("NEED_CONFIRM", "该点击可能删除内容，需要用户确认", "把点击位置和目标告诉用户，确认后带 confirmed:true 重试。");
    }
    const before = shot("before_click");
    const result = runUi(["click", "--x", String(Math.round(args.x)), "--y", String(Math.round(args.y)), ...(args.relative === false ? [] : ["--relative"])]);
    const after = shot("after_click");
    writeUiLog({ action: "click", args, before, after, result });
    if (!result.ok) return fail("UI_ERROR", result.error?.message ?? "点击失败", "确认 AE 在前台且坐标有效。");
    return ok({ clicked: result.data, before, after });
  },
});

defineTool({
  name: "aee_ui_hotkey",
  description: "系统级快捷键（pyautogui），例如 ctrl+s、ctrl+shift+z。含删除类按键时需 confirmed:true。",
  schema: {
    keys: z.string().describe("例如 ctrl+s / ctrl+shift+z"),
    destructive: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const danger = /\b(delete|backspace)\b/i.test(args.keys);
    if ((danger || args.destructive) && !args.confirmed) {
      return fail("NEED_CONFIRM", "快捷键可能删除内容，需要用户确认", "确认后带 confirmed:true 重试。");
    }
    const before = shot("before_hotkey");
    const result = runUi(["hotkey", "--keys", args.keys]);
    const after = shot("after_hotkey");
    writeUiLog({ action: "hotkey", args, before, after, result });
    if (!result.ok) return fail("UI_ERROR", result.error?.message ?? "快捷键失败", "确认 AE 在前台。");
    return ok({ hotkey: result.data, before, after });
  },
});

defineTool({
  name: "aee_ui_type",
  description: "系统级键入文本（pyautogui），用于给 AE 的输入框填字。",
  schema: { text: z.string() },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const before = shot("before_type");
    const result = runUi(["type", "--text", args.text]);
    const after = shot("after_type");
    writeUiLog({ action: "type", args, before, after, result });
    if (!result.ok) return fail("UI_ERROR", result.error?.message ?? "键入失败", "确认焦点在正确的输入框。");
    return ok({ typed: args.text, before, after });
  },
});

defineTool({
  name: "aee_menu_ids",
  description: "枚举菜单命令 id 并缓存到 data/command_ids.json（中文 UI 下菜单名是中文，例如「保存」「撤消」）。",
  schema: {
    names: z.array(z.string()).optional().describe("要查询的命令名；缺省时用内置常用命令表"),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    const names = args.names?.length
      ? args.names
      : ["保存", "撤消", "恢复", "导入", "新建合成", "合成设置", "添加到渲染队列", "渲染队列", "首选项"];
    const result = await sendCommand<{ language: string; ids: Record<string, number | null> }>(
      "aee_menu_ids",
      { names },
      { timeoutMs: 30_000 },
    );
    if (!result.ok || !result.data) return result;
    const cache = commandIdCache();
    for (const [name, id] of Object.entries(result.data.ids)) {
      if (id) cache[name] = id;
    }
    saveCommandIdCache(cache, result.data.language);
    return result;
  },
});

defineTool({
  name: "aee_menu_command",
  description: "通过 app.executeCommand 触发 AE 菜单命令（优先用 data/command_ids.json 缓存）。",
  schema: {
    name: z.string().optional().describe("菜单命令名（中文 UI 用中文）"),
    id: z.number().optional().describe("直接指定命令 id"),
  },
  handler: async (args): Promise<AeeResult<unknown>> => {
    let id = args.id;
    let name = args.name;
    if (!id && name) {
      const cache = commandIdCache();
      if (cache[name]) id = cache[name];
    }
    const before = shot("before_menu");
    const result = await sendCommand<Record<string, unknown>>(
      "aee_menu_command",
      { name, id },
      { timeoutMs: 30_000 },
    );
    const after = shot("after_menu");
    writeUiLog({ action: "menu_command", args, result, before, after });
    if (!result.ok) return result;
    const resolvedId = Number((result.data as Record<string, unknown>).id ?? id ?? 0);
    if (name && resolvedId) {
      const cache = commandIdCache();
      cache[name] = resolvedId;
      saveCommandIdCache(cache);
    }
    return result;
  },
});
