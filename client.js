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
  id: 'dsh-tinyasr-voice',
  factory(require) {
    // Дубликат STYLE_ID из lib/popup-scheme.js.
    const STYLE_ID = 'dsh-tinyasr-voice-popup-scheme';
    // Дубликат buildCssRule() из lib/popup-scheme.js (v2: маркер тёмной темы).
    const CSS_RULE = 'body[data-ds-dark-theme] label > select, body[data-ds-dark-theme] #voice-input-device { color-scheme: dark; }';
    // Дубликат LABEL_SEPARATOR из lib/language-names.js.
    const SEPARATOR = ' — ';
    return {
      // Сервисы не обязательны: v2 не зависит от сервиса темы (чистое CSS).
      inject: [],
      apply(ctx) {
        ctx.effect(() => {
          // Popup: чистое CSS-правило, скоупленное маркером тёмной темы;
          // переключение темы отслеживается самим селектором, JS-синхронизация
          // не нужна (mode-of-failure v1 с сервисом темы eliminated).
          const style = document.createElement('style');
          style.id = STYLE_ID;
          style.textContent = CSS_RULE;
          document.head.append(style);
          // Имена языков (issue #10): опции, отрисованные сырым кодом,
          // переписываются в «код — имя» на языке UI. MutationObserver +
          // requestAnimationFrame: переписывание переживает React-рендеры, а
          // собственные изменения не зацикливают (после rewrite текст не равен
          // коду).
          const safeName = (displayNames, code) => {
            try {
              return displayNames ? displayNames.of(code) : undefined;
            } catch {
              return undefined;
            }
          };
          let frame = 0;
          const rewrite = () => {
            frame = 0;
            const displayNames = displayNamesLazy(
              document.documentElement.lang,
              typeof navigator !== 'undefined' ? navigator.language : undefined,
            );
            for (const option of document.querySelectorAll('select option')) {
              const text = option.textContent;
              if (typeof text === 'string' && text.trim() === option.value && option.value !== '') {
                const name = safeName(displayNames, option.value);
                if (name && name !== option.value) option.textContent = `${option.value}${SEPARATOR}${name}`;
              }
            }
          };
          // Интерфейсы из lib/language-names.js (pickLocale/displayNamesFor)
          // продублированы здесь намеренно — см. шапку файла.
          const FALLBACK_LOCALE = 'ru';
          function displayNamesLazy(...candidates) {
            let locale = FALLBACK_LOCALE;
            for (const candidate of candidates) {
              if (typeof candidate === 'string' && candidate.trim() !== '') {
                locale = candidate.trim();
                break;
              }
            }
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
          };
        }, 'dsh-tinyasr-voice: popup color-scheme + language names');
      },
    };
  },
});
