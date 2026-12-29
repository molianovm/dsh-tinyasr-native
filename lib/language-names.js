/**
 * Чистая логика enhancement'а имён языков в UI голосового ввода (issue #10).
 * Официальный пакет @deepseek-ai/dsh-experimental-client-ui-voice-input рисует
 * опции языков вне своей карты из 11 UI-языков (auto, zh, en, ja, es, fr, de,
 * ru, pt, yue, ko) сырыми ISO-кодами (PreparationCard.tsx: `languageNames[code]
 * ?? code`); наша клиентская половина переписывает такие опции в формат
 * «код — имя» на языке UI через Intl.DisplayNames. Без DOM: только чистые
 * хелперы; browser-цикл переписывания живёт в client.js.
 */

/** Разделитель между кодом и именем в enhanced-подписи опции. */
export const LABEL_SEPARATOR = ' — ';

/** Резервный язык UI, когда ни document, ни браузер его не сообщили. */
export const FALLBACK_LOCALE = 'ru';

/**
 * Нужно ли переписывать опцию: пакет рисует неименованные коды как своё же
 * значение, поэтому «текст === код» — признак сырого кода в списке.
 * @param text - текущий текст опции.
 * @param code - значение опции (ISO-код языка).
 * @returns true, когда текст равна коду (человекочитаемого имени нет).
 */
export function needsRewrite(text, code) {
  return typeof text === 'string' && typeof code === 'string' && code !== '' && text.trim() === code;
}

/**
 * Язык UI из кандидатов (document.lang, язык браузера); первый непустой побеждает.
 * @param candidates - строки-кандидаты в порядке приоритета.
 * @returns тег языка для Intl.DisplayNames.
 */
export function pickLocale(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
  }
  return FALLBACK_LOCALE;
}

/**
 * Intl.DisplayNames для type 'language'; null, когда движок не поддерживает.
 * @param locale - тег языка UI.
 * @returns экземпляр DisplayNames либо null.
 */
export function displayNamesFor(locale) {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' });
  } catch {
    return null;
  }
}

/**
 * Enhanced-подпись «код — имя»; если имя недоступно или равно коду — сам код.
 * @param code - ISO-код языка.
 * @param displayNames - экземпляр displayNamesFor либо null.
 * @returns текст опции.
 */
export function languageLabel(code, displayNames) {
  let name;
  try {
    name = displayNames ? displayNames.of(code) : undefined;
  } catch {
    name = undefined; // Intl бросает RangeError на невалидном коде.
  }
  if (!name || name === code) return code;
  return `${code}${LABEL_SEPARATOR}${name}`;
}
