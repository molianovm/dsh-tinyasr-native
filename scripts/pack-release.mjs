/**
 * Скрипт упаковки релизного артефакта (тикет #17, спека #13):
 *  - .tgz пакета dsh-tinyasr-native: файлы package.json.files + все НАЙДЕННЫЕ
 *    бинарники packaged-layout native/bin/<platform>-<arch>/tinyasr-adapter[.exe]
 *    (контракт пути — packagedAdapterRelPath из lib/tinyasr-provider.js, #14);
 *  - SHA256SUMS.txt рядом с архивом: суммы всех файлов архива в shasum-формате
 *    («<sha256-hex>  <путь>», пути — пути внутри архива: префикс package/,
 *    стандартная практика GitHub-release — `shasum -c SHA256SUMS.txt` работает
 *    из корня распаковки);
 *  - имя ассета БЕЗ версии (dsh-tinyasr-native.tgz) — протокол «без версии»
 *    спеки #13: URL releases/latest/download не протухает на каждый релиз.
 *
 * Чистый Node (ESM), без зависимостей и bash-утилит: tar пишется вручную
 * (ustar + gzip через node:zlib), mtime зафиксирован, записи отсортированы —
 * упаковка детерминирована (два прогона одного корня дают байт-в-байт тот же
 * .tgz; проверяет test/pack-release.test.js).
 *
 * Шов для тестов: инъекция `root` и `outDir` (по образцу cacheRoot в
 * models/manager.js) — запуск упаковки во временном каталоге с подставными
 * бинарниками без моков файловой системы.
 *
 * CLI:  node scripts/pack-release.mjs [--root <каталог>] [--out <каталог>] [--require-all]
 *   --root <dir>       корень пакета (по умолчанию — корень репозитория);
 *   --out <dir>        каталог артефактов (по умолчанию <root>/dist);
 *   --require-all      релизный прогон: упасть, если найден не весь четыре
 *                      таргета packaged-layout. Бинарники собирает CI
 *                      (.github/workflows/native-build.yml, тикет #16); локально
 *                      native/bin пуст — полный релизный прогон это зона #21.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { packagedAdapterRelPath } from '../lib/tinyasr-provider.js';

/** Таргеты packaged-layout «платформа-архитектура» (спека #13/#16). */
export const RELEASE_TARGETS = Object.freeze([
  ['win32', 'x64'],
  ['darwin', 'arm64'],
  ['darwin', 'x64'],
  ['linux', 'x64'],
]);

/**
 * Строковый таргет «платформа-архитектура» ('win32-x64') → кортеж
 * [platform, arch]. Обратная операция к выводу из RELEASE_TARGETS: единый
 * источник формата строки таргета — call sites не повторяют split('-')
 * (фикс ревью: дублирование списка таргетов в тестах и хелпер).
 * @param target - строка вида «платформа-архитектура».
 * @returns [platform, arch].
 */
export function targetToPlatformArch(target) {
  const index = target.indexOf('-');
  if (index <= 0 || index === target.length - 1) {
    throw new Error(`Таргет '${target}' не в формате «платформа-архитектура» (например win32-x64).`);
  }
  return [target.slice(0, index), target.slice(index + 1)];
}

/** Корень репозитория по расположению скрипта (scripts/..). */
export function defaultRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

/** sha256 буфера в hex. */
function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Рекурсивный обход каталога: относительные пути (прямые слэши) всех файлов. */
function walkDir(root, dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkDir(root, full, out);
    else if (entry.isFile()) out.push(full.slice(root.length + 1).replaceAll('\\', '/'));
  }
  return out;
}

/**
 * Развернуть одну запись package.json.files в список файлов (относительных
 * путей пакета): каталог («lib/») — рекурсивно, glob («locale/*.json») — по
 * сегментам, файл — как есть. Отсутствующий путь пропускается (локально
 * native/bin пуст — бинарники приносит CI); бинарники упаковываются
 * отдельным сканом таргетов ниже.
 */
function expandFilesEntry(root, entry) {
  if (entry.endsWith('/')) {
    const dir = join(root, entry);
    return existsSync(dir) ? walkDir(root, dir) : [];
  }
  if (entry.includes('*')) {
    const segments = entry.split('/');
    let current = [''];
    for (const segment of segments) {
      const next = [];
      for (const base of current) {
        const dir = join(root, base);
        if (!existsSync(dir)) continue;
        if (segment.includes('*')) {
          const re = new RegExp(`^${segment.split('*').map(escapeRegExp).join('[^/]*')}$`);
          for (const name of readdirSync(dir)) {
            if (re.test(name)) next.push(join(base, name));
          }
        } else if (existsSync(join(dir, segment))) {
          next.push(join(base, segment));
        }
      }
      current = next;
    }
    return current.filter((p) => statSync(join(root, p)).isFile())
      .map((p) => p.replaceAll('\\', '/'));
  }
  return existsSync(join(root, entry)) ? [entry.replaceAll('\\', '/')] : [];
}

/**
 * Скан packaged-layout: какие из четырёх таргетов присутствуют в native/bin.
 * Путь бинарника — из контракта резолвера (packagedAdapterRelPath, #14),
 * а не из literal'а: CI (#16) и упаковщик (#17) ссылаются на один источник.
 */
export function scanTargets(root) {
  const found = [];
  const missing = [];
  for (const [platform, arch] of RELEASE_TARGETS) {
    const target = `${platform}-${arch}`;
    const rel = packagedAdapterRelPath(platform, arch);
    (existsSync(join(root, rel)) ? found : missing).push(target);
  }
  return { found: found.sort(), missing: missing.sort() };
}

/** Заголовок ustar для обычного файла: имя, режим, фиксированный mtime, checksum. */
function tarHeader(name, size, mode) {
  const header = Buffer.alloc(512);
  const writeOctal = (offset, length, value) => {
    header.write(value.toString(8).padStart(length - 1, '0'), offset, length - 1, 'ascii');
    header[offset + length - 1] = 0;
  };
  header.write(name, 0, 100, 'utf8');
  writeOctal(100, 8, mode);        // mode
  writeOctal(108, 8, 0);           // uid
  writeOctal(116, 8, 0);           // gid
  writeOctal(124, 12, size);       // size
  writeOctal(136, 12, 0);          // mtime: фиксирован — детерминированность
  header.write('0', 156, 1, 'ascii'); // typeflag: обычный файл
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  header.write('root', 265, 4, 'ascii');
  header.write('root', 277, 4, 'ascii');
  header.fill(0x20, 148, 156);     // checksum: пробелы при вычислении
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/** Режим файла в архиве: бинарники адаптера — исполняемые. */
function modeFor(rel) {
  return rel.startsWith('native/bin/') ? 0o755 : 0o644;
}

/**
 * Упаковать релизный артефакт.
 * @param options.root - корень пакета; по умолчанию корень репозитория.
 * @param options.outDir - каталог артефактов; по умолчанию <root>/dist.
 * @param options.requireAllTargets - релизный прогон: упасть, если найден не
 *   весь четыре таргета packaged-layout (по умолчанию false — упаковка с
 *   честным отчётом об отсутствующих).
 * @returns { tgzPath, sumsPath, tgzName, tgzSha256, files, foundTargets, missingTargets }.
 */
export async function packRelease(options = {}) {
  const root = resolve(options.root ?? defaultRoot());
  const outDir = resolve(options.outDir ?? join(root, 'dist'));
  const manifestPath = join(root, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`В корне пакета ${root} нет package.json — упаковывать нечего.`);
  }
  const pkg = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (typeof pkg.name !== 'string' || pkg.name === '') {
    throw new Error('package.json без поля name — имя ассета не определить.');
  }

  const { found, missing } = scanTargets(root);
  if (options.requireAllTargets === true && missing.length > 0) {
    throw new Error(
      `Релизная упаковка требует все четыре таргета packaged-layout; отсутствуют: ${missing.join(', ')}. `
      + 'Бинарники собирает CI (.github/workflows/native-build.yml, тикет #16) — прогоните релиз на CI-артефактах.');
  }

  // Состав архива: files-покрытие манифеста + все найденные бинарники
  // (даже если files манифеста не покрывают native/bin — контракт #17).
  const entries = new Set();
  for (const entry of pkg.files ?? []) {
    for (const rel of expandFilesEntry(root, entry)) entries.add(rel);
  }
  entries.add('package.json'); // npm-конвенция: манифест всегда в архиве
  for (const target of found) {
    const [platform, arch] = targetToPlatformArch(target);
    entries.add(packagedAdapterRelPath(platform, arch));
  }
  const files = [...entries].sort();

  // Tar (ustar, префикс package/ как у npm-тарболов) + SHA256SUMS.txt.
  const blocks = [];
  const sums = [];
  for (const rel of files) {
    const data = readFileSync(join(root, rel));
    blocks.push(tarHeader(`package/${rel}`, data.length, modeFor(rel)));
    blocks.push(data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding > 0) blocks.push(Buffer.alloc(padding));
    // Пути сумм — пути внутри архива (префикс package/, как у tar-записей выше):
    // `shasum -c SHA256SUMS.txt` работает из корня распаковки (фикс ревью).
    sums.push(`${sha256Hex(data)}  package/${rel}`);
  }
  blocks.push(Buffer.alloc(1024)); // конец архива: два нулевых блока
  const tgz = gzipSync(Buffer.concat(blocks), { level: 9 });

  mkdirSync(outDir, { recursive: true });
  const tgzName = `${pkg.name}.tgz`; // БЕЗ версии — протокол «без версии» спеки #13
  const tgzPath = join(outDir, tgzName);
  writeFileSync(tgzPath, tgz);
  const sumsPath = join(outDir, 'SHA256SUMS.txt');
  writeFileSync(sumsPath, `${sums.sort().join('\n')}\n`, 'utf8');

  return {
    tgzPath,
    sumsPath,
    tgzName,
    tgzSha256: sha256Hex(tgz),
    files,
    foundTargets: found,
    missingTargets: missing,
  };
}

/** CLI-обвязка: --root/--out/--require-all, русская сводка в stdout. */
async function main(argv) {
  let root = null;
  let outDir = null;
  let requireAllTargets = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') { root = argv[++i]; }
    else if (arg === '--out') { outDir = argv[++i]; }
    else if (arg === '--require-all') { requireAllTargets = true; }
    else throw new Error(`Неизвестный аргумент CLI: ${arg}`);
  }
  const result = await packRelease({
    ...(root !== null ? { root } : {}),
    ...(outDir !== null ? { outDir } : {}),
    requireAllTargets,
  });
  console.log(`Упаковка: ${result.tgzName} (${result.files.length} файлов) → ${result.tgzPath}`);
  console.log(`SHA256: ${result.tgzSha256}`);
  console.log(`Суммы:  ${result.sumsPath}`);
  console.log(`Таргеты packaged-layout: найдены ${result.foundTargets.join(', ') || '(нет)'}`);
  if (result.missingTargets.length > 0) {
    console.log(`ВНИМАНИЕ: отсутствуют таргеты ${result.missingTargets.join(', ')} `
      + '(локально native/bin пуст — бинарники собирает CI; релизный прогон требует --require-all на CI-артефактах).');
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message ?? String(error));
    process.exitCode = 1;
  });
}
