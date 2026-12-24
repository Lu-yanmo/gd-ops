<#
  tools/gdops/build.ps1 — GD-OPS 指挥台（Tauri 桌面壳）一键构建

  用法：
    pwsh -File tools\gdops\build.ps1               # 全量：panel-cs.exe（缺才编）→ npm run build → cargo build --release
    pwsh -File tools\gdops\build.ps1 -ForcePanel   # 强制重编 panel-cs.exe（改了 .cs 必须）
    pwsh -File tools\gdops\build.ps1 -SkipPanel    # 跳过 panel-cs（已编好时）
    pwsh -File tools\gdops\build.ps1 -Debuggable   # 出 debug 版（开发用；窗口有 devtools）
  产物：
    tools\panel-cs\panel-cs.exe                     ← 内核 CLI（gdops 每次读 summary 都调它）
    tools\gdops\dist\index.html + assets             ← 前端（Vite 构建）
    tools\gdops\src-tauri\target\release\gdops.exe   ← 桌面壳（内嵌 dist；custom-protocol 特征必须带）

  依赖（只第一次需要）：PowerShell 7、Node.js/npm（含依赖 npm install）、Rust 工具链（cargo）、
  系统自带的 csc.exe（panel-cs 用）、Windows WebView2 运行时。
  注意：cargo build 必须带 --features custom-protocol —— 否则 tauri 认为还在 dev 态，去连 http://localhost:5173。
#>
[CmdletBinding()]
param(
    [switch]$ForcePanel,
    [switch]$SkipPanel,
    [switch]$Debuggable
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = (Resolve-Path (Join-Path $here '..\..')).Path
$panelExe = Join-Path $root 'tools\panel-cs\panel-cs.exe'
$panelBuild = Join-Path $root 'tools\panel-cs\build.ps1'
$tauriDir = Join-Path $root 'tools\gdops\src-tauri'
$gdopsExe = Join-Path $tauriDir 'target\release\gdops.exe'

function Fail([string]$msg) { Write-Host ('[build] 失败：' + $msg) -ForegroundColor Red; exit 1 }

# 1) 内核 CLI：panel-cs.exe（缺才编；-ForcePanel 强制）
if (-not $SkipPanel) {
    if ($ForcePanel -or -not (Test-Path -LiteralPath $panelExe)) {
        Write-Host '[1/3] 编译 panel-cs.exe …' -ForegroundColor Cyan
        & pwsh -NoProfile -File $panelBuild
        if ($LASTEXITCODE -ne 0) { Fail ('panel-cs build.ps1 退出码 ' + $LASTEXITCODE) }
    } else {
        Write-Host '[1/3] panel-cs.exe 已在位（要重编用 -ForcePanel）' -ForegroundColor DarkGray
    }
}
if (-not (Test-Path -LiteralPath $panelExe)) { Fail '缺少 tools\panel-cs\panel-cs.exe（先跑 tools\panel-cs\build.ps1）' }

# 2) 前端：tsc --noEmit && vite build
Write-Host '[2/3] 前端构建 npm run build …' -ForegroundColor Cyan
Push-Location (Join-Path $root 'tools\gdops')
try {
    & npm run build
    if ($LASTEXITCODE -ne 0) { Fail ('npm run build 退出码 ' + $LASTEXITCODE + '（检查 Node.js/npm 与 npm install）') }
} finally { Pop-Location }

# 3) Rust 壳：release + custom-protocol（把 dist 内嵌进 exe）
Write-Host '[3/3] 编译 gdops.exe（cargo build --release --features custom-protocol）…' -ForegroundColor Cyan
Push-Location $tauriDir
try {
    if ($Debuggable) { & cargo build --features custom-protocol }
    else { & cargo build --release --features custom-protocol }
    if ($LASTEXITCODE -ne 0) { Fail ('cargo build 退出码 ' + $LASTEXITCODE) }
} finally { Pop-Location }

if (-not (Test-Path -LiteralPath $gdopsExe)) { Fail ('没有产出 ' + $gdopsExe) }
$f = Get-Item -LiteralPath $gdopsExe
Write-Host ('完成：' + $f.FullName + '（' + [math]::Round($f.Length / 1MB, 1) + ' MB，' + $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') + '）') -ForegroundColor Green
Write-Host '启动：设 GDOPS_ROOT=<仓库根> 再运行 gdops.exe（或把它放进仓库里直接双击）' -ForegroundColor DarkGray
