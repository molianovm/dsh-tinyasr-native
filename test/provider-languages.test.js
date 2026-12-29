/**
 * Контракт-тесты тикета #6 «Все языки и догрузка по требованию» (шов: провайдер).
 *
 * Швы те же, что и в provider-real.test.js (тикет #5): провайдер собирается
 * с инъекцией `launchAdapter` (фиктивный адаптер test/lib/fake-adapter.mjs)
 * и `modelManager`; маршрутизация проверяется по логам запросов фиктивного
 * адаптера. Для догрузки по требованию используется НАСТОЯЩИЙ менеджер
 * моделей (models/manager.js) с инъекциями `fetcher`/`catalog`/`cacheRoot`
 * (паттерн test/models-*.test.js): реальная сеть в юнит-тестах запрещена
 * (корпоративный TLS-перехват).
 *
 * Опциональный сетевой smoke догрузки — за env-флагом TINYASR_ONDEMAND_SMOKE=1
 * (в дефолтный прогон не входит).
 *
 * Запуск: node --test test/provider-*.js из папки плагина.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createTinyAsrProvider, TinyAsrProviderError } from '../lib/tinyasr-provider.js';
import { createModelManager } from '../models/manager.js';
import { supportedLanguages } from '../models/catalog.js';
import { LANGUAGES } from '../index.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_ADAPTER = join(TEST_DIR, 'lib', 'fake-adapter.mjs');

// --- Хелперы (те же, что в provider-real.test.js; продублированы, чтобы не
// --- тянуть запуск чужих тестов через импорт тест-файла) --------------------

/** Канонический WAV 16 kHz mono PCM16 с 44-байтовым заголовком. */
function buildWav(dataBytes) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);
  const pcm = Buffer.alloc(dataBytes, 0x7f);
  return new Uint8Array(Buffer.concat([header, pcm]));
}

/** Фиктивный менеджер моделей: пути фиктивны, сеть не трогается. */
function makeFakeManager(overrides = {}) {
  const kit = {
    'en-ru-uk': { id: 'en-ru-uk', path: 'C:\\fake-cache\\en-ru-uk\\en-ru-uk.tzf', manifest: {}, fromCache: true },
    'tinylid': { id: 'tinylid', path: 'C:\\fake-cache\\tinylid\\tinylid.bin', manifest: {}, fromCache: true },
    'silero-vad': { id: 'silero-vad', path: 'C:\\fake-cache\\silero-vad\\silero_vad.onnx', manifest: {}, fromCache: true },
  };
  const calls = [];
  return {
    calls,
    kit,
    async ensureLanguage(language, { signal } = {}) {
      calls.push({ method: 'ensureLanguage', language });
      signal?.throwIfAborted();
      return kit['en-ru-uk'];
    },
    async ensureArtifact(id, { signal } = {}) {
      calls.push({ method: 'ensureArtifact', id });
      signal?.throwIfAborted();
      const asset = kit[id];
      if (asset === undefined) throw new Error(`Неизвестная модель tinyasr: «${id}».`);
      return asset;
    },
    async prepareDefaults({ signal } = {}) {
      calls.push({ method: 'prepareDefaults' });
      signal?.throwIfAborted();
      return { ...kit };
    },
    ...overrides,
  };
}

/** Фиктивный запускатель: вместо tinyasr-adapter.exe — fake-adapter.mjs на Node. */
function makeFakeLauncher(env = {}) {
  const launches = [];
  return {
    launches,
    async launch({ binaryPath, args }) {
      const dir = await mkdtemp(join(tmpdir(), 'tinyasr-t6-fake-'));
      const logPath = join(dir, 'requests.log');
      const proc = spawn(process.execPath, [FAKE_ADAPTER, ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, FAKE_LOG: logPath, ...env },
      });
      launches.push({ binaryPath, args, proc, logPath, dir });
      return proc;
    },
  };
}

async function readRequests(logPath) {
  const text = await readFile(logPath, 'utf8');
  return text.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

async function makeProvider(overrides = {}) {
  const launcher = overrides.launcher ?? makeFakeLauncher(overrides.launcherEnv ?? {});
  const tempDir = overrides.tempDir ?? await mkdtemp(join(tmpdir(), 'tinyasr-t6-tmp-'));
  const provider = createTinyAsrProvider({
    modelManager: overrides.modelManager ?? makeFakeManager(),
    binaryPath: overrides.binaryPath ?? process.execPath,
    launchAdapter: launcher.launch,
    tempDir,
  });
  return { provider, launcher, tempDir };
}

async function cleanup(provider, tempDir) {
  provider.dispose?.();
  await rm(tempDir, { recursive: true, force: true });
}

// --- Фиктивный каталог/загрузчик для догрузки по требованию (паттерн #4) ----

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

/** Фейковый «артефакт»: распакованное содержимое + gzip-контейнер. */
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

/** Маленький каталог: семейство fr-de (fr/de) + общие артефакты. */
function makeFixture() {
  const frDe = makeArtifact('fr-de', 'fake-model-bytes-fr-de');
  const tinylid = { ...makeArtifact('tinylid', 'fake-tinylid'), sourceFile: 'tinylid.bin.gz' };
  const silero = { ...makeArtifact('silero-vad', 'fake-silero'), sourceFile: 'silero_vad.onnx.gz' };
  const catalog = {
    repo: 'test/tinyasr',
    revision: 't6test0000000000000000000000000000000',
    families: [frDe],
    sharedAssets: [tinylid, silero],
    languageToFamily: { fr: 'fr-de', de: 'fr-de' },
  };
  return { catalog, assets: { frDe, tinylid, silero } };
}

/** URL артефакта в фиктивном каталоге (тот же шаблон, что в models/catalog.js). */
function assetUrl(catalog, asset) {
  return `https://huggingface.co/${catalog.repo}/resolve/${catalog.revision}/models/${asset.sourceFile}`;
}

// ---------------------------------------------------------------------------
// Шов 2 (#6): маршрутизация «язык → модель» и канонический код адаптеру.
// ---------------------------------------------------------------------------

test('диктовка на языке вне кэша: ensureLanguage(код) + канонический lang адаптеру', async () => {
  const modelManager = makeFakeManager();
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'de' }, new AbortController().signal);
    // Менеджер моделей запросил семейство немецкого (de → fr-de внутри менеджера).
    assert.ok(modelManager.calls.some((c) => c.method === 'ensureLanguage' && c.language === 'de'));
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].lang, 'de', 'адаптеру уходит канонический код языка');
  } finally {
    await cleanup(provider, tempDir);
  }
});

test('варианты письма сводятся к каноническому коду для адаптера (zh-Hant → zh, pt-BR → pt)', async () => {
  const modelManager = makeFakeManager();
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'zh-Hant' }, new AbortController().signal);
    await provider.transcribe({ audio: buildWav(3200), language: 'pt-BR' }, new AbortController().signal);
    // Менеджер получает исходную подсказку (сам разрешает вариант через resolveFamilyId).
    assert.ok(modelManager.calls.some((c) => c.language === 'zh-Hant'));
    assert.ok(modelManager.calls.some((c) => c.language === 'pt-BR'));
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].lang, 'zh', 'trad-китайский → канонический zh');
    assert.equal(requests[1].lang, 'pt', 'pt-BR → канонический pt');
  } finally {
    await cleanup(provider, tempDir);
  }
});

test('ручной выбор языка переопределяет «Авто»: адаптер перезапущен с моделью семейства', async () => {
  const frDeKit = { id: 'fr-de', path: 'C:\\fake-cache\\fr-de\\fr-de.tzf', manifest: {}, fromCache: false };
  const modelManager = makeFakeManager({
    async ensureLanguage(language, { signal } = {}) {
      modelManager.calls.push({ method: 'ensureLanguage', language });
      signal?.throwIfAborted();
      return language === 'de' ? frDeKit : modelManager.kit['en-ru-uk'];
    },
  });
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    await provider.transcribe({ audio: buildWav(3200), language: 'de' }, new AbortController().signal);
    assert.equal(launcher.launches.length, 2, 'смена семейства — перезапуск адаптера с новой моделью');
    const args = launcher.launches[1].args;
    const modelFlag = args[args.indexOf('--model') + 1];
    assert.equal(modelFlag, frDeKit.path, 'второй запуск — с моделью семейства de');
    const requests = await readRequests(launcher.launches[1].logPath);
    assert.equal(requests[0].lang, 'de', 'ручной выбор переопределяет автоопределение');
  } finally {
    await cleanup(provider, tempDir);
  }
});

test('украинский после русского — одно семейство en-ru-uk, адаптер не перезапускается', async () => {
  const modelManager = makeFakeManager();
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal);
    await provider.transcribe({ audio: buildWav(3200), language: 'uk' }, new AbortController().signal);
    assert.equal(launcher.launches.length, 1, 'ru и uk — одно семейство: резидентный адаптер переиспользуется');
    assert.ok(modelManager.calls.some((c) => c.method === 'ensureLanguage' && c.language === 'uk'));
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.deepEqual(requests.map((r) => r.lang), ['ru', 'uk']);
  } finally {
    await cleanup(provider, tempDir);
  }
});

test('неизвестный код языка → ошибка not-found с русским сообщением', async () => {
  const { catalog } = makeFixture();
  const cacheRoot = await mkdtemp(join(tmpdir(), 'tinyasr-t6-cache-'));
  try {
    const manager = createModelManager({
      cacheRoot,
      catalog,
      fetcher: async () => { throw new Error('сеть при not-found вызываться не должна'); },
    });
    const { provider, tempDir } = await makeProvider({ modelManager: manager });
    try {
      await assert.rejects(
        provider.transcribe({ audio: buildWav(3200), language: 'xx' }, new AbortController().signal),
        (error) => {
          assert.ok(error instanceof TinyAsrProviderError);
          assert.equal(error.code, 'not-found', 'код not-found — стабильный контракт для UI');
          assert.match(error.message, /xx/, 'сообщение называет язык');
          assert.match(error.message, /не входит в таблицу tinyasr/, 'сообщение русское и понятное');
          return true;
        },
      );
    } finally {
      provider.dispose?.();
      await rm(tempDir, { recursive: true, force: true });
    }
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 3 (#6): догрузка по требованию — дедупликация и переиспользование кэша.
// Настоящий менеджер моделей + инъекции fetcher/catalog/cacheRoot (реальной
// сети нет — корпоративный TLS-перехват), фиктивный адаптер — маршрутизация.
// ---------------------------------------------------------------------------

test('догрузка дедуплицируется: две параллельные диктовки нового языка — одно скачивание', async () => {
  const { catalog, assets } = makeFixture();
  const cacheRoot = await mkdtemp(join(tmpdir(), 'tinyasr-t6-cache-'));
  const gzByUrl = new Map([
    [assetUrl(catalog, assets.frDe), assets.frDe.gz],
    [assetUrl(catalog, assets.tinylid), assets.tinylid.gz],
    [assetUrl(catalog, assets.silero), assets.silero.gz],
  ]);
  const downloads = new Map();
  const fetcher = async (url) => {
    downloads.set(url, (downloads.get(url) ?? 0) + 1);
    await new Promise((resolve) => setTimeout(resolve, 20)); // окно гонки
    const body = gzByUrl.get(url);
    if (body === undefined) return { ok: false, status: 404, body: Readable.from([]) };
    return { ok: true, status: 200, body: Readable.from([body]) };
  };
  const manager = createModelManager({ cacheRoot, fetcher, catalog });
  const { provider, launcher, tempDir } = await makeProvider({ modelManager: manager });
  try {
    const count = (asset) => downloads.get(assetUrl(catalog, asset)) ?? 0;
    // Две параллельные диктовки на немецком (семейство fr-de не в кэше).
    const [r1, r2] = await Promise.all([
      provider.transcribe({ audio: buildWav(3200), language: 'de' }, new AbortController().signal),
      provider.transcribe({ audio: buildWav(3200), language: 'de' }, new AbortController().signal),
    ]);
    assert.equal(typeof r1.text, 'string');
    assert.equal(typeof r2.text, 'string');
    for (const asset of [assets.frDe, assets.tinylid, assets.silero]) {
      assert.equal(count(asset), 1, `«${asset.id}»: параллельные диктовки — одно скачивание`);
    }
    assert.equal(launcher.launches.length, 1, 'одно семейство — один резидентный адаптер');
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((r) => r.lang === 'de'));

    // Переиспользование кэша: следующая диктовка на этом семействе (fr) — без сети.
    await provider.transcribe({ audio: buildWav(3200), language: 'fr' }, new AbortController().signal);
    for (const asset of [assets.frDe, assets.tinylid, assets.silero]) {
      assert.equal(count(asset), 1, `«${asset.id}»: кэш переиспользуется, новых загрузок нет`);
    }
    assert.equal(launcher.launches.length, 1, 'то же семейство — адаптер не перезапускается');
  } finally {
    await cleanup(provider, tempDir);
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Опциональный сетевой smoke догрузки по требованию: TINYASR_ONDEMAND_SMOKE=1.
// В дефолтный прогон НЕ входит (корпоративный TLS-перехват; реальные загрузки
// в юнит-тестах запрещены). Требует доступ к huggingface.co; качает ОДНО
// семейство (~32 МиБ) в настоящий кэш %USERPROFILE%\.dsh\speech-to-text\tinyasr\models.
// ---------------------------------------------------------------------------

const ONDEMAND_SMOKE = process.env.TINYASR_ONDEMAND_SMOKE === '1';

test('e2e: догрузка семейства de/fr по требованию (TINYASR_ONDEMAND_SMOKE=1)', { skip: !ONDEMAND_SMOKE }, async () => {
  // Настоящий менеджер моделей: настоящий каталог и кэш, реальная сеть.
  const manager = createModelManager();
  const before = await manager.inspect('fr-de');
  console.log(`[smoke] кэш fr-de до: cached=${before.cached}${before.reason === undefined ? '' : ` (${before.reason})`}`);

  const startedAt = Date.now();
  const res = await manager.ensureLanguage('de'); // de → семейство fr-de
  const elapsedSeconds = (Date.now() - startedAt) / 1000;
  assert.equal(res.id, 'fr-de', 'немецкий → семейство fr-de');
  assert.equal(res.manifest.source.file, 'fr-de.tzf.gz');
  const info = await stat(res.path);
  console.log(`[smoke] семейство fr-de (язык de): fromCache=${res.fromCache}, за ${elapsedSeconds.toFixed(1)} с`);
  console.log(`[smoke] распакованный файл: ${res.path} — ${info.size} байт`);
  console.log(`[smoke] манифест: file=${res.manifest.file}, sha256=${res.manifest.sha256}, size=${res.manifest.size}, revision=${res.manifest.revision}, source=${res.manifest.source.file} (${res.manifest.source.size} байт, sha256=${res.manifest.source.sha256.slice(0, 16)}…)`);

  // Повтор на том же семействе (второй язык fr) — из кэша, без сети.
  const again = await manager.ensureLanguage('fr');
  assert.equal(again.fromCache, true, 'второй язык семейства — из кэша');
  assert.equal(again.path, res.path);
  console.log('[smoke] повтор (fr, то же семейство): fromCache=true — кэш переиспользован');
});

// ---------------------------------------------------------------------------
// Шов 1 (#6): список языков провайдера — «Авто» + все 75 кодов каталога.
// ---------------------------------------------------------------------------

test('info.languages: «auto» первым + все 75 кодов каталога tinyasr', () => {
  const provider = createTinyAsrProvider({});
  try {
    const languages = provider.info.languages;
    const catalogLanguages = supportedLanguages();
    // Независимый источник фактов — каталог models/catalog.js (75 кодов).
    assert.equal(catalogLanguages.length, 75, 'каталог tinyasr: 75 языковых кодов');
    assert.equal(languages[0], 'auto', '«Авто» — первая подсказка (обязательна по контракту реестра)');
    assert.deepEqual([...languages].slice(1), catalogLanguages, 'полный список языков каталога, отсортирован');
    assert.equal(languages.length, 76);
  } finally {
    provider.dispose?.();
  }
});

test('список языков для UI: замороженный массив строк без дубликатов', () => {
  const provider = createTinyAsrProvider({});
  try {
    const languages = provider.info.languages;
    assert.ok(Array.isArray(languages) || typeof languages.length === 'number');
    assert.ok(Object.isFrozen(languages), 'список заморожен (контракт info неизменяем)');
    assert.ok(languages.every((code) => typeof code === 'string' && code.length > 0));
    assert.ok(languages.every((code) => code === code.toLowerCase()), 'коды в нижнем регистре');
    assert.equal(new Set(languages).size, languages.length, 'без дубликатов');
  } finally {
    provider.dispose?.();
  }
});

test('LANGUAGES из index.js синхронизирован с info.languages провайдера', () => {
  const provider = createTinyAsrProvider({});
  try {
    assert.deepEqual([...LANGUAGES], [...provider.info.languages]);
  } finally {
    provider.dispose?.();
  }
});
