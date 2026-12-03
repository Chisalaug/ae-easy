import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { PROJECT_ROOT } from "./paths.js";
import { readCache, getEffectsIndex, EffectInfo } from "./effects-index.js";
import { appendLimitation } from "./missing.js";

const REGISTRY_FILE = path.join(PROJECT_ROOT, "registry", "plugins.json");
const STATUS_FILE = path.join(PROJECT_ROOT, "data", "plugins_status.json");

export interface PluginRule {
  id: string;
  name: string;
  kind: "effect" | "effect-ui" | "script";
  keywords: string[];
  officialUrl: string;
  limitation?: string;
}

export interface TutorialCommonRule {
  id: string;
  name: string;
  keywords: string[];
  officialUrl: string;
}

interface Registry {
  version?: number;
  plugins: PluginRule[];
  tutorial_common?: TutorialCommonRule[];
}

export interface PluginStatus {
  id: string;
  name: string;
  kind: string;
  status: "installed" | "missing";
  matchedEffects: string[];
  matchedFiles: string[];
  canEval: boolean | null;
  officialUrl: string;
}

function readRegistry(): Registry | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, "utf8")) as Registry;
    if (!Array.isArray(parsed.plugins)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function tutorialCommonPlugins(): TutorialCommonRule[] {
  return readRegistry()?.tutorial_common ?? [];
}

function aeScriptDirs(): string[] {
  const base = path.join(os.homedir(), "AppData", "Roaming", "Adobe", "After Effects");
  const dirs: string[] = [];
  try {
    for (const entry of fs.readdirSync(base)) {
      const scripts = path.join(base, entry, "Scripts");
      if (fs.existsSync(scripts)) {
        dirs.push(scripts, path.join(scripts, "ScriptUI Panels"), path.join(scripts, "Startup"));
      }
    }
  } catch {
    /* no roaming scripts folder */
  }
  return dirs;
}

function findScriptFiles(keywords: string[]): string[] {
  const hits: string[] = [];
  const roots = aeScriptDirs();
  // CEP extensions (Jerryflow 这类面板安装在这里，不在 Scripts 目录)
  const cepDirs = [
    path.join(os.homedir(), "AppData", "Roaming", "Adobe", "CEP", "extensions"),
    "C:\\Program Files (x86)\\Common Files\\Adobe\\CEP\\extensions",
    "C:\\Program Files\\Common Files\\Adobe\\CEP\\extensions",
  ];
  for (const cep of cepDirs) {
    try {
      for (const entry of fs.readdirSync(cep, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (keywords.some((k) => entry.name.toLowerCase().includes(k))) hits.push(path.join(cep, entry.name));
      }
    } catch {
      /* no CEP dir */
    }
  }
  for (const dir of roots) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const name = entry.name.toLowerCase();
      if (keywords.some((k) => name.includes(k))) hits.push(path.join(dir, entry.name));
    }
  }
  return hits;
}

function matchesEffect(effect: EffectInfo, keywords: string[]): boolean {
  const haystack = `${effect.displayName} ${effect.category ?? ""}`.toLowerCase();
  return keywords.some((k) => haystack.includes(k));
}

export async function checkPlugins(refreshIndex = false): Promise<{
  generatedAt: string;
  effectsIndexCount: number;
  plugins: PluginStatus[];
  missing: string[];
}> {
  const registry = readRegistry();
  if (!registry) throw new Error(`插件登记表不可读：${REGISTRY_FILE}`);
  const index = refreshIndex ? await getEffectsIndex(true) : readCache() ?? (await getEffectsIndex(false));
  const effects = index?.effects ?? [];
  const statuses: PluginStatus[] = [];

  for (const rule of registry.plugins) {
    const matchedEffects: string[] = [];
    if (rule.kind !== "script") {
      for (const effect of effects) {
        if (matchesEffect(effect, rule.keywords)) matchedEffects.push(`${effect.displayName} (${effect.matchName})`);
      }
    }
    const matchedFiles = findScriptFiles(rule.keywords);
    let canEval: boolean | null = null;
    if (rule.kind === "script" && matchedFiles.length) {
      canEval = true; // presence is checked here; actual evalFile is exercised on demand
    }
    const installed = matchedEffects.length > 0 || matchedFiles.length > 0;
    statuses.push({
      id: rule.id,
      name: rule.name,
      kind: rule.kind,
      status: installed ? "installed" : "missing",
      matchedEffects: matchedEffects.slice(0, 8),
      matchedFiles,
      canEval,
      officialUrl: rule.officialUrl,
    });
    if (rule.kind === "effect-ui" && rule.limitation) {
      appendLimitation(`插件 ${rule.name}：${rule.limitation}`);
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    effectsIndexCount: effects.length,
    plugins: statuses,
    missing: statuses.filter((s) => s.status === "missing").map((s) => s.name),
  };
  fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true });
  fs.writeFileSync(STATUS_FILE, JSON.stringify(payload, null, 2), "utf8");
  return payload;
}

export function readPluginStatus(): unknown {
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE, "utf8"));
  } catch {
    return null;
  }
}
