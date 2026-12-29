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

test('popup-scheme v2: правило скоуплено маркером тёмной темы', () => {
  assert.equal(buildCssRule(),
    'body[data-ds-dark-theme] label > select, body[data-ds-dark-theme] #voice-input-device { color-scheme: dark; }');
  assert.ok(buildCssRule().includes(DARK_THEME_SELECTOR));
  assert.equal(DARK_THEME_SELECTOR, 'body[data-ds-dark-theme]');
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

test('guard: client.js v2 не зависит от сервиса темы и регистрирует ресурс через ctx.effect', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // Mode-of-failure v1: ctx.get('theme') отсутствовал на момент apply —
  // синхронизация молча не срабатывала и белый popup оставался.
  assert.ok(!source.includes("ctx.get('theme')"),
    'client.js всё ещё зависит от сервиса темы (mode-of-failure v1)');
  assert.ok(source.includes("id: 'dsh-tinyasr-voice'"),
    'client.js регистрирует фабрику не под именем пакета dsh-tinyasr-voice');
  assert.ok(source.includes('ctx.effect('),
    'client.js не регистрирует ресурс через ctx.effect');
  assert.ok(source.includes('MutationObserver('),
    'client.js не наблюдает мутации DOM для enhancement имён языков');
});
