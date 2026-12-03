import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand, readStatus, bridgeLocations, CMD_DIR } from "../bridge.js";
import { PROJECT_ROOT } from "../paths.js";
import { ok, fail } from "../result.js";

defineTool({
    name: "aee_run_jsx",
    description: "直接执行磁盘上的 .jsx 脚本（$.evalFile），可附带 returnExpr 取回脚本写在 $.global 里的结果。用于大批量搭建/改写，避免把超长代码塞进 --json 里被命令行转义搞坏。",
    schema: {
        path: z.string().describe("jsx 绝对路径，例如 D:/build/build.jsx"),
        returnExpr: z.string().optional().describe("脚本执行后要取回的表达式，例如 $.global.REPORT"),
        timeoutMs: z.number().int().min(5_000).max(900_000).optional().describe("默认 300000（5 分钟），渲染类脚本可给 900000"),
    },
    handler: async (args) => {
        const file = path.resolve(args.path);
        if (!fs.existsSync(file)) {
            return fail("NOT_FOUND", `jsx 不存在：${file}`, "检查路径分隔符，用正斜杠或双反斜杠。");
        }
        return sendCommand(
            "aee_run_jsx",
            { path: file, returnExpr: args.returnExpr },
            { timeoutMs: args.timeoutMs ?? 300_000 },
        );
    },
});

defineTool({
    name: "aee_fonts_check",
    description: "验证字体名能不能被 AE 接受（AE 的 font 名不能含空格），返回实际生效的字体名。建文字层前先跑一次可避免「无法设置 font，包含无效字符」这类报错。",
    schema: {
        names: z.array(z.string()).min(1).max(20).describe("待验证字体名，例如 Arial Black / Arial-Black / MicrosoftYaHei"),
        comp: z.union([z.string(), z.number()]).optional().describe("借用哪个合成做测试；不传则临时建一个 64x64 合成"),
    },
    handler: async (args) => sendCommand("aee_fonts_check", { names: args.names, comp: args.comp }, { timeoutMs: 120_000 }),
});

defineTool({
    name: "aee_om_templates",
    description: "列出本机可用的输出模块模板（H.264/无损/PNG 序列等），用于 aee_render_comp 的 template 参数。",
    schema: {
        comp: z.union([z.string(), z.number()]).optional(),
    },
    handler: async (args) => sendCommand("aee_om_templates", { comp: args.comp }, { timeoutMs: 60_000 }),
});

defineTool({
    name: "aee_render_comp",
    description: "把整个合成渲染成成片（默认 H.264 5Mbps，带音频）。同步阻塞直到渲染结束，长片子请给足 timeoutMs（1080p 80s 带特效约 10-15 分钟）。",
    schema: {
        comp: z.union([z.string(), z.number()]).optional(),
        outFile: z.string().describe("输出绝对路径，例如 D:/out/AMV.mp4"),
        template: z.string().optional().describe("输出模块模板名，默认 H.264 - 匹配渲染设置 - 5 Mbps"),
        clearQueue: z.boolean().optional().describe("渲染前清空渲染队列，默认 true"),
        timeoutMs: z.number().int().min(10_000).max(1_800_000).optional().describe("默认 900000（15 分钟）"),
    },
    handler: async (args) => {
        const out = path.resolve(args.outFile);
        if (!/\.(mp4|mov|m4v)$/i.test(out)) {
            return fail("BAD_ARGS", "outFile 需要是 mp4/mov/m4v 扩展名", "配合 H.264 模板请用 .mp4。");
        }
        return sendCommand(
            "aee_render_comp",
            {
                comp: args.comp,
                outFile: out,
                template: args.template,
                clearQueue: args.clearQueue ?? true,
            },
            { timeoutMs: args.timeoutMs ?? 900_000 },
        );
    },
});

defineTool({
    name: "aee_bridge_doctor",
    description: "桥体检：心跳时间、待处理命令数、AE 是否被模态框卡住，并给出可执行的恢复建议。任何 BRIDGE_TIMEOUT 之后先跑这个。",
    schema: {},
    handler: async () => {
        const status = readStatus();
        const loc = bridgeLocations();
        let pending = 0;
        try {
            pending = fs.readdirSync(CMD_DIR).filter((f) => f.endsWith(".json")).length;
        }
        catch {
            pending = 0;
        }
        const bootScript = path.join(PROJECT_ROOT, "work", "boot", "aee-boot.jsx");
        const ageMs = status.ageMs;
        const stale = ageMs === null || ageMs > 8_000;
        const hints = [];
        if (status.timestamp === null) {
            hints.push("status.json 读不到：AE 没开，或桥面板没加载。执行 文件→脚本→运行脚本文件，跑 bridge/aee-bridge.jsx。");
        } else if (stale) {
            hints.push("心跳已停：AE 十有八九被模态对话框挡住（崩溃恢复、重复增效工具、保存确认）。把弹窗关掉，桥会自动恢复轮询。");
            hints.push(`兜底：手动跑 ${bootScript}（先设 $.global.aeeSilentBoot=true 再 evalFile bridge/aee-bridge.jsx）。`);
        }
        if (pending > 0) {
            hints.push(`命令行还有 ${pending} 条未消费，说明面板卡住或 AE 正在渲染；渲染期间不要再发新命令。`);
        }
        return ok({
            ...status,
            stale,
            pendingCommands: pending,
            bridgeRoot: loc.root,
            bootScript,
            hints,
        });
    },
});
