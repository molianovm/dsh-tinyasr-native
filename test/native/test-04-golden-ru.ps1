# T4 (golden): фикстура русской речи -> осмысленный текст.
# Фикстура: Google FLEURS ru_ru dev, 10221250944584729444.wav (CC BY 4.0; см. test\fixtures\README.md).
# Эталонный текст (dev.tsv, raw_transcription):
#   «О первых случаях заболевания в этом сезоне было сообщено в июле.»
# Проверяются оба пути языка: явный код ru и auto (tinylid).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
$exe = Join-Path $repoRoot 'native\target\release\tinyasr-adapter.exe'
$modelsDir = Join-Path $repoRoot 'test\models'
$fixture = Join-Path $repoRoot 'test\fixtures\converted\10221250944584729444.wav'
$expected = 'О первых случаях заболевания в этом сезоне было сообщено в июле.'

$failures = @()
function Check {
    param([string]$Name, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "  PASS: $Name" } else { $script:failures += "$Name $Detail"; Write-Host "  FAIL: $Name $Detail" }
}

if (-not (Test-Path $fixture)) {
    Write-Host 'Конвертированная фикстура отсутствует — запускаю download-fixture.ps1...'
    & (Join-Path $repoRoot 'test\fixtures\download-fixture.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'download-fixture.ps1 завершился с ошибкой' }
}

function Run-Golden([string[]]$LangArgs) {
    $a = @('transcribe', '--audio', $fixture,
        '--model', (Join-Path $modelsDir 'en-ru-uk.tzf'),
        '--vad', (Join-Path $modelsDir 'silero_vad.onnx'),
        '--threads', '4') + $LangArgs
    $out = & $exe @a
    return [pscustomobject]@{ Code = $LASTEXITCODE; Json = ($out | ConvertFrom-Json) }
}

Write-Host 'T4: golden test (русская фикстура FLEURS ru)'

$r = Run-Golden @('--lang', 'ru')
Check 'exit code 0 (lang=ru)' ($r.Code -eq 0)
Check 'текст == эталону' ($r.Json.text -eq $expected) "(got: '$($r.Json.text)')"
Check 'language == ru' ($r.Json.language -eq 'ru')
Check 'audioSeconds ~ 4.8' ([math]::Abs([double]$r.Json.audioSeconds - 4.8) -lt 0.05) "(got $($r.Json.audioSeconds))"
Check 'inferenceSeconds > 0' ([double]$r.Json.inferenceSeconds -gt 0)

$r = Run-Golden @('--lang', 'auto', '--lid', (Join-Path $modelsDir 'tinylid.bin'))
Check 'exit code 0 (lang=auto)' ($r.Code -eq 0)
Check 'auto определил ru' ($r.Json.language -eq 'ru') "(got '$($r.Json.language)')"
Check 'текст == эталону (auto)' ($r.Json.text -eq $expected) "(got: '$($r.Json.text)')"

if ($failures.Count -gt 0) { Write-Host "T4 FAILED: $($failures -join '; ')"; exit 1 }
Write-Host 'T4 OK'