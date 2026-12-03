# 接入支持 MCP 的桌面 Agent

适用于 Cursor、Windsurf、Cherry Studio、豆包等带 MCP/工具设置的客户端。

## 填法

在客户端的「MCP / 工具 / 连接器」设置里新增一个 stdio 服务：

- 名称：`AEEasy`
- command：`node`
- args：`["D:\\dsh项目\\AE EASY\\build\\index.js"]`
- 环境变量（可选）：`AEE_ROOT=D:\dsh项目\AE EASY`

保存后重启客户端或点「重新加载 MCP」。工具列表里出现 `aee_ping` 等即成功。

## 验证

1. 让 Agent 调 `aee_ping`，看 `data.aeVersion` 是否为 `25.x`、`data.hasProject` 是否为 true。
2. 调 `aee_project_summary`，应列出当前工程里的合成。

## 说明

- 各客户端设置页字段名不同（command / args / 命令 / 参数），本质都是启动 `node <项目根>\build\index.js`。
- 界面找不到入口时，问用户用的是哪款 Agent、MCP 设置在哪，再按该客户端实际界面填；不要自己编菜单名。
- 同一台机器上多个 Agent 同时连也没关系：写命令在桥里串行排队。
