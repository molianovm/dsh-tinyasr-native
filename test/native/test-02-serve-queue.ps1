# T2 (plumbing): resident serve mode — model loads once, a queue of dictations is served.
# Two JSON-lines requests in -> two JSON-lines responses out, ids echoed, status ok.
. "$PSScriptRoot\lib\New-SynthWav.ps1"
. "$PSScriptRoot\lib\Invoke-Serve.ps1"

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path "$PSScriptRoot\..\.."
$modelsDir = Join-Path $repoRoot 'test\models'
$failures = @()
function Check {
    param([string]$Name, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "  PASS: $Name" } else { $script:failures += "$Name $Detail"; Write-Host "  FAIL: $Name $Detail" }
}

$wav1 = Join-Path $env:TEMP 'tinyasr-t2-a.wav'
$wav2 = Join-Path $env:TEMP 'tinyasr-t2-b.wav'
New-SynthWav -Path $wav1 -Seconds 1.0 -Frequency 220
New-SynthWav -Path $wav2 -Seconds 2.0 -Frequency 440

$serveArgs = @(
    'serve',
    '--model', (Join-Path $modelsDir 'en-ru-uk.tzf'),
    '--vad', (Join-Path $modelsDir 'silero_vad.onnx'),
    '--lang', 'ru'
)
$reqs = @(
    (@{ id = 'd1'; audioPath = $wav1 } | ConvertTo-Json -Compress),
    (@{ id = 'd2'; audioPath = $wav2 } | ConvertTo-Json -Compress)
)

Write-Host 'T2: serve queue'
$res = Invoke-Serve -Args $serveArgs -Requests $reqs
Check 'two response lines' ($res.Lines.Count -eq 2) "(got $($res.Lines.Count): $($res.Lines -join ' | '))"

$r1 = $null; $r2 = $null
try { $r1 = $res.Lines[0] | ConvertFrom-Json; $r2 = $res.Lines[1] | ConvertFrom-Json } catch { }
Check 'responses are JSON' ($null -ne $r1 -and $null -ne $r2)
if ($r1 -and $r2) {
    Check 'id echoed d1' ($r1.id -eq 'd1')
    Check 'id echoed d2' ($r2.id -eq 'd2')
    Check 'status ok (both)' ($r1.status -eq 'ok' -and $r2.status -eq 'ok') "(got $($r1.status)/$($r2.status), error: $($r1.error) $($r2.error))"
    Check 'audioSeconds ~ 1.0 and ~ 2.0' ([math]::Abs([double]$r1.audioSeconds - 1.0) -lt 0.05 -and [math]::Abs([double]$r2.audioSeconds - 2.0) -lt 0.05) "(got $($r1.audioSeconds)/$($r2.audioSeconds))"
    Check 'text is string (both)' ($r1.text -is [string] -and $r2.text -is [string])
    Check 'language ru (both)' ($r1.language -eq 'ru' -and $r2.language -eq 'ru')
}

Remove-Item $wav1, $wav2 -ErrorAction SilentlyContinue
if ($failures.Count -gt 0) { Write-Host "T2 FAILED: $($failures -join '; ')"; exit 1 }
Write-Host 'T2 OK'