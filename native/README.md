# Нативный адаптер tinyasr (тикет #3, dsh-tinyasr-native)

Нативный адаптер **локального движка распознавания** tinyasr под Windows x64 (MSVC):
вход — WAV 16 kHz mono PCM16, выход — текст и метрики времени. Clean-room реализация поверх
публичного Rust API tinyasr (Apache-2.0) из закреплённой ревизии; код не скопирован из
GPL-плагинов dsh-tinyasr (ADR-0001, см. `docs\adr\0001-own-tinyasr-provider-plugin.md`).
Атрибуция — `NOTICE.md` рядом.

## Закреплённая ревизия tinyasr

- Репозиторий: <https://github.com/dkaraush/tinyasr> (Apache-2.0, Rust, ноль зависимостей).
- Коммит: `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`.
- Каталог `engine\tinyasr` (gitignored, см. корневой `.gitignore`):

```powershell
git clone https://github.com/dkaraush/tinyasr.git engine\tinyasr
git -C engine\tinyasr checkout c2e03f26442ab2e4b9e14c3919a85eede2f86d84
```

Если `git clone` по сети не удаётся, допустим архив той же ревизии:
`https://codeload.github.com/dkaraush/tinyasr/tar.gz/c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
(распаковать в `engine\tinyasr`; в репозитории лежат и сами модели — `models\*.gz`).

## Сборка (Windows x64, MSVC)

Проверено на VS Build Tools 18 (MSVC 14.51) + Rust 1.101.0 stable-x86_64-pc-windows-msvc.
Нужно активировать x64-окружение MSVC (vcvars64):

```powershell
cd native
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\<_ed>\BuildTools\VC\Auxiliary\Build\vcvars64.bat" && "%USERPROFILE%\.cargo\bin\cargo.exe" build --release'
```

Артефакты: `native\target\release\tinyasr-adapter.exe` (адаптер) и
`native\target\release\wav-convert.exe` (конвертер фикстур, см. ниже).
`Cargo.lock` закоммичен — воспроизводимость версий зависимостей (единственная внешняя
зависимость адаптера — `serde_json`; tinyasr подключён path-зависимостью из `engine\tinyasr`).

## Модели

Адаптеру нужны распакованные файлы (gzip распаковывается заранее — `test\native\setup-models.ps1`
делает это для тестов; для продуктивного использования менеджер моделей плагина скачивает их сам,
тикет плагина):

- `en-ru-uk.tzf` — модель языка (семейство ru/en/uk), Apache-2.0;
- `silero_vad.onnx` — Silero VAD (MIT), внутри tinyasr отсекает тишину;
- `tinylid.bin` — определение языка (tinylid), нужен для `--lang auto`.

## CLI-разовый режим (`transcribe`)

```
tinyasr-adapter.exe transcribe --audio <wav> --model <en-ru-uk.tzf> --vad <silero_vad.onnx>
    [--lang <код|auto>] [--lid <tinylid.bin>] [--beam <N>] [--threads <N>]
```

- `--lang` — код языка из модели (`ru`, `en`, `uk`, ...) или `auto` (тогда обязателен `--lid`;
  язык определяется tinylid среди языков, которые знает модель);
- `--beam` — ширина луча файлового распознавания, по умолчанию 4 (`tinyasr::DEFAULT_BEAM`,
  максимальное качество, как решено в спеке);
- `--threads` — потоки инференса, по умолчанию 1.

Успех (код 0), JSON в stdout:

```json
{"text": "О первых случаях заболевания...", "audioSeconds": 4.8, "inferenceSeconds": 0.063, "language": "ru"}
```

- `audioSeconds` — длительность аудио;
- `inferenceSeconds` — время инференса (загрузка моделей не входит);
- `language` — фактически использованный код языка (для `auto` — ответ tinylid).

Ошибка (код 1), JSON в stdout: `{"error": "<понятное сообщение>"}`.
Валидируется вход: WAV 16 kHz mono PCM16 (формат аудиотракта DSH); конвертация int16 → float32
внутри адаптера; прочие форматы (стерео, другие частоты, float32) отклоняются с сообщением.

## Резидентный serve-режим (`serve`)

```
tinyasr-adapter.exe serve --model <tzf> --vad <onnx> [--lang <код|auto> --lid <bin>]
    [--candidates <код,код,...>] [--beam N] [--threads N]
```

Модель загружается **один раз** при старте; диктовки идут очередью по протоколу JSON-lines
(stdin → stdout, по строке на запрос, flush после каждого ответа):

Запрос:

```json
{"id": "d1", "audioPath": "C:\\...\\dictation.wav"}
{"id": "d2", "audioBase64": "UklGRg..."}
{"id": "d3", "audioPath": "...", "lang": "auto", "lid": "..."}
```

- `audioPath` или `audioBase64` (WAV 16 kHz mono PCM16, Base64 содержимого файла);
  ветка `audioBase64` зарезервирована протоколом: провайдер плагина передаёт аудио
  файлом (`audioPath`), base64 остаётся для внешних консьюмеров протокола;
- `lang` — переопределение языка для конкретной диктовки (иначе — значение из аргументов `--lang`);
- `--candidates` — список кодов языков-кандидатов для tinylid (через запятую). Провайдер
  плагина передаёт полный список из 75 кодов каталога (`models/catalog.js`), поэтому при
  `--lang auto` tinylid определяет язык среди **всех** поддержанных tinyasr языков, а не
  только языков загруженной модели. Без `--candidates` определение идёт среди языков
  загруженной модели (ручной запуск).

Ответ (успех):

```json
{"id": "d1", "status": "ok", "text": "...", "audioSeconds": 1.0, "inferenceSeconds": 0.05, "language": "ru"}
```

Ответ (язык вне загруженной модели — при `--lang auto` + `--candidates`; очередь не прерывается):

```json
{"id": "d4", "status": "outside-model", "language": "fr"}
```

Статус `outside-model` означает: tinylid определил язык записи, но загруженная модель его
языков не покрывает. Провайдер плагина по этому ответу догружает семейство детектированного
языка, перезапускает сессию и повторяет диктовку один раз с явным `lang` (см. «Известные
ограничения» и README плагина).

Ответ (ошибка диктовки — очередь не прерывается):

```json
{"id": "d2", "status": "error", "error": "wav: ожидается моно (1 канал), получено каналов: 2"}
```

`--beam` — ширина луча файлового распознавания (по умолчанию `tinyasr::DEFAULT_BEAM` = 4);
провайдер плагина передаёт `--beam 4` явно в аргументах serve (спека: beam=4 — максимальное
качество; на текст золотой фикстуры beam не влияет, только на скорость).

## wav-convert — конвертер фикстур

ffmpeg в целевом окружении нет, поэтому конвертер свой (решение зафиксировано здесь и в
`test\fixtures\README.md`): `native\src\bin\wav-convert.rs`. Разбор WAV-чанков у адаптера
и конвертера общий — lib-target крейта `tinyasr_adapter` (`native\src\lib.rs` + `wav.rs`).

```
wav-convert.exe <input.wav> <output.wav>
```

Принимает WAV PCM16 или float32, любое число каналов и частоту; на выходе — 16 kHz mono PCM16
(даунмикс усреднением каналов, линейная ресемплиция, clamp). Используется скриптом
`test\fixtures\download-fixture.ps1` для золотого теста (фикстура FLEURS — float32 WAV).

## Тесты

Без DSH и без плагина: `test\native\run-all.ps1` — см. `test\native\README.md`.
Золотой тест: русская фикстура (Google FLEURS, CC BY 4.0) → точный эталонный текст,
пути `ru` и `auto`.

## Лицензия и атрибуция

Код адаптера — MIT (как плагина). tinyasr — Apache-2.0 (© Telegram); Silero VAD — MIT;
модели TelegramMessenger/TinyASR — Apache-2.0; фикстура — CC BY 4.0 (Google FLEURS).
Полный текст — `NOTICE.md`.
