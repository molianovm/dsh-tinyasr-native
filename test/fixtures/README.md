# Фикстуры тестов нативного адаптера

## 10221250944584729444.wav — золотой тест русской речи

- **Источник**: Google FLEURS, русский (`ru_ru`), dev-сплит, файл `10221250944584729444.wav`
  (датасет: <https://huggingface.co/datasets/google/fleurs>, архив: `data/ru_ru/audio/dev.tar.gz`).
- **Лицензия**: CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>) — лицензия всего датасета FLEURS
  (карточка датасета: `license: cc-by-4.0`). Атрибуция: «Google FLEURS (ru_ru, dev split), CC BY 4.0».
- **Текст (эталон, колонка raw_transcription dev.tsv)**:
  `О первых случаях заболевания в этом сезоне было сообщено в июле.`
- **Диктор**: мужской (speaker 1587, колонка gender).
- **Длительность**: 4.80 с (76800 отсчётов при 16 kHz).
- **Формат исходного файла**: WAV, 16 kHz, mono, **32-bit float** (format=3) — не формат адаптера.
  Адаптер принимает только 16 kHz mono PCM16, поэтому файл конвертируется `wav-convert`
  (нативный адаптер, `native/src/bin/wav-convert.rs`) в `converted/10221250944584729444.wav`
  (16 kHz mono PCM16; каталог `converted/` gitignored — воссоздаётся детерминированно скриптом
  `download-fixture.ps1`).
- **sha256 исходного файла**: `DE6C6C691CAF96369381F26AA204C4455D8F7C625DEC017B634F9FF25833211F`.

Воспроизведение фикстуры с нуля: `powershell -ExecutionPolicy Bypass -File test\fixtures\download-fixture.ps1`
(скачивает dev.tsv + dev.tar.gz с HuggingFace, достаёт файл, конвертирует через `wav-convert`;
требуется собранная сборка адаптера — см. `native\README.md`).