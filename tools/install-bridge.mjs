// Deploy the AE EASY bridge panel into After Effects' per-user script folders
// and install a Startup script that opens it automatically on launch.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "bridge", "aee-bridge.jsx");
const appData = process.env.APPDATA;
if (!appData) {
  console.error("APPDATA not set");
  process.exit(1);
}
const aeRoot = path.join(appData, "Adobe", "After Effects");
if (!fs.existsSync(aeRoot)) {
  console.error("After Effects user folder not found:", aeRoot);
  process.exit(1);
}

const installed = [];
for (const version of fs.readdirSync(aeRoot)) {
  if (version.toLowerCase() === "logs") continue;
  const versionRoot = path.join(aeRoot, version);
  if (!fs.statSync(versionRoot).isDirectory()) continue;
  const panelDir = path.join(versionRoot, "Scripts", "ScriptUI Panels");
  const startupDir = path.join(versionRoot, "Scripts", "Startup");
  fs.mkdirSync(panelDir, { recursive: true });
  fs.mkdirSync(startupDir, { recursive: true });
  const target = path.join(panelDir, "aee-bridge.jsx");
  fs.copyFileSync(source, target);
  const jsxPath = target.replace(/\\/g, "/");
  const bootstrap = `// AE EASY: start the bridge service headlessly (no visible window).
// Delete this file to disable auto-start; the bridge also stops when AE quits.
(function () {
    var panelPath = "${jsxPath}";
    var logPath = "D:/dsh项目/AE EASY/logs/ae_bootstrap.log";
    function w(s) { try { var f = new File(logPath); f.encoding = "UTF-8"; if (f.open("a")) { f.write(s + "\\n"); f.close(); } } catch (e0) {} }
    w("--- startup " + (new Date()).toString());
    $.global.aeeOpenBridge = function () {
        try {
            var f = new File(panelPath);
            w("evalFile exists=" + f.exists);
            if (f.exists) {
                $.global.aeeSilentBoot = true;
                $.evalFile(f);
                $.global.aeeSilentBoot = false;
                w("evalFile returned (silent)");
            }
        } catch (e) { $.global.aeeSilentBoot = false; w("ERR: " + e.toString() + " line " + e.line); }
    };
    try { app.scheduleTask("aeeOpenBridge()", 6000, false); w("task scheduled"); } catch (e) { w("ERR sched: " + e.toString()); }
})();
`;
  fs.writeFileSync(path.join(startupDir, "aee_bootstrap.jsx"), bootstrap, "utf8");
  installed.push({ version, panel: target });
}

console.log(JSON.stringify({ ok: true, data: installed }));
