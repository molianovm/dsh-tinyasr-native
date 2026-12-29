# T5 (P1 фикс-ревью): автоопределение с кандидатами вне загруженной модели.
# Протокол: serve с --lang auto --lid tinylid --candidates <список кодов>;
# если tinylid определил язык, НЕ входящий в языки загруженной модели,
# адаптер отвечает {"status": "outside-model", "language": "<код>"} вместо текста —
# провайдер догружает семейство и повторяет диктовку (логика на стороне плагина).
# Гейт: требует модели (test\models) и фикстуру; без них тест ПРОПУСКАЕТСЯ (exit 0).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
$exe = Join-Path $repoRoot 'native\target\release\tinyasr-adapter.exe'
$modelsDir = Join-Path $repoRoot 'test\models'
$model = Join-Path $modelsDir 'en-ru-uk.tzf'
$vad = Join-Path $modelsDir 'silero_vad.onnx'
$lid = Join-Path $modelsDir 'tinylid.bin'
$fixture = Join-Path $repoRoot 'test\fixtures\converted\10221250944584729444.wav'

if (-not (Test-Path $exe) -or -not (Test-Path $model) -or -not (Test-Path $vad) -or -not (Test-Path $lid) -or -not (Test-Path $fixture)) {
    Write-Host 'T5 SKIP: нет собранного адаптера/моделей/фикстуры (см. test\native\README.md)'
    exit 0
}

. "$PSScriptRoot\lib\Invoke-Serve.ps1"

$failures = @()
function Check {
    param([string]$Name, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "  PASS: $Name" } else { $script:failures += "$Name $Detail"; Write-Host "  FAIL: $Name $Detail" }
}

Write-Host 'T5: auto-детект с кандидатами (outside-model)'

# 1. Кандидаты БЕЗ ru/en/uk: русская фикстура должна дать outside-model.
$serveArgs = @('serve', '--model', $model, '--vad', $vad, '--lid', $lid,
    '--lang', 'auto', '--threads', '4', '--candidates', 'fr,de,it,es,pt')
$req = @{ id = 'd1'; audioPath = $fixture } | ConvertTo-Json -Compress
$r = Invoke-Serve -Args $serveArgs -Requests @($req)
Check 'адаптер ответил строкой JSON' ($r.Lines.Count -ge 1) "(lines=$($r.Lines.Count) stderr=$($r.Stderr))"
if ($r.Lines.Count -ge 1) {
    $resp = $r.Lines[0] | ConvertFrom-Json
    Check 'status == outside-model' ($resp.status -eq 'outside-model') "(got '$($resp.status)', error='$($resp.error)')"
    Check 'language — из кандидатов' (@('fr', 'de', 'it', 'es', 'pt') -contains $resp.language) "(got '$($resp.language)')"
    Check 'text нет (статус вместо текста)' ($null -eq $resp.text)
}

# 2. Контроль: кандидаты С ru — та же фикстура распознаётся (поведение T4 не сломано).
$serveArgs2 = @('serve', '--model', $model, '--vad', $vad, '--lid', $lid,
    '--lang', 'auto', '--threads', '4', '--candidates', 'ru,en,uk,fr')
$r2 = Invoke-Serve -Args $serveArgs2 -Requests @($req)
Check 'адаптер ответил строкой JSON (контроль)' ($r2.Lines.Count -ge 1)
if ($r2.Lines.Count -ge 1) {
    $resp2 = $r2.Lines[0] | ConvertFrom-Json
    Check 'status == ok (контроль)' ($resp2.status -eq 'ok') "(got '$($resp2.status)', error='$($resp2.error)')"
    Check 'language == ru (контроль)' ($resp2.language -eq 'ru') "(got '$($resp2.language)')"
    Check 'текст непустой (контроль)' (-not [string]::IsNullOrWhiteSpace($resp2.text))
}

if ($failures.Count -gt 0) { Write-Host "T5 FAILED: $($failures -join '; ')"; exit 1 }
Write-Host 'T5 OK'
