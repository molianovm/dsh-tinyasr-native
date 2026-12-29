/**
 * Контракт-тесты workaround'а белого popup у нативных select (тикет #9,
 * шов: lib/popup-scheme.js — чистая ESM-логика без DOM). Источник истины для
 * строки правила — тело тикета #9; согласованность с client.js проверяет
 * guard-тест в этом же файле.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { STYLE_ID, buildCssRule, shouldInject, decide } from '../lib/popup-scheme.js';

test('popup-scheme: точная строка CSS-правила из тикета #9', () => {
  // Дословно из тела тикета #9 (одобренное решение 2026-12-29).
  assert.equal(buildCssRule(), 'label > select, #voice-input-device { color-scheme: dark; }');
});

test('popup-scheme: STYLE_ID — стабильная непустая строка для <style id>', () => {
  assert.equal(typeof STYLE_ID, 'string');
  assert.ok(STYLE_ID.length > 0);
});

test('popup-scheme: выбор схемы — dark внедряем, light и прочее нет', () => {
  assert.equal(shouldInject('dark'), true);
  assert.equal(shouldInject('light'), false);
  // Неожиданное значение colorScheme (гипотетически) — не внедряем.
  assert.equal(shouldInject(undefined), false);
  assert.equal(shouldInject(''), false);
});

test('popup-scheme: decide — идемпотентное внедрение/снятие/бездействие', () => {
  // Тёмная тема: нужен стиль.
  assert.equal(decide(false, 'dark'), 'inject');
  // Повторный вызов при уже внедрённом стиле — бездействие (идемпотентность).
  assert.equal(decide(true, 'dark'), 'keep');
  // Светлая тема: стиль не нужен.
  assert.equal(decide(false, 'light'), 'keep');
  // Переключение на светлую при внедрённом стиле — снятие.
  assert.equal(decide(true, 'light'), 'remove');
  // Повторное снятие — бездействие (идемпотентность).
  assert.equal(decide(false, 'light'), 'keep');
});

test('guard: client.js дублирует CSS-правило и STYLE_ID из lib (без относительного require)', () => {
  // Browser-артефакт __ModuleLoader__ не гарантирует относительный require —
  // константы в client.js дублируются намеренно; этот guard держит их
  // согласованными с lib/popup-scheme.js (источник истины — тикет #9).
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(source.includes(buildCssRule()),
    'client.js не содержит точной строки правила из lib/popup-scheme.js');
  assert.ok(source.includes(STYLE_ID),
    `client.js не содержит STYLE_ID '${STYLE_ID}' из lib/popup-scheme.js`);
});

test('guard: client.js регистрируется под именем пакета и слушает theme/change', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // Контракт шаблона decoration: id фабрики = имя пакета; ресурс через
  // ctx.effect/ctx.on; тема читается опционально (может отсутствовать).
  assert.ok(source.includes("id: 'dsh-tinyasr-voice'"),
    'client.js регистрирует фабрику не под именем пакета dsh-tinyasr-voice');
  assert.ok(source.includes("'theme/change'"),
    "client.js не подписан на событие 'theme/change'");
  assert.ok(source.includes('ctx.effect('),
    'client.js не регистрирует ресурс через ctx.effect');
  assert.ok(source.includes('ctx.on('),
    'client.js не использует ctx.on для подписки');
});