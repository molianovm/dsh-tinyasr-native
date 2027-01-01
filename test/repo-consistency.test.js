/**
 * Guard'ы согласованности репозитория (retro 2026-12-30): механические
 * рассогласования, которые ревью однажды отловилось руками (glob-тестов,
 * version, files), теперь ловит детерминированный check. Три контракта:
 * именование/покрытие тест-файлов, синхронность version, покрытие files.
 *
 * Тикет #20 (спека #13) расширил контракты под маркет-дистрибуцию:
 * имя пакета dsh-tinyasr-native и отсутствие старого имени в манифесте/README,
 * engines.dsh ^0.4.0-rc.1 (guard уже был), files-покрытие packaged-layout
 * бинарников (контракт пути — packagedAdapterRelPath из #14, тот же источник,
 * что у ci-workflow.test.js: workflow кладёт, резолвер читает, files пакует)
 * и витрины (screenshots.json + его пути, docs/DETAIL*.md, assets/icon.png).
 * Идентификатор провайдера tinyasr-voice в коде легитимен (GLOSSARY) и
 * под проверку на старое имя пакета не попадает.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packagedAdapterRelPath } from '../lib/tinyasr-provider.js';
// Единый источник списка таргетов packaged-layout — упаковщик (тикет #17):
// тесты не дублируют literal-список (фикс ревью). Импорт из scripts/ —
// устоявшаяся конвенция: pack-release.test.js импортирует packRelease
// оттуда же; отдельный общий модуль не создаём — одна константа, одна индирекция лишняя.
import { RELEASE_TARGETS, targetToPlatformArch } from '../scripts/pack-release.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));
const readme = read('README.md');

/** Старое имя пакета (переименование — тикет #19); в манифесте/README не встречается. */
const OLD_PACKAGE_NAME = 'dsh-tinyasr-voice';

/** Старые diag-идентификаторы клиентской половины (хвост переименования #19; фикс ревью):
 *  в клиентском коде/README не встречаются. Идентификатор провайдера tinyasr-voice
 *  (PROVIDER_ID/info.id) легитимен (GLOSSARY) и под проверку не попадает. */
const OLD_CLIENT_DIAG_IDS = ['__DSH_TINYASR_VOICE_DIAG', 'tinyasrVoiceClient'];

/** Таргеты packaged-layout «платформа-архитектура» (спека #13/#16); единый источник — RELEASE_TARGETS упаковщика; путь — из резолвера #14. */
const PACKAGED_TARGETS = RELEASE_TARGETS.map(([platform, arch]) => `${platform}-${arch}`);

/** Покрытие пути записями package.json files (точное имя или каталог-префикс). */
const covered = (rel) => (pkg.files ?? []).some((entry) =>
  entry === rel || (entry.endsWith('/') && rel.startsWith(entry)));

function walkTestFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkTestFiles(full, out);
    else if (entry.name.endsWith('.test.js')) out.push(full);
  }
  return out;
}

test('globs: каждый тест-файл именован по конвенции node и покрыт scripts.test', () => {
  const files = walkTestFiles(join(ROOT, 'test'));
  assert.ok(files.length >= 8, `неожиданно мало тест-файлов: ${files.length}`);
  // Скрипт тестов — рекурсивный glob по конвенции *.test.js: зависимость от
  // дефисных glob'ов (инцидент provider.test.js vs provider-*.js) исключена.
  const script = pkg.scripts?.test ?? '';
  assert.ok(script.includes('test/**/*.test.js'),
    `scripts.test должен быть рекурсивным glob'ом: ${script}`);
  const recursive = script.includes('**');
  for (const file of files) {
    const depth = relative(join(ROOT, 'test'), file).split('\\').length;
    assert.ok(recursive || depth === 1,
      `${relative(ROOT, file)}: вложенный тест-файл требует '**' в scripts.test`);
  }
  assert.ok(readme.includes('test/**/*.test.js'), 'README не содержит команду тестов');
});

test('version: package.json совпадает со статусом README', () => {
  const match = readme.match(/## Статус \(v(\d+\.\d+\.\d+)\)/);
  assert.ok(match, 'в README нет секции «## Статус (vX.Y.Z)»');
  assert.equal(pkg.version, match[1]);
  // Достройка (тикет #20): версия — semver-ядро, секция «Статус» единственна;
  // иначе guard молча сверяется с первым заголовком и расход в других не видит.
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `version не semver-ядро: ${pkg.version}`);
  assert.equal((readme.match(/^## Статус \(v/gm) ?? []).length, 1,
    'в README несколько секций «## Статус (v…)» — guard сверяется только с первой');
});

test('engines: пакет требует DSH ^0.4.0-rc.1 (тикет #15, спека #13)', () => {
  // Контракт спеки #13 (Implementation Decisions): целевая версия — ^0.4.0-rc.1;
  // покрывает rc.1 и финальный 0.4.0, 0.3.x отклоняется хостом с точным требованием.
  assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
});

test('private: пакет публикруем — private не true (тикет #21)', () => {
  // npm publish отклоняет приватные пакеты; снятие private: true — часть
  // deliverable релизного workflow (#21, спека #13: npm-канал дистрибуции).
  assert.ok(pkg.private !== true,
    'package.json содержит private: true — npm publish dsh-tinyasr-native упадёт (тикет #21)');
});

test('name: пакет dsh-tinyasr-native; старое имя пакета отсутствует в манифесте и README', () => {
  // Переименование — тикет #19; идентификатор провайдера tinyasr-voice в коде
  // (PROVIDER_ID/info.id) легитимен и здесь не проверяется (GLOSSARY).
  assert.equal(pkg.name, 'dsh-tinyasr-native', `pkg.name — не dsh-tinyasr-native: ${pkg.name}`);
  assert.ok(!read('package.json').includes(OLD_PACKAGE_NAME),
    `манифест содержит старое имя пакета ${OLD_PACKAGE_NAME}`);
  assert.ok(!readme.includes(OLD_PACKAGE_NAME),
    `README содержит старое имя пакета ${OLD_PACKAGE_NAME}`);
  assert.ok(pkg.repository?.url?.includes('dsh-tinyasr-native'),
    `repository.url не указывает на переименованный репозиторий: ${pkg.repository?.url}`);
});

test('rename: старые diag-идентификаторы клиента отсутствуют в клиентском коде и README (хвост #19)', () => {
  // Хвост переименования тикета #19: клиентская диагностика носит имя пакета
  // dsh-tinyasr-native (__DSH_TINYASR_NATIVE_DIAG / dataset.tinyasrNativeClient),
  // а не старого имени. Новое имя на месте — диагностика молча не удалена.
  const client = read('client.js');
  for (const oldId of OLD_CLIENT_DIAG_IDS) {
    assert.ok(!client.includes(oldId), `client.js всё ещё содержит старый diag-идентификатор ${oldId}`);
    assert.ok(!readme.includes(oldId), `README всё ещё содержит старый diag-идентификатор ${oldId}`);
  }
  assert.ok(client.includes('__DSH_TINYASR_NATIVE_DIAG'),
    'client.js не содержит __DSH_TINYASR_NATIVE_DIAG — клиентская диагностика потеряна');
  assert.ok(client.includes('tinyasrNativeClient'),
    'client.js не содержит dataset.tinyasrNativeClient — клиентская диагностика потеряна');
  assert.ok(readme.includes('__DSH_TINYASR_NATIVE_DIAG'), 'README не описывает __DSH_TINYASR_NATIVE_DIAG');
  assert.ok(readme.includes('tinyasrNativeClient'), 'README не описывает dataset.tinyasrNativeClient');
});

test('files: рантайм-замыкание импортов покрыто package.json files', () => {
  const entries = ['index.js', 'client.js'];
  for (const dir of ['lib', 'models']) {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (name.endsWith('.js')) entries.push(`${dir}/${name}`);
    }
  }
  const importRe = /(?:from\s+|import\s+|require\()\s*['"](\.[^'"]+)['"]/g;
  for (const entry of entries) {
    for (const match of read(entry).matchAll(importRe)) {
      const resolved = resolve(dirname(join(ROOT, entry)), match[1])
        .slice(ROOT.length + 1).replaceAll('\\', '/');
      assert.ok(covered(resolved),
        `импорт ${match[1]} из ${entry} → ${resolved} не покрыт files пакета`);
    }
  }
  assert.ok(covered('index.js') && covered('client.js'),
    'files пакета не покрывает точки входа index.js/client.js');
});

test('files: packaged-layout бинарников покрыт (native/bin, 4 таргета; контракт — packagedAdapterRelPath #14)', () => {
  // Связка контрактов (тикет #20, п.5): ci-workflow.test.js сверяет workflow с
  // packagedAdapterRelPath (CI кладёт бинарник), этот guard — files с тем же
  // packagedAdapterRelPath (упаковка пакует). Расхождение layout-пути ломает оба.
  // Бинарники в git не лежат: пребилды 4 таргетов кладёт CI при упаковке (#17),
  // поэтому проверяется покрытие files, а не наличие каталогов на диске.
  for (const target of PACKAGED_TARGETS) {
    const [platform, arch] = targetToPlatformArch(target);
    const rel = packagedAdapterRelPath(platform, arch);
    assert.ok(rel !== null, `резолвер не знает таргет ${target}`);
    assert.ok(covered(rel),
      `packaged-бинарник ${rel} не покрыт package.json files (добавьте native/bin/ в files)`);
  }
});

test('files: витрина покрыта (screenshots.json и его пути, docs/DETAIL*.md, assets/icon.png)', () => {
  // Каталог читает витрину из пакета (storefront.test.js: «рядом с package.json»),
  // поэтому состав витрины должен попадать в упаковку механически.
  assert.ok(covered('screenshots.json'), 'screenshots.json не покрыт package.json files');
  assert.ok(covered('assets/icon.png'), 'assets/icon.png не покрыт package.json files');
  for (const name of readdirSync(join(ROOT, 'docs'))) {
    if (/^DETAIL.*\.md$/.test(name)) {
      assert.ok(covered(`docs/${name}`), `docs/${name} (detail-документ витрины) не покрыт package.json files`);
    }
  }
  // Пути скриншотов из screenshots.json — файлы пакета, а не только репозитория.
  const parsed = JSON.parse(read('screenshots.json'));
  const list = Array.isArray(parsed) ? parsed : parsed?.screenshots;
  assert.ok(Array.isArray(list), 'screenshots.json — массив путей или объект с полем screenshots');
  for (const entry of list) {
    assert.ok(covered(entry), `скриншот ${entry} (из screenshots.json) не покрыт package.json files`);
  }
});
