/**
 * Сетевой smoke-тест менеджера моделей tinyasr (тикет #4).
 *
 * По умолчанию ПРОПУСКАЕТСЯ: реальные загрузки (~38 МиБ на первый комплект)
 * не входят в обычный прогон юнит-тестов. Запуск вручную:
 *   $env:TINYASR_SMOKE = '1'
 *   & "<node>" --test test/models-smoke.test.js
 *
 * Проверяет живьём: первый комплект одной операцией (en-ru-uk + tinylid +
 * silero-vad), распакованные .tzf/.onnx без .gz, sha256 манифестов,
 * повторный прогон — из кэша без сети.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { createModelManager, defaultCacheRoot, ModelManagerError } from '../models/manager.js';
import { assetById, extractedFileName } from '../models/catalog.js';

const SMOKE = process.env.TINYASR_SMOKE === '1';

test('smoke: первый комплект с реального HuggingFace (TINYASR_SMOKE=1)', { skip: !SMOKE ? 'сетевой smoke: задайте TINYASR_SMOKE=1' : false }, async () => {
  let fetches = 0;
  const countingFetcher = (url, init) => {
    fetches += 1;
    console.log(`[smoke] GET ${url}`);
    return globalThis.fetch(url, init);
  };
  const manager = createModelManager({ fetcher: countingFetcher }); // реальный каталог и реальный кэш
  console.log(`[smoke] cacheRoot = ${manager.cacheRoot}`);
  console.log(`[smoke] revision  = ${manager.revision}`);

  const kit = await manager.prepareDefaults();
  // Ролевой объект {model, vad, lid} (finding S13): роли первого комплекта.
  const roleIds = { model: 'en-ru-uk', vad: 'silero-vad', lid: 'tinylid' };
  assert.deepEqual(Object.keys(kit).sort(), ['lid', 'model', 'vad']);
  const firstRunFetches = fetches;

  for (const [role, id] of Object.entries(roleIds)) {
    const artifact = kit[role];
    const asset = assetById(id);
    const dir = join(manager.cacheRoot, id);
    const extracted = extractedFileName(asset.sourceFile);
    assert.ok(existsSync(artifact.path), `${id}: распакованный файл на месте`);
    // .gz не хранится, частичных файлов нет.
    const entries = (await readdir(dir)).sort();
    assert.ok(!entries.some((n) => n.endsWith('.gz')), `${id}: .gz не хранится`);
    assert.ok(entries.every((n) => !n.includes('.part')), `${id}: нет частичных файлов`);

    // Манифест сверяется с реальным файлом (независимый пересчёт sha256).
    const bytes = await readFile(artifact.path);
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    assert.equal(manifest.sha256, actualSha, `${id}: sha256 манифеста совпадает с файлом`);
    assert.equal(manifest.size, bytes.length, `${id}: размер манифеста совпадает`);
    assert.equal(manifest.revision, manager.revision);
    assert.equal(manifest.source.sha256, asset.sha256, `${id}: source.sha256 = LFS oid каталога`);
    console.log(`[smoke] ${id}: ${extracted} ${(bytes.length / 1024 / 1024).toFixed(1)} МиБ, sha256=${manifest.sha256}`);
  }

  // Повторный прогон — всё из кэша, ноль новых загрузок.
  const kit2 = await manager.prepareDefaults();
  assert.equal(fetches, firstRunFetches, 'повторный prepareDefaults не скачивает');
  for (const role of ['model', 'vad', 'lid']) assert.equal(kit2[role].fromCache, true, `${role}: из кэша`);

  console.log(`[smoke] загрузок за первый прогон: ${firstRunFetches}; кэш: ${manager.cacheRoot}`);
});

test('smoke: неизвестная модель даёт понятную not-found без сети', { skip: !SMOKE ? 'сетевой smoke: задайте TINYASR_SMOKE=1' : false }, async () => {
  const manager = createModelManager({ fetcher: () => { throw new Error('сеть не нужна'); } });
  await assert.rejects(() => manager.ensureArtifact('no-such-model'), (e) => e instanceof ModelManagerError && e.code === 'not-found');
});