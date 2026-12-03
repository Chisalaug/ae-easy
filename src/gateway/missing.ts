import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "./paths.js";

const FILE = path.join(PROJECT_ROOT, "data", "missing_plugins.md");
const LIMITATIONS = path.join(PROJECT_ROOT, "data", "limitations.md");

export interface MissingPlugin {
  plugin: string;
  purpose: string;
  neededAt: string;
  officialUrl: string;
}

const OFFICIAL: Array<{ keys: string[]; name: string; url: string }> = [
  { keys: ["sapphire", "s_"], name: "Sapphire (Boris FX)", url: "https://borisfx.com/products/sapphire/" },
  { keys: ["continuum", "bcc"], name: "Boris FX Continuum (BCC)", url: "https://borisfx.com/products/continuum/" },
  { keys: ["universe", "trapcode", "red giant", "maxon", "particular", "plexus", "deep glow", "optical flares", "element 3d"], name: "Maxon (Red Giant) One / Universe / Trapcode", url: "https://www.maxon.net/en/red-giant" },
  { keys: ["magic bullet", "looks"], name: "Magic Bullet Looks (Maxon)", url: "https://www.maxon.net/en/magic-bullet" },
  { keys: ["twixtor"], name: "Twixtor (RE:Vision Effects)", url: "https://revisionfx.com/products/twixtor/" },
  { keys: ["saber"], name: "Saber (Video Copilot)", url: "https://www.videocopilot.net/blog/2016/03/new-plug-in-saber-now-available-100-free/" },
  { keys: ["element 3d", "e3d"], name: "Element 3D (Video Copilot)", url: "https://www.videocopilot.net/products/element2/" },
  { keys: ["deep glow"], name: "Deep Glow (Plugin Everything)", url: "https://www.plugineverything.com/products/deep-glow" },
  { keys: ["jerryflow"], name: "Jerryflow v2", url: "https://aescripts.com/" },
];

export function officialUrlFor(pluginName: string): { name: string; url: string } {
  const needle = pluginName.toLowerCase();
  for (const entry of OFFICIAL) {
    if (entry.keys.some((k) => needle.includes(k))) return { name: entry.name, url: entry.url };
  }
  return { name: pluginName, url: "https://www.adobe.com/products/aftereffects/plugins.html（请在官方商店或厂商官网获取）" };
}

export function appendMissingPlugin(entry: MissingPlugin): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const header = fs.existsSync(FILE)
    ? ""
    : "# 缺失插件记录\n\n| 时间 | 插件 | 用途 | 需要的步骤 | 官方获取页面 |\n| --- | --- | --- | --- | --- |\n";
  const row = `| ${new Date().toISOString()} | ${entry.plugin} | ${entry.purpose} | ${entry.neededAt} | ${entry.officialUrl} |\n`;
  fs.appendFileSync(FILE, header + row, "utf8");
}

export interface MissingPluginLink {
  plugin: string;
  purpose: string;
  officialUrl: string;
  skill: string;
  skillUrl: string;
}

export function appendPluginSkill(entry: MissingPluginLink): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!fs.existsSync(FILE)) {
    fs.writeFileSync(
      FILE,
      "# 缺失插件记录\n\n| 时间 | 插件 | 用途 | 需要的步骤 | 官方获取页面 |\n| --- | --- | --- | --- | --- |\n",
      "utf8",
    );
  }
  fs.appendFileSync(
    FILE,
    `| ${new Date().toISOString()} | ${entry.plugin} | ${entry.purpose} | tutorial | ${entry.officialUrl}（Skill: ${entry.skill} ${entry.skillUrl}） |\n`,
    "utf8",
  );
}

export function appendLimitation(text: string): void {
  fs.mkdirSync(path.dirname(LIMITATIONS), { recursive: true });
  if (!fs.existsSync(LIMITATIONS)) {
    fs.writeFileSync(LIMITATIONS, "# 已知限制\n\n", "utf8");
  } else {
    const existing = fs.readFileSync(LIMITATIONS, "utf8");
    if (existing.includes(text)) return; // avoid one duplicate row per plugin check
  }
  fs.appendFileSync(LIMITATIONS, `- ${new Date().toISOString()} ${text}\n`, "utf8");
}
