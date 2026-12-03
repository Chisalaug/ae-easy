import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { toolCatalog, callTool } from "./tools.js";
import { fail } from "./result.js";

const DEFAULT_PORT = 47831;
const HOST = "127.0.0.1";

export interface HttpInfo {
  host: string;
  port: number;
  token: string;
}

function writeAuthFile(info: HttpInfo, root: string): void {
  const file = path.join(root, "data", "http_auth.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(info, null, 2), "utf8");
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startHttpServer(root: string, preferredPort = DEFAULT_PORT): Promise<HttpInfo> {
  const token = randomBytes(24).toString("hex");
  let port = preferredPort;

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const auth = req.headers.authorization ?? "";
    if (auth !== `Bearer ${token}`) {
      json(res, 401, fail("UNAUTHORIZED", "缺少或错误的 Authorization: Bearer <token>", "token 在 data/http_auth.json。"));
      return;
    }
    const url = new URL(req.url ?? "/", `http://${HOST}`);
    if (req.method === "GET" && url.pathname === "/tools") {
      json(res, 200, { ok: true, data: toolCatalog(), error: null, undo_id: null });
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true, data: { service: "ae-easy", port }, error: null, undo_id: null });
      return;
    }
    if (req.method === "POST" && url.pathname === "/call") {
      let body: unknown;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        json(res, 400, fail("BAD_JSON", "请求体不是合法 JSON"));
        return;
      }
      const { tool, args } = body as { tool?: string; args?: unknown };
      if (!tool) {
        json(res, 400, fail("BAD_ARGS", "缺少 tool 字段"));
        return;
      }
      const result = await callTool(tool, args ?? {});
      json(res, result.ok ? 200 : 200, result);
      return;
    }
    json(res, 404, fail("NOT_FOUND", `未知路径 ${url.pathname}`, "可用：GET /tools、POST /call、GET /health"));
  };

  const server = http.createServer((req, res) => {
    handler(req, res).catch((error) => json(res, 500, fail("INTERNAL", String(error))));
  });

  const listen = (p: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve(p);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(p, HOST);
    });

  for (let attempt = 0; attempt <= 20; attempt += 1) {
    try {
      port = await listen(preferredPort + attempt);
      break;
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== "EADDRINUSE") throw error;
      if (attempt === 20) throw new Error("no free port between 47831 and 47851");
    }
  }

  const info: HttpInfo = { host: HOST, port, token };
  writeAuthFile(info, root);
  process.stderr.write(`[ae-easy] HTTP listening on http://${HOST}:${port} (token in data/http_auth.json)\n`);
  return info;
}
