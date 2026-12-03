// =============================================================================
// AE EASY Bridge — ExtendScript panel for After Effects
// Protocol: %TEMP%\ae-easy\cmd\<id>.json  ->  %TEMP%\ae-easy\result\<id>.json
// Every write runs inside its own undo group. Never throws into the poller.
// ES3 only: no let/const/arrow functions/trailing commas.
// =============================================================================
(function () {
    var VERSION = "0.2.0";
    var TEMP = $.getenv("TEMP") || $.getenv("TMP") || "/tmp";
    var ROOT = TEMP + "/ae-easy";
    var CMD_DIR = ROOT + "/cmd";
    var RES_DIR = ROOT + "/result";
    var STATUS_FILE = ROOT + "/status.json";
    var LOG_FILE = ROOT + "/bridge.log";
    var lastStatusAt = 0;
    var busy = false;
    var undoCounter = 0;
    try { ensureFolder(ROOT); logLine("jsx body entered"); } catch (eEntry) {}

    // ---------------------------------------------------------------- utilities
    function ensureFolder(p) {
        var f = new Folder(p);
        if (!f.exists) f.create();
        return f;
    }

    function logLine(s) {
        try {
            var f = new File(LOG_FILE);
            f.encoding = "UTF-8";
            if (f.open("a")) { f.write("[" + (new Date()).toString() + "] " + s + "\n"); f.close(); }
        } catch (e) {}
    }

    function readText(p) {
        var f = new File(p);
        if (!f.exists) return null;
        f.encoding = "UTF-8";
        if (!f.open("r")) return null;
        var s = f.read();
        f.close();
        return s;
    }

    function writeText(p, s) {
        var f = new File(p);
        f.encoding = "UTF-8";
        if (!f.open("w")) throw new Error("cannot write " + p);
        f.write(s);
        f.close();
    }

    function jsonEscape(s) {
        var out = "";
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            var code = s.charCodeAt(i);
            if (c === "\\") out += "\\\\";
            else if (c === "\"") out += "\\\"";
            else if (c === "\n") out += "\\n";
            else if (c === "\r") out += "\\r";
            else if (c === "\t") out += "\\t";
            else if (code < 32) out += "\\u" + ("0000" + code.toString(16)).slice(-4);
            else out += c;
        }
        return out;
    }

    function jsonStr(v) {
        if (v === null || v === undefined) return "null";
        var t = typeof v;
        if (t === "number") return isFinite(v) ? String(v) : "null";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "string") return "\"" + jsonEscape(v) + "\"";
        if (t === "function") return "null";
        if (v instanceof Array) {
            var parts = [];
            for (var i = 0; i < v.length; i++) parts.push(jsonStr(v[i]));
            return "[" + parts.join(",") + "]";
        }
        var props = [];
        for (var k in v) {
            if (!v.hasOwnProperty(k)) continue;
            var val = v[k];
            if (typeof val === "function" || val === undefined) continue;
            props.push("\"" + jsonEscape(k) + "\":" + jsonStr(val));
        }
        return "{" + props.join(",") + "}";
    }

    function jsonParse(s) {
        return eval("(" + s + ")");
    }

    function errObj(code, message, hint) {
        var e = { code: code, message: message };
        if (hint) e.hint = hint;
        return e;
    }

    function pad(n, w) {
        var s = String(n);
        while (s.length < w) s = "0" + s;
        return s;
    }

    function nowIso() {
        var d = new Date();
        var off = -d.getTimezoneOffset();
        var sign = off >= 0 ? "+" : "-";
        var ao = Math.abs(off);
        return d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2) +
            "T" + pad(d.getHours(), 2) + ":" + pad(d.getMinutes(), 2) + ":" + pad(d.getSeconds(), 2) +
            sign + pad(Math.floor(ao / 60), 2) + ":" + pad(ao % 60, 2);
    }

    // ---------------------------------------------------------------- value out
    function valOut(v, depth) {
        depth = depth || 0;
        if (v === null || v === undefined) return null;
        if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
        if (v instanceof Array) {
            var arr = [];
            for (var i = 0; i < v.length; i++) {
                var item = v[i];
                arr.push(typeof item === "number" ? item : valOut(item, depth + 1));
            }
            return arr;
        }
        if (depth > 3) return String(v);
        try {
            if (typeof v.text === "string" && typeof v.font === "string" && typeof v.fontSize === "number") {
                return { text: String(v.text), font: String(v.font), fontSize: v.fontSize, fillColor: valOut(v.fillColor, depth + 1) };
            }
        } catch (e0) {}
        try {
            if (typeof v === "object") {
                var o = {};
                var n = 0;
                for (var k in v) {
                    if (!v.hasOwnProperty(k)) continue;
                    if (n++ > 60) break;
                    var vv = v[k];
                    if (typeof vv === "function") continue;
                    o[k] = valOut(vv, depth + 1);
                }
                return o;
            }
        } catch (e1) {}
        return String(v);
    }

    var PVT_NAMES = {
        "6412": "NO_VALUE",
        "6413": "TwoD",
        "6414": "ThreeD",
        "6416": "TwoD",
        "6417": "OneD",
        "6418": "Color",
        "6419": "Custom",
        "6420": "Marker",
        "6421": "LayerIndex",
        "6422": "MaskIndex",
        "6423": "Shape",
        "6424": "TextDocument"
    };

    function pvtName(t) {
        var key = String(t);
        if (PVT_NAMES[key]) return PVT_NAMES[key];
        try {
            if (t === PropertyValueType.Color) return "Color";
            if (t === PropertyValueType.CUSTOM_VALUE) return "Custom";
            if (t === PropertyValueType.MARKER) return "Marker";
            if (t === PropertyValueType.LAYER_INDEX) return "LayerIndex";
            if (t === PropertyValueType.MASK_INDEX) return "MaskIndex";
            if (t === PropertyValueType.SHAPE) return "Shape";
            if (t === PropertyValueType.TEXT_DOCUMENT) return "TextDocument";
        } catch (e) {}
        return key;
    }

    function interpName(t) {
        try {
            if (t === KeyframeInterpolationType.LINEAR) return "linear";
            if (t === KeyframeInterpolationType.BEZIER) return "bezier";
            if (t === KeyframeInterpolationType.HOLD) return "hold";
        } catch (e) {}
        return String(t);
    }

    function easeOutArray(arr) {
        var out = [];
        if (!arr) return out;
        for (var i = 0; i < arr.length; i++) {
            out.push({ speed: arr[i].speed, influence: arr[i].influence });
        }
        return out;
    }

    // ---------------------------------------------------------------- project nav
    function requireProject() {
        if (!app.project) throw makeErr("AE_NOT_READY", "没有打开的工程", "在 AE 里新建或打开一个工程。");
        return app.project;
    }

    function makeErr(code, message, hint) {
        var e = new Error(message);
        e.aeeCode = code;
        e.aeeHint = hint || null;
        return e;
    }

    function listComps(project) {
        var comps = [];
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (item instanceof CompItem) comps.push(item);
        }
        return comps;
    }

    function findComp(project, ref) {
        if (ref === undefined || ref === null || ref === "") {
            var active = project.activeItem;
            if (active && active instanceof CompItem) return active;
            var only = listComps(project);
            if (only.length === 1) return only[0];
            throw makeErr("PROP_NOT_FOUND", "没有指定 comp，且当前没有激活的合成", "传 comp 参数（合成名或序号）。");
        }
        var comps = listComps(project);
        if (typeof ref === "number") {
            var byNumber = project.item(ref);
            if (byNumber && byNumber instanceof CompItem) return byNumber;
            if (ref >= 1 && ref <= comps.length) return comps[ref - 1];
        }
        var name = String(ref);
        for (var j = 0; j < comps.length; j++) {
            if (comps[j].name === name) return comps[j];
        }
        for (var k = 0; k < comps.length; k++) {
            if (comps[k].name.toLowerCase() === name.toLowerCase()) return comps[k];
        }
        throw makeErr("PROP_NOT_FOUND", "找不到合成：" + name, "用 aee_project_summary 列出合成名。");
    }

    function findLayer(comp, ref) {
        if (ref === undefined || ref === null || ref === "") throw makeErr("PROP_NOT_FOUND", "缺少图层参数 layer");
        if (typeof ref === "number") {
            if (ref >= 1 && ref <= comp.numLayers) return comp.layer(ref);
            throw makeErr("PROP_NOT_FOUND", "图层序号越界：" + ref);
        }
        var name = String(ref);
        for (var i = 1; i <= comp.numLayers; i++) {
            if (comp.layer(i).name === name) return comp.layer(i);
        }
        for (var j = 1; j <= comp.numLayers; j++) {
            if (comp.layer(j).name.toLowerCase() === name.toLowerCase()) return comp.layer(j);
        }
        throw makeErr("PROP_NOT_FOUND", "找不到图层：" + name, "用 aee_comp_dump 列出图层名。");
    }

    var NAME_TO_MATCH = {
        "transform": "ADBE Transform Group",
        "position": "ADBE Position",
        "anchor point": "ADBE Anchor Point",
        "anchor": "ADBE Anchor Point",
        "scale": "ADBE Scale",
        "rotation": "ADBE Rotate Z",
        "opacity": "ADBE Opacity",
        "orientation": "ADBE Orientation",
        "effects": "ADBE Effect Parade",
        "masks": "ADBE Mask Parade",
        "mask": "ADBE Mask Parade",
        "text": "ADBE Text Properties",
        "source text": "ADBE Text Document",
        "position x": "ADBE Position_0",
        "position y": "ADBE Position_1",
        "position z": "ADBE Position_2",
        "x position": "ADBE Position_0",
        "y position": "ADBE Position_1",
        "z position": "ADBE Position_2",
        "time remap": "ADBE Remap Time"
    };

    function stripQuotes(s) {
        s = String(s);
        if ((s.charAt(0) === "\"" && s.charAt(s.length - 1) === "\"") || (s.charAt(0) === "'" && s.charAt(s.length - 1) === "'")) {
            return s.substring(1, s.length - 1);
        }
        return s;
    }

    function splitPath(p) {
        var out = [];
        var buf = "";
        var depth = 0;
        var quote = "";
        p = String(p);
        for (var i = 0; i < p.length; i++) {
            var c = p.charAt(i);
            if (quote) {
                buf += c;
                if (c === quote) quote = "";
                continue;
            }
            if (c === "\"" || c === "'") { quote = c; buf += c; continue; }
            if (c === "(") depth++;
            if (c === ")") depth--;
            if (c === "." && depth === 0) { out.push(buf); buf = ""; continue; }
            buf += c;
        }
        if (buf !== "") out.push(buf);
        return out;
    }

    function argOf(token) {
        var m = token.match(/^[^\(]+\((.*)\)$/);
        if (!m) return null;
        var a = stripQuotes(m[1]);
        if (/^-?\d+$/.test(a)) return Number(a);
        return a;
    }

    function propByToken(group, token) {
        var t = stripQuotes(token);
        var direct = null;
        try { direct = group.property(t); } catch (e0) {}
        if (direct) return direct;
        var match = NAME_TO_MATCH[t.toLowerCase()];
        if (match) {
            try { var p2 = group.property(match); if (p2) return p2; } catch (e1) {}
        }
        // search by matchName / name, case-insensitive
        try {
            for (var i = 1; i <= group.numProperties; i++) {
                var child = group.property(i);
                if (String(child.matchName).toLowerCase() === t.toLowerCase()) return child;
                if (String(child.name).toLowerCase() === t.toLowerCase()) return child;
            }
        } catch (e2) {}
        return null;
    }

    function resolvePath(pathStr, compRef) {
        var project = requireProject();
        var comp = findComp(project, compRef);
        var tokens = splitPath(pathStr);
        var cur = comp;
        var started = false;
        for (var i = 0; i < tokens.length; i++) {
            var token = tokens[i];
            var lower = token.toLowerCase();
            if (lower.indexOf("comp(") === 0 || lower.indexOf("composition(") === 0) {
                comp = findComp(project, argOf(token));
                cur = comp;
                started = true;
                continue;
            }
            if (lower.indexOf("layer(") === 0) {
                comp = findComp(project, compRef);
                cur = findLayer(comp, argOf(token));
                started = true;
                continue;
            }
            if (!started) {
                // Path may start directly at a layer name without Layer("...").
                if (cur instanceof CompItem) {
                    try { cur = findLayer(cur, stripQuotes(token)); } catch (eL) { cur = null; }
                    if (cur) { started = true; continue; }
                }
            }
            started = true;
            if (lower.indexOf("effect(") === 0) {
                var en = argOf(token);
                cur = findEffect(cur, en);
                continue;
            }
            if (lower.indexOf("property(") === 0) {
                var pn = argOf(token);
                var p = propByToken(cur, pn);
                if (!p) throw makeErr("PROP_NOT_FOUND", "找不到属性：" + pn, siblingHint(cur));
                cur = p;
                continue;
            }
            var prop = propByToken(cur, token);
            if (!prop) {
                throw makeErr("PROP_NOT_FOUND", "路径段不存在：" + token, siblingHint(cur));
            }
            cur = prop;
        }
        return { root: cur, comp: comp, property: cur instanceof Property ? cur : null };
    }

    function siblingHint(group) {
        var names = [];
        try {
            for (var i = 1; i <= group.numProperties && i <= 30; i++) {
                var ch = group.property(i);
                names.push(ch.name + "(" + ch.matchName + ")");
            }
        } catch (e) {}
        return names.length ? "同级可用：" + names.join(" | ") : "该对象没有可枚举的子属性。";
    }

    function findEffect(layer, ref) {
        var parade = null;
        try { parade = layer.property("ADBE Effect Parade"); } catch (e0) {}
        if (!parade) throw makeErr("PROP_NOT_FOUND", "图层没有效果组");
        if (typeof ref === "number") {
            if (ref >= 1 && ref <= parade.numProperties) return parade.property(ref);
            throw makeErr("PROP_NOT_FOUND", "效果序号越界：" + ref);
        }
        var name = String(ref);
        for (var i = 1; i <= parade.numProperties; i++) {
            var eff = parade.property(i);
            if (eff.name === name || eff.matchName === name) return eff;
        }
        for (var j = 1; j <= parade.numProperties; j++) {
            var e2 = parade.property(j);
            if (String(e2.name).toLowerCase() === name.toLowerCase() || String(e2.matchName).toLowerCase() === name.toLowerCase()) return e2;
        }
        throw makeErr("PROP_NOT_FOUND", "找不到效果：" + name, siblingHint(parade));
    }

    // ---------------------------------------------------------------- readers
    function describeItem(item) {
        var kind = "Unknown";
        if (item instanceof CompItem) kind = "Composition";
        else if (item instanceof FolderItem) kind = "Folder";
        else if (item instanceof FootageItem) kind = "Footage";
        var o = { id: item.id, name: item.name, type: kind, parentFolder: item.parentFolder ? item.parentFolder.name : null };
        if (item instanceof CompItem) {
            o.width = item.width; o.height = item.height; o.duration = item.duration;
            o.frameRate = item.frameRate; o.numLayers = item.numLayers;
            o.bgColor = valOut(item.bgColor);
        }
        if (item instanceof FootageItem) {
            o.file = item.file ? item.file.fsName : null;
            o.width = item.width; o.height = item.height; o.duration = item.duration;
            o.missing = item.footageMissing;
        }
        return o;
    }

    function projectSummary(args) {
        var project = requireProject();
        var items = [];
        for (var i = 1; i <= project.numItems; i++) items.push(describeItem(project.item(i)));
        var comps = [];
        for (var c = 0; c < items.length; c++) if (items[c].type === "Composition") comps.push({ id: items[c].id, name: items[c].name });
        return {
            projectFile: project.file ? project.file.fsName : null,
            numItems: project.numItems,
            compositions: comps,
            items: items
        };
    }

    function blendModeName(value) {
        for (var key in BLEND_MODES) {
            if (!BLEND_MODES.hasOwnProperty(key)) continue;
            try {
                if (BlendingMode[BLEND_MODES[key]] === value) return key;
            } catch (e) {}
        }
        return String(value);
    }

    function layerType(layer) {
        if (layer instanceof TextLayer) return "Text";
        if (layer instanceof ShapeLayer) return "Shape";
        if (layer instanceof CameraLayer) return "Camera";
        if (layer instanceof LightLayer) return "Light";
        if (layer instanceof AVLayer) return layer.nullLayer ? "Null" : "AV";
        return "Unknown";
    }

    function effectsBrief(layer) {
        var out = [];
        try {
            var parade = layer.property("ADBE Effect Parade");
            if (!parade) return out;
            for (var i = 1; i <= parade.numProperties; i++) {
                var eff = parade.property(i);
                out.push({ index: i, matchName: eff.matchName, name: eff.name, enabled: eff.enabled });
            }
        } catch (e) {}
        return out;
    }

    function transformValues(layer) {
        var t = {};
        try {
            var tr = layer.property("ADBE Transform Group");
            if (tr) {
                t.anchorPoint = valOut(tr.property("ADBE Anchor Point").value);
                t.position = valOut(tr.property("ADBE Position").value);
                t.scale = valOut(tr.property("ADBE Scale").value);
                try { t.rotation = valOut(tr.property("ADBE Rotate Z").value); } catch (eR) {
                    t.rotation = {
                        x: valOut(tr.property("ADBE Rotate X").value),
                        y: valOut(tr.property("ADBE Rotate Y").value),
                        z: valOut(tr.property("ADBE Rotate Z").value)
                    };
                }
                t.opacity = valOut(tr.property("ADBE Opacity").value);
            }
        } catch (e) {}
        return t;
    }

    function walkHasExpression(group, depth) {
        if (depth > 4) return false;
        try {
            for (var i = 1; i <= group.numProperties; i++) {
                var ch = group.property(i);
                if (ch instanceof Property && ch.expressionEnabled && String(ch.expression || "") !== "") return true;
                if (ch instanceof PropertyGroup && walkHasExpression(ch, depth + 1)) return true;
            }
        } catch (e) {}
        return false;
    }

    function walkKeyCount(group, depth) {
        var n = 0;
        if (depth > 4) return 0;
        try {
            for (var i = 1; i <= group.numProperties; i++) {
                var ch = group.property(i);
                if (ch instanceof Property && ch.numKeys) n += ch.numKeys;
                if (ch instanceof PropertyGroup) n += walkKeyCount(ch, depth + 1);
            }
        } catch (e) {}
        return n;
    }

    function compDump(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var depth = args.depth === undefined ? 2 : Number(args.depth);
        var layers = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            var o = {
                index: i,
                id: layer.id,
                name: layer.name,
                type: layerType(layer),
                enabled: layer.enabled,
                inPoint: layer.inPoint,
                outPoint: layer.outPoint,
                startTime: layer.startTime,
                parent: layer.parent ? layer.parent.name : null,
                threeDLayer: layer.threeDLayer,
                adjustmentLayer: layer.adjustmentLayer,
                blendMode: blendModeName(layer.blendingMode),
                hasExpression: walkHasExpression(layer, 0),
                keyframeCount: walkKeyCount(layer, 0)
            };
            if (depth >= 2) {
                o.transform = transformValues(layer);
                o.effects = effectsBrief(layer);
            }
            layers.push(o);
        }
        return {
            comp: {
                id: comp.id, name: comp.name, width: comp.width, height: comp.height,
                duration: comp.duration, frameRate: comp.frameRate, pixelAspect: comp.pixelAspect,
                bgColor: valOut(comp.bgColor), workAreaStart: comp.workAreaStart, workAreaDuration: comp.workAreaDuration
            },
            numLayers: comp.numLayers,
            layers: layers
        };
    }

    function propertyInfo(prop) {
        var info = { name: prop.name, matchName: prop.matchName, propertyValueType: pvtName(prop.propertyValueType) };
        var value = null;
        try { value = valOut(prop.value); } catch (eV) { value = null; }
        info.value = value;
        try { info.canSetExpression = prop.canSetExpression; } catch (e1) { info.canSetExpression = null; }
        try { info.canVaryOverTime = prop.canVaryOverTime; } catch (e2) { info.canVaryOverTime = null; }
        try { info.isTimeVarying = prop.isTimeVarying; } catch (e3) { info.isTimeVarying = null; }
        try { info.numKeys = prop.numKeys; } catch (e4) {}
        try {
            if (info.canVaryOverTime) {
                info.minValue = valOut(prop.minValue);
                info.maxValue = valOut(prop.maxValue);
            }
        } catch (e5) {}
        try {
            if (prop.propertyValueType === PropertyValueType.COLOR && prop.value) {
                var rgb = prop.value;
                info.color255 = [Math.round(rgb[0] * 255), Math.round(rgb[1] * 255), Math.round(rgb[2] * 255)];
            }
        } catch (e6) {}
        return info;
    }

    function keyframesOf(prop) {
        var keys = [];
        var n = 0;
        try { n = prop.numKeys || 0; } catch (e0) { n = 0; }
        for (var i = 1; i <= n; i++) {
            var k = { index: i };
            try { k.time = prop.keyTime(i); } catch (e1) { k.time = null; }
            try { k.value = valOut(prop.keyValue(i)); } catch (e2) { k.value = null; }
            try { k.inInterp = interpName(prop.keyInInterpolationType(i)); } catch (e3) {}
            try { k.outInterp = interpName(prop.keyOutInterpolationType(i)); } catch (e4) {}
            try { k.easeIn = easeOutArray(prop.keyInTemporalEase(i)); } catch (e5) { k.easeIn = []; }
            try { k.easeOut = easeOutArray(prop.keyOutTemporalEase(i)); } catch (e6) { k.easeOut = []; }
            keys.push(k);
        }
        return keys;
    }

    function propGet(args) {
        var resolved = resolvePath(args.path, args.comp);
        var prop = resolved.property;
        if (!prop || !(prop instanceof Property)) throw makeErr("PROP_NOT_FOUND", "路径指向的不是可读属性：" + args.path);
        var expression = "";
        var expressionError = "";
        try { expression = String(prop.expression || ""); } catch (e) {}
        try { expressionError = String(prop.expressionError || ""); } catch (e2) { expressionError = ""; }
        var out = propertyInfo(prop);
        out.path = args.path;
        out.expression = expression;
        out.expressionEnabled = prop.expressionEnabled;
        out.expressionError = expressionError;
        out.keyframes = keyframesOf(prop);
        try {
            if (args.time !== undefined && args.time !== null) out.value = valOut(prop.valueAtTime(Number(args.time), false));
        } catch (e3) {}
        return out;
    }

    function effectSchema(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var layer = findLayer(comp, args.layer);
        var eff = findEffect(layer, args.effectIndex !== undefined ? args.effectIndex : args.effect);
        var props = [];
        var seen = 0;
        function walk(group, prefix, depth) {
            if (depth > 3) return;
            for (var i = 1; i <= group.numProperties; i++) {
                var ch = group.property(i);
                var path = prefix ? prefix + "." + ch.name : ch.name;
                if (ch instanceof PropertyGroup) {
                    var sub = {
                        name: ch.name, matchName: ch.matchName, kind: "group", path: path,
                        childrenCount: ch.numProperties
                    };
                    if (seen < 400) { props.push(sub); seen++; }
                    walk(ch, path, depth + 1);
                } else {
                    var info = propertyInfo(ch);
                    info.path = path;
                    info.matchName = ch.matchName;
                    if (seen < 400) { props.push(info); seen++; }
                }
            }
        }
        walk(eff, "", 0);
        return {
            effect: { index: eff.propertyIndex, name: eff.name, matchName: eff.matchName, enabled: eff.enabled },
            properties: props
        };
    }

    function effectsIndex(args) {
        var list = [];
        try {
            for (var i = 0; i < app.effects.length; i++) {
                var e = app.effects[i];
                list.push({ displayName: e.displayName, matchName: e.matchName, category: e.category, version: e.version });
            }
        } catch (e2) {}
        return { count: list.length, effects: list };
    }

    function selectionInfo() {
        var project = requireProject();
        var layers = [];
        var props = [];
        var activeComp = project.activeItem && project.activeItem instanceof CompItem ? project.activeItem : null;
        var comps = activeComp ? [activeComp] : listComps(project);
        for (var c = 0; c < comps.length; c++) {
            var comp = comps[c];
            try {
                var sel = comp.selectedLayers;
                for (var i = 0; i < sel.length; i++) {
                    layers.push({ comp: comp.name, index: sel[i].index, id: sel[i].id, name: sel[i].name, type: layerType(sel[i]) });
                }
            } catch (eSel) {}
        }
        try {
            if (activeComp && activeComp.selectedProperties) {
                for (var p = 0; p < activeComp.selectedProperties.length; p++) {
                    var prop = activeComp.selectedProperties[p];
                    props.push({ name: prop.name, matchName: prop.matchName, path: describePropPath(prop) });
                }
            }
        } catch (e2) {}
        try {
            if (props.length === 0) {
                for (var c2 = 0; c2 < comps.length; c2++) {
                    var selLayers = comps[c2].selectedLayers;
                    for (var s = 0; s < selLayers.length; s++) {
                        for (var q = 0; q < selLayers[s].selectedProperties.length; q++) {
                            var sp = selLayers[s].selectedProperties[q];
                            props.push({ name: sp.name, matchName: sp.matchName, path: 'Layer("' + selLayers[s].name + '")' });
                        }
                    }
                }
            }
        } catch (e3) {}
        return {
            comp: activeComp ? activeComp.name : null,
            selected: layers,
            selectedProperties: props
        };
    }

    function describePropPath(prop) {
        var parts = [];
        var cur = prop;
        while (cur) {
            parts.unshift(cur.name);
            cur = cur.parentProperty;
            if (cur && cur.matchName === "ADBE Transform Group") { parts.unshift("Transform"); break; }
        }
        return parts.join(".");
    }

    // ---------------------------------------------------------------- writers
    var undoDir = ROOT + "/undo";
    var currentUndoId = null;
    var logicalProjectPath = null;

    function snapshotForUndo(id) {
        try {
            ensureFolder(undoDir);
            var target = new File(undoDir + "/" + id + ".aep");
            var srcPath = app.project.file ? app.project.file.fsName : null;
            if (srcPath && srcPath.indexOf(undoDir.replace(/\//g, "\\")) !== 0) {
                logicalProjectPath = srcPath;
            }
            if (app.project.file) {
                // Persist the in-memory state first: File.copy() alone only copies
                // whatever was last written to disk, not the live project.
                app.project.save();
                app.project.file.copy(target);
            } else {
                app.project.save(target);
            }
            writeText(undoDir + "/" + id + ".txt", id + "\n" + (logicalProjectPath || ""));
            return true;
        } catch (e) {
            logLine("undo snapshot failed: " + e.toString());
            return false;
        }
    }

    function pruneUndoSnapshots(keep) {
        try {
            var folder = ensureFolder(undoDir);
            var files = folder.getFiles("*.aep");
            if (!files || files.length <= keep) return;
            files.sort(function (a, b) { return a.name < b.name ? -1 : 1; });
            for (var i = 0; i < files.length - keep; i++) { try { files[i].remove(); } catch (e) {} }
        } catch (e2) {}
    }

    function beginWrite(label) {
        undoCounter++;
        currentUndoId = String((new Date()).getTime()) + "-" + undoCounter;
        snapshotForUndo(currentUndoId);
        pruneUndoSnapshots(60);
        app.beginUndoGroup("AE EASY: " + label);
    }

    function endWrite() {
        app.endUndoGroup();
    }

    function maybeBackup() {
        // Auto-backup before the first modification of a project in this AE session.
        try {
            var project = app.project;
            if (!project) return;
            var projectPath = project.file ? project.file.fsName : "untitled";
            if ($.global.aeeBackupDone === projectPath) return;
            var folder = project.file ? project.file.parent : ensureFolder(ROOT + "/backup");
            var stamp = (new Date()).getTime();
            var base = project.file ? project.file.name.replace(/\.aep$/i, "") : "untitled";
            var target = new File(folder.fsName + "/" + base + "_bak_" + stamp + ".aep");
            if (project.file) {
                project.file.copy(target);
            } else {
                project.save(target);
            }
            $.global.aeeBackupDone = projectPath;
            logLine("backup -> " + target.fsName);
        } catch (e) {
            logLine("backup failed: " + e.toString());
        }
    }

    function compCreate(args) {
        var project = requireProject();
        maybeBackup();
        beginWrite("compCreate");
        try {
            var w = args.width || 1920;
            var h = args.height || 1080;
            var pa = args.pixelAspect || 1;
            var dur = args.duration || 10;
            var fps = args.frameRate || 30;
            var comp = project.items.addComp(args.name || "AEE Comp", w, h, pa, dur, fps);
            if (args.bgColor) {
                var c = args.bgColor;
                comp.bgColor = [c[0] / 255, c[1] / 255, c[2] / 255];
            }
            return { comp: { id: comp.id, name: comp.name, width: comp.width, height: comp.height, duration: comp.duration, frameRate: comp.frameRate } };
        } finally { endWrite(); }
    }

    function setTextDocument(layer, text, opts) {
        var td = layer.property("ADBE Text Properties").property("ADBE Text Document").value;
        td.text = String(text);
        if (opts) {
            if (opts.fontSize) td.fontSize = Number(opts.fontSize);
            if (opts.fillColor) {
                var c = opts.fillColor;
                if (c.length === 3) td.fillColor = [c[0] / 255, c[1] / 255, c[2] / 255];
            }
            if (opts.font) { try { td.font = String(opts.font); } catch (e) {} }
            if (opts.justification) { try { td.justification = opts.justification; } catch (e2) {} }
        }
        layer.property("ADBE Text Properties").property("ADBE Text Document").setValue(td);
    }

    function layerAdd(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        maybeBackup();
        beginWrite("layerAdd");
        try {
            var type = String(args.type || "text").toLowerCase();
            var layer = null;
            var startTime = args.startTime;
            if (type === "text") {
                layer = comp.layers.addText(args.text ? String(args.text) : "Text");
                if (args.text) setTextDocument(layer, args.text, args.textOptions);
            } else if (type === "shape") {
                layer = comp.layers.addShape();
            } else if (type === "solid") {
                layer = comp.layers.addSolid(args.color || [1, 1, 1], args.name || "Solid", args.width || comp.width, args.height || comp.height, 1, args.duration || comp.duration);
            } else if (type === "adjustment") {
                layer = comp.layers.addSolid([1, 1, 1], args.name || "Adjustment", comp.width, comp.height, 1, comp.duration);
                layer.adjustmentLayer = true;
            } else if (type === "null" || type === "empty") {
                layer = comp.layers.addNull(args.duration || comp.duration);
            } else if (type === "camera") {
                layer = comp.layers.addCamera(args.name || "Camera", args.position || [comp.width / 2, comp.height / 2]);
            } else if (type === "light") {
                layer = comp.layers.addLight(args.name || "Light", args.position || [comp.width / 2, comp.height / 2]);
            } else if (type === "footage") {
                var item = null;
                if (args.itemId !== undefined) item = project.item(Number(args.itemId));
                if (!item && args.path) item = project.importFile(new ImportOptions(new File(args.path)));
                if (!item) throw makeErr("PROP_NOT_FOUND", "素材不存在，需要 itemId 或可导入的 path");
                layer = comp.layers.add(item);
            } else if (type === "precomp") {
                if (args.layers && args.layers.length) {
                    var indexes = [];
                    for (var i = 0; i < args.layers.length; i++) {
                        indexes.push(findLayer(comp, args.layers[i]).index);
                    }
                    var newComp = comp.layers.precompose(indexes, args.name || "Precomp");
                    layer = null;
                    return { created: "precomp", comp: { id: newComp.id, name: newComp.name }, layersPrecomposed: args.layers.length };
                }
                var c2 = project.items.addComp(args.name || "Precomp", comp.width, comp.height, comp.pixelAspect, comp.duration, comp.frameRate);
                layer = comp.layers.add(c2);
            } else {
                throw makeErr("BAD_ARGS", "不支持的图层类型：" + type, "text/shape/solid/adjustment/null/camera/light/footage/precomp");
            }
            if (args.name) layer.name = String(args.name);
            if (startTime !== undefined) layer.startTime = Number(startTime);
            if (args.inPoint !== undefined) layer.inPoint = Number(args.inPoint);
            if (args.outPoint !== undefined) layer.outPoint = Number(args.outPoint);
            if (args.threeDLayer) { try { layer.threeDLayer = true; } catch (e3) {} }
            return { layer: { index: layer.index, id: layer.id, name: layer.name, type: layerType(layer) } };
        } finally { endWrite(); }
    }

    var BLEND_MODES = {
        "normal": "NORMAL", "add": "ADD", "multiply": "MULTIPLY", "screen": "SCREEN",
        "overlay": "OVERLAY", "darken": "DARKEN", "lighten": "LIGHTEN",
        "difference": "DIFFERENCE", "soft light": "SOFT_LIGHT", "hard light": "HARD_LIGHT",
        "color dodge": "COLOR_DODGE", "color burn": "COLOR_BURN", "exclusion": "EXCLUSION",
        "linear dodge": "LINEAR_DODGE", "linear burn": "LINEAR_BURN", "classic color dodge": "CLASSIC_COLOR_DODGE"
    };

    function blendModeValue(name) {
        var key = String(name).toLowerCase();
        var constName = BLEND_MODES[key];
        if (!constName) throw makeErr("BAD_ARGS", "未知混合模式：" + name, "normal/add/multiply/screen/overlay/darken/lighten/difference/soft light/hard light/color dodge/color burn/exclusion");
        try { return BlendingMode[constName]; } catch (e) { throw makeErr("BAD_ARGS", "无法解析混合模式常量：" + constName); }
    }

    function layerSet(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var layer = findLayer(comp, args.layer);
        maybeBackup();
        beginWrite("layerSet");
        try {
            var p = args.props || {};
            if (p.name !== undefined) layer.name = String(p.name);
            if (p.inPoint !== undefined) layer.inPoint = Number(p.inPoint);
            if (p.outPoint !== undefined) layer.outPoint = Number(p.outPoint);
            if (p.startTime !== undefined) layer.startTime = Number(p.startTime);
            if (p.threeDLayer !== undefined) layer.threeDLayer = !!p.threeDLayer;
            if (p.blendMode !== undefined) layer.blendingMode = blendModeValue(p.blendMode);
            if (p.parent !== undefined) {
                if (p.parent === null || p.parent === "") layer.parent = null;
                else layer.parent = findLayer(comp, p.parent);
            }
            if (p.motionBlur !== undefined) layer.motionBlur = !!p.motionBlur;
            if (p.shy !== undefined) layer.shy = !!p.shy;
            if (p.locked !== undefined) layer.locked = !!p.locked;
            var snap = { index: layer.index, name: layer.name, inPoint: layer.inPoint, outPoint: layer.outPoint, threeDLayer: layer.threeDLayer, parent: layer.parent ? layer.parent.name : null, blendMode: blendModeName(layer.blendingMode) };
            return { layer: snap };
        } finally { endWrite(); }
    }

    function effectAdd(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var layer = findLayer(comp, args.layer);
        maybeBackup();
        beginWrite("effectAdd");
        try {
            var parade = layer.property("ADBE Effect Parade");
            var have = parade.numProperties;
            var eff = null;
            if (args.matchName) {
                eff = parade.addProperty(String(args.matchName));
            } else if (args.name) {
                eff = parade.addProperty(String(args.name));
            } else {
                throw makeErr("BAD_ARGS", "effectAdd 需要 name 或 matchName");
            }
            var snap = { index: eff.propertyIndex, name: eff.name, matchName: eff.matchName, enabled: eff.enabled, effectsBefore: have, effectsAfter: parade.numProperties };
            return { effect: snap };
        } finally { endWrite(); }
    }

    function propSet(args) {
        var resolved = resolvePath(args.path, args.comp);
        var prop = resolved.property;
        if (!prop || !(prop instanceof Property)) throw makeErr("PROP_NOT_FOUND", "路径指向的不是可写属性：" + args.path);
        maybeBackup();
        beginWrite("propSet");
        try {
            if (args.time !== undefined && args.time !== null && prop.canVaryOverTime && prop.numKeys > 0) {
                prop.setValueAtTime(Number(args.time), args.value);
            } else {
                prop.setValue(args.value);
            }
            return { path: args.path, value: valOut(prop.value), numKeys: prop.numKeys };
        } finally { endWrite(); }
    }

    function expressionSet(args) {
        var resolved = resolvePath(args.path, args.comp);
        var prop = resolved.property;
        if (!prop || !(prop instanceof Property)) throw makeErr("PROP_NOT_FOUND", "路径指向的不是可写属性：" + args.path);
        maybeBackup();
        beginWrite("expressionSet");
        try {
            var expr = String(args.expression === undefined || args.expression === null ? "" : args.expression);
            prop.expression = expr;
            var errorText = "";
            try { errorText = String(prop.expressionError || ""); } catch (e) {}
            return { path: args.path, expression: String(prop.expression || ""), expressionError: errorText, ok: errorText === "" };
        } finally { endWrite(); }
    }

    // ------------------------------------------------------ keyframes & easing
    function writeProperty(args, label, fn) {
        var resolved = resolvePath(args.path, args.comp);
        var prop = resolved.property;
        if (!prop || !(prop instanceof Property)) throw makeErr("PROP_NOT_FOUND", "路径指向的不是可写属性：" + args.path);
        maybeBackup();
        beginWrite(label);
        try { return fn(prop); } finally { endWrite(); }
    }

    function propDims(prop) {
        var v = null;
        try { v = prop.value; } catch (e) {}
        var v2 = null;
        try { if (prop.numKeys > 0) v2 = prop.keyValue(1); } catch (e2) {}
        if (v2 instanceof Array) return v2.length;
        if (v instanceof Array) return v.length;
        return 1;
    }

    function toValueArray(v, dims) {
        if (!(v instanceof Array)) return v;
        var out = [];
        for (var i = 0; i < v.length; i++) out.push(Number(v[i]));
        return out;
    }

    function keyframesSet(args) {
        return writeProperty(args, "keyframesSet", function (prop) {
            if (!prop.canVaryOverTime) throw makeErr("BAD_ARGS", "该属性不能打关键帧：" + args.path, "换一个可随时间变化的属性（如 Position/Scale/Opacity）。");
            if (!(args.keys instanceof Array) || !args.keys.length) throw makeErr("BAD_ARGS", "keys 必须是非空数组");
            if (!args.keepExisting) {
                while (prop.numKeys > 0) prop.removeKey(1);
            }
            var made = [];
            for (var i = 0; i < args.keys.length; i++) {
                var k = args.keys[i];
                prop.setValueAtTime(Number(k.t), toValueArray(k.v));
                made.push({ t: Number(k.t), v: valOut(k.v) });
            }
            for (var j = 1; j <= prop.numKeys; j++) {
                try { prop.setInterpolationTypeAtKey(j, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); } catch (eI) {}
            }
            return { path: args.path, numKeys: prop.numKeys, keys: keyframesOf(prop) };
        });
    }

    function clampInfluence(x) {
        var n = Number(x);
        if (!isFinite(n)) n = 10;
        if (n < 0.1) n = 0.1;
        if (n > 100) n = 100;
        return n;
    }

    function makeEaseArray(one, dims) {
        var arr = [];
        for (var i = 0; i < dims; i++) {
            var o = one;
            if (one instanceof Array) o = one[Math.min(i, one.length - 1)] || one[0];
            arr.push(new KeyframeEase(Number(o.speed), clampInfluence(o.influence)));
        }
        return arr;
    }

    function applyEase(prop, keyIndex, inOne, outOne) {
        var attempts = [];
        try {
            var probeIdx = prop.numKeys > 0 ? keyIndex : 1;
            var len = prop.keyInTemporalEase(probeIdx).length;
            if (len > 0) attempts.push(len);
        } catch (eProbe) {}
        var dims = propDims(prop);
        attempts.push(dims, 3, 2, 1);
        var lastErr = null;
        for (var a = 0; a < attempts.length; a++) {
            var d = attempts[a];
            try {
                var inArr = makeEaseArray(inOne, d);
                var outArr = makeEaseArray(outOne, d);
                prop.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
                prop.setTemporalEaseAtKey(keyIndex, inArr, outArr);
                return d;
            } catch (e) { lastErr = e; }
        }
        throw makeErr("BAD_ARGS", "设置缓动失败：" + (lastErr ? lastErr.toString() : "unknown"), "确认属性支持时间缓动（Position/Scale/Rotation/Opacity 等）。");
    }

    function safeFileName(s) {
        var bad = "\\/:*?\"<>|";
        var out = String(s);
        for (var i = 0; i < bad.length; i++) out = out.split(bad.charAt(i)).join("_");
        return out;
    }

    function renderFrames(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var outDir = String(args.outDir || (ROOT + "/frames"));
        var folder = ensureFolder(outDir);
        var times = args.times instanceof Array ? args.times : [];
        if (!times.length) throw makeErr("BAD_ARGS", "times 必须是非空数组（秒）");
        if (!comp.saveFrameToPng) throw makeErr("UNSUPPORTED_VERSION", "该 AE 版本没有 CompItem.saveFrameToPng", "改用 aee_render_preview 或 aerender 出图。");
        var frames = [];
        for (var i = 0; i < times.length; i++) {
            var t = Number(times[i]);
            var name = safeFileName(comp.name) + "_" + t.toFixed(2) + "s.png";
            var target = new File(folder.fsName + "/" + name);
            comp.saveFrameToPng(t, target);
            // PNG 由 AE 渲染线程落盘，脚本返回时文件可能还没写完，最多等 2 秒。
            for (var w = 0; w < 20 && !target.exists; w++) {
                var spin = new Date().getTime();
                while (new Date().getTime() - spin < 100) {}
            }
            frames.push({
                time: t,
                path: target.fsName,
                exists: target.exists,
                size: target.exists ? target.length : 0
            });
        }
        return { comp: comp.name, width: comp.width, height: comp.height, frames: frames };
    }

    function easeSet(args) {
        return writeProperty(args, "easeSet", function (prop) {
            var idx = Number(args.keyIndex || args.index || 1);
            if (idx < 1 || idx > prop.numKeys) throw makeErr("BAD_ARGS", "keyIndex 超出关键帧数量：" + prop.numKeys);
            var inOne = args["in"] || { speed: 0, influence: 33 };
            var outOne = args.out || { speed: 0, influence: 33 };
            var d = applyEase(prop, idx, inOne, outOne);
            var k = keyframesOf(prop)[idx - 1];
            return { path: args.path, keyIndex: idx, dims: d, easeIn: k.easeIn, easeOut: k.easeOut };
        });
    }

    var EASE_PRESETS = {
        easeInOut: [0.42, 0, 0.58, 1],
        easeOutExpo: [0.16, 1, 0.3, 1],
        easeInExpo: [0.7, 0, 0.84, 0],
        easeOutBack: [0.34, 1.56, 0.64, 1],
        easeOutCubic: [0.33, 1, 0.68, 1]
    };

    function bezierToEase(bez, dv, dt) {
        var x1 = Number(bez[0]), y1 = Number(bez[1]), x2 = Number(bez[2]), y2 = Number(bez[3]);
        if (x1 <= 0) x1 = 0.1;
        if (x1 > 1) x1 = 1;
        if (x2 >= 1) x2 = 0.9;
        if (x2 < 0) x2 = 0;
        var rate = dt > 0 ? dv / dt : 0;
        var outEase = {
            influence: clampInfluence(x1 * 100),
            speed: Math.max(0, (y1 / x1) * rate)
        };
        var inEase = {
            influence: clampInfluence((1 - x2) * 100),
            speed: Math.max(0, ((1 - y2) / (1 - x2)) * rate)
        };
        return { inEase: inEase, outEase: outEase };
    }

    function valueDelta(a, b, dims) {
        if (dims <= 1) return Math.abs(Number(b) - Number(a));
        // Spatial properties stretch along the path; multi-dim non-spatial use
        // per-dimension deltas, so callers pass dims=1 per axis.
        var sum = 0;
        for (var i = 0; i < dims; i++) sum += Math.pow(Number(b[i] || 0) - Number(a[i] || 0), 2);
        return Math.sqrt(sum);
    }

    var BOUNCE_EXPR = 'amp = 0; freq = 3; decay = 5.0;\n' +
        'n = 0;\n' +
        'if (numKeys > 0) {\n' +
        '  n = nearestKey(time).index;\n' +
        '  if (key(n).time > time) { n--; }\n' +
        '}\n' +
        'if (n > 0) { t = time - key(n).time; } else { t = 0; }\n' +
        'if (n > 0 && t < 1) {\n' +
        '  v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);\n' +
        '  value + v * amp * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);\n' +
        '} else { value }';

    var SPRING_EXPR = 'freq = 3; decay = 5; amp = 1;\n' +
        'n = 0;\n' +
        'if (numKeys > 0) {\n' +
        '  n = nearestKey(time).index;\n' +
        '  if (key(n).time > time) { n--; }\n' +
        '}\n' +
        'if (n > 0 && time > key(n).time) {\n' +
        '  t = time - key(n).time;\n' +
        '  v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);\n' +
        '  value + v * amp * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);\n' +
        '} else { value }';

    function easePreset(args) {
        var preset = String(args.preset || "").toLowerCase();
        if (preset === "bounce" || preset === "spring") {
            var resolved = resolvePath(args.path, args.comp);
            var prop = resolved.property;
            if (!prop || !(prop instanceof Property)) throw makeErr("PROP_NOT_FOUND", "路径指向的不是可写属性：" + args.path);
            maybeBackup();
            beginWrite("easePreset:" + preset);
            try {
                var expr = preset === "bounce" ? BOUNCE_EXPR : SPRING_EXPR;
                prop.expression = expr;
                var err = "";
                try { err = String(prop.expressionError || ""); } catch (eE) {}
                return { path: args.path, preset: preset, method: "expression", expression: String(prop.expression || ""), expressionError: err, ok: err === "" };
            } finally { endWrite(); }
        }
        var bez = null;
        var presetKey = null;
        if (args.bezier instanceof Array && args.bezier.length === 4) {
            bez = args.bezier;
        } else {
            for (var pk in EASE_PRESETS) {
                if (!EASE_PRESETS.hasOwnProperty(pk)) continue;
                if (pk.toLowerCase() === preset) { bez = EASE_PRESETS[pk]; presetKey = pk; break; }
            }
        }
        if (!bez) throw makeErr("BAD_ARGS", "未知预设：" + args.preset, "easeInOut/easeOutExpo/easeInExpo/easeOutBack/easeOutCubic/bounce/spring 或 bezier:[x1,y1,x2,y2]");
        return writeProperty(args, "easePreset", function (prop) {
            var from = Number(args.from || 1);
            var to = Number(args.to || (from + 1));
            if (from < 1 || to > prop.numKeys || to <= from) {
                throw makeErr("BAD_ARGS", "关键帧区间无效：" + from + "->" + to + "（共 " + prop.numKeys + " 个关键帧）");
            }
            var t1 = prop.keyTime(from), t2 = prop.keyTime(to);
            var v1 = prop.keyValue(from), v2 = prop.keyValue(to);
            var dt = t2 - t1;
            var dims = propDims(prop);
            var vt = prop.propertyValueType;
            var mn = String(prop.matchName || "");
            // Only Position/Anchor move through 2D/3D space; Scale/Color are
            // multi-dimension but non-spatial and need one ease per axis.
            var spatial = mn.indexOf("ADBE Position") === 0 || mn.indexOf("ADBE Anchor") === 0;
            var outEase = null, inEase = null, d = dims;
            if (spatial) {
                var dv = valueDelta(v1, v2, dims);
                var e = bezierToEase(bez, dv, dt);
                outEase = e.outEase; inEase = e.inEase;
                d = applyEase(prop, from, outEase, outEase);
                // For an adjacent pair the incoming key carries the bezier's second half.
                if (to === from + 1) {
                    applyEase(prop, to, inEase, inEase);
                }
                return {
                    path: args.path, preset: args.preset || null, bezier: bez, from: from, to: to,
                    dt: dt, dv: dv, dims: d,
                    computed: { outEase: outEase, inEase: inEase },
                    actual: keyframesOf(prop)
                };
            }
            // Multi-dimension non-spatial (Scale, Color...): one ease per axis.
            var perAxis = [];
            for (var ax = 0; ax < dims; ax++) {
                var dvAxis = valueDelta(v1[ax], v2[ax], 1);
                var eAxis = bezierToEase(bez, dvAxis, dt);
                perAxis.push({ axis: ax, dv: dvAxis, outEase: eAxis.outEase, inEase: eAxis.inEase });
            }
            var first = perAxis[0];
            var outArr = [], inArr = [];
            for (var pa = 0; pa < perAxis.length; pa++) { outArr.push(perAxis[pa].outEase); inArr.push(perAxis[pa].inEase); }
            var dimsUsed = applyEase(prop, from, outArr, outArr);
            if (to === from + 1) applyEase(prop, to, inArr, inArr);
            return {
                path: args.path, preset: args.preset || null, bezier: bez, from: from, to: to,
                dt: dt, dims: dimsUsed, perAxis: perAxis, actual: keyframesOf(prop)
            };
        });
    }

    var CONTROLS = {
        "slider": "ADBE Slider Control",
        "checkbox": "ADBE Checkbox Control",
        "color": "ADBE Color Control",
        "angle": "ADBE Angle Control",
        "point": "ADBE Point Control",
        "layer": "ADBE Layer Control",
        "dropdown": "ADBE Dropdown Control"
    };

    function expressionControlAdd(args) {
        var project = requireProject();
        var comp = findComp(project, args.comp);
        var layer = findLayer(comp, args.layer);
        var kind = String(args.kind || "slider").toLowerCase();
        var matchName = CONTROLS[kind];
        if (!matchName) throw makeErr("BAD_ARGS", "不支持的控制类型：" + kind, "slider/checkbox/color/angle/point/layer/dropdown");
        maybeBackup();
        beginWrite("expressionControlAdd");
        try {
            var parade = layer.property("ADBE Effect Parade");
            var eff = parade.addProperty(matchName);
            if (args.name) eff.name = String(args.name);
            var props = [];
            for (var i = 1; i <= eff.numProperties; i++) {
                var ch = eff.property(i);
                if (ch instanceof Property) {
                    props.push({ name: ch.name, matchName: ch.matchName, path: "Layer(\"" + layer.name + "\").Effect(\"" + eff.name + "\")." + ch.name });
                }
            }
            if (args.value !== undefined) {
                for (var j = 0; j < props.length; j++) {
                    if (props[j].matchName === "ADBE Slider Control-0001" || props[j].matchName === "ADBE Checkbox Control-0001" || props[j].matchName === "ADBE Color Control-0001" || props[j].matchName === "ADBE Angle Control-0001") {
                        eff.property(props[j].matchName).setValue(args.value);
                        break;
                    }
                }
            }
            return { effect: { index: eff.propertyIndex, name: eff.name, matchName: eff.matchName }, properties: props };
        } finally { endWrite(); }
    }

    function extendScriptRun(args) {
        var code = String(args.code || "");
        maybeBackup();
        beginWrite("extendScriptRun");
        try {
            var result = eval("(function(){" + code + "\n})()");
            return { result: valOut(result) };
        } finally { endWrite(); }
    }

    function runJsx(args) {
        var p = String(args.path || "");
        if (!p) throw makeErr("BAD_ARGS", "缺少 path", "传 jsx 文件绝对路径。");
        var f = new File(p);
        if (!f.exists) throw makeErr("NOT_FOUND", "jsx 文件不存在：" + p);
        maybeBackup();
        beginWrite("runJsx");
        try {
            var ret = $.evalFile(f);
            var extra = null;
            if (args.returnExpr) {
                try { extra = eval("(function(){" + String(args.returnExpr) + "\n})()"); }
                catch (ee) { extra = "ERR " + ee; }
            }
            return { result: valOut(ret), value: valOut(extra), path: f.fsName };
        } finally { endWrite(); }
    }

    function fontsCheck(args) {
        var names = args.names instanceof Array ? args.names : [];
        var project = app.project;
        var comp = null, temp = null;
        try { comp = findComp(project, args.comp); } catch (e0) { comp = null; }
        if (!comp) { temp = project.items.addComp("__aee_font_check", 64, 64, 1, 1, 25); comp = temp; }
        var out = [];
        for (var i = 0; i < names.length; i++) {
            var name = String(names[i]);
            var layer = null;
            try {
                layer = comp.layers.addText("Abc");
                var doc = layer.property("ADBE Text Properties").property("ADBE Text Document");
                var td = doc.value;
                td.font = name;
                doc.setValue(td);
                out.push({ requested: name, ok: true, resolved: String(doc.value.font) });
            } catch (e) {
                out.push({ requested: name, ok: false, error: String(e).substr(0, 120) });
            } finally {
                try { if (layer) layer.remove(); } catch (e2) {}
            }
        }
        if (temp) { try { temp.remove(); } catch (e3) {} }
        return { fonts: out, note: "AE 的 font 名不能带空格：Arial Black→Arial-Black，Microsoft YaHei→MicrosoftYaHei。" };
    }

    function omTemplates(args) {
        var project = app.project;
        var comp = null, temp = null;
        try { comp = findComp(project, args.comp); } catch (e0) { comp = null; }
        if (!comp) { temp = project.items.addComp("__aee_om_check", 64, 64, 1, 1, 25); comp = temp; }
        var list = [];
        try {
            var rq = project.renderQueue;
            var item = rq.items.add(comp);
            var om = item.outputModule(1);
            for (var k = 0; k < om.templates.length; k++) list.push(om.templates[k]);
            item.remove();
        } finally {
            if (temp) { try { temp.remove(); } catch (e2) {} }
        }
        return { templates: list };
    }

    function renderComp(args) {
        var project = app.project;
        var comp = findComp(project, args.comp);
        var outPath = String(args.outFile || "");
        if (!outPath) throw makeErr("BAD_ARGS", "缺少 outFile", "传输出 mp4 绝对路径。");
        var outFile = new File(outPath);
        if (!outFile.parent.exists) outFile.parent.create();
        var rq = project.renderQueue;
        if (args.clearQueue !== false) { while (rq.numItems > 0) { rq.item(1).remove(); } }
        var item = rq.items.add(comp);
        var om = item.outputModule(1);
        var tpl = String(args.template || "H.264 - 匹配渲染设置 - 5 Mbps");
        var applied = false;
        try { om.applyTemplate(tpl); applied = true; } catch (e) { applied = false; }
        om.file = outFile;
        maybeBackup();
        beginWrite("renderComp");
        try {
            rq.render();
            return { outFile: outFile.fsName, status: String(item.status), template: applied ? tpl : "(default)", exists: outFile.exists };
        } finally { endWrite(); }
    }
    function menuIds(args) {
        var names = args.names instanceof Array ? args.names : [];
        var out = {};
        for (var i = 0; i < names.length; i++) {
            var name = String(names[i]);
            var id = 0;
            try { id = app.findMenuCommandId(name); } catch (e) { id = 0; }
            out[name] = id || null;
        }
        return { language: String(app.isoLanguage), ids: out };
    }

    function menuCommand(args) {
        var id = args.id ? Number(args.id) : 0;
        var name = args.name ? String(args.name) : null;
        if (!id && name) {
            try { id = app.findMenuCommandId(name); } catch (eFind) { id = 0; }
        }
        if (!id) {
            throw makeErr("PROP_NOT_FOUND", "找不到菜单命令：" + (name || "(未给名称)"), "中文 UI 下菜单名用中文（例如「保存」「撤消」）；可先调 aee_menu_ids 枚举。");
        }
        app.executeCommand(id);
        return { name: name, id: id, executed: true, note: "executeCommand 是异步投递，界面动作稍后生效" };
    }

    function undoCommand(args) {
        var id = args.undo_id || args.id || null;
        if (id) {
            var snap = new File(undoDir + "/" + id + ".aep");
            if (!snap.exists) {
                throw makeErr("UNKNOWN_UNDO_ID", "没有该 undo_id 的快照：" + id, "undo_id 只在 snapshot 保留期内有效（最近 60 次写入）。");
            }
            var opened = null;
            var metaTxt = readText(undoDir + "/" + id + ".txt");
            var logicalPath = null;
            if (metaTxt) {
                var metaLines = String(metaTxt).split("\n");
                if (metaLines.length > 1 && metaLines[1].length > 2) logicalPath = metaLines[1].replace(/\r$/, "");
            }
            try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); } catch (eClose) {}
            opened = app.open(snap);
            if (logicalPath && logicalPath !== snap.fsName) {
                // Rebind the project to its original file so later writes/undo
                // snapshots keep pointing at the user's project path.
                try { opened.save(new File(logicalPath)); } catch (eRebind) {
                    logLine("undo rebind failed: " + eRebind.toString());
                }
            }
            logicalProjectPath = logicalPath;
            return { restored: id, project: logicalPath || (opened && opened.file ? opened.file.fsName : snap.fsName) };
        }
        // No snapshot id: best-effort single step via the Edit > Undo menu command.
        var steps = Number(args.steps || 1);
        var menuId = 0;
        var names = ["撤消", "撤销", "Undo"];
        for (var n = 0; n < names.length && menuId === 0; n++) {
            try {
                var found = app.findMenuCommandId(names[n]);
                if (found && found > 0) menuId = found;
            } catch (eFind) {}
        }
        var done = 0;
        if (menuId > 0) {
            for (var i = 0; i < steps; i++) {
                try { app.executeCommand(menuId); done++; } catch (e) { break; }
            }
        }
        return { undone: done, requested: steps, commandId: menuId, method: "menuCommand" };
    }

    function backupCommand(args) {
        var project = requireProject();
        // Save next to the project file so the user finds it (fallback: bridge backup dir).
        var folder = project.file ? project.file.parent : ensureFolder(ROOT + "/backup");
        var stamp = (new Date()).getTime();
        var base = args.name || (project.file ? project.file.name.replace(/\.aep$/i, "") : "untitled");
        var target = new File(folder.fsName + "/" + base + "_bak_" + stamp + ".aep");
        if (project.file) project.file.copy(target);
        else project.save(target);
        return { backupPath: target.fsName };
    }

    // ---------------------------------------------------------------- dispatch
    function execute(tool, args) {
        args = args || {};
        if (tool === "aee_ping") {
            var project = app.project;
            return {
                aeVersion: String(app.version),
                language: String(app.isoLanguage),
                projectPath: project && project.file ? project.file.fsName : null,
                hasProject: !!project,
                bridgeVersion: VERSION,
                bridgeFolder: ROOT
            };
        }
        if (tool === "aee_project_summary") return projectSummary(args);
        if (tool === "aee_comp_dump") return compDump(args);
        if (tool === "aee_prop_get") return propGet(args);
        if (tool === "aee_effect_schema") return effectSchema(args);
        if (tool === "aee_effects_index") return effectsIndex(args);
        if (tool === "aee_selection") return selectionInfo();
        if (tool === "aee_comp_create") return compCreate(args);
        if (tool === "aee_layer_add") return layerAdd(args);
        if (tool === "aee_layer_set") return layerSet(args);
        if (tool === "aee_effect_add") return effectAdd(args);
        if (tool === "aee_prop_set") return propSet(args);
        if (tool === "aee_expression_set") return expressionSet(args);
        if (tool === "aee_expression_control_add") return expressionControlAdd(args);
        if (tool === "aee_keyframes_set") return keyframesSet(args);
        if (tool === "aee_ease_set") return easeSet(args);
        if (tool === "aee_render_frames") return renderFrames(args);
        if (tool === "aee_ease_preset") return easePreset(args);
        if (tool === "aee_extendscript_run") return extendScriptRun(args);
        if (tool === "aee_run_jsx") return runJsx(args);
        if (tool === "aee_fonts_check") return fontsCheck(args);
        if (tool === "aee_om_templates") return omTemplates(args);
        if (tool === "aee_render_comp") return renderComp(args);
        if (tool === "aee_undo") return undoCommand(args);
        if (tool === "aee_menu_ids") return menuIds(args);
        if (tool === "aee_menu_command") return menuCommand(args);
        if (tool === "aee_backup") return backupCommand(args);
        throw makeErr("UNKNOWN_TOOL", "桥不支持该命令：" + tool);
    }

    function writeStatus() {
        try {
            var project = app.project;
            var st = {
                version: VERSION,
                aeVersion: String(app.version),
                language: String(app.isoLanguage),
                project: project ? (project.file ? project.file.fsName : "(unsaved)") : null,
                timestamp: nowIso(),
                busy: busy
            };
            writeText(STATUS_FILE, jsonStr(st));
        } catch (e) {}
    }

    function poll() {
        if (busy) { beat(); return; }
        busy = true;
        try {
            var cmdFolder = ensureFolder(CMD_DIR);
            ensureFolder(RES_DIR);
            var files = cmdFolder.getFiles("*.json");
            if (files && files.length) {
                files.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });
                var f = files[0];
                var raw = readText(f.fsName);
                var cmd = null;
                try { cmd = jsonParse(raw); } catch (eParse) { cmd = null; }
                var id = cmd && cmd.id ? String(cmd.id) : f.name.replace(/\.json$/, "");
                var envelope = { ok: false, data: null, error: null, undo_id: null };
                if (!cmd) {
                    envelope.error = errObj("BAD_JSON", "命令文件不是合法 JSON");
                } else {
                    currentUndoId = null;
                    try {
                        var data = execute(String(cmd.tool), cmd.args || {});
                        envelope.ok = true;
                        envelope.data = data;
                        envelope.undo_id = currentUndoId;
                    } catch (eRun) {
                        envelope.error = errObj(eRun.aeeCode || "AE_ERROR", eRun.message || eRun.toString(), eRun.aeeHint || null);
                    }
                }
                writeText(RES_DIR + "/" + id + ".json", jsonStr(envelope));
                try { f.remove(); } catch (eRm) {}
            }
        } catch (ePoll) {
            logLine("poll error: " + ePoll.toString());
        } finally {
            busy = false;
        }
        beat();
    }

    // Heartbeat + status flush. Must never throw: an exception inside a
    // scheduled task silently kills the repeating task in AE.
    function beat() {
        try {
            var t = (new Date()).getTime();
            $.global.aeeLastBeat = t;
            if (t - lastStatusAt > 1500) {
                lastStatusAt = t;
                writeStatus();
                updatePanelInfo();
            }
        } catch (eBeat) {
            try { lastStatusAt = (new Date()).getTime(); } catch (e2) {}
        }
    }

    // (Re)arm the poll task. Used by boot, by the panel button and by the watchdog.
    function armTask(delayMs) {
        var d = (delayMs == null) ? 80 : delayMs;
        try { if ($.global.aeeBridgeTask != null) app.cancelTask($.global.aeeBridgeTask); } catch (eCancel) {}
        $.global.aeeBridgeTask = app.scheduleTask("aeeBridgePoll()", d, true);
        return $.global.aeeBridgeTask;
    }

    // Independent watchdog: if the poll task dies (modal dialog, undo-group
    // repair, crashed task) this keeps running and revives it.
    function watch() {
        try {
            var t = (new Date()).getTime();
            if (busy) return;
            if (t - lastStatusAt > 4000) {
                logLine("watchdog: poll stalled " + (t - lastStatusAt) + "ms -> re-arm");
                lastStatusAt = t;
                armTask(120);
                writeStatus();
            }
        } catch (eWatch) {
            logLine("watchdog error: " + eWatch.toString());
        }
    }

    function updatePanelInfo() {
        try {
            if (!$.global.aeePanelInfo) return;
            var t = (new Date()).getTime();
            $.global.aeePanelInfo.text = "心跳 " + (t - lastStatusAt) + "ms 前 · 命令目录 " + CMD_DIR;
        } catch (eInfo) {}
    }

    // ---------------------------------------------------------------- UI + boot
try {
    ensureFolder(ROOT);
    ensureFolder(CMD_DIR);
    ensureFolder(RES_DIR);
    // Startup runs the service headlessly: no floating window covering the screen.
    // Opening the .jsx manually from AE's Window/Scripts menu still shows the panel.
    if (!$.global.aeeSilentBoot) {
        // A reload must replace the previous panel, not stack another floating window.
        try {
            if ($.global.aeeBridgePanel && $.global.aeeBridgePanel.close) $.global.aeeBridgePanel.close();
            $.global.aeeBridgePanel = null;
        } catch (eCloseOld) {}
        var palette = (this instanceof Panel) ? this : new Window("palette", "AE EASY Bridge", undefined, { resizeable: true });
        palette.orientation = "column";
        palette.alignChildren = ["fill", "top"];
        var title = palette.add("statictext", undefined, "AE EASY Bridge " + VERSION);
        try { title.graphics.font = ScriptUI.newFont("dialog", "BOLD", 12); } catch (eFont) {}
        var info = palette.add("statictext", undefined, "AE " + app.version + " · " + app.isoLanguage, { multiline: true });
        info.preferredSize.width = 320;
        var hint = palette.add("statictext", undefined, "等待命令…\n" + ROOT, { multiline: true });
        hint.preferredSize.width = 320;
        var panelInfo = palette.add("statictext", undefined, "心跳 —");
        panelInfo.preferredSize.width = 320;
        $.global.aeePanelInfo = panelInfo;
        var btnRow = palette.add("group");
        btnRow.orientation = "row";
        btnRow.alignment = ["left", "top"];
        var btnArm = btnRow.add("button", undefined, "重启轮询");
        btnArm.preferredSize.width = 110;
        btnArm.onClick = function () {
            try {
                armTask(80);
                lastStatusAt = (new Date()).getTime();
                writeStatus();
                panelInfo.text = "已重启轮询 · 心跳恢复";
                logLine("manual re-arm from panel");
            } catch (eArm) { panelInfo.text = "重启失败：" + eArm.toString(); }
        };
        var btnSelf = btnRow.add("button", undefined, "重载桥");
        btnSelf.preferredSize.width = 100;
        btnSelf.onClick = function () {
            try {
                $.global.aeeSilentBoot = true;
                $.evalFile(new File($.global.AEE_BRIDGE_PATH || (new File($.fileName)).fsName));
                $.global.aeeSilentBoot = false;
            } catch (eReload) { panelInfo.text = "重载失败：" + eReload.toString(); }
        };
        if (palette instanceof Window) {
            palette.layout.layout(true);
            palette.center();
            palette.show();
        } else {
            palette.layout.layout(true);
            if (palette.children && palette.children.length) palette.minimumSize = [240, 120];
            palette.layout.resize();
            palette.onResizing = palette.onResize = function () { this.layout.resize(); };
        }
        $.global.aeeBridgePanel = palette;
    }
} catch (eUi) {
    logLine("UI error: " + eUi.toString() + " line " + eUi.line);
}

    $.global.aeeBridgePoll = poll;
    $.global.aeeBridgeWatch = watch;
    $.global.aeeBridgeArm = armTask;
    armTask(80);
    try {
        if ($.global.aeeWatchTask != null) app.cancelTask($.global.aeeWatchTask);
    } catch (eW0) {}
    try {
        $.global.aeeWatchTask = app.scheduleTask("aeeBridgeWatch()", 1000, true);
    } catch (eW1) {
        logLine("watchdog sched error: " + eW1.toString());
    }
    writeStatus();
    $.global.aeeBridgeStarted = true;
    logLine("bridge started " + VERSION);
})();


