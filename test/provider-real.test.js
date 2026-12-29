/**
 * Контракт-тесты настоящего провайдера `tinyasr-voice` (тикет #5).
 *
 * Швы (спека, Testing Decisions): контракт провайдера — провайдер собирается
 * с инъекцией нативного исполнителя (`launchAdapter`) и загрузчика моделей
 * (`modelManager`); фиктивный реестр `speechToText` повторяет правила официального
 * реестра @deepseek-ai/dsh-experimental-speech-to-text v0.3.0-rc.5 (src/index.ts,
 * register()): зарезервированный id `auto`, обязательный hint `auto`, запрет
 * дубликатов, возврат disposer'а. Фиктивный адаптер (test/lib/fake-adapter.mjs)
 * эмулирует JSON-lines serve-протокол настоящего tinyasr-adapter.exe.
 *
 * Опциональный e2e-тест с реальным бинарником и реальной русской фикстурой —
 * за env-флагом TINYASR_E2E=1 (в дефолтный прогон не входит).
 *
 * Запуск: node --test test/provider-*.js из папки плагина; раннер — Node.js
 * из runtime DSH (C:\Users\molianovm\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, wavDurationSeconds, PROVIDER_ID, LANGUAGES } from '../index.js';
import { createTinyAsrProvider, TinyAsrProviderError, resolveAdapterBinary, binaryMissingMessage, BINARY_ENV_VAR } from '../lib/tinyasr-provider.js';
import { supportedLanguages } from '../models/catalog.js';
import { ModelManagerError } from '../models/manager.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_ADAPTER = join(TEST_DIR, 'lib', 'fake-adapter.mjs');

/** Канонический WAV 16 kHz mono PCM16 с 44-байтовым заголовком (правила validateWave из DSH). */
export function buildWav(dataBytes) {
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

/** Фиктивный Host-контекст: реестр speechToText с правилами официального register(). */
export function makeFakeCtx() {
  const providers = new Map();
  const disposers = [];
  return {
    providers,
    disposers,
    effect(fn) {
      const dispose = fn();
      disposers.push(dispose);
      return dispose;
    },
    speechToText: {
      register(provider) {
        // Правила из src/index.ts register() (дословно):
        if (provider.info.id === 'auto') throw new Error('Speech provider id `auto` is reserved for automatic selection');
        if (!provider.info.languages.includes('auto')) throw new Error(`Speech provider ${provider.info.id} must accept the language hint \`auto\``);
        if (providers.has(provider.info.id)) throw new Error(`Speech provider already registered: ${provider.info.id}`);
        providers.set(provider.info.id, provider);
        return async () => { providers.delete(provider.info.id); };
      },
    },
  };
}

/** Фиктивный менеджер моделей: все пути фиктивны, сеть не трогается. */
export function makeFakeManager(overrides = {}) {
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
      if (asset === undefined) throw new ModelManagerError('not-found', id, `Неизвестная модель tinyasr: «${id}».`);
      return asset;
    },
    async prepareDefaults({ signal } = {}) {
      calls.push({ method: 'prepareDefaults' });
      signal?.throwIfAborted();
      return { ...kit };
    },
    async inspect() { return { cached: true }; },
    ...overrides,
  };
}

/**
 * Фиктивный запускатель адаптера: вместо tinyasr-adapter.exe исполняет
 * test/lib/fake-adapter.mjs тем же интерпретатором Node. Собирает аргументы
 * запуска и держит ссылку на процесс для проверок (убийство при отмене).
 */
export function makeFakeLauncher(env = {}) {
  const launches = [];
  return {
    launches,
    async launch({ binaryPath, args }) {
      const dir = await mkdtemp(join(tmpdir(), 'tinyasr-fake-'));
      const logPath = join(dir, 'requests.log');
      const proc = spawn(process.execPath, [FAKE_ADAPTER, ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, FAKE_LOG: logPath, ...env },
      });
      const record = { binaryPath, args, proc, logPath, dir };
      launches.push(record);
      return proc;
    },
  };
}

/** Прочитать запросы, которые фиктивный адаптер принял по Protokol-логу. */
async function readRequests(logPath) {
  const text = await readFile(logPath, 'utf8');
  return text.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

async function makeProvider(overrides = {}) {
  const launcher = overrides.launcher ?? makeFakeLauncher(overrides.launcherEnv ?? {});
  const tempDir = overrides.tempDir ?? await mkdtemp(join(tmpdir(), 'tinyasr-tmp-'));
  const provider = createTinyAsrProvider({
    modelManager: overrides.modelManager ?? makeFakeManager(),
    binaryPath: overrides.binaryPath ?? process.execPath,
    launchAdapter: launcher.launch,
    tempDir,
    ...overrides.providerOptions,
  });
  return { provider, launcher, tempDir };
}

/** Ждать выполнения условия (асинхронные события процесса/состояния). */
async function waitFor(condition, timeoutMs = 5000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`waitFor: условие не выполнилось за ${timeoutMs} мс`);
}

/** Дождаться, пока фиктивный адаптер получит хотя бы один запрос. */
async function waitRequest(launcher, index = 0) {
  await waitFor(() => launcher.launches.length > index);
  const { logPath } = launcher.launches[index];
  await waitFor(async () => {
    try { return (await readFile(logPath, 'utf8')).trim().length > 0; } catch { return false; }
  });
}

// ---------------------------------------------------------------------------
// Шов 1: регистрация провайдера в реестре speechToText.
// ---------------------------------------------------------------------------

test('apply регистрирует провайдера tinyasr-voice: languages auto + 75 языков каталога, preparation есть', () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.equal(ctx.providers.size, 1);
  const provider = ctx.providers.get(PROVIDER_ID);
  assert.ok(provider, `провайдер ${PROVIDER_ID} не зарегистрирован`);
  assert.equal(provider.info.id, PROVIDER_ID);
  assert.equal(provider.info.location, 'host-local');
  assert.equal(typeof provider.info.name, 'string');
  assert.ok(provider.info.name.length > 0);
  // Тикет #6: «Авто» + полный список 75 языков tinyasr (источник — каталог).
  const allLanguages = ['auto', ...supportedLanguages()];
  assert.deepEqual([...provider.info.languages], allLanguages);
  assert.deepEqual([...LANGUAGES], allLanguages);
  // Настоящий провайдер догружает модели по требованию — preparation обязателен.
  assert.ok(provider.preparation, 'у настоящего провайдера должна быть procedure preparation');
  assert.equal(typeof provider.preparation.snapshot, 'function');
  assert.equal(typeof provider.preparation.subscribe, 'function');
  assert.equal(typeof provider.preparation.prepare, 'function');
  assert.equal(typeof provider.preparation.cancel, 'function');
  provider.dispose?.();
});

test('dубликат регистрации отклоняется правилом реестра', () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.throws(() => ctx.speechToText.register(createTinyAsrProvider({ modelManager: makeFakeManager() })), /already registered/);
});

test('disposer из ctx.effect снимает провайдера из реестра', async () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.equal(ctx.providers.size, 1);
  await ctx.disposers[0]();
  assert.equal(ctx.providers.size, 0);
  // Повторная регистрация после снятия — без ошибки дубликата.
  ctx.speechToText.register(createTinyAsrProvider({ modelManager: makeFakeManager() }));
  assert.equal(ctx.providers.size, 1);
});

// ---------------------------------------------------------------------------
// Шов 2: транскрипция — форма Transcript, метрики из ответа адаптера.
// ---------------------------------------------------------------------------

test('transcribe возвращает Transcript: текст и метрики — из ответа адаптера', async () => {
  const { provider, launcher, tempDir } = await makeProvider({
    launcherEnv: { FAKE_TEXT: 'Привет, это проверка диктовки.', FAKE_AUDIO_SECONDS: '1.25', FAKE_INFERENCE_SECONDS: '0.031' },
  });
  try {
    // WAV на 0.5 с, но адаптер отвечает 1.25 с: провайдер обязан взять метрики адаптера.
    const audio = buildWav(16000);
    const result = await provider.transcribe({ audio, language: 'ru' }, new AbortController().signal);
    assert.deepEqual(Object.keys(result).sort(), ['audioSeconds', 'inferenceSeconds', 'text']);
    assert.equal(result.text, 'Привет, это проверка диктовки.');
    assert.equal(result.audioSeconds, 1.25);
    assert.equal(result.inferenceSeconds, 0.031);
    assert.equal(launcher.launches.length, 1, 'адаптер должен быть запущен ровно один раз (резидентный режим)');
    // Аудио передано адаптеру реальным WAV-файлом (фиктивный адаптер его проверяет).
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests.length, 1);
    assert.equal(typeof requests[0].audioPath, 'string');
    assert.equal(typeof requests[0].id, 'string');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('две диктовки подряд переиспользуют один резидентный адаптер', async () => {
  const { provider, launcher, tempDir } = await makeProvider();
  try {
    for (let i = 0; i < 2; i++) {
      await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    }
    assert.equal(launcher.launches.length, 1, 'модель грузится один раз: адаптер не перезапускается');
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests.length, 2);
    assert.notEqual(requests[0].id, requests[1].id, 'у каждой диктовки свой id запроса');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 3: маршрутизация языка и аргументы serve-протокола адаптера.
// ---------------------------------------------------------------------------

test('явная подсказка языка уходит адаптеру в поле lang запроса', async () => {
  const modelManager = makeFakeManager();
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal);
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests[0].lang, 'ru');
    // Менеджер моделей запросил семейство русского языка.
    assert.ok(modelManager.calls.some((call) => call.method === 'ensureLanguage' && call.language === 'ru'));
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('«Авто»: prepareDefaults (en-ru-uk + tinylid + silero-vad), без lang в запросе', async () => {
  const modelManager = makeFakeManager();
  const { provider, launcher, tempDir } = await makeProvider({ modelManager });
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    assert.ok(modelManager.calls.some((call) => call.method === 'prepareDefaults'));
    const requests = await readRequests(launcher.launches[0].logPath);
    assert.equal(requests[0].lang, undefined, 'для «Авто» язык определяет tinylid внутри адаптера');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('serve-адаптер запускается с аргументами протокола: --model/--vad/--lid/--lang auto', async () => {
  const { provider, launcher, tempDir } = await makeProvider();
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'auto' }, new AbortController().signal);
    const { args } = launcher.launches[0];
    assert.equal(args[0], 'serve');
    const flag = (name) => args[args.indexOf(name) + 1];
    assert.equal(flag('--model'), 'C:\\fake-cache\\en-ru-uk\\en-ru-uk.tzf');
    assert.equal(flag('--vad'), 'C:\\fake-cache\\silero-vad\\silero_vad.onnx');
    assert.equal(flag('--lid'), 'C:\\fake-cache\\tinylid\\tinylid.bin');
    assert.equal(flag('--lang'), 'auto');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 4: валидация WAV и уже отменённый сигнал.
// ---------------------------------------------------------------------------

test('transcribe отклоняет неканонический WAV', async () => {
  const { provider, tempDir } = await makeProvider();
  try {
    const signal = new AbortController().signal;
    // Обрезанный заголовок.
    await assert.rejects(provider.transcribe({ audio: buildWav(3200).slice(0, 30), language: 'ru' }, signal),
      /canonical 16 kHz mono PCM16 WAV/);
    // Верный заголовок, но другая частота дискретизации (16000 -> 8000).
    const wrongRate = buildWav(3200);
    wrongRate[24] = 0x40; wrongRate[25] = 0x1f; wrongRate[26] = 0; wrongRate[27] = 0;
    await assert.rejects(provider.transcribe({ audio: wrongRate, language: 'ru' }, signal),
      /canonical 16 kHz mono PCM16 WAV/);
    // Нечётный размер PCM-данных.
    await assert.rejects(provider.transcribe({ audio: buildWav(3201), language: 'ru' }, signal),
      /canonical 16 kHz mono PCM16 WAV/);
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('transcribe уважает уже отменённый сигнал', async () => {
  const { provider, tempDir } = await makeProvider();
  try {
    const controller = new AbortController();
    controller.abort(new Error('cancelled by test'));
    await assert.rejects(provider.transcribe({ audio: buildWav(3200), language: 'auto' }, controller.signal),
      /cancelled by test/);
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 5:wavDurationSeconds (чистая функция, контракт DSH validateWave).
// ---------------------------------------------------------------------------

test('wavDurationSeconds считает длительность канонической записи', () => {
  // Пустая запись неканонична: официальный validateWave требует минимум 46 байт.
  assert.throws(() => wavDurationSeconds(buildWav(0)), /canonical/);
  assert.ok(Math.abs(wavDurationSeconds(buildWav(2)) - 2 / 32000) < 1e-12);
  assert.ok(Math.abs(wavDurationSeconds(buildWav(32000)) - 1) < 1e-12);
  assert.throws(() => wavDurationSeconds(new Uint8Array([1, 2, 3])), /canonical/);
});

// ---------------------------------------------------------------------------
// Шов 6: отмена по signal во время ожидания ответа — адаптер убивается.
// ---------------------------------------------------------------------------

test('отмена по signal убивает резидентный адаптер и отклоняет диктовку', async () => {
  const { provider, launcher, tempDir } = await makeProvider({ launcherEnv: { FAKE_MODE: 'hang' } });
  try {
    const controller = new AbortController();
    const dictation = provider.transcribe({ audio: buildWav(3200), language: 'ru' }, controller.signal);
    await waitRequest(launcher);
    controller.abort(new Error('user cancelled'));
    await assert.rejects(dictation, /user cancelled/);
    // Адаптер убит: процесс завершился.
    const { proc } = launcher.launches[0];
    await waitFor(() => proc.exitCode !== null || proc.signalCode !== null);
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 7: маппинг ошибок в понятные русские сообщения.
// ---------------------------------------------------------------------------

test('ошибка адаптера (status=error) → русское сообщение, код adapter', async () => {
  const { provider, tempDir } = await makeProvider({ launcherEnv: { FAKE_MODE: 'error', FAKE_ERROR: 'распознавание: не удалось прочитать модель' } });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'adapter');
        assert.match(error.message, /Нативный адаптер tinyasr сообщил об ошибке распознавания: распознавание: не удалось прочитать модель/);
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('сбой загрузки модели → код model, сообщение менеджера сохраняется', async () => {
  const modelManager = makeFakeManager({
    async ensureLanguage() {
      throw new ModelManagerError('network', 'en-ru-uk', 'Сбой сети при скачивании модели «en-ru-uk»: ECONNRESET. Проверьте подключение к интернету и повторите.');
    },
  });
  const { provider, tempDir } = await makeProvider({ modelManager });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'model');
        assert.match(error.message, /Сбой сети при скачивании модели/);
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('отмена загрузки модели менеджером → код cancelled', async () => {
  const modelManager = makeFakeManager({
    async ensureLanguage() {
      throw new ModelManagerError('aborted', 'en-ru-uk', 'Скачивание модели «en-ru-uk» отменено.');
    },
  });
  const { provider, tempDir } = await makeProvider({ modelManager });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'cancelled');
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('отсутствие бинарника → русская ошибка с инструкцией сборки, код binary-missing', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'tinyasr-tmp-'));
  const { provider } = await makeProvider({ binaryPath: join(tempDir, 'нет-такого-адаптера.exe'), tempDir });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'binary-missing');
        assert.match(error.message, /не найден/);
        assert.match(error.message, /native\\README\.md/);
        assert.match(error.message, /cargo build --release/);
        assert.match(error.message, new RegExp(BINARY_ENV_VAR));
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('адаптер упал без ответа → ошибка протокола, код protocol', async () => {
  const { provider, tempDir } = await makeProvider({ launcherEnv: { FAKE_MODE: 'crash' } });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'protocol');
        assert.match(error.message, /завершился неожиданно/);
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('адаптер ответил не JSON → ошибка протокола, код protocol', async () => {
  const { provider, tempDir } = await makeProvider({ launcherEnv: { FAKE_MODE: 'bad-json' } });
  try {
    await assert.rejects(
      provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof TinyAsrProviderError);
        assert.equal(error.code, 'protocol');
        assert.match(error.message, /ответил не JSON/);
        return true;
      });
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 8: preparation — «Скачать и подготовить».
// ---------------------------------------------------------------------------

test('preparation: prepare → ready; подписчик уведомляется о смене состояния', async () => {
  const { provider, tempDir } = await makeProvider();
  try {
    const prep = provider.preparation;
    assert.equal(prep.snapshot().phase, 'unprepared');
    let notifications = 0;
    const unsubscribe = prep.subscribe(() => { notifications += 1; });
    prep.prepare();
    await waitFor(() => prep.snapshot().phase === 'ready');
    assert.ok(notifications >= 1, 'слушатель preparation должен уведомляться');
    unsubscribe();
    // Повторная подготовка после ready не ломает состояние.
    prep.prepare();
    await waitFor(() => prep.snapshot().phase === 'ready');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('preparation: отсутствие бинарника → failed с инструкцией сборки', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'tinyasr-tmp-'));
  const { provider } = await makeProvider({ binaryPath: join(tempDir, 'нет-такого-адаптера.exe'), tempDir });
  try {
    const prep = provider.preparation;
    prep.prepare();
    await waitFor(() => prep.snapshot().phase === 'failed');
    assert.match(prep.snapshot().message, /не найден/);
    assert.match(prep.snapshot().message, /native\\README\.md/);
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('preparation: сбой загрузки модели → failed с русским сообщением', async () => {
  const modelManager = makeFakeManager({
    async prepareDefaults() {
      throw new ModelManagerError('http', 'en-ru-uk', 'HuggingFace ответил HTTP 500 при скачивании модели «en-ru-uk». Повторите позже.');
    },
  });
  const { provider, tempDir } = await makeProvider({ modelManager });
  try {
    const prep = provider.preparation;
    prep.prepare();
    await waitFor(() => prep.snapshot().phase === 'failed');
    assert.match(prep.snapshot().message, /HTTP 500/);
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('preparation: cancel прерывает подготовку → cancelled', async () => {
  // Менеджер «висит» до отмены сигнала — как реальное скачивание.
  // Как и настоящий менеджер (models/manager.js): throwIfAborted на входе —
  // если отмена случилась до вызова, сразу падаем, а не виснем вечно.
  const modelManager = makeFakeManager({
    prepareDefaults({ signal }) {
      return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
          reject(new ModelManagerError('aborted', 'en-ru-uk', 'Скачивание модели «en-ru-uk» отменено.'));
          return;
        }
        signal.addEventListener('abort', () => {
          reject(new ModelManagerError('aborted', 'en-ru-uk', 'Скачивание модели «en-ru-uk» отменено.'));
        }, { once: true });
      });
    },
  });
  const { provider, tempDir } = await makeProvider({ modelManager });
  try {
    const prep = provider.preparation;
    prep.prepare();
    await waitFor(() => prep.snapshot().phase !== 'unprepared');
    await prep.cancel();
    assert.equal(prep.snapshot().phase, 'cancelled');
  } finally {
    provider.dispose?.();
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 9: dispose останавливает резидентный адаптер.
// ---------------------------------------------------------------------------

test('dispose останавливает резидентный адаптер', async () => {
  const { provider, launcher, tempDir } = await makeProvider();
  try {
    await provider.transcribe({ audio: buildWav(3200), language: 'ru' }, new AbortController().signal);
    assert.equal(launcher.launches.length, 1);
    const { proc } = launcher.launches[0];
    await provider.dispose();
    await waitFor(() => proc.exitCode !== null || proc.signalCode !== null);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Шов 10: поиск бинарника (дизайн-решение тикета #5).
// ---------------------------------------------------------------------------

test('resolveAdapterBinary: TINYASR_ADAPTER_BIN переопределяет дефолт native/target/release', () => {
  const custom = 'D:\\tools\\tinyasr-adapter.exe';
  assert.equal(resolveAdapterBinary({ env: { [BINARY_ENV_VAR]: custom } }), custom);
  assert.equal(resolveAdapterBinary({ env: { [BINARY_ENV_VAR]: '   ' }, pluginRoot: 'C:\\root' }),
    join('C:\\root', 'native', 'target', 'release', 'tinyasr-adapter.exe'));
  assert.equal(resolveAdapterBinary({ env: {}, pluginRoot: 'C:\\root' }),
    join('C:\\root', 'native', 'target', 'release', 'tinyasr-adapter.exe'));
  assert.equal(binaryMissingMessage('X:\\a.exe'),
    'Нативный адаптер tinyasr не найден: X:\\a.exe. '
    + 'Соберите его из исходников (инструкция — native\\README.md): активируйте x64-окружение MSVC (vcvars64) '
    + 'и выполните cargo build --release в каталоге native\\. '
    + `Либо укажите путь к уже собранному tinyasr-adapter.exe в переменной окружения ${BINARY_ENV_VAR}.`);
});

// ---------------------------------------------------------------------------
// Опциональный e2e с реальным бинарником и русской фикстурой: TINYASR_E2E=1.
// В дефолтный прогон не входит; требует собранного адаптера
// (native/target/release/tinyasr-adapter.exe или TINYASR_ADAPTER_BIN) и
// прогретого кэша моделей (%USERPROFILE%\.dsh\speech-to-text\tinyasr\models).
// ---------------------------------------------------------------------------

const E2E_ENABLED = process.env.TINYASR_E2E === '1';
const FIXTURE_WAV = join(TEST_DIR, 'fixtures', 'converted', '10221250944584729444.wav');

test('e2e: реальная русская диктовка через собранный адаптер (TINYASR_E2E=1)', { skip: !E2E_ENABLED }, async () => {
  const audio = new Uint8Array(await readFile(FIXTURE_WAV));
  // Фикстура FLEURS ru_ru: ~4.8 с 16 kHz mono PCM16.
  const provider = createTinyAsrProvider(); // дефолты: бинарник из native/target/release, настоящий менеджер моделей
  try {
    for (const language of ['ru', 'auto']) {
      const result = await provider.transcribe({ audio, language }, new AbortController().signal);
      assert.ok(result.text.trim().length > 0, `пустой текст для ${language}`);
      assert.ok(result.audioSeconds > 4 && result.audioSeconds < 6, `audioSeconds=${result.audioSeconds}`);
      assert.ok(Number.isFinite(result.inferenceSeconds) && result.inferenceSeconds >= 0);
      console.log(`[e2e ${language}] текст: ${result.text}`);
      console.log(`[e2e ${language}] метрики: audioSeconds=${result.audioSeconds}, inferenceSeconds=${result.inferenceSeconds}`);
    }
  } finally {
    await provider.dispose();
  }
});
