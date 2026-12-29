/**
 * dsh-tinyasr-voice — Host-часть плагина.
 *
 * Регистрирует провайдера распознавания `tinyasr-voice` в штатном реестре
 * `ctx.speechToText` (пакет @deepseek-ai/dsh-experimental-speech-to-text).
 * Официальный бандл voice-input не изменяется: провайдер сам появляется в
 * штатном селекторе голосового ввода и в «Настройках → Голосовой ввод».
 *
 * Тикет #2 — каркас: провайдер-заглушка. Реальный движок tinyasr (нативный
 * адаптер, менеджер моделей, tinylid) подключается следующими тикетами через
 * тот же контракт.
 */

export const name = 'dsh-tinyasr-voice';
export const inject = ['speechToText'];

/** Идентификатор провайдера в реестре; выбран, чтобы не конфликтовать с `tinyasr-local` из dsh-tinyasr. */
export const PROVIDER_ID = 'tinyasr-voice';

/** Языковые подсказки провайдера; `auto` обязателен по контракту реестра. */
export const LANGUAGES = Object.freeze(['auto', 'ru', 'en', 'uk']);

/** Тестовый текст заглушки: вставляется в поле ввода вместо распознанной речи. */
export const STUB_TEXT = 'Заглушка tinyasr-voice: диктовка принята';

/** Ровно 16 kHz mono PCM16: 16000.sample * 2.byte за секунду. */
const BYTES_PER_SECOND = 32000;
/** Канонический WAV-заголовок DSH: 44 байта (RIFF + fmt + data, без расширений). */
const WAV_HEADER_BYTES = 44;

/**
 * Минимальная проверка WAV-записки DSH и её длительности.
 * Повторяет правила официального validateWave (dsh-experimental-speech-to-text/wave)
 * без зависимости от пакета: плагин самодостаточен.
 * @param audio - байты записи из SpeechInput.audio.
 * @returns длительность записи в секундах.
 */
export function wavDurationSeconds(audio) {
  const view = audio instanceof Uint8Array ? audio : new Uint8Array(audio);
  const ascii = (start, expected) => {
    for (let i = 0; i < expected.length; i++) {
      if (view[start + i] !== expected.charCodeAt(i)) return false;
    }
    return true;
  };
  const u16 = (offset) => view[offset] | (view[offset + 1] << 8);
  const u32 = (offset) => (view[offset] | (view[offset + 1] << 8) | (view[offset + 2] << 16)
    | (view[offset + 3] << 24)) >>> 0;
  const length = view.byteLength;
  const valid = length >= WAV_HEADER_BYTES + 2
    && ascii(0, 'RIFF') && ascii(8, 'WAVE') && ascii(12, 'fmt ') && ascii(36, 'data')
    && u32(4) === length - 8
    && u32(16) === 16 && u16(20) === 1 && u16(22) === 1
    && u32(24) === 16000 && u32(28) === 32000
    && u16(32) === 2 && u16(34) === 16
    && u32(40) === length - WAV_HEADER_BYTES
    && (length - WAV_HEADER_BYTES) % 2 === 0;
  if (!valid) throw new Error('Audio must be a canonical 16 kHz mono PCM16 WAV recording');
  return (length - WAV_HEADER_BYTES) / BYTES_PER_SECOND;
}

/**
 * Собрать провайдера-заглушку. Чистая фабрика: тесты и будущий реальный
 * провайдер используют один и тот же контракт `SpeechProvider`.
 */
export function createStubProvider() {
  return {
    info: {
      id: PROVIDER_ID,
      name: 'tinyasr (локальный)',
      location: 'host-local',
      languages: LANGUAGES,
    },
    /**
     * Заглушка: валидирует WAV и возвращает фиксированный текст.
     * @param input - { audio: WAV 16 kHz mono PCM16, language: одна из LANGUAGES }.
     * @param signal - отмена вызова (реестр объединяет её с отменой регистрации).
     */
    async transcribe(input, signal) {
      if (signal?.aborted) throw signal.reason ?? new Error('Speech transcription cancelled');
      const audioSeconds = wavDurationSeconds(input.audio);
      const startedAt = performance.now();
      const inferenceSeconds = Math.round((performance.now() - startedAt) * 1e6) / 1e6;
      return { text: STUB_TEXT, audioSeconds, inferenceSeconds };
    },
  };
}

/**
 * Точка входа плагина: регистрация провайдера на время жизни fiber.
 * @param ctx - Host-контекст с сервисом `speechToText`.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const unregister = ctx.speechToText.register(createStubProvider());
    return async () => { await unregister(); };
  });
}
