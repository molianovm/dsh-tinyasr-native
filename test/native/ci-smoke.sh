#!/usr/bin/env bash
# Smoke-прогон собранного бинарника Нативного адаптера на CI-артефактах (тикет #16):
# загрузка моделей (закреплённая ревизия, sha256 — те же, что в test/native/setup-models.ps1)
# + распознавание золотой фикстуры (Google FLEURS ru, CC BY 4.0; источник и лицензия —
# test/fixtures/README.md). Пути ru (явный код) и auto (tinylid) — как в T4 золотого теста.
#
# Запуск (CI, macOS/Linux):
#   bash test/native/ci-smoke.sh --adapter <путь к tinyasr-adapter> --convert <путь к wav-convert> [--models <каталог>]
set -euo pipefail

# Закреплённая ревизия моделей — синхронно с test/native/setup-models.ps1.
REV='0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'
BASE="https://huggingface.co/TelegramMessenger/TinyASR/resolve/$REV/models"

# '<имя.gz>:<sha256>:<распакованное имя>' — sha256 из test/native/setup-models.ps1.
MODELS=(
  'en-ru-uk.tzf.gz:5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53:en-ru-uk.tzf'
  'silero_vad.onnx.gz:4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13:silero_vad.onnx'
  'tinylid.bin.gz:40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876:tinylid.bin'
)

# Эталонный текст золотой фикстуры (test/fixtures/README.md, dev.tsv raw_transcription).
GOLDEN='О первых случаях заболевания в этом сезоне было сообщено в июле.'
FIXTURE='10221250944584729444.wav'

ADAPTER='' CONVERT='' MODELS_DIR=''
while [ $# -gt 0 ]; do
  case "$1" in
    --adapter) ADAPTER="$2"; shift 2 ;;
    --convert) CONVERT="$2"; shift 2 ;;
    --models)  MODELS_DIR="$2"; shift 2 ;;
    *) echo "неизвестный аргумент: $1" >&2; exit 2 ;;
  esac
done
if [ -z "$ADAPTER" ] || [ -z "$CONVERT" ]; then
  echo 'использование: ci-smoke.sh --adapter <tinyasr-adapter> --convert <wav-convert> [--models <каталог>]' >&2
  exit 2
fi
if [ ! -x "$ADAPTER" ]; then echo "FAIL: адаптер не найден или не исполняемый: $ADAPTER" >&2; exit 1; fi
if [ ! -x "$CONVERT" ]; then echo "FAIL: wav-convert не найден или не исполняемый: $CONVERT" >&2; exit 1; fi
command -v node >/dev/null 2>&1 || { echo 'FAIL: node нужен для проверки JSON-ответа адаптера' >&2; exit 1; }

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
models_dir="${MODELS_DIR:-$repo_root/test/models}"
mkdir -p "$models_dir"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

echo "CI smoke: модели (ревизия $REV) -> $models_dir"
for entry in "${MODELS[@]}"; do
  IFS=':' read -r gz sha out <<< "$entry"
  if [ -f "$models_dir/$out" ]; then
    echo "  $out: уже на месте"
    continue
  fi
  echo "  скачиваю $gz..."
  curl -sSL --retry 3 -o "$models_dir/$gz" "$BASE/$gz"
  actual="$(sha256_of "$models_dir/$gz")"
  if [ "$actual" != "$sha" ]; then
    echo "FAIL: $gz sha256 не совпал (ожидался $sha, получен $actual)" >&2
    exit 1
  fi
  gunzip -c "$models_dir/$gz" > "$models_dir/$out"
  echo "  $gz: sha256 ок, распакован"
done

# Золотая фикстура (WAV float32 в репозитории) -> формат адаптера (16 kHz mono PCM16).
fx_src="$repo_root/test/fixtures/$FIXTURE"
if [ ! -f "$fx_src" ]; then echo "FAIL: фикстура отсутствует: $fx_src" >&2; exit 1; fi
mkdir -p "$repo_root/test/fixtures/converted"
fx="$repo_root/test/fixtures/converted/$FIXTURE"
"$CONVERT" "$fx_src" "$fx"
echo "CI smoke: фикстура конвертирована: $fx"

run_transcribe() {
  "$ADAPTER" transcribe --audio "$fx" \
    --model "$models_dir/en-ru-uk.tzf" --vad "$models_dir/silero_vad.onnx" \
    --threads 2 "$@"
}

# Проверка JSON-ответа адаптера через node: текст == эталону, язык ожидаемый,
# audioSeconds ~ 4.8 (длительность фикстуры), inferenceSeconds > 0.
verify_json() { # <файл с JSON> <ожидаемый язык>
  node -e '
const fs = require("fs");
const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const expectedLang = process.argv[2];
const golden = process.argv[3];
const fail = (m) => { console.error("FAIL: " + m); process.exit(1); };
if (typeof j.error === "string") fail("адаптер вернул ошибку: " + j.error);
if (j.text !== golden) fail("текст не равен эталону: " + JSON.stringify(j.text));
if (j.language !== expectedLang) fail("language != " + expectedLang + ": " + j.language);
if (Math.abs(j.audioSeconds - 4.8) >= 0.05) fail("audioSeconds != ~4.8: " + j.audioSeconds);
if (!(j.inferenceSeconds > 0)) fail("inferenceSeconds <= 0: " + j.inferenceSeconds);
' "$1" "$2" "$GOLDEN"
}

tmp_ru="$(mktemp)"; tmp_auto="$(mktemp)"
trap 'rm -f "$tmp_ru" "$tmp_auto"' EXIT

echo 'CI smoke: путь ru (явный код языка)...'
if ! run_transcribe --lang ru > "$tmp_ru"; then
  echo 'FAIL: transcribe (ru) завершился с ошибкой:' >&2; cat "$tmp_ru" >&2; exit 1
fi
verify_json "$tmp_ru" ru
echo '  PASS: ru — текст == эталону, language=ru'

echo 'CI smoke: путь auto (tinylid)...'
if ! run_transcribe --lang auto --lid "$models_dir/tinylid.bin" > "$tmp_auto"; then
  echo 'FAIL: transcribe (auto) завершился с ошибкой:' >&2; cat "$tmp_auto" >&2; exit 1
fi
verify_json "$tmp_auto" ru
echo '  PASS: auto — tinylid определил ru, текст == эталону'

echo "CI smoke OK: загрузка моделей + распознавание золотой фикстуры ($FIXTURE)"
