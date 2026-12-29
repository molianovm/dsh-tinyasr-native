// Client-половина тикета #9: workaround белого popup у нативных <select>
// UI голосового ввода в тёмной теме (официальный пакет
// @deepseek-ai/dsh-experimental-client-ui-voice-input рисует раскрытый
// список на светлом холсте — пункты невидимы). Тонкая обёртка над чистой
// логикой lib/popup-scheme.js: константы здесь продублированы намеренно —
// browser-артефакт __ModuleLoader__ может не поддерживать относительный
// require; согласованность дубликата держит guard-тест
// test/popup-scheme.test.js. Валидировать в браузере можно только после
// перезапуска DSH пользователем (immediately: true грузит артефакт в web-
// страницу при старте).
window.__ModuleLoader__.load({
  id: 'dsh-tinyasr-voice',
  factory(require) {
    // Дубликат STYLE_ID из lib/popup-scheme.js.
    const STYLE_ID = 'dsh-tinyasr-voice-popup-scheme';
    // Дубликат buildCssRule() из lib/popup-scheme.js (дословно из тикета #9).
    const CSS_RULE = 'label > select, #voice-input-device { color-scheme: dark; }';
    return {
      // Сервисы не обязательны: тема читается опционально через ctx.get.
      inject: [],
      apply(ctx) {
        // Тема опциональна (requiresUndefinedCheck): нет сервиса — нечего
        // синхронизировать, workaround молчит.
        const theme = ctx.get('theme');
        if (theme === undefined) return;
        let style = null;
        const sync = () => {
          const scheme = theme.getTheme().active.colorScheme;
          // Встроенный эквивалент decide() из lib/popup-scheme.js.
          const wanted = scheme === 'dark';
          if (wanted && style === null) {
            style = document.createElement('style');
            style.id = STYLE_ID;
            style.textContent = CSS_RULE;
            document.head.append(style);
          } else if (!wanted && style !== null) {
            style.remove();
            style = null;
          }
        };
        // Непрерывная синхронизация: событие темы из dsh-client-ui-theme.
        const off = ctx.on('theme/change', sync);
        // Ресурс через ctx.effect: немедленная первичная синхронизация;
        // cleanup при dispose плагина снимает стиль и подписку.
        ctx.effect(() => {
          sync();
          return () => {
            off();
            if (style !== null) {
              style.remove();
              style = null;
            }
          };
        }, 'dsh-tinyasr-voice: popup color-scheme workaround');
      },
    };
  },
});