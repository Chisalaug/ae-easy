import fs from "node:fs";
import path from "node:path";
import { sendCommand } from "./bridge.js";
import { PROJECT_ROOT } from "./paths.js";

export interface EffectInfo {
  displayName: string;
  matchName: string;
  category?: string;
  version?: string;
}

const CACHE_FILE = path.join(PROJECT_ROOT, "data", "effects_index.json");

interface CacheShape {
  updatedAt: string;
  count: number;
  effects: EffectInfo[];
}

export function readCache(): CacheShape | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
    if (!Array.isArray(parsed.effects)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function refreshEffectsIndex(): Promise<{ cache: CacheShape; warning?: string } | null> {
  const result = await sendCommand<{ count: number; effects: EffectInfo[] }>("aee_effects_index", {}, { timeoutMs: 60_000 });
  if (!result.ok || !result.data) return null;
  const cache: CacheShape = {
    updatedAt: new Date().toISOString(),
    count: result.data.effects.length,
    effects: result.data.effects,
  };
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
  return { cache };
}

/** Cache-first access. `refresh` forces a fresh enumeration from AE. */
export async function getEffectsIndex(refresh = false): Promise<CacheShape | null> {
  if (!refresh) {
    const cached = readCache();
    if (cached && cached.effects.length > 0) return cached;
  }
  const fresh = await refreshEffectsIndex();
  return fresh?.cache ?? null;
}

export interface EffectMatch {
  matchName: string;
  displayName: string;
  score: number;
}

/** Rank effects against a human-ish name ("Glow", "S_Glow", "Sapphire Glow"). */
export function findEffectCandidates(name: string, effects: EffectInfo[], limit = 5): EffectMatch[] {
  const needle = name.toLowerCase().replace(/[\s_-]+/g, "");
  const scored: EffectMatch[] = [];
  for (const effect of effects) {
    const display = effect.displayName.toLowerCase();
    const flat = display.replace(/[\s_-]+/g, "");
    const match = effect.matchName.toLowerCase();
    let score = 0;
    if (display === name.toLowerCase()) score = 100;
    else if (flat === needle) score = 90;
    else if (flat.indexOf(needle) >= 0) score = 70 + Math.min(20, needle.length);
    else if (needle.indexOf(flat) >= 0 && flat.length > 3) score = 60;
    else if (match.toLowerCase().indexOf(needle) >= 0) score = 50;
    if (score > 0) scored.push({ matchName: effect.matchName, displayName: effect.displayName, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}
