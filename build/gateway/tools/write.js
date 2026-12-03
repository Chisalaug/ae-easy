import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand } from "../bridge.js";
import { fail } from "../result.js";
import { getEffectsIndex, findEffectCandidates } from "../effects-index.js";
import { recordUndo, dropUndone } from "../undo.js";
import { officialUrlFor, appendMissingPlugin } from "../missing.js";
const compRef = z.union([z.string(), z.number()]).optional();
const layerRef = z.union([z.string(), z.number()]);
function finish(result) {
    if (result.ok)
        recordUndo(result.undo_id);
    return result;
}
defineTool({
    name: "aee_comp_create",
    description: "新建合成（1920x1080 / 10s / 30fps 为默认），返回合成 id、名称与尺寸。",
    schema: {
        name: z.string().describe("合成名"),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        duration: z.number().positive().optional().describe("秒"),
        frameRate: z.number().positive().optional(),
        pixelAspect: z.number().positive().optional(),
        bgColor: z.array(z.number().int().min(0).max(255)).length(3).optional().describe("RGB 0-255"),
    },
    handler: async (args) => finish(await sendCommand("aee_comp_create", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_layer_add",
    description: "加图层：text / shape / solid / adjustment / null / camera / light / footage / precomp。text 支持 text 与 textOptions(fontSize/fillColor/font)，precomp+layers 会对这些图层做预合成。",
    schema: {
        comp: compRef.describe("合成名或序号"),
        type: z.enum(["text", "shape", "solid", "adjustment", "null", "camera", "light", "footage", "precomp"]),
        name: z.string().optional(),
        text: z.string().optional(),
        textOptions: z
            .object({
            fontSize: z.number().optional(),
            fillColor: z.array(z.number()).length(3).optional().describe("RGB 0-255"),
            font: z.string().optional(),
            justification: z.number().optional(),
        })
            .optional(),
        color: z.array(z.number()).length(3).optional().describe("solid/背景色 RGB 0-1"),
        width: z.number().optional(),
        height: z.number().optional(),
        duration: z.number().optional(),
        position: z.array(z.number()).optional(),
        itemId: z.number().optional(),
        path: z.string().optional().describe("footage 源文件路径（会导入）"),
        layers: z.array(layerRef).optional().describe("precomp：要预合成的图层"),
        startTime: z.number().optional(),
        inPoint: z.number().optional(),
        outPoint: z.number().optional(),
        threeDLayer: z.boolean().optional(),
    },
    handler: async (args) => finish(await sendCommand("aee_layer_add", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_layer_set",
    description: "改图层：名称、入点/出点/起始时间、父级、3D、混合模式、运动模糊、shy/locked。",
    schema: {
        comp: compRef,
        layer: layerRef,
        props: z
            .object({
            name: z.string().optional(),
            inPoint: z.number().optional(),
            outPoint: z.number().optional(),
            startTime: z.number().optional(),
            threeDLayer: z.boolean().optional(),
            blendMode: z.string().optional(),
            parent: z.union([z.string(), z.number(), z.null()]).optional(),
            motionBlur: z.boolean().optional(),
            shy: z.boolean().optional(),
            locked: z.boolean().optional(),
        })
            .describe("要修改的属性"),
    },
    handler: async (args) => finish(await sendCommand("aee_layer_set", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_effect_add",
    description: "给图层加效果：优先传 matchName；传 name 时用 effects_index 做模糊匹配。匹配不到返回 PLUGIN_MISSING 并写入 data/missing_plugins.md。",
    schema: {
        comp: compRef,
        layer: layerRef,
        name: z.string().optional().describe("效果显示名，例如 Glow / S_Glow / Sapphire Glow"),
        matchName: z.string().optional().describe("精确 matchName，例如 S_Glow"),
    },
    handler: async (args) => {
        let matchName = args.matchName;
        let resolvedFrom = null;
        if (!matchName) {
            if (!args.name)
                return fail("BAD_ARGS", "需要 name 或 matchName");
            const index = await getEffectsIndex(false);
            const candidates = index ? findEffectCandidates(args.name, index.effects, 5) : [];
            if (candidates.length === 0 || candidates[0].score < 60) {
                const official = officialUrlFor(args.name);
                appendMissingPlugin({
                    plugin: args.name,
                    purpose: `在图层 "${String(args.layer)}" 上添加效果`,
                    neededAt: "aee_effect_add",
                    officialUrl: official.url,
                });
                return fail("PLUGIN_MISSING", `需要插件/效果：${args.name}`, `effects_index 里没有匹配项。请安装并提供：${official.name}（${official.url}）。装完重启 AE，再调用 aee_effects_index {refresh:true} 后重试。本条已写入 data/missing_plugins.md。`);
            }
            matchName = candidates[0].matchName;
            resolvedFrom = candidates.map((c) => `${c.displayName}(${c.matchName})`).join(" | ");
        }
        const result = await sendCommand("aee_effect_add", { ...args, matchName }, { timeoutMs: 30_000 });
        if (!result.ok && result.error && /invalid|not found|无法|找不到|undefined/i.test(result.error.message)) {
            const official = officialUrlFor(args.name ?? matchName ?? "");
            appendMissingPlugin({
                plugin: args.name ?? matchName ?? "(unknown)",
                purpose: `在图层 "${String(args.layer)}" 上添加效果`,
                neededAt: "aee_effect_add",
                officialUrl: official.url,
            });
            return fail("PLUGIN_MISSING", `需要插件/效果：${args.name ?? matchName}`, `AE 拒绝添加：${result.error.message}。确认插件已安装并重启 AE，然后 aee_effects_index {refresh:true}。`);
        }
        if (result.ok && resolvedFrom) {
            result.data.resolvedFrom = resolvedFrom;
        }
        return finish(result);
    },
});
defineTool({
    name: "aee_prop_set",
    description: "设置属性值（path 例 Layer(\"标题\").Transform.Position）；带 time 且已有关键帧时用 setValueAtTime。",
    schema: {
        path: z.string(),
        value: z.any().describe("数字、数组或字符串，取决于属性类型"),
        comp: compRef,
        time: z.number().optional(),
    },
    handler: async (args) => finish(await sendCommand("aee_prop_set", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_expression_set",
    description: "写表达式并立即读回 expressionError；有错原样返回 EXPRESSION_ERROR，让 Agent 自己改。传空字符串清除表达式。",
    schema: {
        path: z.string(),
        expression: z.string(),
        comp: compRef,
    },
    handler: async (args) => {
        const result = await sendCommand("aee_expression_set", args, { timeoutMs: 30_000 });
        if (!result.ok)
            return result;
        recordUndo(result.undo_id);
        const data = result.data;
        if (data && data.expressionError) {
            return {
                ok: false,
                data,
                error: {
                    code: "EXPRESSION_ERROR",
                    message: data.expressionError,
                    hint: "表达式语法错误。修改表达式后重新调用 aee_expression_set；错误文本即 AE 原文。",
                },
                undo_id: result.undo_id,
            };
        }
        return result;
    },
});
defineTool({
    name: "aee_keyframes_set",
    description: "给属性写一组关键帧（默认先清空原有键）。keys 为 [{t,v}]，t 单位为秒。",
    schema: {
        path: z.string(),
        keys: z.array(z.object({ t: z.number(), v: z.any() })).min(1),
        keepExisting: z.boolean().optional().describe("为 true 时在已有键上追加"),
        comp: compRef,
    },
    handler: async (args) => finish(await sendCommand("aee_keyframes_set", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_ease_set",
    description: "直接设置某个关键帧的入/出缓动（speed 单位/秒，influence 0.1-100），走 setTemporalEaseAtKey。",
    schema: {
        path: z.string(),
        keyIndex: z.number().int().min(1),
        in: z.object({ speed: z.number(), influence: z.number() }).optional(),
        out: z.object({ speed: z.number(), influence: z.number() }).optional(),
        comp: compRef,
    },
    handler: async (args) => finish(await sendCommand("aee_ease_set", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_ease_preset",
    description: "把 CSS cubic-bezier 或内置预设（easeInOut/easeOutExpo/easeInExpo/easeOutBack/easeOutCubic/bounce/spring）应用到 from→to 关键帧区间。bounce/spring 用表达式实现。",
    schema: {
        path: z.string(),
        from: z.number().int().min(1).optional(),
        to: z.number().int().min(1).optional(),
        preset: z.enum(["easeInOut", "easeOutExpo", "easeInExpo", "easeOutBack", "easeOutCubic", "bounce", "spring"]).optional(),
        bezier: z.array(z.number()).length(4).optional().describe("cubic-bezier(x1,y1,x2,y2)"),
        comp: compRef,
    },
    handler: async (args) => finish(await sendCommand("aee_ease_preset", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_expression_control_add",
    description: "加表达式控制（slider/checkbox/color/angle/point/layer/dropdown），返回其属性路径供表达式引用。",
    schema: {
        comp: compRef,
        layer: layerRef,
        kind: z.enum(["slider", "checkbox", "color", "angle", "point", "layer", "dropdown"]).default("slider").describe("控制器类型，默认 slider"),
        name: z.string().optional().describe("控制器名称（也是表达式里的 effect 名）"),
        value: z.any().optional(),
    },
    handler: async (args) => finish(await sendCommand("aee_expression_control_add", args, { timeoutMs: 30_000 })),
});
defineTool({
    name: "aee_extendscript_run",
    description: "兜底：执行任意 ExtendScript（已包在撤销组里）。用 return 返回值；可访问 app / app.project。",
    schema: {
        code: z.string().describe("函数体代码，例如 var c=app.project.activeItem; return {name:c.name};"),
    },
    handler: async (args) => finish(await sendCommand("aee_extendscript_run", args, { timeoutMs: 60_000 })),
});
defineTool({
    name: "aee_undo",
    description: "回退到某次写入之前（传该次写入返回的 undo_id，桥会用该写入前的工程快照恢复）。不传 undo_id 时尝试退一步。",
    schema: {
        undo_id: z.string().optional(),
    },
    handler: async (args) => {
        const payload = {};
        if (args.undo_id)
            payload.undo_id = args.undo_id;
        const result = await sendCommand("aee_undo", payload, { timeoutMs: 60_000 });
        if (result.ok && args.undo_id)
            dropUndone(args.undo_id);
        return result;
    },
});
defineTool({
    name: "aee_backup",
    description: "手动备份当前工程：复制/另存为 <name>_bak_<时间戳>.aep 到 %TEMP%/ae-easy/backup。",
    schema: {
        name: z.string().optional().describe("备份文件名前缀，默认取工程名"),
    },
    handler: async (args) => sendCommand("aee_backup", args, { timeoutMs: 60_000 }),
});
