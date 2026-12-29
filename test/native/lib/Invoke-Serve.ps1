# Helper: runs the adapter in serve mode, sends JSON-lines requests on stdin,
# collects JSON-lines responses from stdout until the process exits.
function Invoke-Serve {
    param(
        [Parameter(Mandatory = $true)][string[]]$Args,   # adapter args (serve + flags)
        [Parameter(Mandatory = $true)][string[]]$Requests # JSON-lines request strings
    )

    $exe = Resolve-Path (Join-Path $PSScriptRoot '..\..\..\native\target\release\tinyasr-adapter.exe')
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $exe.Path
    $Arguments = ($Args | ForEach-Object { if ($_ -match '\s') { '"{0}"' -f $_ } else { $_ } }) -join ' '
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8

    $p = [System.Diagnostics.Process]::Start($psi)
    foreach ($r in $Requests) {
        $p.StandardInput.WriteLine($r)
        $p.StandardInput.Flush()
    }
    $p.StandardInput.Close()

    $lines = @()
    while (($line = $p.StandardOutput.ReadLine()) -ne $null) { $lines += $line }
    $err = $p.StandardError.ReadToEnd()
    $p.WaitForExit(120000) | Out-Null
    if (-not $p.HasExited) { $p.Kill() }
    return [pscustomobject]@{ Lines = $lines; Stderr = $err; ExitCode = $p.ExitCode }
}