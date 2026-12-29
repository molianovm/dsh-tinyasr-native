# Запускает все тесты нативного адаптера (plumbing + golden).
# Предварительные условия — см. test\native\README.md (сборка + распакованные модели).
$ErrorActionPreference = 'Stop'
$tests = Get-ChildItem "$PSScriptRoot\test-*.ps1" | Sort-Object Name
$failed = @()
foreach ($t in $tests) {
    Write-Host "`n=== $($t.Name) ==="
    powershell -NoProfile -ExecutionPolicy Bypass -File $t.FullName
    if ($LASTEXITCODE -ne 0) { $failed += $t.Name }
}
Write-Host ''
if ($failed.Count -gt 0) {
    Write-Host "ПРОВАЛЕНО: $($failed -join ', ')"
    exit 1
}
Write-Host 'ВСЕ ТЕСТЫ ЗЕЛЁНЫЕ'