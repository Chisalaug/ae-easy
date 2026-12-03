# 接入不支持的 Agent：CLI 与本地 HTTP

## 方式 A：命令行（推荐给能开终端的 Agent）

```bash
node bin\aee.mjs list
node bin\aee.mjs call aee_ping
node bin\aee.mjs call aee_comp_create --json "{\"name\":\"Test\"}"
node bin\aee.mjs status
```

- 输出统一是 `{ ok, data, error:{code,message,hint}, undo_id }`，把整段 JSON 交给 Agent 解析即可。
- PowerShell 里拼 JSON 用 `@{...} | ConvertTo-Json -Compress`，不要手写转义反斜杠。
- 也可以直接用包装脚本：`bin\aee.cmd call aee_ping`。

## 方式 B：本地 HTTP

```bash
node build\gateway\main.js --http --port 47831
```

启动后会在 `data/http_auth.json` 写 `{host,port,token}`（只监听 127.0.0.1）。

- `GET /health` — 心跳
- `GET /tools` — 工具列表与 inputSchema
- `POST /call` — 调用：`{"tool":"aee_ping","args":{}}`，必须带请求头 `Authorization: Bearer <token>`

示例：

```bash
curl -H "Authorization: Bearer <token>" http://127.0.0.1:47831/tools
curl -X POST http://127.0.0.1:47831/call \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d "{\"tool\":\"aee_project_summary\",\"args\":{}}"
```

## 方式 C：MCP stdio（能配 MCP 时优先）

```bash
node build\index.js
```

- 默认就是 MCP stdio 模式，stdout 只走协议。
- Claude Code 用 `claude mcp add AEEasy node "<项目根>\build\index.js"`。

## 共同前提

AE 必须开着，`aee-bridge.jsx` 面板必须打开（文件桥在 `%TEMP%\ae-easy`）。否则所有调用都会 `BRIDGE_TIMEOUT` / `AE_NOT_READY`。
