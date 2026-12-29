# Воспроизводимо скачивает золотую фикстуру русской речи (Google FLEURS ru_ru dev split)
# и конвертирует её в формат адаптера (16 kHz mono PCM16) через wav-convert.
# Источник и лицензия: см. README.md рядом. Лицензия фикстуры — CC BY 4.0.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$fx = $PSScriptRoot
$repoRoot = Resolve-Path (Join-Path $fx '..\..')
$convert = Join-Path $repoRoot 'native\target\release\wav-convert.exe'
if (-not (Test-Path $convert)) {
    throw "wav-convert.exe не найден: $convert — сначала соберите адаптер (native\README.md)"
}

$wav = Join-Path $fx '10221250944584729444.wav'
$sha256 = 'DE6C6C691CAF96369381F26AA204C4455D8F7C625DEC017B634F9FF25833211F'

if (-not (Test-Path $wav)) {
    $tsv = Join-Path $env:TEMP 'fleurs-dev.tsv'
    $tar = Join-Path $env:TEMP 'fleurs-dev.tar.gz'
    Write-Host 'Скачиваю dev.tsv и dev.tar.gz (Google FLEURS, CC BY 4.0)...'
    curl.exe -sSL -o $tsv 'https://huggingface.co/datasets/google/fleurs/resolve/main/data/ru_ru/dev.tsv'
    curl.exe -sSL -o $tar 'https://huggingface.co/datasets/google/fleurs/resolve/main/data/ru_ru/audio/dev.tar.gz'
    Write-Host 'Достаю 10221250944584729444.wav из архива...'
    tar -xzf $tar -C $fx 'dev/10221250944584729444.wav'
    Move-Item (Join-Path $fx 'dev\10221250944584729444.wav') $wav
    Remove-Item (Join-Path $fx 'dev') -ErrorAction SilentlyContinue
    Remove-Item $tsv, $tar -ErrorAction SilentlyContinue
}

$hash = (Get-FileHash $wav -Algorithm SHA256).Hash
if ($hash -ne $sha256) {
    throw "sha256 не совпал: ожидался $sha256, получен $hash"
}
Write-Host "sha256 ок: $hash"

New-Item -ItemType Directory -Force (Join-Path $fx 'converted') | Out-Null
& $convert $wav (Join-Path $fx 'converted\10221250944584729444.wav')
Write-Host 'Фикстура готова: test\fixtures\converted\10221250944584729444.wav'