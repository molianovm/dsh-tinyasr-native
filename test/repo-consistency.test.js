/**
 * Guard'ы согласованности репозитория (retro 2026-12-30): механические
 * рассогласования, которые ревью однажды отловилось руками (glob-тестов,
 * version, files), теперь ловит детерминированный check. Три контракта:
 * именование/покрытие тест-файлов, синхронность version, покрытие files.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));
const readme = read('README.md');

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
});

test('engines: пакет требует DSH ^0.4.0-rc.1 (тикет #15, спека #13)', () => {
  // Контракт спеки #13 (Implementation Decisions): целевая версия — ^0.4.0-rc.1;
  // покрывает rc.1 и финальный 0.4.0, 0.3.x отклоняется хостом с точным требованием.
  assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
});

test('files: рантайм-замыкание импортов покрыто package.json files', () => {
  const files = pkg.files ?? [];
  const covered = (rel) => files.some((entry) =>
    entry === rel || (entry.endsWith('/') && rel.startsWith(entry)));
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
