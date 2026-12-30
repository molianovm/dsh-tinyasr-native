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
 * Паритетный английский снапшот тех же 75 кодов (ICU/CLDR en, сгенерирован
 * 2026-12-30). Для не-русских локалей UI: дыра ICU сборки браузера может быть
 * не locale-specific, а по данным — в Electron-сборке пользователя (2026-12-30)
 * 'ba' (Bashkir) отсутствовал во всех локалях, и en-UI оставался с голым кодом.
 * Дубликат живёт в client.js (см. шапку файла и guard-тест).
 */
export const FALLBACK_NAMES_EN = Object.freeze({
  'af': 'Afrikaans',
  'am': 'Amharic',
  'ar': 'Arabic',
  'as': 'Assamese',
  'az': 'Azerbaijani',
  'ba': 'Bashkir',
  'be': 'Belarusian',
  'bg': 'Bulgarian',
  'bn': 'Bangla',
  'bs': 'Bosnian',
  'cs': 'Czech',
  'da': 'Danish',
  'de': 'German',
  'el': 'Greek',
  'en': 'English',
  'es': 'Spanish',
  'et': 'Estonian',
  'fa': 'Persian',
  'fi': 'Finnish',
  'fr': 'French',
  'gu': 'Gujarati',
  'he': 'Hebrew',
  'hi': 'Hindi',
  'hr': 'Croatian',
  'hu': 'Hungarian',
  'hy': 'Armenian',
  'id': 'Indonesian',
  'is': 'Icelandic',
  'it': 'Italian',
  'ja': 'Japanese',
  'ka': 'Georgian',
  'kk': 'Kazakh',
  'km': 'Khmer',
  'kn': 'Kannada',
  'ko': 'Korean',
  'ku': 'Kurdish',
  'ky': 'Kyrgyz',
  'lo': 'Lao',
  'lt': 'Lithuanian',
  'lv': 'Latvian',
  'mk': 'Macedonian',
  'ml': 'Malayalam',
  'mn': 'Mongolian',
  'mr': 'Marathi',
  'ms': 'Malay',
  'my': 'Burmese',
  'nb': 'Norwegian Bokmål',
  'nl': 'Dutch',
  'nn': 'Norwegian Nynorsk',
  'no': 'Norwegian',
  'or': 'Odia',
  'pa': 'Punjabi',
  'pl': 'Polish',
  'pt': 'Portuguese',
  'ro': 'Romanian',
  'ru': 'Russian',
  'si': 'Sinhala',
  'sk': 'Slovak',
  'sl': 'Slovenian',
  'sq': 'Albanian',
  'sr': 'Serbian',
  'sv': 'Swedish',
  'ta': 'Tamil',
  'te': 'Telugu',
  'tg': 'Tajik',
  'th': 'Thai',
  'tk': 'Turkmen',
  'tr': 'Turkish',
  'tt': 'Tatar',
  'uk': 'Ukrainian',
  'ur': 'Urdu',
  'uz': 'Uzbek',
  'vi': 'Vietnamese',
  'yue': 'Cantonese',
  'zh': 'Chinese',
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
 * Снапшот по локали UI: ru-карта для ru-локалей, en-карта для en-локалей. Для
 * всех остальных локалей null: снапшот там не включается, и коды вне покрытия
 * ICU остаются голыми кодами (продуктовое решение 2026-12-30: «остальным
 * башкирский не нужен»). Пустая локаль — гейт выключен (старый контракт).
 * @param locale - тег языка UI либо null.
 * @returns карта имён либо null.
 */
export function fallbackNamesFor(locale) {
  if (typeof locale !== 'string' || locale.trim() === '') return null;
  const normalized = locale.trim().toLowerCase();
  if (normalized.startsWith('ru')) return FALLBACK_NAMES;
  if (normalized.startsWith('en')) return FALLBACK_NAMES_EN;
  return null;
}

/**
 * Лестница источников имени кода (issue #10 + follow-up про не-русские локали):
 *  1. Intl.DisplayNames локали UI;
 *  2. снапшот для ru- и en-локалей UI (ru-карта, en-карта) — резерв при дыре
 *     ICU сборки браузера (наблюдённый случай: `of('ba')` вернула код в консоли
 *     браузера пользователя, 2026-12-30);
 *  3. undefined — вызов оставит голый код (код вне снапшота, локаль вне ru/en
 *     либо не известна — старый контракт без локали сохранён).
 * Шаг «живой Intl.DisplayNames 'en'» убран как избыточный: en-снапшот — те же
 * данные CLDR, что и живая 'en'-инстанция.
 * @param code - ISO-код языка.
 * @param locale - тег языка UI либо null (без локали снапшот выключен).
 * @param displayNames - экземпляр displayNamesFor локали UI либо null.
 * @returns имя кода либо undefined.
 */
export function resolveLanguageName(code, locale, displayNames) {
  let name = safeOf(displayNames, code);
  if (!name || name === code) {
    const fallback = fallbackNamesFor(locale);
    if (fallback) name = fallback[code];
  }
  return name && name !== code ? name : undefined;
}

/**
 * Enhanced-подпись «код — имя» по лестнице resolveLanguageName; без имени —
 * голый код.
 * @param code - ISO-код языка.
 * @param displayNames - экземпляр displayNamesFor локали UI либо null.
 * @param locale - тег языка UI либо null (гейт снапшота).
 * @returns текст опции.
 */
export function languageLabel(code, displayNames, locale = null) {
  const name = resolveLanguageName(code, locale, displayNames);
  return name ? `${code}${LABEL_SEPARATOR}${name}` : code;
}
