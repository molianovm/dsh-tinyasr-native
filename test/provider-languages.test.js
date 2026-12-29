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
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createTinyAsrProvider, TinyAsrProviderError } from '../lib/tinyasr-provider.js';
import { createModelManager } from '../models/manager.js';
import { supportedLanguages } from '../models/catalog.js';
import { LANGUAGES } from '../index.js';
// Общий harness контракт-тестов провайдера (finding S5 фикс-ревью):
// buildWav/makeFakeManager/makeFakeLauncher/readRequests/makeProvider/cleanup.
import {
  buildWav, makeFakeManager, makeFakeLauncher, readRequests, makeProvider, cleanup,
} from './lib/provider-harness.mjs';

// --- Фиктивный каталог/загрузчик для догрузки по требованию (паттерн #4) ----

// --- info.name: шаблон метки официального пакета добавляет префикс
// «Локальное распознавание {name}» (providerLocal), поэтому собственный
// суффикс локации в имени провайдера — тавтология (issue #10).
test('info.name: tinyasr без суффикса локации (префикс метки добавляет пакет)', async () => {
  const { provider, tempDir } = await makeProvider();
  try {
    assert.equal(provider.info.name, 'tinyasr');
  } finally {
    await cleanup(provider, tempDir);
  }
});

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

test('связка S13: «Авто» потребляет ролевой ответ менеджера prepareDefaults ({model, vad, lid})', async () => {
  // Роли с РАЗЛИЧИМЫМИ путями: провайдер обязан взять пути именно из ролей
  // ответа менеджера, а не из захардкоженного ключа семейства.
  const roles = {
    model: { id: 'en-ru-uk', path: 'C:\\fake-cache\\role-model.tzf', manifest: {}, fromCache: true },
    vad: { id: 'silero-vad', path: 'C:\\fake-cache\\role-vad.onnx', manifest: {}, fromCache: true },
    lid: { id: 'tinylid', path: 'C:\\fake-cache\\role-lid.bin', manifest: {}, fromCache: true },
  };
  const modelManager = makeFakeManager({
    async prepareDefaults({ signal } = {}) {
      modelManager.calls.push({ method: 'prepareDefaults' });
      signal?.throwIfAborted();
      return { ...roles };
    },
  });
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    assert.equal(launcher.launches.length, 1);
    const args = launcher.launches[0].args;
    const flag = (name) => args[args.indexOf(name) + 1];
    assert.equal(flag('--model'), roles.model.path, '--model = роль model из ответа менеджера');
    assert.equal(flag('--vad'), roles.vad.path, '--vad = роль vad из ответа менеджера');
    assert.equal(flag('--lid'), roles.lid.path, '--lid = роль lid из ответа менеджера');
  } finally {
    await cleanup(provider, tempDir);
  }
});

// ---------------------------------------------------------------------------
// Протокол «Авто» с догрузкой (finding P1 фикс-ревью): адаптер получает полный
// список кандидатов (--candidates, 75 кодов каталога); если tinylid определил
// язык вне загруженной модели — статус outside-model вместо текста; провайдер
// делает ensureLanguage(детектированный код) → перезапуск сессии → ОДИН повтор.
// ---------------------------------------------------------------------------

test('P1: «Авто» вне модели — outside-model → догрузка семейства → один повтор диктовки', async () => {
  const frDeKit = { id: 'fr-de', path: 'C:\\fake-cache\\fr-de\\fr-de.tzf', manifest: {}, fromCache: false };
  const modelManager = makeFakeManager({
    async ensureLanguage(language, { signal } = {}) {
      modelManager.calls.push({ method: 'ensureLanguage', language });
      signal?.throwIfAborted();
      return language === 'fr' ? frDeKit : modelManager.kit['en-ru-uk'];
    },
  });
  const { provider, launcher, tempDir } = await makeProvider({
    modelManager,
    launcherEnv: { FAKE_AUTO_LANG: 'fr' },
  });
  try {
    const result = await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    assert.equal(typeof result.text, 'string', 'повтор диктовки успешен');
    // Полные кандидаты уходят адаптеру в аргументах serve.
    const firstArgs = launcher.launches[0].args;
    assert.equal(firstArgs[firstArgs.indexOf('--candidates') + 1], supportedLanguages().join(','),
      '--candidates: полный список 75 кодов каталога');
    // Обнаружен язык вне модели → сессия перезапущена с моделью семейства fr.
    assert.equal(launcher.launches.length, 2, 'перезапуск сессии с моделью догруженного семейства');
    const retryArgs = launcher.launches[1].args;
    assert.equal(retryArgs[retryArgs.indexOf('--model') + 1], frDeKit.path, '--model = семейство детектированного языка');
    assert.ok(modelManager.calls.some((c) => c.method === 'ensureLanguage' && c.language === 'fr'),
      'ensureLanguage(детектированный код)');
    // Первый запрос — авто (без lang), повтор — с явным каноническим кодом.
    const firstRequests = await readRequests(launcher.launches[0].logPath);
    assert.equal(firstRequests.length, 1);
    assert.equal(firstRequests[0].lang, undefined);
    const retryRequests = await readRequests(launcher.launches[1].logPath);
    assert.equal(retryRequests.length, 1);
    assert.equal(retryRequests[0].lang, 'fr');
  } finally {
    await cleanup(provider, tempDir);
  }
});

test('P1: исчерпание повторного пути — outside-model дважды → понятная русская ошибка', async () => {
  const { provider, tempDir } = await makeProvider({
    launcherEnv: { FAKE_AUTO_LANG: 'fr', FAKE_OUTSIDE_ALWAYS: '1' },
  });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'adapter');
        assert.match(error.message, /fr/, 'сообщение называет детектированный язык');
        assert.match(error.message, /выберите язык вручную|повторите диктовку/, 'сообщение русское и понятное');
        return true;
      });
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
