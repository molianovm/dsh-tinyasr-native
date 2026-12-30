/**
 * Контракт-тесты менеджера моделей tinyasr (тикет #4, шов: models/manager.js).
 *
 * Инъекции: `fetcher` (фейковый загрузчик вместо сети), `catalog` (маленький
 * каталог с фейковыми .gz через zlib.gzipSync), `cacheRoot` (временная папка).
 * Реальной сети и реального каталога тесты не касаются.
 *
 * Тикет #7: детерминированный cleanup временных каталогов (`rmrf` с повтором на
 * транзиентных ошибках Windows — ENOTEMPTY/EBUSY гонка с антивирусом/индексатором);
 * шов — сама функция-хелпер с инъекцией `rmImpl` (по образцу инъекций менеджера).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createModelManager, ModelManagerError, defaultCacheRoot, defaultSpeechDataRoot } from '../models/manager.js';

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** Фейковый «артефакт»: распакованное содержимое + его gzip-контейнер. */
function makeArtifact(name, payloadText) {
  const payload = Buffer.from(payloadText, 'utf8');
  const gz = gzipSync(payload);
  return {
    id: name,
    sourceFile: `${name}.tzf.gz`,
    label: `фейковое семейство ${name}`,
    languages: [],
    sha256: sha256Hex(gz),
    size: gz.length,
    payload,
    gz,
  };
}

/** Маленький каталог для тестов: два семейства + tinylid/silero-vad. */
function makeFixture() {
  const enRuUk = makeArtifact('en-ru-uk', 'fake-model-bytes-en-ru-uk');
  const fa = makeArtifact('fa', 'fake-model-bytes-fa');
  const tinylid = { ...makeArtifact('tinylid', 'fake-tinylid'), sourceFile: 'tinylid.bin.gz' };
  const silero = { ...makeArtifact('silero-vad', 'fake-silero'), sourceFile: 'silero_vad.onnx.gz' };
  const catalog = {
    repo: 'test/tinyasr',
    revision: 'a1b2c3d4e5f60123456789abcdef0123456789ab',
    families: [enRuUk, fa],
    sharedAssets: [tinylid, silero],
    languageToFamily: { en: 'en-ru-uk', ru: 'en-ru-uk', uk: 'en-ru-uk', fa: 'fa' },
  };
  return { catalog, assets: { enRuUk, fa, tinylid, silero } };
}

/** Фейковый загрузчик: отдаёт заранее заготовленные байты по url. */
function makeFetcher(routes) {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (route === undefined) return { ok: false, status: 404, body: Readable.from([]) };
    if (route instanceof Error) throw route;
    return { ok: true, status: 200, body: Readable.from([route]) };
  };
  return { fetcher, calls };
}

async function tempCacheRoot(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-t4-'));
  t.after(() => rmrf(dir));
  return dir;
}

/** Транзиентные ошибки ФС Windows, при которых cleanup осмысленно повторять. */
const RETRYABLE_RM_CODES = new Set(['ENOTEMPTY', 'EBUSY', 'EPERM', 'ENOTDIR']);

/**
 * Детерминированный cleanup временного каталога (тикет #7): `fs.rm` с
 * recursive+force и повтором на транзиентных ошибках (ENOTEMPTY/EBUSY — гонка
 * удаления с антивирусом/индексатором и с отложенным освобождением хендлов).
 * Всего попыток: 1 + maxRetries; нетранзиентная ошибка пробрасывается сразу.
 * @param dir - каталог на удаление.
 * @param options.rmImpl - реализация rm (инъекция для тестов; по умолчанию fs.rm).
 * @param options.maxRetries - число повторов (по умолчанию 10).
 * @param options.retryDelay - пауза между попытками, мс (по умолчанию 25).
 */
async function rmrf(dir, { rmImpl = rm, maxRetries = 10, retryDelay = 25 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rmImpl(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!RETRYABLE_RM_CODES.has(error?.code) || attempt >= maxRetries) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
}

test('успешная загрузка: скачивание + распаковка + манифест, .gz не хранится', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const { enRuUk } = assets;
  const url = `https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${enRuUk.sourceFile}`;
  const { fetcher, calls } = makeFetcher({ [url]: enRuUk.gz });
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  const result = await manager.ensureArtifact('en-ru-uk');

  assert.deepEqual(calls, [url], 'загрузчик вызван ровно один раз по URL ревизии');
  assert.equal(result.id, 'en-ru-uk');
  assert.equal(result.fromCache, false);
  assert.equal(result.path, join(cacheRoot, 'en-ru-uk', 'en-ru-uk.tzf'));

  // Распакованный артефакт на месте и побайтово равен исходному payload.
  const extracted = await readFile(result.path);
  assert.deepEqual(extracted, enRuUk.payload);

  // .gz НЕ хранится: в каталоге артефакта только распакованный файл и манифест.
  const dirEntries = (await readdir(join(cacheRoot, 'en-ru-uk'))).sort();
  assert.deepEqual(dirEntries, ['en-ru-uk.tzf', 'manifest.json']);
  assert.ok(!existsSync(join(cacheRoot, 'en-ru-uk', 'en-ru-uk.tzf.gz')));
  // Никаких частичных файлов не осталось.
  assert.ok(dirEntries.every((name) => !name.includes('.part')));

  // Манифест: sha256/размер распакованного артефакта + source про .gz.
  const manifest = JSON.parse(await readFile(join(cacheRoot, 'en-ru-uk', 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest, {
    file: 'en-ru-uk.tzf',
    sha256: sha256Hex(enRuUk.payload),
    size: enRuUk.payload.length,
    revision: catalog.revision,
    source: { file: enRuUk.sourceFile, sha256: enRuUk.sha256, size: enRuUk.size },
  });
});

test('cache-hit: повторная подготовка не обращается к сети', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const url = `https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.enRuUk.sourceFile}`;
  const { fetcher, calls } = makeFetcher({ [url]: assets.enRuUk.gz });
  const first = createModelManager({ cacheRoot, fetcher, catalog });
  const initial = await first.ensureArtifact('en-ru-uk');

  // Новый менеджер (новая сессия) на том же кэше — сети быть не должно.
  const second = createModelManager({ cacheRoot, fetcher, catalog });
  const hit = await second.ensureArtifact('en-ru-uk');

  assert.equal(calls.length, 1, 'второй вызов не должен качать');
  assert.equal(hit.fromCache, true);
  assert.equal(hit.path, initial.path);
  assert.deepEqual(JSON.parse(await readFile(join(cacheRoot, 'en-ru-uk', 'manifest.json'), 'utf8')), initial.manifest);
});

test('defaultCacheRoot: каталог данных DSH, а не папка плагина', () => {
  const root = defaultCacheRoot();
  assert.equal(root, join(defaultSpeechDataRoot(), 'tinyasr', 'models'));
  assert.match(defaultSpeechDataRoot(), /[\\/]\.dsh[\\/]speech-to-text$/);
  // Папка плагина в путь кэша не входит.
  assert.ok(!root.includes('dsh-tinyasr-native'));
});

test('сбой сети → понятная ошибка network и повтор скачивает заново', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const url = `https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.enRuUk.sourceFile}`;
  const netError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  let mode = 'fail';
  const calls = [];
  const fetcher = async (u) => {
    calls.push(u);
    if (mode === 'fail') throw netError;
    return { ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  await assert.rejects(
    () => manager.ensureArtifact('en-ru-uk'),
    (error) => {
      assert.ok(error instanceof ModelManagerError, 'ошибка менеджера');
      assert.equal(error.code, 'network');
      assert.match(error.message, /сбой сети/i);
      assert.match(error.message, /повтор/i, 'подсказка повторить');
      assert.match(error.message, /ECONNRESET/);
      return true;
    },
  );
  // Частичных файлов не осталось.
  const dirEntries = existsSync(join(cacheRoot, 'en-ru-uk')) ? await readdir(join(cacheRoot, 'en-ru-uk')) : [];
  assert.ok(dirEntries.every((name) => !name.includes('.part')));

  // Повтор: сеть починилась — та же команда скачивает успешно.
  mode = 'ok';
  const result = await manager.ensureArtifact('en-ru-uk');
  assert.equal(calls.length, 2);
  assert.equal(result.fromCache, false);
  assert.deepEqual(await readFile(result.path), assets.enRuUk.payload);
});

test('невалидный sha256 → понятная ошибка integrity, файл не сохранён, повтор помогает', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  // Валидный gzip, но ДРУГОЕ содержимое → sha256/размер не совпадут с каталогом.
  const wrongGz = gzipSync(Buffer.from('podmenennoe-soderzhimoe', 'utf8'));
  let mode = 'wrong';
  const fetcher = async () => ({ ok: true, status: 200, body: Readable.from([mode === 'wrong' ? wrongGz : assets.enRuUk.gz]) });
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  await assert.rejects(
    () => manager.ensureArtifact('en-ru-uk'),
    (error) => {
      assert.ok(error instanceof ModelManagerError);
      assert.equal(error.code, 'integrity');
      assert.match(error.message, /целостност|sha256/i);
      assert.match(error.message, /повтор/i);
      return true;
    },
  );
  // Битый файл не сохранён как артефакт: распакованного .tzf и манифеста нет.
  assert.ok(!existsSync(join(cacheRoot, 'en-ru-uk', 'en-ru-uk.tzf')));
  assert.ok(!existsSync(join(cacheRoot, 'en-ru-uk', 'manifest.json')));
  assert.ok(!(await readdir(join(cacheRoot, 'en-ru-uk'))).some((n) => n.includes('.part')));

  mode = 'right';
  const result = await manager.ensureArtifact('en-ru-uk');
  assert.equal(result.fromCache, false);
  assert.deepEqual(await readFile(result.path), assets.enRuUk.payload);
});

test('HTTP-ошибка сервера → код http с понятным сообщением', async (t) => {
  const { catalog } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const fetcher = async () => ({ ok: false, status: 503, body: Readable.from([]) });
  const manager = createModelManager({ cacheRoot, fetcher, catalog });
  await assert.rejects(
    () => manager.ensureArtifact('en-ru-uk'),
    (error) => {
      assert.equal(error.code, 'http');
      assert.match(error.message, /503/);
      return true;
    },
  );
});

test('битый кэш: повреждённый файл → ошибка integrity + удаление, повтор скачивает заново', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  let downloads = 0;
  const fetcher = async () => {
    downloads += 1;
    return { ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });
  await manager.ensureArtifact('en-ru-uk');
  assert.equal(downloads, 1);

  // Порчим распакованный файл (повреждение кэша).
  await writeFile(join(cacheRoot, 'en-ru-uk', 'en-ru-uk.tzf'), 'musor');

  await assert.rejects(
    () => manager.ensureArtifact('en-ru-uk'),
    (error) => {
      assert.equal(error.code, 'integrity');
      assert.match(error.message, /повреждён/i);
      assert.match(error.message, /удалён/i);
      return true;
    },
  );
  // Битый артефакт удалён из кэша.
  assert.ok(!existsSync(join(cacheRoot, 'en-ru-uk')));

  // Повторная подготовка скачивает заново.
  const result = await manager.ensureArtifact('en-ru-uk');
  assert.equal(downloads, 2);
  assert.equal(result.fromCache, false);
  assert.deepEqual(await readFile(result.path), assets.enRuUk.payload);
});

test('битый манифест кэша → понятная ошибка integrity, каталог удаляется', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const fetcher = async () => ({ ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) });
  const manager = createModelManager({ cacheRoot, fetcher, catalog });
  await manager.ensureArtifact('en-ru-uk');
  await writeFile(join(cacheRoot, 'en-ru-uk', 'manifest.json'), '{ не json');

  await assert.rejects(
    () => manager.ensureArtifact('en-ru-uk'),
    (error) => {
      assert.equal(error.code, 'integrity');
      assert.match(error.message, /манифест/i);
      return true;
    },
  );
  assert.ok(!existsSync(join(cacheRoot, 'en-ru-uk')));
});

test('inspect: кэш до/после и повреждение видны без скачивания', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  let downloads = 0;
  const fetcher = async () => {
    downloads += 1;
    return { ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  assert.equal((await manager.inspect('en-ru-uk')).cached, false);
  await manager.ensureArtifact('en-ru-uk');
  const hit = await manager.inspect('en-ru-uk');
  assert.equal(hit.cached, true);
  assert.equal(downloads, 1);

  await writeFile(join(cacheRoot, 'en-ru-uk', 'en-ru-uk.tzf'), 'musor');
  const broken = await manager.inspect('en-ru-uk');
  assert.equal(broken.cached, false);
  assert.match(broken.reason, /повреждение/i);
  assert.equal(downloads, 1, 'inspect не качает');
});

test('prepareDefaults: первый комплект (en-ru-uk + tinylid + silero-vad) одной операцией', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const gzByUrl = new Map([
    [`https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.enRuUk.sourceFile}`, assets.enRuUk.gz],
    [`https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.tinylid.sourceFile}`, assets.tinylid.gz],
    [`https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.silero.sourceFile}`, assets.silero.gz],
  ]);
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    const body = gzByUrl.get(url);
    if (body === undefined) return { ok: false, status: 404, body: Readable.from([]) };
    return { ok: true, status: 200, body: Readable.from([body]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  const kit = await manager.prepareDefaults();

  // Ролевой объект {model, vad, lid} (finding S13 фикс-ревью): провайдер
  // не хардкодит ключи семейства — роли приходят от менеджера.
  assert.deepEqual(Object.keys(kit).sort(), ['lid', 'model', 'vad'], 'Ролевой объект {model, vad, lid}');
  assert.equal(calls.length, 3, 'три файла одной операцией');
  for (const role of ['model', 'vad', 'lid']) {
    assert.equal(kit[role].fromCache, false);
    assert.ok(existsSync(kit[role].path), `${role}: распакованный файл на месте`);
  }
  assert.equal(kit.model.id, 'en-ru-uk');
  assert.equal(kit.vad.id, 'silero-vad');
  assert.equal(kit.lid.id, 'tinylid');
  assert.deepEqual(await readFile(kit.model.path), assets.enRuUk.payload);
  assert.deepEqual(await readFile(kit.vad.path), assets.silero.payload);
  assert.deepEqual(await readFile(kit.lid.path), assets.tinylid.payload);

  // Повторный prepareDefaults — всё из кэша, ноль загрузок.
  const again = await manager.prepareDefaults();
  assert.equal(calls.length, 3, 'повтор не скачивает');
  for (const role of ['model', 'vad', 'lid']) assert.equal(again[role].fromCache, true);
});

test('дедупликация: параллельные ensure одного артефакта → одно скачивание', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  let downloads = 0;
  const fetcher = async () => {
    downloads += 1;
    await new Promise((resolve) => setTimeout(resolve, 20)); // окно гонки
    return { ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  const [a, b, c] = await Promise.all([
    manager.ensureArtifact('en-ru-uk'),
    manager.ensureArtifact('en-ru-uk'),
    manager.ensureArtifact('en-ru-uk'),
  ]);
  assert.equal(downloads, 1, 'три параллельных вызова — одно скачивание');
  assert.equal(a.path, b.path);
  assert.equal(b.path, c.path);
  assert.deepEqual(await readFile(a.path), assets.enRuUk.payload);
});

test('ensureLanguage: код языка → каноническое семейство; неизвестный язык → not-found', async (t) => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await tempCacheRoot(t);
  const url = `https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${assets.enRuUk.sourceFile}`;
  const fetcher = async () => ({ ok: true, status: 200, body: Readable.from([assets.enRuUk.gz]) });
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  const ru = await manager.ensureLanguage('ru');
  assert.equal(ru.id, 'en-ru-uk');
  const en = await manager.ensureLanguage('en');
  assert.equal(en.id, 'en-ru-uk');
  assert.equal(en.path, ru.path, 'en и ru — одно семейство, одно скачивание');

  await assert.rejects(
    () => manager.ensureLanguage('xx'),
    (error) => {
      assert.ok(error instanceof ModelManagerError);
      assert.equal(error.code, 'not-found');
      assert.match(error.message, /xx/);
      return true;
    },
  );
  await assert.rejects(
    () => manager.ensureArtifact('nonexistent-model'),
    (error) => {
      assert.equal(error.code, 'not-found');
      return true;
    },
  );
});

test('модуль и конструктор без побочных эффектов: каталог кэша не создаётся до скачивания', async (t) => {
  const { catalog } = makeFixture();
  const cacheRoot = join(await tempCacheRoot(t), 'ещё', 'не', 'существует');
  const fetcher = async () => { throw new Error('сеть не нужна'); };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });

  const probe = await manager.inspect('en-ru-uk');
  assert.equal(probe.cached, false);
  assert.ok(!existsSync(cacheRoot), 'inspect/конструктор не создают каталоги');
});

// --- Тикет #7: детерминированный cleanup временных каталогов (шов: rmrf) -----------

/** Фейковый rm: первые `failTimes` вызовов падают с кодом `code`, дальше — настоящий rm. */
function flakyRm(failTimes, code = 'ENOTEMPTY') {
  let calls = 0;
  const rmImpl = async (path, options) => {
    calls += 1;
    if (calls <= failTimes) throw Object.assign(new Error(`_cleanup_${code}: ${path}`), { code });
    return rm(path, options);
  };
  return { rmImpl, calls: () => calls };
}

test('cleanup: rmrf повторяет транзиентный ENOTEMPTY и в итоге удаляет каталог', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-t7-cleanup-'));
  await mkdir(join(dir, 'en-ru-uk'), { recursive: true });
  await writeFile(join(dir, 'en-ru-uk', 'en-ru-uk.tzf'), 'x');
  await writeFile(join(dir, 'manifest.json'), '{}');

  const { rmImpl, calls } = flakyRm(2);
  await rmrf(dir, { rmImpl, maxRetries: 5, retryDelay: 1 });

  assert.equal(calls(), 3, 'два ENOTEMPTY + один успешный вызов');
  assert.ok(!existsSync(dir), 'каталог удалён целиком');
});

test('cleanup: rmrf не ретраит нетранзиентные ошибки — падает сразу', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-t7-cleanup-'));
  const { rmImpl, calls } = flakyRm(Number.POSITIVE_INFINITY, 'EACCES');
  await assert.rejects(
    () => rmrf(dir, { rmImpl, maxRetries: 5, retryDelay: 1 }),
    (error) => error.code === 'EACCES',
  );
  assert.equal(calls(), 1, 'нетранзиентная ошибка — без повторов');
  await rm(dir, { recursive: true, force: true });
});

test('cleanup: rmrf сдаётся после maxRetries и пробрасывает ошибку', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-t7-cleanup-'));
  const { rmImpl, calls } = flakyRm(Number.POSITIVE_INFINITY); // ENOTEMPTY вечно
  await assert.rejects(
    () => rmrf(dir, { rmImpl, maxRetries: 3, retryDelay: 1 }),
    (error) => error.code === 'ENOTEMPTY',
  );
  assert.equal(calls(), 4, 'первый вызов + 3 повтора');
  await rm(dir, { recursive: true, force: true });
});
