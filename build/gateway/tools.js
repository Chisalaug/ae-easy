import { z } from "zod";
import { fail } from "./result.js";
export const tools = [];
export function defineTool(def) {
    tools.push(def);
}
export function findTool(name) {
    return tools.find((t) => t.name === name);
}
export async function callTool(name, rawArgs) {
    const tool = findTool(name);
    if (!tool) {
        return fail("UNKNOWN_TOOL", `未知工具：${name}`, "GET /tools 或 aee list 查看可用工具名（统一前缀 aee_）。");
    }
    const parsed = z.object(tool.schema).safeParse(rawArgs ?? {});
    if (!parsed.success) {
        return fail("BAD_ARGS", `参数校验失败：${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`, "对照 GET /tools 返回的 inputSchema 修正参数。");
    }
    try {
        return await tool.handler(parsed.data);
    }
    catch (error) {
        return fail("INTERNAL", String(error instanceof Error ? error.message : error));
    }
}
/** Minimal zod -> JSON Schema converter (enough for GET /tools). */
export function zodToJsonSchema(schema) {
    const def = schema._def;
    const typeName = def.typeName;
    switch (typeName) {
        case "ZodObject": {
            const shape = typeof def.shape === "function" ? def.shape() : def.shape;
            const properties = {};
            const required = [];
            for (const [key, value] of Object.entries(shape)) {
                properties[key] = zodToJsonSchema(value);
                if (!value.isOptional())
                    required.push(key);
            }
            return { type: "object", properties, required, additionalProperties: false };
        }
        case "ZodOptional":
        case "ZodDefault":
            return zodToJsonSchema(def.innerType);
        case "ZodNullable":
            return zodToJsonSchema(def.innerType);
        case "ZodArray":
            return { type: "array", items: zodToJsonSchema(def.type) };
        case "ZodEnum":
            return { type: "string", enum: def.values };
        case "ZodUnion":
            return { anyOf: def.options.map((o) => zodToJsonSchema(o)) };
        case "ZodLiteral":
            return { const: def.value };
        case "ZodBoolean":
            return { type: "boolean" };
        case "ZodNumber": {
            const out = { type: "number" };
            for (const check of def.checks) {
                if (check.kind === "int")
                    out.type = "integer";
                if (check.kind === "min")
                    out.minimum = check.value;
                if (check.kind === "max")
                    out.maximum = check.value;
            }
            return out;
        }
        case "ZodString":
            return { type: "string" };
        case "ZodRecord":
            return { type: "object", additionalProperties: zodToJsonSchema(def.valueType) };
        case "ZodAny":
            return {};
        default:
            return { description: `unsupported zod type: ${typeName}` };
    }
}
export function toolCatalog() {
    return tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: zodToJsonSchema(z.object(t.schema)),
    }));
}
