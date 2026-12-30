NOTICE — атрибуция компонентов dsh-tinyasr-native
=================================================

Код плагина dsh-tinyasr-native (host-часть, клиентская часть, нативный адаптер
`native/`) написан clean-room и распространяется под лицензией MIT (см. LICENSE).
Код GPL-совместимых плагинов dsh-tinyasr (GPL-3.0, DrMaks22) не копировался;
использованы только идеи (резидентный режим) как референс — ADR-0001
(docs/adr/0001-own-tinyasr-provider-plugin.md).

Компоненты сторонних лицензий:

1. tinyasr — движок распознавания речи
   Репозиторий: https://github.com/dkaraush/tinyasr
   Лицензия: Apache-2.0. Copyright Telegram (Telegram Messenger LLP).
   Закреплённая ревизия (path-зависимость крейта адаптера, каталог
   `engine/tinyasr`, gitignored): `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`.
   Полный текст лицензии: engine/tinyasr/LICENSE (в составе исходников tinyasr).

2. Модели языков TelegramMessenger/TinyASR (HuggingFace)
   Репозиторий: https://huggingface.co/TelegramMessenger/TinyASR
   Лицензия: Apache-2.0. Copyright Telegram (Telegram Messenger LLP).
   Закреплённая ревизия: `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239`
   (models/catalog.js — HF_REVISION). Использованные артефакты: семейства
   `models/<id>.tzf.gz` (INT4 Zipformer), общие `tinylid.bin.gz`
   (определение языка), `silero_vad.onnx.gz` (VAD), `tinypar.tpar.gz`.
   Скачиваются менеджером моделей с проверкой sha256 в кэш моделей.

3. Silero VAD — модель детекции активности речи (встроена в tinyasr как
   `silero_vad.onnx`)
   Репозиторий: https://github.com/snakers4/silero-vad
   Лицензия: MIT.

4. serde_json — единственная внешняя зависимость крейта нативного адаптера
   (native/Cargo.toml, версии закреплены native/Cargo.lock)
   Лицензии: MIT OR Apache-2.0 (двойная лицензия, на выбор пользователя).

5. Аудиофикстура золотого теста test/fixtures/10221250944584729444.wav
   Источник: Google FLEURS, ru_ru dev split
   Датасет: https://huggingface.co/datasets/google/fleurs
   Лицензия: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
   Атрибуция: «Google FLEURS (ru_ru, dev split), CC BY 4.0».
   Эталонный текст и sha256 — test/fixtures/README.md.

6. Training data tinyasr: tinyasr обучен преимущественно на YODAS v3
   (CC BY 3.0, YouTube-аудио) и использует Silero VAD (MIT) — см. README
   репозитория tinyasr (строка «Models were trained primarily on...»).

Детали атрибуции нативного адаптера (ревизии, пути, тексты) — native/NOTICE.md.
