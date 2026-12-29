/**
 * Валидация WAV-записи DSH (тикет #5, вынесено из index.js в тикете #2).
 *
 * Минимальная проверка WAV-записки DSH и её длительности: повторяет правила
 * официального validateWave (dsh-experimental-speech-to-text/wave) без
 * зависимости от пакета — плагин самодостаточен.
 */

/** Ровно 16 kHz mono PCM16: 16000.sample * 2.byte за секунду. */
const BYTES_PER_SECOND = 32000;
/** Канонический WAV-заголовок DSH: 44 байта (RIFF + fmt + data, без расширений). */
const WAV_HEADER_BYTES = 44;

/**
 * Минимальная проверка WAV-записки DSH и её длительности.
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