/**
 * Детерминированные guard'ы CI-матрицы сборки Нативного адаптера (тикет #16).
 * Контракт workflow проверяется как текст (без YAML-парсера в node-suite):
 *  1. матрица `native` покрывает все четыре таргета packaged-layout
 *     «платформа-архитектура» (win32-x64, darwin-arm64, darwin-x64, linux-x64)
 *     и раскладывает бинарник ровно там, где его ищет резолвер из #14
 *     (`packagedAdapterRelPath` — единственный источник контракта пути);
 *  2. CI клонирует закреплённую ревизию tinyasr, совпадающую с native/README.md;
 *  3. smoke-прогон собранного бинарника (модели + золотая фикстура) задан для
 *     артефактов darwin-arm64 и linux-x64;
 *  4. darwin-x64 собирается кросс-компиляцией с таргета x86_64-apple-darwin
 *     и верификацией архитектуры бинарника (Intel-раннеров у GitHub нет);
 *  5. smoke-скрипт использует ту же ревизию моделей и те же sha256, что
 *     test/native/setup-models.ps1 (единый источник фактов о моделях).
 * Прогон самой матрицы — на GitHub Actions (см. .github/workflows/ci.yml).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packagedAdapterRelPath } from '../lib/tinyasr-provider.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const workflow = read('.github/workflows/ci.yml');
const nativeReadme = read('native/README.md');
const setupModels = read('test/native/setup-models.ps1');
const smokeScriptRel = 'test/native/ci-smoke.sh';

/** Таргеты packaged-layout из спеки #13/#16: каталог «платформа-архитектура». */
const TARGETS = ['win32-x64', 'darwin-arm64', 'darwin-x64', 'linux-x64'];

/** Коммит закреплённой ревизии tinyasr из native/README.md (единый источник). */
function pinnedTinyasrRevision() {
  const match = nativeReadme.match(/Коммит:\s*`([0-9a-f]{40})`/);
  assert.ok(match, 'native/README.md не содержит «Коммит: `<sha>`»');
  return match[1];
}

test('workflow: матрица native покрывает все четыре таргета packaged-layout', () => {
  assert.match(workflow, /^ {2}native:/m, 'в ci.yml нет job `native`');
  for (const target of TARGETS) {
    assert.ok(
      workflow.includes(`target-dir: ${target}`),
      `матрица ci.yml не содержит таргет ${target}`,
    );
  }
});

test('workflow: бинарник раскладывается в путь, который читает резолвер (#14)', () => {
  // Контракт пути берётся из реального packagedAdapterRelPath, а не из literal'а в тесте.
  for (const target of TARGETS) {
    const [platform, arch] = target.split('-');
    const rel = packagedAdapterRelPath(platform, arch);
    assert.ok(rel !== null, `резолвер не знает таргет ${target}`);
    assert.equal(dirname(rel).replaceAll('\\', '/'), `native/bin/${target}`);
  }
  // Job кладёт собранный бинарник именно в native/bin/<target-dir> и публикует артефакт.
  assert.ok(
    workflow.includes('native/bin/${{ matrix.target-dir }}'),
    'ci.yml не раскладывает бинарник в native/bin/<target-dir>',
  );
  assert.ok(
    workflow.includes('tinyasr-adapter-${{ matrix.target-dir }}'),
    'ci.yml не публикует артефакт tinyasr-adapter-<target-dir>',
  );
});

test('workflow: CI берёт закреплённую ревизию tinyasr из native/README.md', () => {
  const sha = pinnedTinyasrRevision();
  assert.ok(
    workflow.includes(`https://codeload.github.com/dkaraush/tinyasr/tar.gz/${sha}`),
    `ci.yml не скачивает codeload-тарбол ревизии ${sha} (порядок сборки — native/README.md)`,
  );
  // Каталог engine/tinyasr не коммитится — CI должен распаковать тарбол туда.
  assert.ok(workflow.includes('engine/tinyasr'), 'ci.yml не распаковывает tinyasr в engine/tinyasr');
});

test('workflow: smoke-прогон задан для артефактов darwin-arm64 и linux-x64', () => {
  assert.ok(existsSync(join(ROOT, smokeScriptRel)), `нет скрипта ${smokeScriptRel}`);
  assert.ok(
    workflow.includes(smokeScriptRel),
    'ci.yml не запускает smoke-скрипт на CI-артефактах',
  );
  // Smoke (модели + фикстура) — для нативных macos-arm64/linux-x64 сборок.
  assert.match(workflow, /smoke:\s*full/, 'в матрице нет таргета со smoke: full');
  assert.equal(
    (workflow.match(/smoke:\s*full/g) ?? []).length, 2,
    'smoke: full ожидался ровно у двух таргетов (darwin-arm64, linux-x64)',
  );
});

test('workflow: darwin-x64 cross-собирается и архитектура бинарника верифицируется', () => {
  assert.ok(
    workflow.includes('x86_64-apple-darwin'),
    'ci.yml не собирает таргет x86_64-apple-darwin (Intel-раннеров у GitHub нет)',
  );
  // Cross-бинарник проверяется как настоящий x86_64 Mach-O (`file` + grep), а не имитируется.
  const x64Job = workflow.slice(workflow.indexOf('Verify'));
  assert.match(x64Job, /x86_64/, 'ci.yml не верифицирует архитектуру cross-собранного бинарника');
});

test('smoke-скрипт: ревизия и sha256 моделей совпадают с test/native/setup-models.ps1', () => {
  const script = read(smokeScriptRel);
  const rev = setupModels.match(/\$rev = '([0-9a-f]{40})'/)[1];
  assert.ok(script.includes(rev), `ci-smoke.sh не использует ревизию моделей ${rev}`);
  const shas = [...setupModels.matchAll(/Sha256 = '([0-9a-fA-F]{64})'/g)].map((m) => m[1].toLowerCase());
  assert.equal(shas.length, 3, 'setup-models.ps1: ожидалось три модели');
  for (const sha of shas) {
    assert.ok(script.includes(sha), `ci-smoke.sh не проверяет sha256 модели ${sha}`);
  }
  // Золотая фикстура и эталонный текст — из test/fixtures/README.md (единый источник);
  // текст в README стоит на строке после метки «**Текст (эталон...»**».
  const fixturesReadme = read('test/fixtures/README.md');
  const labelIndex = fixturesReadme.indexOf('**Текст (эталон');
  assert.ok(labelIndex >= 0, 'test/fixtures/README.md не содержит эталонный текст');
  const expected = fixturesReadme.slice(labelIndex).match(/`([^`]+)`/)[1];
  assert.ok(script.includes(expected), 'ci-smoke.sh не сверяет текст с эталоном золотой фикстуры');
  assert.ok(script.includes('10221250944584729444.wav'), 'ci-smoke.sh не использует золотую фикстуру');
});