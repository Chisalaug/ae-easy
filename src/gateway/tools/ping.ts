import path from "node:path";
import { z } from "zod";
import { defineTool } from "../tools.js";
import { sendCommand, readStatus, bridgeLocations } from "../bridge.js";
import { ok, fail } from "../result.js";

defineTool({
  name: "aee_ping",
  description:
    "健康检查：返回 AE 版本、界面语言、当前工程路径、桥版本。任何操作前先调用它；失败就提示用户打开 AE 与桥面板。",
  schema: {},
  handler: async () => {
    const result = await sendCommand<{
      aeVersion: string;
      language: string;
      projectPath: string | null;
      bridgeVersion: string;
      hasProject: boolean;
    }>("aee_ping", {}, { timeoutMs: 30_000 });
    if (!result.ok) return result;
    const status = readStatus();
    return ok(
      {
        ...result.data,
        bridgeOnline: true,
        statusAgeMs: status.ageMs,
        bridgeFolder: bridgeLocations().root,
      },
      null,
    );
  },
});

defineTool({
  name: "aee_bridge_info",
  description: "只读取桥的心跳与文件目录（不打扰 AE），用于诊断 AE_NOT_READY。",
  schema: {},
  handler: async () => {
    const status = readStatus();
    if (status.ageMs === null || status.ageMs > 15_000) {
      return fail(
        "AE_NOT_READY",
        "桥心跳超时或不存在，AE 未运行或桥面板没打开。",
        "打开 After Effects，确认 Window > aee-bridge.jsx 面板已打开；本项目的 Startup 脚本会在 AE 启动后自动打开桥。",
      );
    }
    return ok({ ...status, bridgeFolder: bridgeLocations().root, statusFile: path.basename(status.timestamp ?? "") });
  },
});
