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
export const STYLE_ID = 'dsh-tinyasr-voice-popup-scheme';

/** Маркер тёмной темы DSH на <body> (design-platform.css dsh-client-ui-theme). */
export const DARK_THEME_SELECTOR = 'body[data-ds-dark-theme]';

/**
 * Точная строка CSS-правила: селекты внутри <label> («Служба распознавания»,
 * «Язык распознавания») и селект устройства (#voice-input-device) получают
 * color-scheme: dark под тёмной темой, чтобы Chromium рисовал popup нативного
 * <select> на тёмном холсте. В светлой теме правило не срабатывает (ограничение
 * селектором маркера), UI официального пакета не трогаем.
 */
export function buildCssRule() {
  return `${DARK_THEME_SELECTOR} label > select, ${DARK_THEME_SELECTOR} #voice-input-device { color-scheme: dark; }`;
}
