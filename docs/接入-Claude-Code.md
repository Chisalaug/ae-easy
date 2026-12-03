# 接入 Claude Code

## 安装

1. 确认本机有 Node ≥ 18 和 After Effects 2025，且 `aee-bridge.jsx` 面板已装好（`node tools/install-bridge.mjs`）。
2. 在项目根执行过一次构建：`npm run build`（会产出 `build/index.js`）。
3. 注册 MCP 服务（stdio）：

```bash
claude mcp add AEEasy node "D:\dsh项目\AE EASY\build\index.js"
```

4. 在 Claude Code 里执行 `/mcp` 或查看工具列表，应能看到 `aee_ping`、`aee_comp_dump` 等工具。
5. 先让 Agent 调 `aee_ping`；返回 `aeVersion=25.x` 才算接通。

## 说明

- 该进程只通过文件桥和 AE 面板通信，不监听端口。
- 工程根路径默认取 `build/../`；换目录部署时用环境变量 `AEE_ROOT` 指定项目根。
- 如果 Claude Code 的 MCP 配置是 JSON 形式，等价写法：

```json
{
  "mcpServers": {
    "AEEasy": {
      "command": "node",
      "args": ["D:\\dsh项目\\AE EASY\\build\\index.js"]
    }
  }
}
```

- 不确定界面位置时，让用户自己在 Claude Code 的 MCP 设置页填上面的 command + args。
