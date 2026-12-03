import { z } from "zod";
import { defineTool } from "../tools.js";
import { checkPlugins, readPluginStatus } from "../plugins.js";
import { ok, fail } from "../result.js";
defineTool({
    name: "aee_plugin_check",
    description: "对照 registry/plugins.json 与 effects_index 检查插件安装状态，输出 data/plugins_status.json。刷新 effects_index 时传 refresh:true。",
    schema: {
        refresh: z.boolean().optional().describe("true 时先重新枚举 AE 效果再比对"),
    },
    handler: async (args) => {
        try {
            const data = await checkPlugins(!!args.refresh);
            return ok(data);
        }
        catch (error) {
            return fail("PLUGIN_CHECK_FAILED", String(error instanceof Error ? error.message : error), "确认 registry/plugins.json 存在且 AE 已启动。");
        }
    },
});
defineTool({
    name: "aee_plugins_status",
    description: "读取上次 aee_plugin_check 写入的 data/plugins_status.json。",
    schema: {},
    handler: async () => {
        const data = readPluginStatus();
        if (!data)
            return fail("NOT_FOUND", "还没有插件检查结果", "先调用 aee_plugin_check。");
        return ok(data);
    },
});
