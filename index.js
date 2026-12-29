/**
 * dsh-tinyasr-voice — Host-часть плагина.
 *
 * Регистрирует провайдера распознавания `tinyasr-voice` в штатном реестре
 * `ctx.speechToText` (пакет @deepseek-ai/dsh-experimental-speech-to-text).
 * Официальный бандл voice-input не изменяется: провайдер сам появляется в
 * штатном селекторе голосового ввода и в «Настройках → Голосовой ввод».
 *
 * Тикет #5 — настоящий провайдер: WAV из DSH → резидентный нативный адаптер
 * tinyasr (lib/tinyasr-provider.js) → текст + метрики; модели догружаются
 * менеджером моделей (models/manager.js, тикет #4). Заглушка тикета #2
 * заменена; контракт провайдера (info/transcribe/preparation) не изменился.
 */
import { createTinyAsrProvider } from './lib/tinyasr-provider.js';

export const name = 'dsh-tinyasr-voice';
export const inject = ['speechToText'];

/** Идентификатор провайдера в реестре; выбран, чтобы не конфликтовать с `tinyasr-local` из dsh-tinyasr. */
export const PROVIDER_ID = 'tinyasr-voice';

/** Языковые подсказки провайдера; `auto` обязателен по контракту реестра. */
export const LANGUAGES = Object.freeze(['auto', 'ru', 'en', 'uk']);

/** Каноническая проверка WAV DSH (вынесена в lib/wav.js; реэкспорт для совместимости). */
export { wavDurationSeconds } from './lib/wav.js';

/**
 * Точка входа плагина: регистрация провайдера на время жизни fiber.
 * @param ctx - Host-контекст с сервисом `speechToText`.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const provider = createTinyAsrProvider();
    const unregister = ctx.speechToText.register(provider);
    return async () => {
      await unregister();
      // Резидентный адаптер принадлежит провайдеру: при выгрузке плагина процесс останавливается.
      await provider.dispose();
    };
  });
}