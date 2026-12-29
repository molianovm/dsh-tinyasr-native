/**
 * Контракт-тесты enhancement'а имён языков (issue #10; шов:
 * lib/language-names.js — чистая логика без DOM). Intl в Node имеет полный
 * ICU, поэтому русские и английские имена проверяются напрямую.
 * Запуск: node --test test/language-names.test.js.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LABEL_SEPARATOR, FALLBACK_LOCALE, needsRewrite, pickLocale, displayNamesFor, languageLabel,
} from '../lib/language-names.js';

test('needsRewrite: только когда текст равен коду', () => {
  assert.equal(needsRewrite('de', 'de'), true);
  assert.equal(needsRewrite('  de  ', 'de'), true);
  assert.equal(needsRewrite('немецкий', 'de'), false);
  assert.equal(needsRewrite('', 'de'), false);
  assert.equal(needsRewrite('de', ''), false);
  assert.equal(needsRewrite(undefined, 'de'), false);
});

test('pickLocale: первый непустой кандидат побеждает, резерв — ru', () => {
  assert.equal(pickLocale('ru-RU', 'en'), 'ru-RU');
  assert.equal(pickLocale('', undefined, 'en'), 'en');
  assert.equal(pickLocale(), FALLBACK_LOCALE);
  assert.equal(FALLBACK_LOCALE, 'ru');
});

test('displayNamesFor: движок с полным ICU возвращает экземпляр', () => {
  const dn = displayNamesFor('ru');
  assert.ok(dn instanceof Intl.DisplayNames);
  assert.equal(dn.of('de'), 'немецкий');
  assert.equal(dn.of('fr'), 'французский');
});

test('languageLabel: «код — имя» на языке UI; резерв — код', () => {
  const dn = displayNamesFor('ru');
  assert.equal(languageLabel('de', dn), `de${LABEL_SEPARATOR}немецкий`);
  assert.equal(languageLabel('ru', dn), `ru${LABEL_SEPARATOR}русский`);
  assert.equal(languageLabel('de', null), 'de');
  // Intl бросает RangeError на невалидном синтаксисе — хелпер ловит и отдаёт код.
  assert.equal(languageLabel('!!', dn), '!!');
  // Слабый ICU (Node ≥ 24) может вернуть описательное имя для кривого региона —
  // это приемлемо; важно, что хелпер не бросает и отдаёт строку.
  assert.equal(typeof languageLabel('zz-ZZ-invalid', dn), 'string');
});

test('languageLabel en: имена на английском', () => {
  const dn = displayNamesFor('en');
  assert.equal(languageLabel('de', dn), `de${LABEL_SEPARATOR}German`);
});
