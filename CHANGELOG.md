# CHANGELOG

## 0.2.0 — 2026-12-03

三个小时的现场事故，换来三道防线。全部改动都能在 `docs/故障排查与踩坑实录.md` 找到对应尸检记录。

### 新增

- `tools/ae-guard.ps1` — 外部守卫，四种模式：
  - `-Mode status`：AE 进程 / 桥心跳 / 当前工程 / 模态框一次性体检
  - `-Mode list`：列出所有阻塞 AE 的窗口，包括读不出正文的 CEF 自绘对话框
  - `-Mode revive`：三级拆弹（UIA InvokePattern → 向窗口投递回车 → `WM_CLOSE`），随后等待 AE 就绪、`afterfx -r` 注入 `aee-boot.jsx`、回收 `-r` 误开的游离实例
  - `-Mode watch`：常驻守护，3 秒一次；10 分钟内最多复活 4 次，防抖动
- `tools/ae-render.ps1` — 安全渲染：渲染到时间戳新文件 → 原子替换目标 → 失败退化为「另存新版本」并打印真实路径；渲染前后清理 0 字节 `.m4v/.aac` 残骸
- `bin/aee-guard.cmd`、`bin/aee-render.cmd` — 两个 PowerShell 工具的 CMD 包装，双击/批处理可用
- `bridge/aee-bootstrap.jsx` — 自启模板（心跳变旧就 `evalFile` 桥，最多 80 次）

### 改进

- `src/gateway/main.ts`：`mcp.js` 改为**动态 import**。MCP SDK 只在真正跑 stdio server 时才加载，CLI / HTTP 模式不再被它拖住，零依赖路径更接近可用
- `Revive-Bridge`：注入前先等「主窗口有标题 且 Responding」——AE 还在数插件时硬灌脚本，只会再开一个空实例
- 守护脚本统一使用 `[W.Native]::` 调用（`Add-Type -Namespace W -Name Native` 生成的是 `W.Native`，写成 `[W]::` 会 `Unable to find type`）
- 所有 `.ps1` 统一 **UTF-8 with BOM**：PowerShell 5.1 按 GBK 读无 BOM 的中文文件会直接语法崩

### 已知限制

- RSMB 等「重复增效工具」警告需管理员权限删除重复插件目录，无法非侵入根治
- 部分安全软件（如联想电脑管家）会锁死鼠标注入并抢占前台，此类机器只能走键盘消息通道
- macOS 未适配

### 文档

- 新增 `docs/故障排查与踩坑实录.md`（9 类坑 + 已验证死路清单 + 防线总览）
- `docs/人类使用说明.md` 增补守护与安全渲染章节
- 新增发布版 README（含配图）、install/uninstall、LICENSE
