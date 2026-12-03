# AE EASY Bridge

把 Adobe After Effects 变成一个**可被脚本、CLI、本地 HTTP、MCP Agent 直接驱动**的渲染机器。

## 它解决什么

AE 的 ExtendScript 只能活在 AE 自己的窗口里。你想让外部的 Agent、脚本、CI 去改合成、建图层、跑渲染，中间就需要一座桥。AE EASY 就是这座桥：

- 文件桥协议（`%TEMP%\ae-easy` 下的 `cmd/ result/ status.json`），不依赖端口、不怕防火墙、AE 崩了也不丢命令
- 一条命令串行执行，失败有明确错误码，没有玄学等待
- CLI / 本地 HTTP / MCP 三种接入方式，同一套工具
- 自带外部守护：AE 被原生弹窗冻住时，从进程外部把桥救活

## 快速开始

```bat
git clone https://github.com/<you>/ae-easy.git
cd ae-easy
powershell -ExecutionPolicy Bypass -File install.ps1
```

装完重启 AE，菜单 `窗口 → AE EASY Bridge`，看到心跳跳动后：

```bat
aee status
aee call ping
```

## 环境要求

- **After Effects** 2023 / 2024 / 2025（Windows；macOS 需自行改脚本路径）
- **Node.js ≥ 18**
- 不需要管理员权限（安装器全程写用户目录）

## 目录

```
bin/        aee.cmd / aee-guard.cmd / aee-render.cmd
bridge/     aee-bridge.jsx（桥本体）+ aee-bootstrap.jsx（自启模板）
src/        TypeScript 源（gateway / tools）
build/      编译产物（无 node_modules 也能跑 CLI）
tools/      ae-guard.ps1（弹窗自愈 / 桥复活）、ae-render.ps1（安全渲染）
work/boot/  aee-boot.jsx 应急注入脚本
docs/       使用说明 + 故障排查与踩坑实录
assets/     README 配图
```

## 三种接入方式

| 方式 | 命令 | 适合 |
| --- | --- | --- |
| CLI | `aee call <tool> --json-file args.json` | 人、脚本、CI |
| 本地 HTTP | `aee http --port 47831` | 其它语言的程序 |
| MCP | 由 Agent 客户端以 stdio 启动 | Claude Code / 桌面 Agent |

## 出问题了

先跑体检，再对症下药：

```bat
aee status
bin\aee-guard.cmd -Mode list     :: 谁把 AE 冻住了
bin\aee-guard.cmd -Mode revive   :: 一键复活
bin\aee-guard.cmd -Mode watch    :: 常驻守护
```

渲染老是「算完没文件」？用安全渲染器：

```bat
bin\aee-render.cmd -Project D:\AE\x.aep -Comp "合成 1" -Output D:\AE\out.mp4
```

完整尸检报告见 [docs/故障排查与踩坑实录.md](docs/故障排查与踩坑实录.md)。

## License

MIT
