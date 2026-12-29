# T1 (plumbing): one-shot CLI on a synthetic WAV returns the documented JSON structure.
# Input: WAV 16 kHz mono PCM16 (synthetic sine). Output contract:
#   {"text": <string>, "audioSeconds": <number>, "inferenceSeconds": <number>, "language": <string>}
# Exit code 0 on success.
. "$PSScriptRoot\lib\New-SynthWav.ps1"

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
$exe = Join-Path $repoRoot 'native\target\release\tinyasr-adapter.exe'
$modelsDir = Join-Path $repoRoot 'test\models'

$failures = @()
function Check {
    param([string]$Name, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "  PASS: $Name" } else { $script:failures += "$Name $Detail"; Write-Host "  FAIL: $Name $Detail" }
}

if (-not (Test-Path $exe)) { throw "adapter binary not found: $exe (build first, see test\native\README.md)" }
foreach ($f in @('en-ru-uk.tzf', 'silero_vad.onnx')) {
    if (-not (Test-Path (Join-Path $modelsDir $f))) { throw "model file missing: $modelsDir\$f (decompress first, see test\native\README.md)" }
}

$wav = Join-Path $env:TEMP 'tinyasr-t1-synth.wav'
New-SynthWav -Path $wav -Seconds 1.0

Write-Host 'T1: CLI one-shot JSON structure'
$out = & $exe transcribe --audio $wav --model (Join-Path $modelsDir 'en-ru-uk.tzf') --vad (Join-Path $modelsDir 'silero_vad.onnx') --lang ru 2>&1
$code = $LASTEXITCODE
Check 'exit code 0' ($code -eq 0) "(got $code, output: $out)"

$json = $null
try { $json = $out | ConvertFrom-Json } catch { }
Check 'stdout is a JSON object' ($null -ne $json)

if ($json) {
    Check 'text is a string' ($json.PSObject.Properties.Name -contains 'text' -and $json.text -is [string])
    Check 'audioSeconds ~ 1.0' ($json.PSObject.Properties.Name -contains 'audioSeconds' -and [math]::Abs([double]$json.audioSeconds - 1.0) -lt 0.05) "(got $($json.audioSeconds))"
    Check 'inferenceSeconds >= 0' ($json.PSObject.Properties.Name -contains 'inferenceSeconds' -and [double]$json.inferenceSeconds -ge 0)
    Check 'language == ru' ($json.PSObject.Properties.Name -contains 'language' -and $json.language -eq 'ru')
}

Remove-Item $wav -ErrorAction SilentlyContinue
if ($failures.Count -gt 0) { Write-Host "T1 FAILED: $($failures -join '; ')"; exit 1 }
Write-Host 'T1 OK'