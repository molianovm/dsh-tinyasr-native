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
  resolveLanguageName, isRussian, fallbackNamesFor, FALLBACK_NAMES, FALLBACK_NAMES_EN,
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

test('isRussian: гейт снапшота только для ru-локалей', () => {
  assert.equal(isRussian('ru'), true);
  assert.equal(isRussian('ru-RU'), true);
  assert.equal(isRussian('RU'), true);
  assert.equal(isRussian('de'), false);
  assert.equal(isRussian(null), false);
});

test('resolveLanguageName: локальная лестница — снапшот только для ru/en локалей', () => {
  const dnEn = displayNamesFor('en');
  const hole = { of: () => undefined }; // дыра ICU сборки браузера (случай 'ba')
  // ru UI + дыра ICU → ru-снапшот.
  assert.equal(resolveLanguageName('ba', 'ru', hole), 'башкирский');
  assert.equal(resolveLanguageName('ba', 'ru-RU', hole), 'башкирский');
  // en UI + дыра ICU → en-снапшот.
  assert.equal(resolveLanguageName('ba', 'en', hole), 'Bashkir');
  assert.equal(resolveLanguageName('ba', 'en-US', hole), 'Bashkir');
  // прочие локали: снапшот не включается — голый код (продуктовое решение).
  assert.equal(resolveLanguageName('ba', 'de', hole), undefined);
  assert.equal(resolveLanguageName('ba', 'fr', hole), undefined);
  // код вне снапшота → undefined (голый код), в любой локали.
  assert.equal(resolveLanguageName('xx', 'en', hole), undefined);
  // без локали гейт выключен: снапшот не включается (старый контракт).
  assert.equal(resolveLanguageName('ba', null, hole), undefined);
  // живая ICU локали UI приоритетнее снапшота.
  assert.equal(resolveLanguageName('de', 'en', dnEn), 'German');
});

test('fallbackNamesFor: карта по локали, null для прочих', () => {
  assert.equal(fallbackNamesFor('ru'), FALLBACK_NAMES);
  assert.equal(fallbackNamesFor('ru-RU'), FALLBACK_NAMES);
  assert.equal(fallbackNamesFor('en'), FALLBACK_NAMES_EN);
  assert.equal(fallbackNamesFor('en-US'), FALLBACK_NAMES_EN);
  assert.equal(fallbackNamesFor('de'), null);
  assert.equal(fallbackNamesFor('fr'), null);
  assert.equal(fallbackNamesFor(null), null);
  assert.equal(fallbackNamesFor(''), null);
});

test('languageLabel c локалью: подпись по лестнице, без имени — голый код', () => {
  const hole = { of: () => undefined };
  assert.equal(languageLabel('ba', hole, 'ru'), `ba${LABEL_SEPARATOR}башкирский`);
  assert.equal(languageLabel('ba', hole, 'en-US'), `ba${LABEL_SEPARATOR}Bashkir`);
  // Прочие локали: снапшот не включается — голый код.
  assert.equal(languageLabel('ba', hole, 'de'), 'ba');
  // Контракт без локали (старые вызовы): резерв — код, снапшот не включается.
  assert.equal(languageLabel('de', null), 'de');
  assert.ok(FALLBACK_NAMES.ba === 'башкирский');
  assert.ok(FALLBACK_NAMES_EN.ba === 'Bashkir');
});
