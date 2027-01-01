/**
 * Шов упаковки релизного артефакта (тикет #17, спека #13 «Шов 3»): запуск
 * packRelease ВО ВРЕМЕННОМ каталоге с подставными бинарниками всех четырёх
 * платформ packaged-layout. Файловая система не мокируется — временный
 * каталог на реальной ФС, инъекция корня (по образцу cacheRoot в models/manager.js).
 *
 * Проверяется внешнее поведение:
 *  1. имя ассета БЕЗ версии (dsh-tinyasr-native.tgz — протокол «без версии»
 *     спеки #13, чтобы latest/download не протухал);
 *  2. состав .tgz: файлы пакета по package.json.files + все четыре бинарника
 *     native/bin/<platform>-<arch>/tinyasr-adapter[.exe] (контракт пути —
 *     packagedAdapterRelPath из lib/tinyasr-provider.js, тикет #14);
 *  3. SHA256SUMS.txt: суммы всех файлов архива в shasum-формате
 *     («<sha256-hex>  <путь>»); пути — пути внутри архива (префикс package/:
 *     `shasum -c SHA256SUMS.txt` работает из корня распаковки — фикс ревью),
 *     набор путей согласован с составом;
 *  4. детерминированность: повторная упаковка того же корня даёт тот же .tgz;
 *  5. честный отчёт об отсутствующих таргетах: missingTargets/foundTargets и
 *     отказ при requireAllTargets (релизный прогон требует все 4 — зона #21).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// Единый источник списка таргетов packaged-layout — тот же упаковщик (тикет #17):
// тесты не дублируют literal-список (фикс ревью). Независимость проверяемого
// свойства сохранена: состав .tgz сверяется с фактическим архивом (parseTarGz +
// expandFilesEntries из контракта package.json), а не с тем же списком упаковщика.
import { packRelease, RELEASE_TARGETS, targetToPlatformArch } from '../scripts/pack-release.mjs';
import { packagedAdapterRelPath } from '../lib/tinyasr-provider.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readText = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const pkg = JSON.parse(readText('package.json'));

/** Таргеты packaged-layout «платформа-архитектура» (спека #13/#16; строковый вид RELEASE_TARGETS). */
const TARGETS = RELEASE_TARGETS.map(([platform, arch]) => `${platform}-${arch}`);

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Независимое разворачивание files-записей package.json в список файлов
 * (каталоги рекурсивно, glob «locale/*.json» по сегментам). Реализация теста,
 * а не кода: ожидаемый состав архива выводится из контракта package.json,
 * а не из коллектора скрипта.
 */
function expandFilesEntries() {
  const out = [];
  const add = (rel) => { if (!out.includes(rel)) out.push(rel); };
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = full.slice(ROOT.length + 1).replaceAll('\\', '/');
      if (entry.isDirectory()) walk(full);
      else add(rel);
    }
  };
  for (const entry of pkg.files ?? []) {
    if (entry.endsWith('/')) {
      const dir = join(ROOT, entry);
      if (existsSync(dir)) walk(dir); // локально native/bin может отсутствовать
    } else if (entry.includes('*')) {
      // одиночный glob по имени файла в родителе (конвенция files npm: locale/*.json)
      const segments = entry.split('/');
      const parent = join(ROOT, ...segments.slice(0, -1));
      const pattern = segments.at(-1);
      const [pre, post] = pattern.split('*');
      for (const name of readdirSync(parent)) {
        if (name.startsWith(pre) && name.endsWith(post)) add(join(...segments.slice(0, -1), name).replaceAll('\\', '/'));
      }
    } else if (existsSync(join(ROOT, entry))) {
      add(entry);
    }
  }
  add('package.json'); // npm-конвенция: манифест всегда в архиве
  return out.sort();
}

/** Копия каталога src в dest (только файлы, без пропусков). */
function copyInto(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const rel of src) {
    const from = join(ROOT, rel);
    const to = join(dest, rel);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
  }
}

/** Временный корень-копия пакета с подставными бинарниками указанных таргетов. */
function makeTempPackageRoot(targets) {
  const root = resolve(mkdtempSafe(), 'package');
  copyInto(expandFilesEntries(), root); // package.json — часть пакета, копируется
  mkdirSync(join(root, 'native'), { recursive: true });
  for (const target of targets) {
    const [platform, arch] = targetToPlatformArch(target);
    const rel = packagedAdapterRelPath(platform, arch);
    mkdirSync(join(root, dirname(rel)), { recursive: true });
    writeFileSync(join(root, rel), Buffer.from(`tinyasr-adapter-dummy ${target}\n`, 'utf8'));
  }
  return root;
}

function mkdtempSafe() {
  const dir = join(tmpdir(), `pack-release-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Разбор gzip-тарбала (ustar): Map «путь → содержимое». */
function parseTarGz(gzBuf) {
  const tar = gunzipSync(gzBuf);
  const files = new Map();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break; // конец архива (два нулевых блока)
    const name = header.toString('utf8', 0, 100).replace(/\0[\s\S]*$/, '');
    const size = parseInt(header.toString('ascii', 124, 136).replace(/\0[\s\S]*$/, '').trim(), 8);
    files.set(name, Buffer.from(tar.subarray(offset + 512, offset + 512 + size)));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** Строки SHA256SUMS.txt: [{ sha256, path }] в формате shasum «<hex>  <путь>». */
function parseSums(text) {
  return text.trim().split('\n').map((line) => {
    const m = line.match(/^([0-9a-f]{64}) {2}(\S.*)$/);
    assert.ok(m, `строка SHA256SUMS.txt не в формате «<sha256>  <путь>»: ${line}`);
    return { sha256: m[1], path: m[2] };
  });
}

test('упаковка во временный каталог с четырьмя бинарниками: состав .tgz и SHA256SUMS.txt', async () => {
  const work = mkdtempSafe();
  try {
    const root = makeTempPackageRoot(TARGETS);
    const outDir = join(work, 'out');
    const result = await packRelease({ root, outDir });

    // 1. Имя ассета БЕЗ версии (протокол «без версии» спеки #13).
    assert.equal(result.tgzName, 'dsh-tinyasr-native.tgz');
    assert.ok(!result.tgzName.includes(pkg.version),
      `имя ассета не должно содержать версию: ${result.tgzName}`);
    assert.ok(existsSync(result.tgzPath), 'файл .tgz не создан');
    assert.ok(existsSync(result.sumsPath), 'SHA256SUMS.txt не создан');

    // 2. Состав архива: package/ + файлы по files + все четыре бинарника.
    const tar = parseTarGz(readFileSync(result.tgzPath));
    const expected = expandFilesEntries().map((rel) => `package/${rel}`);
    for (const target of TARGETS) {
      const [platform, arch] = targetToPlatformArch(target);
      expected.push(`package/${packagedAdapterRelPath(platform, arch)}`);
    }
    expected.sort();
    assert.deepEqual([...tar.keys()].sort(), expected,
      'состав .tgz не совпал с ожидаемым (files-покрытие + 4 бинарника)');

    // Подставные бинарники попадают в архив байт в байт.
    for (const target of TARGETS) {
      const [platform, arch] = targetToPlatformArch(target);
      const entry = tar.get(`package/${packagedAdapterRelPath(platform, arch)}`);
      assert.ok(entry, `в архиве нет бинарника ${target}`);
      assert.equal(entry.toString('utf8'), `tinyasr-adapter-dummy ${target}\n`);
    }

    // Ключевые файлы пакета на месте.
    for (const rel of ['package/index.js', 'package/client.js', 'package/package.json',
      'package/docs/DETAIL.md', 'package/docs/DETAIL.ru.md', 'package/screenshots.json',
      'package/assets/icon.png', 'package/README.md', 'package/LICENSE', 'package/NOTICE.md',
      'package/cordis.patch.yml', 'package/locale/en.json', 'package/locale/ru.json']) {
      assert.ok(tar.has(rel), `в архиве нет ${rel}`);
    }

    // 3. SHA256SUMS.txt: суммы всех файлов архива; пути — пути ВНУТРИ архива
    //    (префикс package/: `shasum -c SHA256SUMS.txt` работает из корня
    //    распаковки — фикс ревью). Независимость сохранена: хеши пересчитаны
    //    из фактического содержимого архива, пути сверены с составом .tgz.
    const sums = parseSums(readFileSync(result.sumsPath, 'utf8'));
    const tarPaths = [...tar.keys()].sort();
    assert.deepEqual(sums.map((s) => s.path).sort(), tarPaths,
      'набор путей в SHA256SUMS.txt не совпал с составом архива (пути — пути архива: префикс package/)');
    for (const { sha256, path } of sums) {
      assert.equal(sha256, sha256Hex(tar.get(path)),
        `sha256 файла ${path} в SHA256SUMS.txt не совпал с содержимым архива`);
    }
    assert.equal(result.files.length, tarPaths.length, 'число файлов в результате != составу архива');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('детерминированность: повторная упаковка того же корня даёт тот же .tgz', async () => {
  const work = mkdtempSafe();
  try {
    const root = makeTempPackageRoot(TARGETS);
    const a = await packRelease({ root, outDir: join(work, 'a') });
    const b = await packRelease({ root, outDir: join(work, 'b') });
    assert.equal(sha256Hex(readFileSync(a.tgzPath)), sha256Hex(readFileSync(b.tgzPath)),
      'два прогона упаковки дали разные .tgz — артефакт недетерминирован');
    assert.equal(readFileSync(a.sumsPath, 'utf8'), readFileSync(b.sumsPath, 'utf8'),
      'два прогона упаковки дали разные SHA256SUMS.txt');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('отсутствующие таргеты: честный отчёт и отказ при requireAllTargets', async () => {
  const work = mkdtempSafe();
  try {
    // Только два таргета из четырёх: остальное — честный отчёт, не молчание.
    const root = makeTempPackageRoot(['win32-x64', 'linux-x64']);
    const result = await packRelease({ root, outDir: join(work, 'partial') });
    assert.deepEqual(result.foundTargets, ['linux-x64', 'win32-x64']);
    assert.deepEqual(result.missingTargets, ['darwin-arm64', 'darwin-x64']);

    const tar = parseTarGz(readFileSync(result.tgzPath));
    const binRels = [...tar.keys()].filter((n) => n.includes('native/bin/')).sort();
    assert.deepEqual(binRels, [
      'package/native/bin/linux-x64/tinyasr-adapter',
      'package/native/bin/win32-x64/tinyasr-adapter.exe',
    ], 'в .tgz Packaging попали не только найденные бинарники');

    // Релизный прогон (requireAllTargets) обязан упасть, перечислив отсутствующие таргеты.
    await assert.rejects(
      () => packRelease({ root, outDir: join(work, 'strict'), requireAllTargets: true }),
      /darwin-arm64.*darwin-x64|darwin-x64.*darwin-arm64/,
      'requireAllTargets не сообщил об отсутствующих таргетах',
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
