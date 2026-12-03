param(
  [switch]$Enable,
  [switch]$Disable
)
# Toggle AE EASY auto-start. Only renames aee_bootstrap.jsx <-> .off; deletes nothing.
$ErrorActionPreference = "Stop"
$aeRoot = Join-Path $env:APPDATA "Adobe\After Effects"
if (-not ($Enable -or $Disable)) { throw "Use -Enable or -Disable" }
$changed = @()
foreach ($v in @("25.0", "25.3", "25.3.2")) {
  $dir = Join-Path $aeRoot "$v\Scripts\Startup"
  if (-not (Test-Path $dir)) { continue }
  $on = Join-Path $dir "aee_bootstrap.jsx"
  $off = Join-Path $dir "aee_bootstrap.jsx.off"
  if ($Disable -and (Test-Path $on)) {
    Move-Item -LiteralPath $on -Destination $off -Force
    $changed += $on
  }
  if ($Enable -and (Test-Path $off)) {
    Move-Item -LiteralPath $off -Destination $on -Force
    $changed += $on
  }
}
if ($changed.Count -eq 0) {
  Write-Host "Nothing to change (already in target state)."
} else {
  $verb = if ($Disable) { "DISABLED" } else { "ENABLED" }
  Write-Host "Auto-start $verb :"
  $changed | ForEach-Object { Write-Host "  $_" }
  Write-Host "Restart After Effects to apply."
}
