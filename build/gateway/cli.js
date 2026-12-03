import { callTool, toolCatalog } from "./tools.js";
import { readStatus, bridgeLocations } from "./bridge.js";
import { startHttpServer } from "./http.js";
export async function runCli(argv) {
    const [command, ...rest] = argv;
    if (!command || command === "help" || command === "--help") {
        process.stdout.write([
            "aee <command>",
            "  aee list                         列出全部工具",
            "  aee call <tool> [--json <json>]  调用一个工具，输出一行 JSON",
            "  aee status                       桥心跳状态",
            "  aee http                         启动本地 HTTP 服务（带 token）",
            "",
        ].join("\n"));
        return 0;
    }
    if (command === "list") {
        const catalog = toolCatalog();
        process.stdout.write(JSON.stringify({ ok: true, data: catalog.map((t) => t.name), error: null, undo_id: null }) + "\n");
        return 0;
    }
    if (command === "status") {
        process.stdout.write(JSON.stringify({ ok: true, data: { ...readStatus(), ...bridgeLocations() }, error: null, undo_id: null }) + "\n");
        return 0;
    }
    if (command === "call") {
        const toolName = rest[0];
        if (!toolName) {
            process.stdout.write(JSON.stringify({ ok: false, data: null, error: { code: "BAD_ARGS", message: "缺少工具名" }, undo_id: null }) + "\n");
            return 2;
        }
        let args = {};
        const jsonFlag = rest.indexOf("--json");
        if (jsonFlag >= 0 && rest[jsonFlag + 1]) {
            try {
                args = JSON.parse(rest[jsonFlag + 1]);
            }
            catch {
                process.stdout.write(JSON.stringify({ ok: false, data: null, error: { code: "BAD_JSON", message: "--json 后的内容不是合法 JSON" }, undo_id: null }) + "\n");
                return 2;
            }
        }
        const result = await callTool(toolName, args);
        process.stdout.write(JSON.stringify(result) + "\n");
        return result.ok ? 0 : 1;
    }
    if (command === "http") {
        const port = Number(rest[0] && !rest[0].startsWith("--") ? rest[0] : "47831");
        const info = await startHttpServer(process.cwd(), port);
        process.stdout.write(JSON.stringify({ ok: true, data: info, error: null, undo_id: null }) + "\n");
        await new Promise(() => undefined);
        return 0;
    }
    process.stdout.write(JSON.stringify({ ok: false, data: null, error: { code: "BAD_ARGS", message: `未知命令 ${command}` }, undo_id: null }) + "\n");
    return 2;
}
