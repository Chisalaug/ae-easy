# =============================================================================
# AE EASY Guard —— 桥的外部监护进程（不依赖 AE 内部 ExtendScript 能否跑起来）
#
# 背景：AE 的原生模态对话框（崩溃修复、重复增效工具、保存确认、渲染写盘失败）
# 会把 After Effects 的主线程整个冻住，ExtendScript 的 scheduleTask 全部停摆，
# 桥自己的 watchdog 也就跟着失联。唯一能救场的，只能是 AE 进程外面的东西。
#
# 用法：
#   powershell -File tools\ae-guard.ps1                 # 打印一次体检结果
#   powershell -File tools\ae-guard.ps1 -Mode list      # 列出 AE 当前所有对话框及正文
#   powershell -File tools\ae-guard.ps1 -Mode revive    # 立即清弹窗 + 重新注入桥
#   powershell -File tools\ae-guard.ps1 -Mode watch     # 常驻守护（登录自启）
#   powershell -File tools\ae-guard.ps1 -Mode focus     # 把 AE 抢回前台（顺带压住抢焦点的流氓窗）
# =============================================================================
param(
    [ValidateSet('status', 'list', 'revive', 'watch', 'focus')]
    [string]$Mode = 'status',
    [int]$IntervalSec = 3,
    [int]$StaleMs = 8000,
    [int]$MaxRevivePer10Min = 4,
    [string[]]$SquashWindows = @(),
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$script:Root = Split-Path -Parent $PSScriptRoot
$script:BridgeRoot = Join-Path $env:TEMP 'ae-easy'
$script:StatusFile = Join-Path $script:BridgeRoot 'status.json'
$script:LogDir = Join-Path $script:Root 'logs'
$script:LogFile = Join-Path $script:LogDir 'guard.log'
$script:RevisionLog = @{}

function Write-GuardLog([string]$Message) {
    if (-not (Test-Path $script:LogDir)) { New-Item -ItemType Directory -Path $script:LogDir -Force | Out-Null }
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8
    if (-not $Quiet) { Write-Host $line }
}

function Get-AeProcess {
    Get-Process -Name AfterFX -ErrorAction SilentlyContinue
}

function Get-BridgeStatus {
    if (-not (Test-Path $script:StatusFile)) {
        return [pscustomobject]@{ exists = $false; ageMs = $null; project = $null; version = $null }
    }
    try {
        $raw = Get-Content -LiteralPath $script:StatusFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $stamp = [datetime]::Parse($raw.timestamp)
        $age = [int]((Get-Date) - $stamp).TotalMilliseconds
        return [pscustomobject]@{
            exists  = $true
            ageMs   = $age
            project = $raw.project
            version = $raw.version
            busy    = $raw.busy
        }
    } catch {
        return [pscustomobject]@{ exists = $true; ageMs = $null; project = $null; version = $null }
    }
}

# ---------------------------------------------------------------- 模态对话框
function Get-AeDialog {
    if (-not ('System.Windows.Automation.AutomationElement' -as [type])) {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
    }
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $dialogs = @()
    foreach ($proc in Get-AeProcess) {
        $cond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
        $wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
        foreach ($w in $wins) {
            try {
                $type = $w.Current.ControlType.ProgrammaticName
                if ($type -ne 'ControlType.Window') { continue }
                $h = $w.Current.NativeWindowHandle
                if ($h -ne 0 -and $h -eq [int]$proc.MainWindowHandle) { continue }   # 主窗口不是对话框
                $name = $w.Current.Name
                if ($name -like '*Adobe After Effects*') { continue }
                $texts = @()
                $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants,
                    [System.Windows.Automation.Condition]::TrueCondition)
                foreach ($node in $all) {
                    $t = $node.Current.Name
                    if (-not [string]::IsNullOrWhiteSpace($t)) { $texts += $t.Trim() }
                }
                $dialogs += [pscustomobject]@{
                    pid     = $proc.Id
                    title   = $name
                    hwnd    = $w.Current.NativeWindowHandle
                    body    = ($texts -join ' | ')
                    element = $w
                }
            } catch { }
        }
    }
    return $dialogs
}

function Invoke-DialogDefaultButton([object]$Dialog) {
    # 优先用 UIA 的 InvokePattern：不需要前台、不需要鼠标，CEF/Win32 按钮通吃
    $patterns = @('确定', '继续', 'OK', '关闭', 'Close', '是', 'Yes', '好')
    $btns = $Dialog.element.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button)))
    if ($btns.Count -eq 0) { return $false }
    $target = $null
    foreach ($p in $patterns) {
        foreach ($b in $btns) {
            if ($b.Current.Name -eq $p) { $target = $b; break }
        }
        if ($target) { break }
    }
    if (-not $target) { $target = $btns[$btns.Count - 1] }   # 通常「确定」在最右
    try {
        $invoke = $target.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
        $invoke.Invoke()
        return $true
    } catch { return $false }
}

function Clear-AeDialog {
    $dialogs = Get-AeDialog
    if ($dialogs.Count -eq 0) { return 0 }
    if (-not ('W.Native' -as [type])) {
        Add-Type -Namespace W -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
'@
    }
    $closed = 0
    foreach ($d in $dialogs) {
        $preview = $d.body
        if ($preview.Length -gt 120) { $preview = $preview.Substring(0, 120) }
        Write-GuardLog ("发现模态框：{0}（pid {1}，hwnd {2}）→ {3}" -f $d.title, $d.pid, $d.hwnd, $preview)
        $ok = $false
        # 1) 原生控件：UIA InvokePattern，不需要焦点和鼠标
        if (Invoke-DialogDefaultButton $d) { Start-Sleep -Milliseconds 400; $ok = $true }
        # 2) CEF 自绘对话框（正文全是 OS_ViewContainer）：直接往里发回车
        $h = [IntPtr]$d.hwnd
        if (-not $ok -and $h -ne [IntPtr]::Zero) {
            [W.Native]::PostMessage($h, 0x0100, [IntPtr]0x0D, [IntPtr]0x00010001) | Out-Null   # WM_KEYDOWN
            Start-Sleep -Milliseconds 60
            [W.Native]::PostMessage($h, 0x0101, [IntPtr]0x0D, [IntPtr]0xC0010001) | Out-Null   # WM_KEYUP
            Start-Sleep -Milliseconds 700
            if (-not [W.Native]::IsWindow($h)) { $ok = $true }
        }
        # 3) 还活着就 WM_CLOSE（等价于点右上角叉，比回车更狠）
        if (-not $ok -and $h -ne [IntPtr]::Zero) {
            [W.Native]::PostMessage($h, 0x0010, [IntPtr]0, [IntPtr]0) | Out-Null
            Start-Sleep -Milliseconds 600
            if (-not [W.Native]::IsWindow($h)) { $ok = $true }
        }
        if ($ok) { $closed++; Write-GuardLog ("已关闭：{0}" -f $d.title) }
        else { Write-GuardLog ("关不掉：{0}（请人工点一下，或在 AE 里关掉对应警告）" -f $d.title) }
    }
    return $closed
}

# ---------------------------------------------------------------- 焦点
function Restore-AeFocus([string[]]$Squash) {
    $ae = Get-AeProcess | Sort-Object StartTime | Select-Object -First 1
    if (-not $ae) { return $false }
    $hwnd = $ae.MainWindowHandle
    if ($hwnd -eq [IntPtr]::Zero) { return $false }

    $hidden = @()
    if ($Squash -and $Squash.Count -gt 0) {
        foreach ($p in (Get-Process -ErrorAction SilentlyContinue | Where-Object { $Squash -contains $_.ProcessName })) {
            foreach ($w in $p.MainWindowHandle) { if ($w -ne [IntPtr]::Zero) { [W.Native]::ShowWindow($w, 0) | Out-Null; $hidden += $w } }
        }
        Write-GuardLog ("临时隐藏抢焦点窗口：{0} 个" -f $hidden.Count)
    }

    Add-Type -Namespace W -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
'@
    $fg = [W.Native]::GetForegroundWindow()
    $fgThread = [W.Native]::GetWindowThreadProcessId($fg, [IntPtr]::Zero)
    $myThread = [W.Native]::GetCurrentThreadId()
    [W.Native]::AttachThreadInput($myThread, $fgThread, $true) | Out-Null
    [W.Native]::BringWindowToTop($hwnd) | Out-Null
    [W.Native]::SetForegroundWindow($hwnd) | Out-Null
    [W.Native]::AttachThreadInput($myThread, $fgThread, $false) | Out-Null
    Start-Sleep -Milliseconds 250
    $now = [W.Native]::GetForegroundWindow()
    Write-GuardLog ("前台窗口 → {0}" -f $(if ($now -eq $hwnd) { 'AE（成功）' } else { "0x$($now.ToString('X'))（被其他程序抢走）" }))
    return ($now -eq $hwnd)
}

# ---------------------------------------------------------------- 复活桥
function Revive-Bridge {
    $boot = Join-Path $script:Root 'work\boot\aee-boot.jsx'
    if (-not (Test-Path -LiteralPath $boot)) {
        Write-GuardLog "缺少 work\boot\aee-boot.jsx，无法复活"
        return $false
    }
    $ae = Get-AeProcess | Select-Object -First 1
    if (-not $ae) { Write-GuardLog 'AE 未运行，跳过复活'; return $false }

    $now = Get-Date
    $stamp = $script:RevisionLog['last']
    if ($stamp -and ($now - $stamp).TotalMinutes -lt 1) { return $false }
    $script:RevisionLog['last'] = $now

    # AE 还在加载（主窗口没标题、或者正在数插件）时硬灌脚本只会再开一个空实例
    $waitUntil = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $waitUntil) {
        $p = Get-AeProcess | Select-Object -First 1
        if ($p -and $p.MainWindowTitle -and $p.Responding) { break }
        Clear-AeDialog | Out-Null
        Start-Sleep -Seconds 3
    }
    $p = Get-AeProcess | Select-Object -First 1
    if (-not ($p -and $p.MainWindowTitle)) {
        Write-GuardLog 'AE 一直没进入就绪状态（主窗口无标题），先不注入，等下一轮'
        return $false
    }

    $before = @(Get-AeProcess | ForEach-Object { $_.Id })
    Write-GuardLog '向运行中的 AE 注入 aee-boot.jsx …'
    try {
        $proc = Start-Process -FilePath $p.Path -ArgumentList @('-r', $boot) -PassThru -WindowStyle Hidden
        $proc.WaitForExit(25000) | Out-Null
    } catch {
        Write-GuardLog ("注入失败：{0}" -f $_.Exception.Message)
        return $false
    }
    Start-Sleep -Seconds 4

    # -r 没被已有实例接管时会多开一个空 AE —— 立刻收掉，避免越救越乱
    foreach ($extra in (Get-AeProcess | Where-Object { $before -notcontains $_.Id })) {
        Write-GuardLog ("回收游离实例 PID {0}" -f $extra.Id)
        try { Stop-Process -Id $extra.Id -Force -ErrorAction Stop } catch { }
    }

    $st = Get-BridgeStatus
    if ($st.exists -and $st.ageMs -ne $null -and $st.ageMs -lt 6000) {
        Write-GuardLog '桥已恢复心跳'
        return $true
    }
    Write-GuardLog ("注入后心跳仍异常（age={0}ms），等下一轮" -f $st.ageMs)
    return $false
}

# ---------------------------------------------------------------- 模式
switch ($Mode) {
    'list' {
        $dialogs = Get-AeDialog
        if ($dialogs.Count -eq 0) { Write-Host '当前没有 AE 模态对话框' }
        else { $dialogs | Select-Object pid, title, hwnd, body | Format-List }
    }
    'focus' {
        Restore-AeFocus -Squash $SquashWindows | Out-Null
    }
    'revive' {
        Clear-AeDialog | Out-Null
        Start-Sleep -Milliseconds 500
        Revive-Bridge | Out-Null
        $st = Get-BridgeStatus
        Write-Host ("桥心跳：age={0}ms  project={1}" -f $st.ageMs, $st.project)
    }
    'status' {
        $ae = Get-AeProcess
        $st = Get-BridgeStatus
        Write-Host ("AE 进程：{0}" -f $(if ($ae) { ($ae | ForEach-Object { "PID $($_.Id)" }) -join ', ' } else { '未运行' }))
        Write-Host ("桥心跳：{0}" -f $(if (-not $st.exists) { '未初始化（桥从未启动）' } elseif ($st.ageMs -lt $StaleMs) { "正常（$($st.ageMs)ms 前）" } else { "异常（$($st.ageMs)ms 前，疑似被模态框冻住）" }))
        if ($st.project) { Write-Host ("工程：{0}" -f $st.project) }
        $dialogs = Get-AeDialog
        Write-Host ("模态框：{0}" -f $(if ($dialogs.Count) { ($dialogs | ForEach-Object { $_.title }) -join ' / ' } else { '无' }))
    }
    'watch' {
        Write-GuardLog ("守护启动：interval=${IntervalSec}s stale=${StaleMs}ms root=$($script:Root)")
        $reviveCount = 0
        $windowStart = Get-Date
        while ($true) {
            try {
                $ae = Get-AeProcess
                if ($ae) {
                    $st = Get-BridgeStatus
                    $bad = (-not $st.exists) -or ($st.ageMs -eq $null) -or ($st.ageMs -gt $StaleMs)
                    if ($bad) {
                        if (((Get-Date) - $windowStart).TotalMinutes -ge 10) { $reviveCount = 0; $windowStart = Get-Date }
                        $cleared = Clear-AeDialog
                        if ($cleared -eq 0 -and $reviveCount -lt $MaxRevivePer10Min) {
                            $reviveCount++
                            Write-GuardLog ("桥已停摆（age={0}ms，10 分钟内第 {1} 次复活）" -f $st.ageMs, $reviveCount)
                            Revive-Bridge | Out-Null
                        }
                    }
                }
            } catch {
                Write-GuardLog ("守护异常：{0}" -f $_.Exception.Message)
            }
            Start-Sleep -Seconds $IntervalSec
        }
    }
}
