/**
 * Общий тест-harness контракт-тестов провайдера tinyasr-voice (тикет #5 → вынесен
 * в тикете фикс-ревью, finding S5): раньше хелперы дублировались в
 * provider-languages.test.js и provider-real.test.js.
 *
 * Швы те же: провайдер собирается с инъекцией `launchAdapter` (фиктивный адаптер
 * test/lib/fake-adapter.mjs на Node) и `modelManager` (фиктивный или настоящий
 * с инъекциями fetcher/catalog/cacheRoot). Фиктивный адаптер пишет принятые
 * запросы в FAKE_LOG — независимый источник фактов для проверок маршрутизации.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTinyAsrProvider } from '../../lib/tinyasr-provider.js';
import { ModelManagerError } from '../../models/manager.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

/** Путь к фиктивному адаптеру (эмулирует JSON-lines serve-протокол). */
export const FAKE_ADAPTER = join(TEST_DIR, 'fake-adapter.mjs');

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

/**
 * Фиктивный менеджер моделей: пути фиктивны, сеть не трогается.
 * Неизвестный id — ModelManagerError('not-found'), как у настоящего менеджера.
 * @param overrides - подмена отдельных методов (инъекции для конкретных тестов).
 */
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
      if (asset === undefined) {
        throw new ModelManagerError('not-found', id, `Неизвестная модель tinyasr: «${id}».`);
      }
      return asset;
    },
    async prepareDefaults({ signal } = {}) {
      calls.push({ method: 'prepareDefaults' });
      signal?.throwIfAborted();
      // Ролевой ответ менеджера (finding S13): { model, vad, lid }.
      return { model: kit['en-ru-uk'], vad: kit['silero-vad'], lid: kit.tinylid };
    },
    async inspect() { return { cached: true }; },
    ...overrides,
  };
}

/**
 * Фиктивный запускатель адаптера: вместо tinyasr-adapter.exe исполняет
 * test/lib/fake-adapter.mjs тем же интерпретатором Node. Собирает аргументы
 * запуска и держит ссылку на процесс для проверок (убийство при отмене).
 * @param env - переменные окружения фиктивного адаптера (FAKE_MODE, FAKE_TEXT, …).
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
export async function readRequests(logPath) {
  const text = await readFile(logPath, 'utf8');
  return text.split('\n').filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

/**
 * Собрать провайдера с фиктивным адаптером и (по умолчанию) фиктивным менеджером.
 * @param overrides.modelManager - менеджер моделей (по умолчанию makeFakeManager()).
 * @param overrides.launcher - { launches, launch } (по умолчанию makeFakeLauncher).
 * @param overrides.launcherEnv - env фиктивного адаптера.
 * @param overrides.binaryPath - путь «бинарника» (по умолчанию process.execPath).
 * @param overrides.tempDir - каталог временных WAV.
 * @param overrides.providerOptions - дополнительные опции createTinyAsrProvider.
 */
export async function makeProvider(overrides = {}) {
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

/** Остановить провайдера и удалить временный каталог диктовок. */
export async function cleanup(provider, tempDir) {
  await provider.dispose?.();
  await rm(tempDir, { recursive: true, force: true });
}
