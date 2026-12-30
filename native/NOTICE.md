NOTICE — атрибуция компонентов нативного адаптера (тикет #3, dsh-tinyasr-native)
=================================================================================

Код адаптера (`native/`) написан clean-room и распространяется под лицензией MIT
(как плагина dsh-tinyasr-native). Код плагинов dsh-tinyasr (GPL-3.0, DrMaks22)
не копировался; использованы только идеи (резидентный режим) как референс — ADR-0001.

Компоненты:

1. tinyasr — https://github.com/dkaraush/tinyasr
   Лицензия: Apache-2.0. Copyright Telegram.
   Закреплённая ревизия: c2e03f26442ab2e4b9e14c3919a85eede2f86d84
   (каталог engine/tinyasr, gitignored; path-зависимость крейта адаптера).
   Полный текст лицензии: engine/tinyasr/LICENSE.

2. Модели TelegramMessenger/TinyASR (HuggingFace, ревизия
   0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239): en-ru-uk.tzf, silero_vad.onnx (внутри
   репозитория tinyasr также tinylid.bin), tinylid.bin.
   Лицензия: Apache-2.0. Copyright Telegram.
   https://huggingface.co/TelegramMessenger/TinyASR

3. Silero VAD (встроена в tinyasr как VAD-модель silero_vad.onnx).
   Лицензия: MIT. https://github.com/snakers4/silero-vad

4. serde_json (единственная внешняя зависимость крейта адаптера).
   Лицензии: MIT OR Apache-2.0.

5. Аудиофикстура золотого теста test/fixtures/10221250944584729444.wav:
   Google FLEURS, ru_ru dev split, датасет https://huggingface.co/datasets/google/fleurs.
   Лицензия: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
   Атрибуция: «Google FLEURS (ru_ru, dev split), CC BY 4.0».
   Эталонный текст и sha256 — test/fixtures/README.md.

6. tinyasr обучен на YODAS v3 (CC BY 3.0, YouTube-аудио) и использует Silero VAD (MIT) —
   см. README репозитория tinyasr (строка «Models were trained primarily on...»).
