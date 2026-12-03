import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand } from "../bridge.js";
import { ok } from "../result.js";
import { getEffectsIndex } from "../effects-index.js";
const compRef = z.union([z.string(), z.number()]).optional().describe("合成名或 1-based 序号；省略则用当前激活合成");
defineTool({
    name: "aee_project_summary",
    description: "工程总览：所有合成、素材、文件夹的列表（含 id、名称、类型、尺寸、时长、帧率、源文件路径）。",
    schema: {},
    handler: async () => {
        const result = await sendCommand("aee_project_summary", {}, { timeoutMs: 30_000 });
        return result;
    },
});
defineTool({
    name: "aee_comp_dump",
    description: "合成结构：图层数组，每层含 index、name、type、inPoint、outPoint、parent、3D、是否调整层、效果列表（matchName/name/enabled）、变换当前值、是否有表达式、关键帧总数。depth=1 只给基础信息。",
    schema: {
        comp: compRef,
        depth: z.number().int().min(1).max(3).optional().describe("1=基础，2=含变换与效果（默认），3=两层都含"),
    },
    handler: async (args) => sendCommand("aee_comp_dump", args, { timeoutMs: 30_000 }),
});
defineTool({
    name: "aee_prop_get",
    description: '读单个属性：当前值、表达式文本、expressionError、关键帧数组 [{time,value,inInterp,outInterp,easeIn[],easeOut[]}]。path 例：Layer("标题").Transform.Position',
    schema: {
        path: z.string().describe('属性路径，例 Layer("标题").Transform.Position'),
        comp: compRef,
        time: z.number().optional().describe("可选：读该时间点的值"),
    },
    handler: async (args) => sendCommand("aee_prop_get", args, { timeoutMs: 30_000 }),
});
defineTool({
    name: "aee_effect_schema",
    description: "枚举某图层某个效果的全部属性：matchName、名称、值类型、当前值、最小/最大值、能否设关键帧、能否写表达式。第三方插件参数名不用猜。",
    schema: {
        comp: compRef,
        layer: z.union([z.string(), z.number()]).describe("图层名或 1-based 序号"),
        effectIndex: z.union([z.string(), z.number()]).optional().describe("效果 1-based 序号或效果名/matchName"),
        effect: z.union([z.string(), z.number()]).optional().describe("effectIndex 的别名"),
    },
    handler: async (args) => sendCommand("aee_effect_schema", args, { timeoutMs: 30_000 }),
});
defineTool({
    name: "aee_effects_index",
    description: "遍历 app.effects 输出 displayName / matchName / category，并缓存到 data/effects_index.json。refresh=true 强制重新枚举（装完插件后必须先刷新）。",
    schema: {
        refresh: z.boolean().optional().describe("true=忽略缓存重新枚举"),
    },
    handler: async (args) => {
        const cache = await getEffectsIndex(!!args.refresh);
        if (!cache) {
            return {
                ok: false,
                data: null,
                error: { code: "AE_NOT_READY", message: "无法从 AE 枚举效果", hint: "先 aee_ping 确认桥在线。" },
                undo_id: null,
            };
        }
        return ok({ count: cache.count, updatedAt: cache.updatedAt, effects: cache.effects });
    },
});
defineTool({
    name: "aee_selection",
    description: "当前选中的图层/工程项与选中属性（含可复用路径）。",
    schema: {},
    handler: async () => sendCommand("aee_selection", {}, { timeoutMs: 30_000 }),
});
