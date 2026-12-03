
// AE EASY: start (and keep alive) the bridge service headlessly. Retries every
// 5s while the heartbeat is stale, so a modal dialog on AE startup (duplicate
// plug-in warning, crash recovery) can no longer kill the bridge for the session.
(function () {
    var panelPath = "C:/Users/swagger/AppData/Roaming/Adobe/After Effects/25.3.2/Scripts/ScriptUI Panels/aee-bridge.jsx";
    var logPath = "D:/dsh项目/AE EASY/logs/ae_bootstrap.log";
    var tries = 0;
    function w(s) { try { var f = new File(logPath); f.encoding = "UTF-8"; if (f.open("a")) { f.write("[" + (new Date()).toString() + "] " + s + "\n"); f.close(); } } catch (e0) {} }
    function beatAge() {
        var last = $.global.aeeLastBeat;
        if (!last) return 999999;
        return (new Date()).getTime() - last;
    }
    $.global.aeeOpenBridge = function () {
        var age = beatAge();
        if (age < 3000) return;
        tries++;
        if (tries > 80) return;
        try {
            var f = new File(panelPath);
            if (!f.exists) { w("panel missing: " + panelPath); return; }
            $.global.aeeSilentBoot = true;
            $.evalFile(f);
            $.global.aeeSilentBoot = false;
            w("boot #" + tries + " ok (beatAge=" + age + ")");
        } catch (e) {
            $.global.aeeSilentBoot = false;
            w("boot #" + tries + " ERR: " + e.toString() + " line " + e.line);
        }
    };
    try {
        app.scheduleTask("aeeOpenBridge()", 20000, true);
        w("--- watchdog bootstrap armed (retry 5s)");
    } catch (e) { w("ERR sched: " + e.toString()); }
})();