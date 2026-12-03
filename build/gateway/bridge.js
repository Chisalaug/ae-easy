import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fail } from "./result.js";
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
let chain = Promise.resolve();
function ensureDirs() {
    fs.mkdirSync(CMD_DIR, { recursive: true });
    fs.mkdirSync(RESULT_DIR, { recursive: true });
}
export function readStatus() {
    try {
        const raw = JSON.parse(fs.readFileSync(STATUS_FILE, "utf8"));
        const ts = typeof raw.timestamp === "string" ? Date.parse(raw.timestamp) : null;
        return {
            version: raw.version ?? null,
            aeVersion: raw.aeVersion ?? null,
            language: raw.language ?? null,
            project: raw.project ?? null,
            timestamp: raw.timestamp ?? null,
            ageMs: ts === null ? null : Date.now() - ts,
        };
    }
    catch {
        return { version: null, aeVersion: null, language: null, project: null, timestamp: null, ageMs: null };
    }
}
function timeoutResult(timeoutMs) {
    return fail("BRIDGE_TIMEOUT", `AE bridge did not answer within ${timeoutMs} ms`, "检查 AE 是否弹出了模态对话框（例如重复插件警告、崩溃修复、保存确认）；关掉对话框后桥会继续轮询。也可先调用 aee_ping 看看桥是否在线。");
}
async function sleep(ms) {
    await new Promise((r) => setTimeout(r, ms));
}
async function waitForResult(id, timeoutMs) {
    const resultPath = path.join(RESULT_DIR, `${id}.json`);
    let delay = 25;
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        if (fs.existsSync(resultPath)) {
            let parsed = null;
            try {
                parsed = JSON.parse(fs.readFileSync(resultPath, "utf8"));
            }
            catch {
                // The panel may still be flushing; retry shortly.
                await sleep(30);
                continue;
            }
            try {
                fs.unlinkSync(resultPath);
            }
            catch {
                /* ignore */
            }
            return parsed;
        }
        await sleep(delay);
        delay = Math.min(Math.ceil(delay * 1.4), 250);
    }
    return null;
}
/**
 * Send one command to AE and wait for its result. Calls are serialized so two
 * concurrent agent requests never interleave inside After Effects.
 */
export function sendCommand(tool, args = {}, options = {}) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const run = async () => {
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
            }
            catch {
                /* the panel may have consumed it already */
            }
            return timeoutResult(timeoutMs);
        }
        return result;
    };
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
}
export function bridgeLocations() {
    return { root: BRIDGE_ROOT, cmd: CMD_DIR, result: RESULT_DIR, status: STATUS_FILE };
}
export function errorOf(result) {
    return result.ok ? null : result.error;
}
