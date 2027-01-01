/**
 * Детерминированные guard'ы CI-матрицы сборки Нативного адаптера (тикет #16).
 * Контракт workflow проверяется как текст (без YAML-парсера в node-suite):
 *  1. матрица `native` покрывает все четыре таргета packaged-layout
 *     «платформа-архитектура» (win32-x64, darwin-arm64, darwin-x64, linux-x64):
 *     win32-x64 и linux-x64 — матрица, darwin-arm64 и darwin-x64 — один джоб
 *     `native-darwin` на ОДНОМ macOS-раннере; бинарник раскладывается ровно там,
 *     где его ищет резолвер из #14 (`packagedAdapterRelPath` — единственный
 *     источник контракта пути);
 *  2. CI клонирует закреплённую ревизию tinyasr, совпадающую с native/README.md;
 *  3. smoke-прогон собранного бинарника (модели + золотая фикстура) задан для
 *     артефактов darwin-arm64 (прямым шагом native-darwin) и linux-x64 (матрица);
 *  4. darwin-x64 собирается кросс-компиляцией с таргета x86_64-apple-darwin на
 *     том же arm64-раннере и верифицируется по архитектуре Mach-O (Intel-
 *     раннеров у GitHub нет); macOS-джобов РОВНО ОДИН (инцидент 2027-01-01:
 *     два конкурентных macOS-джоба голодали по 15 минут и отменялись — пул
 *     выдавал прогону только один macOS-раннер);
 *  5. smoke-скрипт использует ту же ревизию моделей и те же sha256, что
 *     test/native/setup-models.ps1 (единый источник фактов о моделях).
 * Прогон самой матрицы — на GitHub Actions (см. .github/workflows/native-build.yml).
 * Тикет #21: матрица вынесена в переиспользуемый workflow native-build.yml
 * (workflow_call) — единый источник для ci.yml и release.yml; guard'ы читают
 * native-build.yml, а ci.yml проверяется на вызов этого workflow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packagedAdapterRelPath } from '../lib/tinyasr-provider.js';
// Единый источник списка таргетов packaged-layout — упаковщик (тикет #17):
// тесты не дублируют literal-список (фикс ревью). Импорт из scripts/ —
// устоявшаяся конвенция: pack-release.test.js импортирует packRelease
// оттуда же; отдельный общий модуль не создаём — одна константа, одна индирекция лишняя.
import { RELEASE_TARGETS, targetToPlatformArch } from '../scripts/pack-release.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const workflow = read('.github/workflows/native-build.yml');
const ciWorkflow = read('.github/workflows/ci.yml');
const nativeReadme = read('native/README.md');
const setupModels = read('test/native/setup-models.ps1');
const smokeScriptRel = 'test/native/ci-smoke.sh';

/** Таргеты packaged-layout из спеки #13/#16: каталог «платформа-архитектура» (строковый вид RELEASE_TARGETS). */
const TARGETS = RELEASE_TARGETS.map(([platform, arch]) => `${platform}-${arch}`);

/** Коммит закреплённой ревизии tinyasr из native/README.md (единый источник). */
function pinnedTinyasrRevision() {
  const match = nativeReadme.match(/Коммит:\s*`([0-9a-f]{40})`/);
  assert.ok(match, 'native/README.md не содержит «Коммит: `<sha>`»');
  return match[1];
}

test('workflow: native-build.yml покрывает все четыре таргета packaged-layout', () => {
  assert.match(workflow, /^ {2}native:/m, 'в native-build.yml нет job `native`');
  // win32-x64 и linux-x64 — матрица; darwin-arm64 и darwin-x64 — один джоб
  // native-darwin на одном macOS-раннере (инцидент 2027-01-01: два
  // конкурентных macOS-джоба матрицы голодали по 15 минут и отменялись).
  for (const target of ['win32-x64', 'linux-x64']) {
    assert.ok(
      workflow.includes(`target-dir: ${target}`),
      `матрица native-build.yml не содержит таргет ${target}`,
    );
  }
  assert.match(workflow, /^ {2}native-darwin:/m, 'в native-build.yml нет job `native-darwin`');
  const darwinJob = workflow.slice(workflow.indexOf('\n  native-darwin:'));
  for (const target of ['darwin-arm64', 'darwin-x64']) {
    assert.ok(
      darwinJob.includes(`native/bin/${target}`),
      `native-darwin не раскладывает бинарник в native/bin/${target}`,
    );
    assert.ok(
      darwinJob.includes(`name: tinyasr-adapter-${target}`),
      `native-darwin не публикует артефакт tinyasr-adapter-${target}`,
    );
  }
});

test('workflow: macOS-джобов РОВНО ОДИН (пул выдавал прогону один macOS-раннер — инцидент 2027-01-01)', () => {
  // Четыре прогона подряд (runs 53162393433, 53165156214, 53170427552 и др.):
  // из двух конкурентных macOS-джобов один получал раннер, второй висел в
  // queued ровно 15 минут и отменялся (runner=-, 0 выполненных шагов).
  // Darwin-сборки объединены в один джоб — НЕ возвращать второй macOS-джоб
  // (ни разнесением по таргетам, ни распараллеливанием): guard краснеет.
  const macosJobCount =
    (workflow.match(/runs-on:\s*macos-latest/g) ?? []).length +
    (workflow.match(/os:\s*macos-latest/g) ?? []).length;
  assert.equal(macosJobCount, 1,
    `в native-build.yml ожидался ровно один macOS-джоб, найдено ${macosJobCount} — риск голодания 15 минут (инцидент 2027-01-01)`);
});

test('workflow: ci.yml вызывает переиспользуемую матрицу native-build.yml', () => {
  // Тикет #21: релизный workflow и ci.yml ссылаются на один источник матрицы —
  // дублирование 100 строк matrix в release.yml исключено.
  assert.match(ciWorkflow, /^ {2}native:/m, 'в ci.yml нет job `native`');
  assert.ok(
    ciWorkflow.includes('uses: ./.github/workflows/native-build.yml'),
    'ci.yml не вызывает ./.github/workflows/native-build.yml (единый источник матрицы)',
  );
});

test('workflow: бинарник раскладывается в путь, который читает резолвер (#14)', () => {
  // Контракт пути берётся из реального packagedAdapterRelPath, а не из literal'а в тесте.
  for (const target of TARGETS) {
    const [platform, arch] = targetToPlatformArch(target);
    const rel = packagedAdapterRelPath(platform, arch);
    assert.ok(rel !== null, `резолвер не знает таргет ${target}`);
    assert.equal(dirname(rel).replaceAll('\\', '/'), `native/bin/${target}`);
  }
  // Job кладёт собранный бинарник именно в native/bin/<target-dir> и публикует артефакт.
  assert.ok(
    workflow.includes('native/bin/${{ matrix.target-dir }}'),
    'native-build.yml не раскладывает бинарник в native/bin/<target-dir>',
  );
  assert.ok(
    workflow.includes('tinyasr-adapter-${{ matrix.target-dir }}'),
    'native-build.yml не публикует артефакт tinyasr-adapter-<target-dir>',
  );
});

test('workflow: CI берёт закреплённую ревизию tinyasr из native/README.md', () => {
  const sha = pinnedTinyasrRevision();
  assert.ok(
    workflow.includes(`https://codeload.github.com/dkaraush/tinyasr/tar.gz/${sha}`),
    `native-build.yml не скачивает codeload-тарбол ревизии ${sha} (порядок сборки — native/README.md)`,
  );
  // Каталог engine/tinyasr не коммитится — CI должен распаковать тарбол туда.
  assert.ok(workflow.includes('engine/tinyasr'), 'native-build.yml не распаковывает tinyasr в engine/tinyasr');
});

test('workflow: smoke-прогон задан для артефактов darwin-arm64 и linux-x64', () => {
  assert.ok(existsSync(join(ROOT, smokeScriptRel)), `нет скрипта ${smokeScriptRel}`);
  assert.ok(
    workflow.includes(smokeScriptRel),
    'native-build.yml не запускает smoke-скрипт на CI-артефактах',
  );
  // linux-x64 — через матрицу (smoke: full); darwin-arm64 — прямым шагом
  // native-darwin (нативная arm64-сборка на macOS-раннере).
  assert.equal(
    (workflow.match(/smoke:\s*full/g) ?? []).length, 1,
    'smoke: full в матрице ожидался ровно у linux-x64 (darwin-arm64 smoke-ит прямым шагом native-darwin)',
  );
  const darwinJob = workflow.slice(workflow.indexOf('\n  native-darwin:'));
  assert.ok(darwinJob.includes(smokeScriptRel),
    'native-darwin не запускает smoke-скрипт для arm64-сборки');
  assert.ok(darwinJob.includes('aarch64-apple-darwin'),
    'native-darwin не собирает и не smoke-ит aarch64-apple-darwin');
});

test('workflow: darwin-x64 cross-собирается и архитектура бинарника верифицируется', () => {
  const darwinJob = workflow.slice(workflow.indexOf('\n  native-darwin:'));
  assert.ok(
    darwinJob.includes('x86_64-apple-darwin'),
    'native-darwin не собирает таргет x86_64-apple-darwin (Intel-раннеров у GitHub нет)',
  );
  // Cross-бинарник проверяется как настоящий x86_64 Mach-O (`file` + grep), а не имитируется.
  const verifyIdx = darwinJob.indexOf('Verify cross-build architecture');
  assert.ok(verifyIdx >= 0,
    'native-darwin не содержит шаг Verify cross-build architecture');
  assert.match(darwinJob.slice(verifyIdx), /x86_64/,
    'native-darwin не верифицирует архитектуру cross-собранного бинарника');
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

// ---------------------------------------------------------------------------
// Релизный workflow (тикет #21, спека #13): один тег v* запускает сборку четырёх
// бинарников (переиспользуемая матрица native-build.yml), сверку тега с version
// package.json (фикс ревью), упаковку .tgz + SHA256SUMS.txt (--require-all),
// публикацию npm-пакета (секрет NPM_TOKEN через NODE_AUTH_TOKEN) и
// GitHub Release с ассетами БЕЗ версии в имени (протокол latest/download).
// Контракт проверяется как текст — без YAML-парсера в node-suite (конвенция
// этого файла); имена ассетов выводятся из package.json (упаковщик называет
// архив `${pkg.name}.tgz`), поэтому смена имени пакета красит guard вместе
// с workflow, а не расходится молча.
// ---------------------------------------------------------------------------
const RELEASE_WORKFLOW_REL = '.github/workflows/release.yml';
const pkgManifest = JSON.parse(read('package.json'));

test('release: workflow существует и триггерится тегом v* (push.tags)', () => {
  assert.ok(existsSync(join(ROOT, RELEASE_WORKFLOW_REL)),
    `нет ${RELEASE_WORKFLOW_REL} (тикет #21)`);
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.match(wf, /on:[\s\S]*?push:[\s\S]*?tags:[\s\S]*?-\s*'v\*'/,
    'release.yml не триггерится тегом v* (push.tags: \'v*\')');
});

test('release: сборка бинарников — через native-build.yml, артефакты в packaged-layout', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(wf.includes('uses: ./.github/workflows/native-build.yml'),
    'release.yml не вызывает native-build.yml (дублирование матрицы исключено)');
  for (const target of TARGETS) {
    assert.ok(wf.includes(`tinyasr-adapter-${target}`),
      `release.yml не скачивает артефакт tinyasr-adapter-${target}`);
    assert.ok(wf.includes(`path: native/bin/${target}`),
      `release.yml не раскладывает ${target} в packaged-layout native/bin/${target}`);
  }
});

test('release: упаковка вызывает упаковщик с --require-all (релизный прогон)', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(wf.includes('node scripts/pack-release.mjs --require-all'),
    'release.yml не вызывает упаковщик с --require-all (scripts/pack-release.mjs, #17)');
});

test('release: публикация npm использует секрет NPM_TOKEN (без дубля env)', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(wf.includes('secrets.NPM_TOKEN'),
    'release.yml не использует secrets.NPM_TOKEN (публикация под личным аккаунтом)');
  assert.ok(wf.includes('NODE_AUTH_TOKEN'),
    'release.yml не передаёт NODE_AUTH_TOKEN (аутентификация npm-реестра)');
  // Фикс ревью: npm publish аутентифицируется по NODE_AUTH_TOKEN; отдельный
  // env NPM_TOKEN — дубль, удалён (не возвращать).
  assert.ok(!/^\s+NPM_TOKEN:/m.test(wf),
    'release.yml содержит дубль env NPM_TOKEN — аутентификация npm publish идёт через NODE_AUTH_TOKEN');
});

test('release: npm-аутентификация прописана в .npmrc (NODE_AUTH_TOKEN без маппинга npm игнорирует → ENEEDAUTH)', () => {
  // Инцидент 2027-01-01 (run 53169173896): env NODE_AUTH_TOKEN установлен, но
  // npm читает токен только из .npmrc — publish падал с ENEEDAUTH при валидном
  // токене (whoami 200 проверен локально). Маппинт обязателен в publish-job'е.
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(/npm config set \/\/registry\.npmjs\.org\/:_authToken/.test(wf) ||
      /registry-url:/.test(wf),
    'release.yml: нет маппинга NODE_AUTH_TOKEN в .npmrc (npm config set ... _authToken или setup-node registry-url) — publish упадёт с ENEEDAUTH');
});

test('release: npm publish с явным относительным путём ./dist/... (без префикса npm примет аргумент за git-спеку)', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(/run: npm publish "\.\/dist\//.test(wf),
    'release.yml: npm publish должен получить путь "./dist/<tgz>" — аргумент без ./ npm интерпретирует как git/registry-спеку (ls-remote ssh://git@github.com/... и publickey-отказ)');
});

test('release: тег сверяется с version package.json (защита от тихого publish чужой версии)', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  // Защита от тихого publish версии X под тегом vY (например v0.3.1 + version
  // 0.3.0): шаг сверки обязан стоять в package-job'е (publish зависит от
  // package) и ронять workflow при расхождении.
  const stepIdx = wf.indexOf('- name: Verify tag == package.json version');
  assert.ok(stepIdx >= 0,
    'release.yml не содержит шаг «Verify tag == package.json version» (защита от тихого publish чужой версии под тегом)');
  const nextStep = wf.indexOf('\n      - ', stepIdx + 1);
  const body = wf.slice(stepIdx, nextStep === -1 ? wf.length : nextStep);
  assert.ok(body.includes('github.ref_name'),
    'сверка тега не использует github.ref_name (тег, запустивший workflow)');
  assert.ok(body.includes('package.json'),
    'сверка тега не сравнивает тег с version из package.json');
  assert.ok(body.includes('exit 1'),
    'сверка тега не прерывает workflow при расхождении (exit 1)');
  assert.ok(stepIdx < wf.indexOf('\n  publish:'),
    'сверка тега стоит после publish-job — npm publish не прикрыт сверкой');
});

test('release: GitHub Release с ассетами без версии в имени (протокол спеки #13)', () => {
  const wf = read(RELEASE_WORKFLOW_REL);
  assert.ok(wf.includes(`dist/${pkgManifest.name}.tgz`),
    `release.yml не прикрепляет ассет dist/${pkgManifest.name}.tgz (имя без версии)`);
  assert.ok(wf.includes('dist/SHA256SUMS.txt'),
    'release.yml не прикрепляет ассет dist/SHA256SUMS.txt');
  assert.ok(wf.includes('gh release create'),
    'release.yml не создаёт GitHub Release (gh release create)');
  assert.match(wf, /permissions:\s*\n\s+contents:\s*write/,
    'release.yml не даёт permissions: contents: write (публикация Release)');
  // Имя тега/версии не должно попадать в имя файла ассета — протокол «без версии».
  assert.ok(!/ref_name[^\n]*\.tgz/.test(wf),
    'в имени ассета замечена интерполяция тега/версии — протокол «без версии» нарушен');
});

test('ci: push-триггер отфильтрован по веткам — тег v* не запускает ci вместе с release', () => {
  // Инцидент 2027-01-01: пуш тега триггернул ci и release одновременно, две
  // матрицы за раз переполнили пул macOS-раннеров (два джоба зависли в queued
  // и были отменены). Тег должен вести ТОЛЬКО release.yml.
  const head = ciWorkflow.slice(0, ciWorkflow.indexOf('\njobs:'));
  assert.ok(/push:\s*\n\s+branches:/.test(head),
    'ci.yml: on.push не отфильтрован по branches — тег v* запустит ci поверх release');
  // И вторая половина инцидента: матрица не должна стартовать на пушах в ветки
  // (конфликт за macOS-раннеры с релизным прогоном).
  const nativeJob = ciWorkflow.slice(ciWorkflow.indexOf('\n  native:'));
  assert.ok(/if:\s*github\.event_name != 'push'/.test(nativeJob),
    'ci.yml: job native запускается и на push — конфликт за macOS-раннеры с release');
});
