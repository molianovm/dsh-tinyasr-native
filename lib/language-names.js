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
 * Последний резерв — снапшот русских имён всех 75 кодов каталога (ICU/CLDR ru,
 * сгенерирован 2026-12-30). Покрытие Intl.DisplayNames в сборках браузера
 * окружение-зависимо: в Electron-сборке пользователя (2026-12-30) имя для
 * 'ba' (башкирский) не вернулось и опция осталась голым кодом. Снапшот даёт
 * читаемую подпись при любом покрытии ICU; язык UI по дизайну русский
 * (FALLBACK_LOCALE), поэтому резерв односторонний. Дубликат живёт в client.js
 * (см. шапку файла и guard-тест test/popup-scheme.test.js).
 */
export const FALLBACK_NAMES = Object.freeze({
  'af': 'африкаанс',
  'am': 'амхарский',
  'ar': 'арабский',
  'as': 'ассамский',
  'az': 'азербайджанский',
  'ba': 'башкирский',
  'be': 'белорусский',
  'bg': 'болгарский',
  'bn': 'бенгальский',
  'bs': 'боснийский',
  'cs': 'чешский',
  'da': 'датский',
  'de': 'немецкий',
  'el': 'греческий',
  'en': 'английский',
  'es': 'испанский',
  'et': 'эстонский',
  'fa': 'персидский',
  'fi': 'финский',
  'fr': 'французский',
  'gu': 'гуджарати',
  'he': 'иврит',
  'hi': 'хинди',
  'hr': 'хорватский',
  'hu': 'венгерский',
  'hy': 'армянский',
  'id': 'индонезийский',
  'is': 'исландский',
  'it': 'итальянский',
  'ja': 'японский',
  'ka': 'грузинский',
  'kk': 'казахский',
  'km': 'кхмерский',
  'kn': 'каннада',
  'ko': 'корейский',
  'ku': 'курдский',
  'ky': 'киргизский',
  'lo': 'лаосский',
  'lt': 'литовский',
  'lv': 'латышский',
  'mk': 'македонский',
  'ml': 'малаялам',
  'mn': 'монгольский',
  'mr': 'маратхи',
  'ms': 'малайский',
  'my': 'бирманский',
  'nb': 'норвежский букмол',
  'nl': 'нидерландский',
  'nn': 'нюнорск',
  'no': 'норвежский',
  'or': 'ория',
  'pa': 'панджаби',
  'pl': 'польский',
  'pt': 'португальский',
  'ro': 'румынский',
  'ru': 'русский',
  'si': 'сингальский',
  'sk': 'словацкий',
  'sl': 'словенский',
  'sq': 'албанский',
  'sr': 'сербский',
  'sv': 'шведский',
  'ta': 'тамильский',
  'te': 'телугу',
  'tg': 'таджикский',
  'th': 'тайский',
  'tk': 'туркменский',
  'tr': 'турецкий',
  'tt': 'татарский',
  'uk': 'украинский',
  'ur': 'урду',
  'uz': 'узбекский',
  'vi': 'вьетнамский',
  'yue': 'кантонский',
  'zh': 'китайский',
});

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

/** `of()` без исключений: undefined, когда движок/код не отдал имя. */
function safeOf(displayNames, code) {
  try {
    return displayNames ? displayNames.of(code) : undefined;
  } catch {
    return undefined; // Intl бросает RangeError на невалидном коде.
  }
}

/**
 * Русская ли локаль UI (step снапшота лестницы имён): 'ru' и любые его теги.
 * @param locale - тег языка UI либо null.
 * @returns true для ru-локалей.
 */
export function isRussian(locale) {
  return typeof locale === 'string' && locale.trim().toLowerCase().startsWith('ru');
}

/**
 * Лестница источников имени кода (issue #10 + вопрос о не-русских локалях):
 *  1. Intl.DisplayNames локали UI;
 *  2. для ru-локали UI — снапшот FALLBACK_NAMES (русские имена, последний
 *     резерв при дыре ICU сборки браузера — наблюдённый случай 'ba');
 *  3. Intl.DisplayNames 'en' — читаемый резерв для любых локалей;
 *  4. undefined — вызов оставит голый код.
 * Снапшот односторонний (ru) и потому за гейтом: не-русскому UI русское имя
 * не показываем — его резерв это 'en' и затем голый код.
 * @param code - ISO-код языка.
 * @param locale - тег языка UI либо null (без локали гейт снапшота выключен).
 * @param displayNames - экземпляр displayNamesFor локали UI либо null.
 * @param enNames - экземпляр displayNamesFor('en') либо null.
 * @returns имя кода либо undefined.
 */
export function resolveLanguageName(code, locale, displayNames, enNames = null) {
  let name = safeOf(displayNames, code);
  if ((!name || name === code) && isRussian(locale)) name = FALLBACK_NAMES[code];
  if (!name || name === code) name = safeOf(enNames, code);
  return name && name !== code ? name : undefined;
}

/**
 * Enhanced-подпись «код — имя» по лестнице resolveLanguageName; без имени —
 * голый код.
 * @param code - ISO-код языка.
 * @param displayNames - экземпляр displayNamesFor локали UI либо null.
 * @param locale - тег языка UI либо null (гейт ru-снапшота).
 * @param enNames - экземпляр displayNamesFor('en') либо null.
 * @returns текст опции.
 */
export function languageLabel(code, displayNames, locale = null, enNames = null) {
  const name = resolveLanguageName(code, locale, displayNames, enNames);
  return name ? `${code}${LABEL_SEPARATOR}${name}` : code;
}
