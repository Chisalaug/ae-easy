import { z, ZodRawShape, ZodTypeAny } from "zod";
import { AeeResult, fail } from "./result.js";

export interface ToolDefinition<S extends ZodRawShape = ZodRawShape> {
  name: string;
  description: string;
  schema: S;
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<AeeResult<unknown>>;
}

export const tools: ToolDefinition[] = [];

export function defineTool<S extends ZodRawShape>(def: ToolDefinition<S>): void {
  tools.push(def as unknown as ToolDefinition);
}

export function findTool(name: string): ToolDefinition | undefined {
  return tools.find((t) => t.name === name);
}

export async function callTool(name: string, rawArgs: unknown): Promise<AeeResult<unknown>> {
  const tool = findTool(name);
  if (!tool) {
    return fail("UNKNOWN_TOOL", `未知工具：${name}`, "GET /tools 或 aee list 查看可用工具名（统一前缀 aee_）。");
  }
  const parsed = z.object(tool.schema).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return fail(
      "BAD_ARGS",
      `参数校验失败：${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`,
      "对照 GET /tools 返回的 inputSchema 修正参数。",
    );
  }
  try {
    return await tool.handler(parsed.data);
  } catch (error) {
    return fail("INTERNAL", String(error instanceof Error ? error.message : error));
  }
}

/** Minimal zod -> JSON Schema converter (enough for GET /tools). */
export function zodToJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const def = (schema as unknown as { _def: Record<string, any> })._def;
  const typeName = def.typeName as string;
  switch (typeName) {
    case "ZodObject": {
      const shape = typeof def.shape === "function" ? def.shape() : def.shape;
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, value] of Object.entries(shape as ZodRawShape)) {
        properties[key] = zodToJsonSchema(value as ZodTypeAny);
        if (!(value as ZodTypeAny).isOptional()) required.push(key);
      }
      return { type: "object", properties, required, additionalProperties: false };
    }
    case "ZodOptional":
    case "ZodDefault":
      return zodToJsonSchema(def.innerType as ZodTypeAny);
    case "ZodNullable":
      return zodToJsonSchema(def.innerType as ZodTypeAny);
    case "ZodArray":
      return { type: "array", items: zodToJsonSchema(def.type as ZodTypeAny) };
    case "ZodEnum":
      return { type: "string", enum: def.values };
    case "ZodUnion":
      return { anyOf: (def.options as ZodTypeAny[]).map((o) => zodToJsonSchema(o)) };
    case "ZodLiteral":
      return { const: def.value };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodNumber": {
      const out: Record<string, unknown> = { type: "number" };
      for (const check of def.checks as Array<Record<string, any>>) {
        if (check.kind === "int") out.type = "integer";
        if (check.kind === "min") out.minimum = check.value;
        if (check.kind === "max") out.maximum = check.value;
      }
      return out;
    }
    case "ZodString":
      return { type: "string" };
    case "ZodRecord":
      return { type: "object", additionalProperties: zodToJsonSchema(def.valueType as ZodTypeAny) };
    case "ZodAny":
      return {};
    default:
      return { description: `unsupported zod type: ${typeName}` };
  }
}

export function toolCatalog(): Array<Record<string, unknown>> {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: zodToJsonSchema(z.object(t.schema)),
  }));
}
