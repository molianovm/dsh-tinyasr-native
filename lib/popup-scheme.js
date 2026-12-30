/**
 * Чистая логика workaround'а белого popup у нативных <select> UI голосового
 * ввода в тёмной теме (тикет #9, v2 после issue #10). Без DOM: только строка
 * правила. v1 синхронизировалась с сервисом темы (`ctx.get('theme')` +
 * `theme/change`), но в браузере это оказалось ненадёжно: сервис может быть
 * не доступен на момент apply клиентской половины, и синхронизация молча
 * не срабатывала (белый popup оставался). v2 — чистое CSS-правило,
 * скоупленное маркером тёмной темы DSH `body[data-ds-dark-theme]` (пакет
 * @deepseek-ai/dsh-client-ui-theme, design-platform.css): стиль внедряется
 * сразу при загрузке клиента, переключение темы отслеживается самим
 * селектором, JS-синхронизация не нужна. Browser-обёртка — client.js
 * (константы там дублируются намеренно; согласованность держит guard-тест).
 */

/** Идентификатор <style>-элемента workaround'а в document.head. */
export const STYLE_ID = 'dsh-tinyasr-native-popup-scheme';

/** Маркер тёмной темы DSH на <body> (design-platform.css dsh-client-ui-theme). */
export const DARK_THEME_SELECTOR = 'body[data-ds-dark-theme]';

/**
 * Фолбэк-цвета тёмного холста popup и текста (статическая палитра DSH,
 * design-platform.css). var() с фолбэком: если статические токены темы не
 * разрешатся, правило не ломается.
 */
export const DARK_SURFACE = 'rgb(33, 33, 35)'; // --dsw-static-neutral-850
export const DARK_TEXT = 'rgb(245, 245, 245)'; // --dsw-static-neutral-100

/**
 * Точная строка CSS-правила (v3). Селекты внутри <label> («Служба
 * распознавания», «Язык распознавания») и селект устройства
 * (#voice-input-device) под тёмной темой получают:
 *  - color-scheme: dark — нативная подсветка/скроллбары элемента;
 *  - явный непровзрачный background-color — Chromium берёт холст popup
 *    нативного <select> из вычисленного фона селекта, а у официального пакета
 *    там background: transparent, из-за чего popup уходил в белый (mode-of-
 *    failure v2: одного color-scheme было мало);
 *  - явные фон/цвет у <option> — строки списка читаемы независимо от того,
 *    какой из цветов использует рендер popup.
 * В светлой теме правило не срабатывает (ограничение селектором маркера), UI
 * официального пакета не трогаем.
 */
export function buildCssRule() {
  const surface = `var(--dsw-static-neutral-850, ${DARK_SURFACE})`;
  const text = `var(--dsw-static-neutral-100, ${DARK_TEXT})`;
  return `${DARK_THEME_SELECTOR} label > select, ${DARK_THEME_SELECTOR} #voice-input-device { color-scheme: dark; background-color: ${surface}; } `
    + `${DARK_THEME_SELECTOR} label > select option, ${DARK_THEME_SELECTOR} #voice-input-device option { background-color: ${surface}; color: ${text}; }`;
}
