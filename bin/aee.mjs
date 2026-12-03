#!/usr/bin/env node
// Thin launcher so `aee ...` behaves the same from any shell.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const entry = path.join(root, "build", "gateway", "main.js");

const child = spawn(process.execPath, [entry, "--cli", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, AEE_ROOT: root },
});
child.on("exit", (code) => process.exit(code ?? 0));
