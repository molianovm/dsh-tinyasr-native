/**
 * Контракт-тесты workaround'а белого popup у нативных select (тикет #9, v2
 * после issue #10; шов: lib/popup-scheme.js — чистая ESM-логика без DOM).
 * Источник истины для строки правила — дизайн v2: скоуп по маркеру тёмной темы
 * DSH body[data-ds-dark-theme]; согласованность с client.js проверяет
 * guard-тест в этом же файле.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { STYLE_ID, buildCssRule, DARK_THEME_SELECTOR } from '../lib/popup-scheme.js';
import { FALLBACK_NAMES, FALLBACK_NAMES_EN } from '../lib/language-names.js';

test('popup-scheme v3: правило скоуплено маркером тёмной темы и красит popup явно', () => {
  assert.equal(buildCssRule(),
    'body[data-ds-dark-theme] label > select, body[data-ds-dark-theme] #voice-input-device { color-scheme: dark; background-color: var(--dsw-static-neutral-850, rgb(33, 33, 35)); } body[data-ds-dark-theme] label > select option, body[data-ds-dark-theme] #voice-input-device option { background-color: var(--dsw-static-neutral-850, rgb(33, 33, 35)); color: var(--dsw-static-neutral-100, rgb(245, 245, 245)); }');
  assert.ok(buildCssRule().includes(DARK_THEME_SELECTOR));
  assert.equal(DARK_THEME_SELECTOR, 'body[data-ds-dark-theme]');
  // v3: явный непровзрачный фон — mode-of-failure v2: одного color-scheme не
  // хватило, Chromium брал холст popup из прозрачного фона селекта.
  assert.ok(buildCssRule().includes('background-color'),
    'правило не задаёт явный фон popup (mode-of-failure v2)');
  assert.ok(buildCssRule().includes(' option'),
    'правило не красит option нативного popup');
});

test('popup-scheme v2: STYLE_ID — стабильная непустая строка для <style id>', () => {
  assert.equal(typeof STYLE_ID, 'string');
  assert.ok(STYLE_ID.length > 0);
});

test('guard: client.js дублирует CSS-правило и STYLE_ID из lib (без относительного require)', () => {
  // Browser-артефакт __ModuleLoader__ не гарантирует относительный require —
  // константы в client.js дублируются намеренно; этот guard держит их
  // согласованными с lib/popup-scheme.js (источник истины — дизайн v2).
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(source.includes(buildCssRule()),
    'client.js не содержит точной строки правила из lib/popup-scheme.js');
  assert.ok(source.includes(STYLE_ID),
    `client.js не содержит STYLE_ID '${STYLE_ID}' из lib/popup-scheme.js`);
});

test('guard: client.js дублирует снапшот FALLBACK_NAMES из lib/language-names.js', () => {
  // Mode-of-failure (issue #10, 'ba'): Intl.DisplayNames сборки браузера не
  // вернул имя кода — опция осталась голым кодом. Снапшот в lib (источник
  // истины) и его дубликат в client.js должны совпадать запись-в-запись.
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const entries = Object.entries(FALLBACK_NAMES);
  assert.equal(entries.length, 75, 'снапшот не покрывает каталог (75 кодов)');
  for (const [code, name] of entries) {
    assert.ok(source.includes(`  '${code}': '${name}',`),
      `client.js не содержит запись снапшота '${code}': '${name}'`);
  }
  // Лестница имён дублируется в client.js намеренно (browser-артефакт без
  // относительного require): ru-гейт, обе карты и их подключение.
  assert.ok(source.includes("startsWith('ru')") && source.includes("startsWith('en')"),
    'client.js не дублирует ru/en-гейт снапшота (fallbackNames)');
  assert.ok(source.includes('fallbackNames(locale)'),
    'client.js не цепляет снапшоты в лестнице имён');
  const enEntries = Object.entries(FALLBACK_NAMES_EN);
  assert.equal(enEntries.length, 75, 'en-снапшот не покрывает каталог (75 кодов)');
  for (const [code, name] of enEntries) {
    assert.ok(source.includes(`  '${code}': '${name}',`),
      `client.js не содержит запись en-снапшота '${code}': '${name}'`);
  }
});

test('guard: client.js v2 не зависит от сервиса темы и регистрирует ресурс через ctx.effect', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // Mode-of-failure v1: ctx.get('theme') отсутствовал на момент apply —
  // синхронизация молча не срабатывала и белый popup оставался.
  assert.ok(!source.includes("ctx.get('theme')"),
    'client.js всё ещё зависит от сервиса темы (mode-of-failure v1)');
  assert.ok(source.includes("id: 'dsh-tinyasr-native'"),
    'client.js регистрирует фабрику не под именем пакета dsh-tinyasr-native');
  assert.ok(source.includes('ctx.effect('),
    'client.js не регистрирует ресурс через ctx.effect');
  assert.ok(source.includes('MutationObserver('),
    'client.js не наблюдает мутации DOM для enhancement имён языков');
});
