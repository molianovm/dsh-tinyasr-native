# Generates a synthetic WAV file: 16 kHz, mono, 16-bit PCM (the format the adapter accepts).
# Used by plumbing tests that must not depend on real speech.
# Bytes are appended explicitly (little-endian): BinaryWriter overload resolution in PowerShell
# is unreliable for int16 values and produced a malformed header before.
function New-SynthWav {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [double]$Seconds = 1.0,
        [double]$Frequency = 220.0,
        [double]$Amplitude = 8000.0,
        [int]$SampleRate = 16000,
        [int]$Channels = 1,
        [int]$BitsPerSample = 16
    )

    if ($BitsPerSample -ne 16) { throw 'New-SynthWav supports 16-bit PCM only' }
    $samples = [int]($Seconds * $SampleRate)

    $out = New-Object System.Collections.Generic.List[byte]
    $ascii = [System.Text.Encoding]::ASCII
    $out.AddRange($ascii.GetBytes('RIFF'))
    $out.AddRange([BitConverter]::GetBytes([int32](36 + $samples * 2)))
    $out.AddRange($ascii.GetBytes('WAVE'))
    $out.AddRange($ascii.GetBytes('fmt '))
    $out.AddRange([BitConverter]::GetBytes([int32]16))       # fmt size
    $out.AddRange([BitConverter]::GetBytes([int16]1))        # PCM
    $out.AddRange([BitConverter]::GetBytes([int16]$Channels))
    $out.AddRange([BitConverter]::GetBytes([int32]$SampleRate))
    $out.AddRange([BitConverter]::GetBytes([int32]($SampleRate * $Channels * 2)))  # byte rate
    $out.AddRange([BitConverter]::GetBytes([int16]($Channels * 2)))                # block align
    $out.AddRange([BitConverter]::GetBytes([int16]16))                             # bits
    $out.AddRange($ascii.GetBytes('data'))
    $out.AddRange([BitConverter]::GetBytes([int32]($samples * 2)))

    for ($i = 0; $i -lt $samples; $i++) {
        $t = $i / $SampleRate
        $v = [int16][math]::Round($Amplitude * [math]::Sin(2 * [math]::PI * $Frequency * $t))
        $out.AddRange([BitConverter]::GetBytes($v))
    }
    [System.IO.File]::WriteAllBytes($Path, $out.ToArray())
}