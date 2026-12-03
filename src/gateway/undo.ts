import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths.js";

// Undo groups are created inside After Effects, but the CLI/HTTP/MCP entry
// points are separate processes. The mapping therefore has to survive across
// processes, so it lives in data/undo_stack.json.
const FILE = path.join(DATA_DIR, "undo_stack.json");

interface Entry {
  undo_id: string;
  at: string;
}

function load(): Entry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf8")) as Entry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(entries: Entry[]): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // Keep the last 200 groups; older ids cannot be undone meaningfully anyway.
  fs.writeFileSync(FILE, JSON.stringify(entries.slice(-200), null, 2), "utf8");
}

export function recordUndo(undoId: string | null | undefined): void {
  if (!undoId) return;
  const entries = load();
  if (entries.length && entries[entries.length - 1].undo_id === undoId) return;
  entries.push({ undo_id: undoId, at: new Date().toISOString() });
  save(entries);
}

export function stepsForUndo(undoId: string): number | null {
  const entries = load();
  const idx = entries.findIndex((e) => e.undo_id === undoId);
  if (idx < 0) return null;
  return entries.length - idx;
}

export function dropUndone(undoId: string): void {
  const entries = load();
  const idx = entries.findIndex((e) => e.undo_id === undoId);
  if (idx >= 0) {
    save(entries.slice(0, idx));
  }
}

export function undoStack(): string[] {
  return load().map((e) => e.undo_id);
}
