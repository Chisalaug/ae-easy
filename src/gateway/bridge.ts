import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { AeeError, AeeResult, fail } from "./result.js";

/**
 * File-bridge client.
 *
 * Node side writes one command file per call into %TEMP%/ae-easy/cmd and waits
 * for the AE panel to drop %TEMP%/ae-easy/result/<id>.json.
 * Only one command is in flight at a time (AE's DOM is single threaded).
 */

export const BRIDGE_ROOT = path.join(os.tmpdir(), "ae-easy");
export const CMD_DIR = path.join(BRIDGE_ROOT, "cmd");
export const RESULT_DIR = path.join(BRIDGE_ROOT, "result");
export const STATUS_FILE = path.join(BRIDGE_ROOT, "status.json");

const DEFAULT_TIMEOUT_MS = 30_000;

let sequence = 0;
let chain: Promise<unknown> = Promise.resolve();

function ensureDirs(): void {
  fs.mkdirSync(CMD_DIR, { recursive: true });
  fs.mkdirSync(RESULT_DIR, { recursive: true });
}

export interface BridgeStatus {
  version: string | null;
  aeVersion: string | null;
  language: string | null;
  project: string | null;
  timestamp: string | null;
  ageMs: number | null;
}

export function readStatus(): BridgeStatus {
  try {
    const raw = JSON.parse(fs.readFileSync(STATUS_FILE, "utf8")) as Record<string, unknown>;
    const ts = typeof raw.timestamp === "string" ? Date.parse(raw.timestamp) : null;
    return {
      version: (raw.version as string) ?? null,
      aeVersion: (raw.aeVersion as string) ?? null,
      language: (raw.language as string) ?? null,
      project: (raw.project as string) ?? null,
      timestamp: (raw.timestamp as string) ?? null,
      ageMs: ts === null ? null : Date.now() - ts,
    };
  } catch {
    return { version: null, aeVersion: null, language: null, project: null, timestamp: null, ageMs: null };
  }
}

function timeoutResult(timeoutMs: number): AeeResult<never> {
  return fail(
    "BRIDGE_TIMEOUT",
    `AE bridge did not answer within ${timeoutMs} ms`,
    "检查 AE 是否弹出了模态对话框（例如重复插件警告、崩溃修复、保存确认）；关掉对话框后桥会继续轮询。也可先调用 aee_ping 看看桥是否在线。",
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitForResult(id: string, timeoutMs: number): Promise<AeeResult<never> | null> {
  const resultPath = path.join(RESULT_DIR, `${id}.json`);
  let delay = 25;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fs.existsSync(resultPath)) {
      let parsed: AeeResult<unknown> | null = null;
      try {
        parsed = JSON.parse(fs.readFileSync(resultPath, "utf8")) as AeeResult<unknown>;
      } catch {
        // The panel may still be flushing; retry shortly.
        await sleep(30);
        continue;
      }
      try {
        fs.unlinkSync(resultPath);
      } catch {
        /* ignore */
      }
      return parsed as AeeResult<never>;
    }
    await sleep(delay);
    delay = Math.min(Math.ceil(delay * 1.4), 250);
  }
  return null;
}

export interface BridgeCallOptions {
  timeoutMs?: number;
}

/**
 * Send one command to AE and wait for its result. Calls are serialized so two
 * concurrent agent requests never interleave inside After Effects.
 */
export function sendCommand<T = unknown>(
  tool: string,
  args: Record<string, unknown> = {},
  options: BridgeCallOptions = {},
): Promise<AeeResult<T>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const run = async (): Promise<AeeResult<T>> => {
    ensureDirs();
    sequence += 1;
    const id = `${Date.now()}-${sequence}-${randomUUID().slice(0, 8)}`;
    const payload = {
      id,
      tool,
      args: args ?? {},
      sentAt: new Date().toISOString(),
    };
    const tmp = path.join(CMD_DIR, `${id}.json.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(payload), "utf8");
    fs.renameSync(tmp, path.join(CMD_DIR, `${id}.json`));

    const status = readStatus();
    const staleAfter = 8_000;
    if (status.ageMs !== null && status.ageMs > staleAfter) {
      // Bridge is dead or blocked. Still give the command a short chance in case
      // the status writer is merely lagging behind a modal dialog.
    }

    const result = await waitForResult(id, timeoutMs);
    if (!result) {
      try {
        fs.unlinkSync(path.join(CMD_DIR, `${id}.json`));
      } catch {
        /* the panel may have consumed it already */
      }
      return timeoutResult(timeoutMs) as AeeResult<T>;
    }
    return result as AeeResult<T>;
  };

  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

export function bridgeLocations(): Record<string, string> {
  return { root: BRIDGE_ROOT, cmd: CMD_DIR, result: RESULT_DIR, status: STATUS_FILE };
}

export function errorOf(result: AeeResult<unknown>): AeeError | null {
  return result.ok ? null : result.error;
}
