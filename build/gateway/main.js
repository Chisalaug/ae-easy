import path from "node:path";
import { fileURLToPath } from "node:url";
import "./register.js";
import { runCli } from "./cli.js";
import { startHttpServer } from "./http.js";
const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = process.env.AEE_ROOT ?? path.resolve(here, "..", "..");
function argValue(name) {
    const idx = process.argv.indexOf(name);
    return idx >= 0 ? process.argv[idx + 1] : undefined;
}
async function main() {
    const args = process.argv.slice(2);
    // Startup plugin check: writes data/plugins_status.json, never blocks the server.
    void (async () => {
        try {
            const { checkPlugins } = await import("./plugins.js");
            await checkPlugins(false);
        }
        catch (error) {
            process.stderr.write(`[ae-easy] plugin check skipped: ${String(error)}\n`);
        }
    })();
    if (args[0] === "--cli") {
        process.exitCode = await runCli(args.slice(1));
        return;
    }
    if (args[0] === "--http") {
        const port = Number(argValue("--port") ?? "47831");
        const info = await startHttpServer(PROJECT_ROOT, port);
        process.stdout.write(JSON.stringify({ ok: true, data: info, error: null, undo_id: null }) + "\n");
        await new Promise(() => undefined); // keep serving
        return;
    }
    // Default: MCP over stdio (stdout is reserved for the protocol).
    // 懒加载：MCP SDK 只在真正跑 server 时才需要，CLI/HTTP 模式不拉它。
    const { startMcpServer } = await import("./mcp.js");
    await startMcpServer();
}
main().catch((error) => {
    process.stderr.write(`[ae-easy] fatal: ${String(error)}\n`);
    process.exitCode = 1;
});
