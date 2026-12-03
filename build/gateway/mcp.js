import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { tools as allTools } from "./tools.js";
export async function startMcpServer() {
    const server = new McpServer({ name: "ae-easy", version: "0.1.0" });
    for (const tool of allTools) {
        server.tool(tool.name, tool.description, tool.schema, async (args) => {
            const result = await tool.handler(args);
            return {
                content: [{ type: "text", text: JSON.stringify(result) }],
                ...(result.ok ? {} : { isError: true }),
            };
        });
    }
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write("[ae-easy] MCP stdio server ready\n");
}
