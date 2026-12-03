# =============================================================================
# AE EASY 安全渲染 —— 绕开 aerender 最常见的两个事故点
#
# 事故 1：目标 mp4 被播放器/预览器占用，aerender 写完临时的 .m4v/.aac 之后
#         合流失败，只丢一句 「无法删除临时文件 (-1610153460)」，成片等于白渲。
# 事故 2：崩溃或强杀留下的 0 字节 .m4v/.aac 残骸，会让下一次渲染直接跳过。
#
# 对策：永远渲到一个全新的随机文件名 → 成功后原子替换目标 → 失败也保留成品
#       并把真实路径告诉你；渲染前后主动清理同前缀残骸。
#
# 用法：
#   powershell -File tools\ae-render.ps1 -Project D:\AE\x.aep -Comp "合成 1" -Output D:\AE\out.mp4
#   可选 -Template "H.264 - 匹配渲染设置 - 5 Mbps"  -TimeoutMin 60  -FrameStart 0 -FrameEnd 100
# =============================================================================
param(
    [Parameter(Mandatory = $true)][string]$Project,
    [Parameter(Mandatory = $true)][string]$Comp,
    [Parameter(Mandatory = $true)][string]$Output,
    [string]$Template = '',
    [int]$TimeoutMin = 60,
    [int]$FrameStart = -1,
    [int]$FrameEnd = -1
)

$ErrorActionPreference = 'Stop'

function Find-Aerender {
    $candidates = @(
        'C:\Program Files\Adobe\Adobe After Effects 2025\Support Files\aerender.exe',
        'C:\Program Files\Adobe\Adobe After Effects 2024\Support Files\aerender.exe',
        'C:\Program Files\Adobe\Adobe After Effects 2023\Support Files\aerender.exe'
    )
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
    $found = Get-ChildItem 'C:\Program Files\Adobe' -Directory -Filter 'Adobe After Effects *' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { Join-Path $_.FullName 'Support Files\aerender.exe' } |
        Where-Object { Test-Path -LiteralPath $_ }
    return ($found | Select-Object -First 1)
}

function Clear-Stale([string]$Target) {
    $dir = Split-Path -Parent $Target
    $leaf = [System.IO.Path]::GetFileNameWithoutExtension($Target)
    $removed = 0
    Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "$leaf`.*.m4v" -or $_.Name -like "$leaf`.*.aac" } |
        ForEach-Object {
            if ($_.Length -eq 0) { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue; $removed++ }
        }
    return $removed
}

$aerender = Find-Aerender
if (-not $aerender) { throw '找不到 aerender.exe：请先安装 After Effects，或用 -Aerender 指定路径' }
if (-not (Test-Path -LiteralPath $Project)) { throw "工程不存在：$Project" }

$dir = Split-Path -Parent ([System.IO.Path]::GetFullPath($Output))
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
Clear-Stale $Output | ForEach-Object { Write-Host "清理残骸 $_ 个" }

$leaf = [System.IO.Path]::GetFileNameWithoutExtension($Output)
$tmp = Join-Path $dir ("{0}.aee_{1:yyyyMMdd_HHmmss}.mp4" -f $leaf, (Get-Date))

$args = @('-project', $Project, '-comp', $Comp, '-output', $tmp)
if ($Template) { $args += @('-OMtemplate', $Template) }
if ($FrameStart -ge 0) { $args += @('-s', "$FrameStart") }
if ($FrameEnd -ge 0) { $args += @('-e', "$FrameEnd") }

Write-Host "aerender → $tmp"
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$log = Join-Path $dir ("{0}.aee_render.log" -f $leaf)
$proc = Start-Process -FilePath $aerender -ArgumentList $args -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err" -WindowStyle Hidden
if ($proc.WaitForExit($TimeoutMin * 60 * 1000)) {
    $code = $proc.ExitCode
} else {
    try { Stop-Process -Id $proc.Id -Force } catch { }
    throw "渲染超时（> $TimeoutMin 分钟），已终止"
}
$sw.Stop()

if (-not (Test-Path -LiteralPath $tmp) -or (Get-Item -LiteralPath $tmp).Length -lt 1024) {
    Write-Host "渲染失败，日志：$log"
    Get-Content -LiteralPath $log -Tail 25 -ErrorAction SilentlyContinue
    throw "aerender 未产出有效文件（exit=$code）"
}

# 原子替换：目标被占用时退化为「副本」，绝不丢成品
$placed = $Output
$ok = $false
for ($i = 0; $i -lt 3; $i++) {
    try {
        Move-Item -LiteralPath $tmp -Destination $Output -Force -ErrorAction Stop
        $ok = $true
        break
    } catch {
        Start-Sleep -Seconds 1
    }
}
if (-not $ok) {
    $placed = Join-Path $dir ("{0}.{1:yyyyMMdd_HHmmss}.mp4" -f $leaf, (Get-Date))
    Copy-Item -LiteralPath $tmp -Destination $placed -Force
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}

$size = [math]::Round((Get-Item -LiteralPath $placed).Length / 1MB, 1)
Write-Host ("完成：{0}（{1} MB，{2:N1} 秒）" -f $placed, $size, $sw.Elapsed.TotalSeconds)
if (-not $ok) { Write-Host "注意：$Output 被其他程序占用，本次成品改存为上面的新路径" }
