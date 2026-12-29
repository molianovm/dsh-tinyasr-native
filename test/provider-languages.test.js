/**
 * Контракт-тесты тикета #6 «Все языки и догрузка по требованию» (шов: провайдер).
 *
 * Швы те же, что и в provider-real.test.js (тикет #5): провайдер собирается
 * с инъекцией `launchAdapter` (фиктивный адаптер test/lib/fake-adapter.mjs)
 * и `modelManager`; маршрутизация проверяется по логам запросов фиктивного
 * адаптера. Для догрузки по требованию используется НАСТОЯЩИЙ менеджер
 * моделей (models/manager.js) с инъекциями `fetcher`/`catalog`/`cacheRoot`
 * (паттерн test/models-*.test.js): реальная сеть в юнит-тестах запрещена
 * (корпоративный TLS-перехват).
 *
 * Опциональный сетевой smoke догрузки — за env-флагом TINYASR_ONDEMAND_SMOKE=1
 * (в дефолтный прогон не входит).
 *
 * Запуск: node --test test/provider-*.js из папки плагина.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTinyAsrProvider } from '../lib/tinyasr-provider.js';
import { supportedLanguages } from '../models/catalog.js';
import { LANGUAGES } from '../index.js';

// ---------------------------------------------------------------------------
// Шов 1 (#6): список языков провайдера — «Авто» + все 75 кодов каталога.
// ---------------------------------------------------------------------------

test('info.languages: «auto» первым + все 75 кодов каталога tinyasr', () => {
  const provider = createTinyAsrProvider({});
  try {
    const languages = provider.info.languages;
    const catalogLanguages = supportedLanguages();
    // Независимый источник фактов — каталог models/catalog.js (75 кодов).
    assert.equal(catalogLanguages.length, 75, 'каталог tinyasr: 75 языковых кодов');
    assert.equal(languages[0], 'auto', '«Авто» — первая подсказка (обязательна по контракту реестра)');
    assert.deepEqual([...languages].slice(1), catalogLanguages, 'полный список языков каталога, отсортирован');
    assert.equal(languages.length, 76);
  } finally {
    provider.dispose?.();
  }
});

test('список языков для UI: замороженный массив строк без дубликатов', () => {
  const provider = createTinyAsrProvider({});
  try {
    const languages = provider.info.languages;
    assert.ok(Array.isArray(languages) || typeof languages.length === 'number');
    assert.ok(Object.isFrozen(languages), 'список заморожен (контракт info неизменяем)');
    assert.ok(languages.every((code) => typeof code === 'string' && code.length > 0));
    assert.ok(languages.every((code) => code === code.toLowerCase()), 'коды в нижнем регистре');
    assert.equal(new Set(languages).size, languages.length, 'без дубликатов');
  } finally {
    provider.dispose?.();
  }
});

test('LANGUAGES из index.js синхронизирован с info.languages провайдера', () => {
  const provider = createTinyAsrProvider({});
  try {
    assert.deepEqual([...LANGUAGES], [...provider.info.languages]);
  } finally {
    provider.dispose?.();
  }
});
