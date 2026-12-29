# Тесты нативного адаптера (тикет #3)

Тесты проверяют нативный адаптер **без DSH и без плагина**: бинарник + модели + фикстура.
Запускаются через Windows PowerShell 5.1+ (`powershell -File ...`) или PowerShell 7.

## Предварительные условия (однократно)

1. **Собрать адаптер** (release, MSVC) — см. `native\README.md`, раздел «Сборка».
   Ожидаемые артефакты: `native\target\release\tinyasr-adapter.exe`, `native\target\release\wav-convert.exe`.
2. **Подготовить модели** — `powershell -NoProfile -ExecutionPolicy Bypass -File test\native\setup-models.ps1`
   (скачивает en-ru-uk.tzf, silero_vad.onnx, tinylid.bin с HuggingFace TelegramMessenger/TinyASR,
   ревизия `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239`, проверяет sha256, распаковывает gzip
   в `test\models\`; каталог gitignored).
3. **Фикстура золотого теста** — уже в репозитории (`test\fixtures\10221250944584729444.wav`,
   Google FLEURS, CC BY 4.0). Конвертированный PCM16-вариант воссоздаётся автоматически
   (`test\fixtures\download-fixture.ps1`, вызывает T4) либо вручную тем же скриптом.

## Запуск

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test\native\run-all.ps1
```

или по отдельности:

| Тест | Что проверяет |
|---|---|
| `test-01-cli-json-structure.ps1` | CLI-разовый режим: синтетический WAV → JSON `{text, audioSeconds, inferenceSeconds, language}` |
| `test-02-serve-queue.ps1` | Резидентный serve: модель загружается один раз, очередь из двух диктовок (JSON-lines) |
| `test-03-input-validation.ps1` | Валидация входа: стерео/44.1 kHz отклоняются, неизвестный язык отклоняется, `auto` без `--lid` отклоняется |
| `test-04-golden-ru.ps1` | **Золотой тест**: русская фикстура FLEURS → точный эталонный текст; пути `ru` и `auto` (tinylid) |
| `test-05-auto-candidates.ps1` | Автоопределение с `--candidates` (протокол «Авто» с догрузкой, P1): язык вне загруженной модели → статус `outside-model`; контроль с кандидатами внутри модели — путь T4 не сломан. Пропускается без моделей/фикстуры |

Все тесты печатают PASS/FAIL по каждому условию; ненулевой код возврата = провал.

## Примечания

- Тесты T1–T3 используют синтетический WAV (синус, `lib\New-SynthWav.ps1`) — не зависят от реальной речи.
- T4 требует модели (~40 МБ) и фикстуру; запуск отдельно от основного прогона допустим (см. Testing Decisions в `docs\spec.md`).
- Скрипты `.ps1` хранятся в UTF-8 с BOM: Windows PowerShell 5.1 без BOM читает их как ANSI и ломает кириллицу.