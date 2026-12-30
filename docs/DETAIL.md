# Local tinyasr voice input

Dictation for DeepSeek Harness through the local tinyasr recognition engine. Russian, English and Ukrainian are processed on your machine — audio never leaves it.

## Using it in DSH

- The plugin registers the recognition provider `tinyasr-voice` in the standard speech-to-text registry. It appears in the standard voice-input selector next to other providers; the standard microphone button and standard voice-input settings work as is.
- Pick `tinyasr` as the recognition service in the voice-input selector, then choose a recognition language. The list covers all 75 tinyasr catalog languages plus `Auto`.
- With `Auto`, the language is detected from your voice (tinylid) among all catalog candidates; if the detected language is not in the loaded model, the needed language family is downloaded and the dictation repeats once.
- The first dictation in a language whose family is not in the model cache downloads that family on demand (~30–38 MiB). The cache lives in your home directory and survives plugin updates. The standard «Download and prepare» button prepares the first kit (en-ru-uk + tinylid + silero-vad) in advance.
- One family covers several languages: the Russian model also covers English and Ukrainian, so Ukrainian dictation works «for free».

## Errors

Every failure is a clear message with a stable code (`binary-missing`, `spawn`, `model`, `not-found`, `adapter`, `protocol`, `cancelled`) — dictation is never lost silently.

## Requirements and limits

- Recognition runs through a resident native adapter process (Rust). The published package carries prebuilt adapter binaries for win-x64, macos-arm64, macos-x64 and linux-x64; for development builds, see `native/README.md` in the repository and the `TINYASR_ADAPTER_BIN` environment variable.
- The first dictation in a language outside the cache needs internet access; later dictations run from the cache.
- Cancelling an active dictation stops the resident session (tinyasr inference is synchronous); the next dictation reloads the model.
