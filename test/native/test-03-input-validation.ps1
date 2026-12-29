# T3 (plumbing): входная валидация — неверный формат WAV, неизвестный язык, auto без tinylid.
# Каждая ошибка: exit code != 0 и JSON {"error": ...} в stdout.
. "$PSScriptRoot\lib\New-SynthWav.ps1"

$ErrorActionPreference = 'Stop'
# Адаптер пишет UTF-8; без этого PowerShell декодирует stdout как OEM и русские сообщения ломаются.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
$exe = Join-Path $repoRoot 'native\target\release\tinyasr-adapter.exe'
$modelsDir = Join-Path $repoRoot 'test\models'
$model = Join-Path $modelsDir 'en-ru-uk.tzf'
$vad = Join-Path $modelsDir 'silero_vad.onnx'
$failures = @()
function Check {
    param([string]$Name, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "  PASS: $Name" } else { $script:failures += "$Name $Detail"; Write-Host "  FAIL: $Name $Detail" }
}
function Run-Transcribe([string[]]$Extra, [string]$Wav) {
    $a = @('transcribe', '--audio', $Wav, '--model', $model, '--vad', $vad) + $Extra
    $out = & $exe @a 2>&1
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = ($out -join "`n") }
}

Write-Host 'T3: input validation'

$stereo = Join-Path $env:TEMP 'tinyasr-t3-stereo.wav'
New-SynthWav -Path $stereo -Seconds 0.2 -Channels 2
$r = Run-Transcribe @('--lang', 'ru') $stereo
Check 'stereo rejected' ($r.Code -ne 0 -and $r.Out -match '"error"' -and $r.Out -match 'канал') "(code=$($r.Code) out=$($r.Out))"

$rate = Join-Path $env:TEMP 'tinyasr-t3-44k.wav'
New-SynthWav -Path $rate -Seconds 0.2 -SampleRate 44100
$r = Run-Transcribe @('--lang', 'ru') $rate
Check '44.1 kHz rejected' ($r.Code -ne 0 -and $r.Out -match '"error"' -and $r.Out -match '16000') "(code=$($r.Code) out=$($r.Out))"

$ok = Join-Path $env:TEMP 'tinyasr-t3-ok.wav'
New-SynthWav -Path $ok -Seconds 0.2
$r = Run-Transcribe @('--lang', 'de') $ok
Check 'unknown language rejected' ($r.Code -ne 0 -and $r.Out -match '"error"') "(code=$($r.Code) out=$($r.Out))"

$r = Run-Transcribe @('--lang', 'auto') $ok
Check 'auto without --lid rejected' ($r.Code -ne 0 -and $r.Out -match '"error"' -and $r.Out -match 'tinylid') "(code=$($r.Code) out=$($r.Out))"

Remove-Item $stereo, $rate, $ok -ErrorAction SilentlyContinue
if ($failures.Count -gt 0) { Write-Host "T3 FAILED: $($failures -join '; ')"; exit 1 }
Write-Host 'T3 OK'