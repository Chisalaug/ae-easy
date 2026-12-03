<#!
.SYNOPSIS
  AE EASY 一键安装器（Windows / 免管理员 / 可卸载）

.DESCRIPTION
  干三件事：
    1. 探测本机 After Effects 版本与安装路径
    2. 把桥脚本塞进「用户级」Scripts 目录（ScriptUI Panels + Startup 自启）
    3. 装依赖（有网走 npm install，无网跳过并提示用内置 build）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install.ps1
  powershell -ExecutionPolicy Bypass -File install.ps1 -SkipDeps -InstallGuard
  powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
#>

[CmdletBinding()]
param(
    [switch]$Uninstall,
    [switch]$SkipDeps,
    [switch]$InstallGuard,
    [switch]$Force,
    [string]$AeVersion = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Definition

function Say([string]$Text, [string]$Color = 'Cyan') { Write-Host $Text -ForegroundColor $Color }
function Warn([string]$Text) { Write-Host $Text -ForegroundColor Yellow }

function Get-AeRoots {
    $roots = @()
    foreach ($base in @("$env:ProgramFiles\Adobe", "${env:ProgramFiles(x86)}\Adobe")) {
        if (-not (Test-Path -LiteralPath $base)) { continue }
        Get-ChildItem -LiteralPath $base -Directory -Filter 'Adobe After Effects *' -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object {
                $exe = Join-Path $_.FullName 'Support Files\AfterFX.exe'
                if (Test-Path -LiteralPath $exe) {
                    $roots += [pscustomobject]@{
                        Dir     = $_.FullName
                        Version = ($_.Name -replace '^Adobe After Effects ', '')
                        Exe     = $exe
                    }
                }
            }
    }
    return $roots
}

function Get-UserScriptDirs([string]$Version) {
    $base = Join-Path $env:APPDATA "Adobe\After Effects\$Version\Scripts"
    return [pscustomobject]@{
        Panels  = Join-Path $base 'ScriptUI Panels'
        Startup = Join-Path $base 'Startup'
    }
}

# ---------------------------------------------------------------- 卸载
if ($Uninstall) {
    Say '== 卸载 AE EASY 用户级脚本 ==' 'Magenta'
    $roots = Get-AeRoots
    foreach ($r in $roots) {
        $dirs = Get-UserScriptDirs $r.Version
        foreach ($f in @(
            (Join-Path $dirs.Panels 'aee-bridge.jsx'),
            (Join-Path $dirs.Startup 'aee_bootstrap.jsx')
        )) {
            if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force; Say "已删除 $f" 'DarkGray' }
        }
    }
    Say '完成。AE 里残留的旧面板下次启动不会自动加载；如需彻底清理请手动删掉停靠面板。' 'Green'
    return
}

# ---------------------------------------------------------------- 安装
Say ''
Say '  ╔══════════════════════════════════════════╗' 'Cyan'
Say '  ║   AE EASY  ·  After Effects ↔ Agent 桥   ║' 'Cyan'
Say '  ╚══════════════════════════════════════════╝' 'Cyan'
Say ''

if (-not (Test-Path -LiteralPath (Join-Path $Root 'bridge\aee-bridge.jsx'))) {
    throw "安装包不完整：找不到 bridge\aee-bridge.jsx。请确认解压后保留了全部目录。"
}

# 1. 探测 AE
Say '[1/4] 探测 After Effects …'
$aeRoots = Get-AeRoots
if ($aeRoots.Count -eq 0) {
    Warn '没找到 After Effects。仍会装好 CLI 与桥脚本目录，等你装好 AE 后重跑本脚本。'
} else {
    foreach ($r in $aeRoots) { Say ("      · AE {0}  →  {1}" -f $r.Version, $r.Dir) 'DarkGray' }
}
if ($AeVersion) {
    $aeRoots = $aeRoots | Where-Object { $_.Version -eq $AeVersion }
    if ($aeRoots.Count -eq 0) { throw "指定版本 $AeVersion 未安装。" }
}

# 2. 投放桥脚本（用户级，不需要管理员）
Say '[2/4] 投放桥脚本到用户级 Scripts 目录 …'
$targets = if ($aeRoots.Count -gt 0) { $aeRoots } else { [pscustomobject]@{ Version = '25.3.2' } }
foreach ($t in $targets) {
    $dirs = Get-UserScriptDirs $t.Version
    foreach ($d in @($dirs.Panels, $dirs.Startup)) {
        if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
    }
    Copy-Item -LiteralPath (Join-Path $Root 'bridge\aee-bridge.jsx') -Destination (Join-Path $dirs.Panels 'aee-bridge.jsx') -Force
    # 自启脚本：只 arm 一个「发现心跳变旧就 evalFile 桥」的轮询器
    $boot = Join-Path $Root 'bridge\aee-bootstrap.jsx'
    if (Test-Path -LiteralPath $boot) {
        Copy-Item -LiteralPath $boot -Destination (Join-Path $dirs.Startup 'aee_bootstrap.jsx') -Force
    } else {
        Warn "缺少 bridge\aee-bootstrap.jsx，跳过开机自启（可手动在 AE 里打开「AE EASY Bridge」面板）"
    }
    Say ("      · {0}  →  {1}" -f $t.Version, $dirs.Panels) 'DarkGray'
}

# 3. 依赖
Say '[3/4] 安装 Node 依赖 …'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Warn '  Node.js 未安装（需要 18+）。CLI 与 MCP 都无法运行 → https://nodejs.org/'
} else {
    Say ("      node {0}  ({1})" -f (& node -v), $node.Source) 'DarkGray'
    if ($SkipDeps) {
        Say '      -SkipDeps：跳过 npm install' 'DarkGray'
    } elseif (Test-Path -LiteralPath (Join-Path $Root 'node_modules\@modelcontextprotocol\sdk')) {
        Say '      依赖已就绪，跳过' 'DarkGray'
    } else {
        Push-Location $Root
        try {
            & npm install --omit=dev --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { Warn '      npm install 失败（离线？）→ 用 build\ 里已编译好的产物也能跑 CLI' }
        } finally { Pop-Location }
    }
}

# 4. 收尾
Say '[4/4] 自检 …'
$checks = @()
$checks += ,@('bridge\aee-bridge.jsx', (Test-Path -LiteralPath (Join-Path $Root 'bridge\aee-bridge.jsx')))
$checks += ,@('build\gateway\main.js', (Test-Path -LiteralPath (Join-Path $Root 'build\gateway\main.js')))
foreach ($c in $checks) {
    if ($c[1]) { Say ("      ✓ {0}" -f $c[0]) 'Green' } else { Warn ("      ✗ {0} 缺失" -f $c[0]) }
}

if ($InstallGuard) {
    $taskName = 'AE EASY Guard'
    $guard = Join-Path $Root 'tools\ae-guard.ps1'
    if (Test-Path -LiteralPath $guard) {
        $cmd = "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$guard`" -Mode watch"
        schtasks /Create /TN $taskName /TR $cmd /SC ONLOGON /RL LIMITED /F | Out-Null
        if ($LASTEXITCODE -eq 0) { Say "      ✓ 已注册登录自启守护任务：$taskName" 'Green' }
        else { Warn '      注册计划任务失败（可能被策略拦），可手动跑 bin\aee-guard.cmd -Mode watch' }
    }
}

Say ''
Say '  装好了。接下来：' 'Green'
Say '    1. 重启 After Effects（别用「恢复上次会话」，直接开）'
Say '    2. 菜单 窗口 → AE EASY Bridge（浮窗/停靠都行）'
Say '    3. 看到心跳跳动后，在终端跑：aee status'
Say ''
if ($aeRoots.Count -gt 0) { Say ("    首次启动若弹「重复增效工具」，跑一次 bin\aee-guard.cmd -Mode revive 即可。" ) 'DarkGray' }
Say ''
