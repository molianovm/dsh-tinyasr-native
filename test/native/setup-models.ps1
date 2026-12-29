# Скачивает и распаковывает модели для тестов нативного адаптера в test\models\.
# Источник: HuggingFace TelegramMessenger/TinyASR, ревизия 0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239.
# Лицензия моделей: Apache-2.0 (телеметрия Telegram; см. native\NOTICE.md).
# Каталог test\models\ целиком gitignored — это рабочее хранилище, а не артефакт репозитория.
$ErrorActionPreference = 'Stop'

$rev = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'
$modelsDir = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')) 'models'
New-Item -ItemType Directory -Force $modelsDir | Out-Null
# test\models\.gitignore со "*" не коммитится вместе каталогом — это нормально:
# каталог wholly рабочий, воспроизводится этим скриптом.

$files = @(
    @{ Name = 'en-ru-uk.tzf.gz';  Sha256 = '5215D4E6C90B9C119F1267862D83833BA5B6EA9C28C5DF4EBEFE4265E26F2F53'; Out = 'en-ru-uk.tzf' },
    @{ Name = 'silero_vad.onnx.gz'; Sha256 = '4F4FD094F7D05A852D037C5C190C91FD2C0B87047F4F788DA63AD7322E7FBC13'; Out = 'silero_vad.onnx' },
    @{ Name = 'tinylid.bin.gz';   Sha256 = '40237963D6012B31AC8A62A3EFE887F0A1A1A07ED6DD99BF0B3E48B739029876'; Out = 'tinylid.bin' }
)

foreach ($f in $files) {
    $gzPath = Join-Path $modelsDir $f.Name
    $outPath = Join-Path $modelsDir $f.Out
    if (-not (Test-Path $outPath)) {
        if (-not (Test-Path $gzPath)) {
            $url = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/$rev/models/$($f.Name)"
            Write-Host "Скачиваю $($f.Name)..."
            curl.exe -sSL -o $gzPath $url
        }
        $hash = (Get-FileHash $gzPath -Algorithm SHA256).Hash
        if ($hash -ne $f.Sha256) { throw "$($f.Name): sha256 не совпал (ожидался $($f.Sha256), получен $hash)" }
        Write-Host "$($f.Name): sha256 ок, распаковываю..."
        $in = [System.IO.File]::OpenRead($gzPath)
        $gz = New-Object System.IO.Compression.GzipStream($in, [System.IO.Compression.CompressionMode]::Decompress)
        $o = [System.IO.File]::Create($outPath)
        $gz.CopyTo($o); $o.Close(); $gz.Close(); $in.Close()
    } else {
        Write-Host "$($f.Out): уже на месте"
    }
}
Write-Host 'Модели готовы: test\models\ (en-ru-uk.tzf, silero_vad.onnx, tinylid.bin)'