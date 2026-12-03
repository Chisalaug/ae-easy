// aee-boot.jsx — 桥面板应急重启脚本（无 UI，不弹面板也会轮询）
// 用法：AE 菜单 文件 → 脚本 → 运行脚本文件，选本文件。
// 作用：设置静默启动标记后重新加载 bridge，恢复被模态对话框掐死的轮询。
(function () {
    $.global.aeeSilentBoot = true;
    var bridge = new File($.global.AEE_BRIDGE_PATH || "D:/dsh项目/AE EASY/bridge/aee-bridge.jsx");
    if (!bridge.exists) {
        alert("找不到 bridge/aee-bridge.jsx：" + bridge.fsName);
        return "ERR missing bridge";
    }
    $.evalFile(bridge);
    return "OK " + bridge.fsName;
})();
