// Client-половина тикета #9 (v2 после issue #10): workaround белого popup у
// нативных <select> UI голосового ввода в тёмной теме + enhancement имён
// языков. Официальный пакет @deepseek-ai/dsh-experimental-client-ui-voice-input
// рисует раскрытый список на светлом холсте — пункты невидимы — и сырыми
// кодами языки вне своей карты из 11 UI-языков. Тонкая обёртка над чистой
// логикой lib/popup-scheme.js и lib/language-names.js: константы здесь
// продублированы намеренно — browser-артефакт __ModuleLoader__ может не
// поддерживать относительный require; согласованность дубликата держит
// guard-тест test/popup-scheme.test.js. Валидировать в браузере можно только
// после перезапуска DSH пользователем (immediately: true грузит артефакт в
// web-страницу при старте).
window.__ModuleLoader__.load({
  id: 'dsh-tinyasr-native',
  factory(require) {
    // Дубликат STYLE_ID из lib/popup-scheme.js.
    const STYLE_ID = 'dsh-tinyasr-native-popup-scheme';
    // Дубликат buildCssRule() из lib/popup-scheme.js (v3: маркер тёмной темы + явный фон popup).
    const CSS_RULE = 'body[data-ds-dark-theme] label > select, body[data-ds-dark-theme] #voice-input-device { color-scheme: dark; background-color: var(--dsw-static-neutral-850, rgb(33, 33, 35)); } body[data-ds-dark-theme] label > select option, body[data-ds-dark-theme] #voice-input-device option { background-color: var(--dsw-static-neutral-850, rgb(33, 33, 35)); color: var(--dsw-static-neutral-100, rgb(245, 245, 245)); }';
    // Дубликат LABEL_SEPARATOR из lib/language-names.js.
    const SEPARATOR = ' — ';
    // Дубликат FALLBACK_NAMES из lib/language-names.js: снапшот русских имён
    // всех 75 кодов каталога — последний резерв, когда Intl.DisplayNames
    // сборки браузера не вернул имя кода (mode-of-failure issue #10: 'ba').
    const FALLBACK_NAMES = Object.freeze({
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
    // Дубликат FALLBACK_NAMES_EN из lib/language-names.js: паритетный
    // английский снапшот тех же 75 кодов — для не-русских локалей UI (дыра ICU
    // сборки может быть по данным, а не по локали: наблюдённый 'ba' во всех
    // локалях Electron-сборки пользователя).
    const FALLBACK_NAMES_EN = Object.freeze({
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
    return {
      // Сервисы не обязательны: v2 не зависит от сервиса темы (чистое CSS).
      inject: [],
      apply(ctx) {
        // Диагностика клиентской половины (retro 2026-12-30): у агента нет
        // доступа к DOM браузера, поэтому состояние отдаётся наружу через
        // window-объект и dataset <html>; host-канал для сторонних клиентских
        // плагинов без typert remote spec апстрима не открыт.
        const diag = (globalThis.__DSH_TINYASR_NATIVE_DIAG ??= {
          client: 'boot', style: false, rewrites: 0, locale: null, error: null,
        });
        const publish = () => {
          document.documentElement.dataset.tinyasrNativeClient =
            diag.error === null ? diag.client : `error:${diag.error}`;
        };
        try {
          ctx.effect(() => {
          // Popup: чистое CSS-правило, скоупленное маркером тёмной темы;
          // переключение темы отслеживается самим селектором, JS-синхронизация
          // не нужна (mode-of-failure v1 с сервисом темы eliminated).
          const style = document.createElement('style');
          style.id = STYLE_ID;
          style.textContent = CSS_RULE;
          document.head.append(style);
          diag.style = true;
          diag.client = 'ready';
          publish();
          // Имена языков (issue #10): опции, отрисованные сырым кодом,
          // переписываются в «код — имя» на языке UI. MutationObserver +
          // requestAnimationFrame: переписывание переживает React-рендеры, а
          // собственные изменения не зацикливают (после rewrite текст не равен
          // коду).
          // Лестница источников имени (дубликат resolveLanguageName из
          // lib/language-names.js): локаль UI → снапшот для ru/en локалей
          // (mode-of-failure issue #10: голый 'ba' при дыре ICU сборки) →
          // голый код; для прочих локалей снапшот не включается.
          const fallbackNames = (locale) => {
            if (typeof locale !== 'string' || locale.trim() === '') return null;
            const normalized = locale.trim().toLowerCase();
            if (normalized.startsWith('ru')) return FALLBACK_NAMES;
            if (normalized.startsWith('en')) return FALLBACK_NAMES_EN;
            return null;
          };
          const safeOf = (displayNames, code) => {
            try {
              return displayNames ? displayNames.of(code) : undefined;
            } catch {
              return undefined;
            }
          };
          const resolveName = (code, locale, displayNames) => {
            let name = safeOf(displayNames, code);
            if (!name || name === code) {
              const fallback = fallbackNames(locale);
              if (fallback) name = fallback[code];
            }
            return name && name !== code ? name : undefined;
          };
          let frame = 0;
          const rewrite = () => {
            frame = 0;
            // Интерфейсы из lib/language-names.js (pickLocale/displayNamesFor)
            // продублированы здесь намеренно — см. шапку файла.
            let locale = FALLBACK_LOCALE;
            for (const candidate of [
              document.documentElement.lang,
              typeof navigator !== 'undefined' ? navigator.language : undefined,
            ]) {
              if (typeof candidate === 'string' && candidate.trim() !== '') {
                locale = candidate.trim();
                break;
              }
            }
            const displayNames = displayNamesForLazy(locale);
            diag.locale = locale;
            diag.rewrites += 1;
            for (const option of document.querySelectorAll('select option')) {
              const text = option.textContent;
              if (typeof text === 'string' && text.trim() === option.value && option.value !== '') {
                const name = resolveName(option.value, locale, displayNames);
                if (name) option.textContent = `${option.value}${SEPARATOR}${name}`;
              }
            }
          };
          const FALLBACK_LOCALE = 'ru';
          function displayNamesForLazy(locale) {
            try {
              return new Intl.DisplayNames([locale], { type: 'language' });
            } catch {
              return null;
            }
          }
          const schedule = () => {
            if (frame === 0) frame = requestAnimationFrame(rewrite);
          };
          const observer = new MutationObserver(schedule);
          observer.observe(document.body, { subtree: true, childList: true, characterData: true });
          schedule();
          return () => {
            if (frame !== 0) cancelAnimationFrame(frame);
            observer.disconnect();
            style.remove();
            diag.client = 'disposed';
            publish();
          };
          }, 'dsh-tinyasr-native: popup color-scheme + language names');
        } catch (failure) {
          diag.error = String(failure?.message ?? failure);
          diag.client = 'error';
          publish();
          throw failure;
        }
      },
    };
  },
});
