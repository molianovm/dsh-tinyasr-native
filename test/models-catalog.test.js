/**
 * Контракт-тесты каталога моделей tinyasr (тикет #4, шов: models/catalog.js).
 * Каталог — чистый данные-модуль; здесь проверяются внешние свойства таблицы
 * «язык → семейство», хелперы и первый комплект. Без сети и файловой системы.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MODEL_REPO,
  HF_REVISION,
  FAMILIES,
  SHARED_ASSETS,
  LANGUAGE_TO_FAMILY,
  DEFAULT_FIRST_KIT,
  DEFAULT_CATALOG,
  assetById,
  resolveFamilyId,
  normalizeLanguageCode,
  supportedLanguages,
  buildAssetUrl,
  extractedFileName,
  allAssets,
} from '../models/catalog.js';

const SHA_RE = /^[0-9a-f]{64}$/;

test('каталог: 38 семейств .tzf.gz с валидными sha256 и размерами', () => {
  assert.equal(FAMILIES.length, 38);
  const ids = new Set();
  for (const family of FAMILIES) {
    assert.ok(!ids.has(family.id), `дубликат id семейства: ${family.id}`);
    ids.add(family.id);
    assert.equal(family.sourceFile, `${family.id}.tzf.gz`);
    assert.ok(SHA_RE.test(family.sha256), `плохой sha256 у ${family.id}`);
    assert.ok(Number.isInteger(family.size) && family.size > 0, `плохой размер у ${family.id}`);
    assert.ok(family.label.length > 0, `нет метки у ${family.id}`);
  }
});

test('каталог: общие артефакты tinylid / silero-vad / tinypar', () => {
  const ids = SHARED_ASSETS.map((asset) => asset.id).sort();
  assert.deepEqual(ids, ['silero-vad', 'tinypar', 'tinylid'].sort());
  for (const asset of SHARED_ASSETS) {
    assert.ok(SHA_RE.test(asset.sha256));
    assert.ok(asset.size > 0);
  }
});

test('таблица «язык → семейство» покрывает все 75 языков tinyasr', () => {
  const languages = supportedLanguages();
  assert.equal(languages.length, 75);
  // Ключи — нижний регистр, значения — существующие семейства.
  const familyIds = new Set(FAMILIES.map((f) => f.id));
  for (const code of languages) {
    assert.equal(code, code.toLowerCase());
    const familyId = LANGUAGE_TO_FAMILY[code];
    assert.ok(familyIds.has(familyId), `язык ${code} маппится на несуществующее семейство ${familyId}`);
  }
});

test('каждый язык семейства резолвится в семейство, его покрывающее', () => {
  for (const family of FAMILIES) {
    for (const code of family.languages) {
      const resolved = resolveFamilyId(code);
      const covering = FAMILIES.find((f) => f.languages.includes(code));
      assert.ok(covering !== undefined, `язык ${code} не покрыт ни одним семейством`);
      // Каноническое семейство языка должно покрывать этот язык
      // (для составных семейств канон — отдельное семейство, но язык покрыт).
      assert.ok(resolveFamilyId(code) !== null);
      assert.ok(covering.languages.includes(code));
      // резолв не должен вести на семейство, которое язык не покрывает,
      // за исключением задокументированных составных дублей (en в en-es-it-pt и
      // en-fa, bn в gu-bn-pa-si-or-as): там канонический выбор другой.
      if (resolved !== null) {
        const resolvedFamily = assetById(resolved);
        assert.ok(resolvedFamily.languages.includes(code)
          || ['en', 'fa', 'bn'].includes(code), `язык ${code} → ${resolved} его не покрывает`);
      }
    }
  }
});

test('resolveFamilyId: точные коды, вариантыREGION/письменности, неизвестный язык', () => {
  assert.equal(resolveFamilyId('ru'), 'en-ru-uk');
  assert.equal(resolveFamilyId('en'), 'en-ru-uk');
  assert.equal(resolveFamilyId('uk'), 'en-ru-uk');
  assert.equal(resolveFamilyId('RU'), 'en-ru-uk');
  assert.equal(resolveFamilyId(' pt-BR '), 'en-es-it-pt');
  assert.equal(resolveFamilyId('zh-Hant'), 'zh');
  assert.equal(resolveFamilyId('sr-Latn'), 'bg-sr-hr-bs-sl-mk');
  assert.equal(resolveFamilyId('uz_Cyrl'), 'uz');
  assert.equal(resolveFamilyId('nb'), 'nl-sv-no-da-is-af');
  assert.equal(resolveFamilyId('nn'), 'nl-sv-no-da-is-af');
  assert.equal(resolveFamilyId('no'), 'nl-sv-no-da-is-af');
  assert.equal(resolveFamilyId('xx'), null);
  assert.equal(resolveFamilyId(''), null);
  assert.equal(resolveFamilyId(null), null);
  assert.equal(resolveFamilyId(undefined), null);
});

test('normalizeLanguageCode: базовый канонический код таблицы или null (общая нормализация для провайдера)', () => {
  // Точные коды — без изменений.
  assert.equal(normalizeLanguageCode('ru'), 'ru');
  assert.equal(normalizeLanguageCode('RU'), 'ru');
  assert.equal(normalizeLanguageCode(' pt-BR '), 'pt');
  assert.equal(normalizeLanguageCode('zh-Hant'), 'zh');
  assert.equal(normalizeLanguageCode('sr-Latn'), 'sr');
  assert.equal(normalizeLanguageCode('uz_Cyrl'), 'uz');
  assert.equal(normalizeLanguageCode('nb'), 'nb');
  // Неизвесный/пустой ввод — null (тот же контракт, что у resolveFamilyId).
  assert.equal(normalizeLanguageCode('xx'), null);
  assert.equal(normalizeLanguageCode(''), null);
  assert.equal(normalizeLanguageCode('  '), null);
  assert.equal(normalizeLanguageCode(null), null);
  assert.equal(normalizeLanguageCode(undefined), null);
  // Связь с таблицей: каждый нормализованный код — ключ LANGUAGE_TO_FAMILY.
  for (const code of supportedLanguages()) {
    assert.equal(normalizeLanguageCode(code), code);
  }
});

test('первый комплект: en-ru-uk + tinylid + silero-vad одной операцией', () => {
  assert.deepEqual([...DEFAULT_FIRST_KIT], ['en-ru-uk', 'tinylid', 'silero-vad']);
  for (const id of DEFAULT_FIRST_KIT) {
    assert.ok(assetById(id) !== null, `комплект ссылается на несуществующий артефакт ${id}`);
  }
});

test('buildAssetUrl: resolve-ссылка HuggingFace по закреплённой ревизии', () => {
  const asset = assetById('en-ru-uk');
  const url = buildAssetUrl(asset);
  assert.equal(url, `https://huggingface.co/${MODEL_REPO}/resolve/${HF_REVISION}/models/en-ru-uk.tzf.gz`);
  // Ревизия — git commit sha (40 hex-символов), не sha256.
  assert.match(HF_REVISION, /^[0-9a-f]{40}$/);
  const custom = buildAssetUrl(asset, DEFAULT_CATALOG, 'deadbeef');
  assert.ok(custom.includes('/resolve/deadbeef/'));
});

test('extractedFileName: gunzip заранее — .gz → распакованное имя', () => {
  assert.equal(extractedFileName('en-ru-uk.tzf.gz'), 'en-ru-uk.tzf');
  assert.equal(extractedFileName('tinylid.bin.gz'), 'tinylid.bin');
  assert.equal(extractedFileName('silero_vad.onnx.gz'), 'silero_vad.onnx');
  assert.equal(extractedFileName('tinypar.tpar.gz'), 'tinypar.tpar');
});

test('allAssets: семейства + общие артефакты единым списком', () => {
  assert.equal(allAssets().length, FAMILIES.length + SHARED_ASSETS.length);
  assert.equal(assetById('nonexistent'), null);
});