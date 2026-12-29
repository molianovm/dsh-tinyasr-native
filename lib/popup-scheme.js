/**
 * Чистая логика workaround'а белого popup у нативных <select> UI голосового
 * ввода в тёмной теме (тикет #9). Без DOM: только решение «внедрять/снять»
 * и сборка строки правила. Browser-обёртка — client.js (константы там
 * дублируются намеренно; согласованность держит guard-тест).
 */

/** Идентификатор <style>-элемента workaround'а в document.head. */
export const STYLE_ID = 'dsh-tinyasr-voice-popup-scheme';

/**
 * Точная строка CSS-правила (дословно из тикета #9): селекты внутри <label>
 * («Служба распознавания», «Язык распознавания») и селект устройства
 * (#voice-input-device) получают color-scheme: dark, чтобы Chromium рисовал
 * popup нативного select на тёмном холсте.
 */
export function buildCssRule() {
  return 'label > select, #voice-input-device { color-scheme: dark; }';
}

/**
 * Решение о внедрении: стиль нужен только активной тёмной схеме
 * (`ThemeSnapshot.active.colorScheme === 'dark'`); в светлой теме UI
 * официального пакета не трогаем (критерий приёмки #9).
 */
export function shouldInject(colorScheme) {
  return colorScheme === 'dark';
}

/**
 * Идемпотентное решение для client-обёртки по текущему состоянию:
 * @param cssPresent - внедрён ли уже <style id=STYLE_ID>;
 * @param colorScheme - активная схема темы (`'light' | 'dark'`).
 * @returns `'inject'` — добавить стиль, `'remove'` — снять, `'keep'` — без изменений.
 */
export function decide(cssPresent, colorScheme) {
  const wanted = shouldInject(colorScheme);
  if (wanted && !cssPresent) return 'inject';
  if (!wanted && cssPresent) return 'remove';
  return 'keep';
}