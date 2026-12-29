/**
 * Менеджер моделей tinyasr (тикет #4): скачивание, проверка целостности, кэш.
 *
 * Чистый host-модуль (ESM): при импорте не выполняется ни одного побочного действия —
 * ни сети, ни файловой системы. Всё состояние приходит через `createModelManager(options)`.
 *
 * Конвенции кэша (по образцу штатного провайдера SenseVoice):
 *  - корень кэша по умолчанию: `%USERPROFILE%\.dsh\speech-to-text\tinyasr\models`
 *    (каталог данных speech-to-text DSH, а не папка плагина — кэш переживает обновления плагина);
 *  - один артефакт = один каталог `<cacheRoot>/<id>/` с распакованным файлом
 *    (`en-ru-uk.tzf`, `tinylid.bin`, `silero_vad.onnx`, `tinypar.tpar`) и `manifest.json`;
 *  - gzip распаковывается заранее: нативный адаптер получает распакованные .tzf/.onnx;
 *  - скачивание атомарное: поток пишется в частичный файл `<имя>.<uuid>.part`,
 *    после проверки sha256/размера распакованный файл переносится rename-ом,
 *    .gz на диск не сохраняется;
 *  - манифест `{ file, sha256, size, revision, source }`: sha256/size — распакованного
 *    артефакта (сверяются при повторном использовании), `source` — имя/sha256/size скачанного
 *    .gz (сверяются с каталогом при загрузке), `revision` — ревизия HuggingFace.
 *
 * Целостность:
 *  - при скачивании sha256 и размер потока сверяются с закреплёнными в каталоге
 *    (LFS oid HuggingFace) — подмена/обрыв → ошибка `integrity`, частичный файл удаляется;
 *  - при повторном использовании файл сверяется с манифестом (размер + sha256);
 *    повреждение → понятная ошибка `integrity`, битый артефакт удаляется, повторная
 *    подготовка скачивает его заново.
 *
 * Инъекции для тестов и провайдера: `fetcher` (fetch-подобная функция), `cacheRoot`,
 * `catalog`, `revision`, `onProgress`.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import {
  DEFAULT_CATALOG,
  DEFAULT_FIRST_KIT,
  assetById,
  buildAssetUrl,
  extractedFileName,
  resolveFamilyId,
} from './catalog.js';

/** Имя файла манифеста внутри каталога артефакта. */
export const MANIFEST_NAME = 'manifest.json';

/**
 * Корень каталога данных speech-to-text DSH (конвенция штатного SenseVoice):
 * `%USERPROFILE%\.dsh\speech-to-text`.
 */
export function defaultSpeechDataRoot() {
  return join(homedir(), '.dsh', 'speech-to-text');
}

/**
 * Корень кэша моделей tinyasr по умолчанию: `<dataRoot>/tinyasr/models`.
 * Модели живут в каталоге данных DSH, а не в папке плагина.
 */
export function defaultCacheRoot() {
  return join(defaultSpeechDataRoot(), 'tinyasr', 'models');
}

/**
 * Ошибка менеджера моделей с маппируемым кодом для UI провайдера.
 * Коды (стабильный контракт для тикета #5):
 *  - `not-found` — неизвестный id модели/язык вне таблицы tinyasr;
 *  - `network` — сбой сети/DNS/таймаут при скачивании (повтор осмысленен);
 *  - `http` — сервер ответил ошибочным статусом;
 *  - `integrity` — sha256/размер не совпал (битый файл, повреждённый кэш, не-gzip);
 *  - `storage` — ошибка файловой системы (права, диск);
 *  - `aborted` — операцию отменили.
 */
export class ModelManagerError extends Error {
  constructor(code, resource, message, options) {
    super(message, options);
    this.name = 'ModelManagerError';
    this.code = code;
    this.resource = resource;
  }
}

/** sha256 буфера в hex. */
function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** sha256 файла на потоке (экономит память на 30+ МиБ). */
async function hashFile(path, signal) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) digest.update(chunk);
  return digest.digest('hex');
}

/**
 * Тело fetch-ответа как async-itable байтов: поддерживает Web ReadableStream
 * (глобальный fetch) и async-iterable (Node-стримы, фиктивные загрузчики в тестах).
 */
async function* bodyToChunks(body) {
  if (body == null) throw new Error('Ответ не содержит тела');
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value !== undefined && value !== null) yield value;
      }
    } finally {
      try { reader.releaseLock(); } catch { /* освобождение не обязательно */ }
    }
  } else if (body[Symbol.asyncIterator] != null) {
    for await (const chunk of body) yield chunk;
  } else {
    throw new Error('Неподдерживаемый тип тела ответа загрузчика');
  }
}

/** Ошибка ENOENT? */
function isNotFound(error) {
  return error?.code === 'ENOENT';
}

/**
 * Создать менеджер моделей.
 * @param options.cacheRoot - корень кэша; по умолчанию `%USERPROFILE%\.dsh\speech-to-text\tinyasr\models`.
 * @param options.fetcher - fetch-подобная функция `(url, init) => Promise<{ok,status,body}>`; по умолчанию глобальный fetch.
 * @param options.catalog - каталог моделей (инъекция для тестов); по умолчанию настоящий.
 * @param options.revision - ревизия HuggingFace; по умолчанию из каталога.
 * @param options.onProgress - callback прогресса `{ phase, resource, completedBytes?, totalBytes? }`.
 */
export function createModelManager(options = {}) {
  const catalog = options.catalog ?? DEFAULT_CATALOG;
  const cacheRoot = options.cacheRoot ?? defaultCacheRoot();
  const revision = options.revision ?? catalog.revision;
  const fetcher = options.fetcher ?? ((url, init) => {
    if (typeof globalThis.fetch !== 'function') {
      throw new ModelManagerError('network', '-', 'В рантайме нет глобального fetch: передайте загрузчик через опцию fetcher');
    }
    return globalThis.fetch(url, init);
  });
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  /** Параллельные ensure одного артефакта объединяются в одно скачивание. */
  const inFlight = new Map();

  const report = (phase, resource, extra) => {
    try { onProgress({ phase, resource, ...extra }); } catch { /* прогресс не роняет загрузку */ }
  };

  /** Прочитать и структурно проверить манифест артефакта. */
  async function readManifest(manifestPath) {
    let text;
    try {
      text = await readFile(manifestPath, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return { state: 'missing' };
      throw new ModelManagerError('storage', manifestPath, `Не удалось прочитать манифест кэша: ${error.message}`, { cause: error });
    }
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      return { state: 'broken' };
    }
    const shapeOk = manifest !== null && typeof manifest === 'object'
      && typeof manifest.file === 'string' && manifest.file.length > 0
      && typeof manifest.sha256 === 'string' && /^[0-9a-f]{64}$/.test(manifest.sha256)
      && Number.isInteger(manifest.size) && manifest.size > 0
      && typeof manifest.revision === 'string' && manifest.revision.length > 0;
    return shapeOk ? { state: 'valid', manifest } : { state: 'broken' };
  }

  /** Файл соответствует манифесту (имя, размер, sha256)? Битый кэш → false. */
  async function fileMatchesManifest(path, manifest, signal) {
    try {
      signal?.throwIfAborted();
      const info = await stat(path);
      if (!info.isFile() || info.size !== manifest.size) return false;
      return await hashFile(path, signal) === manifest.sha256;
    } catch (error) {
      if (signal?.aborted && !isNotFound(error)) throw error;
      return false;
    }
  }

  async function doEnsureArtifact(assetId, signal) {
    const asset = assetById(assetId, catalog);
    if (asset === null) {
      throw new ModelManagerError('not-found', String(assetId),
        `Неизвестная модель tinyasr: «${assetId}». Проверьте id в каталоге моделей.`);
    }
    signal?.throwIfAborted();
    const dir = join(cacheRoot, asset.id);
    const extractedName = extractedFileName(asset.sourceFile);
    const extractedPath = join(dir, extractedName);
    const manifestPath = join(dir, MANIFEST_NAME);

    report('checking', asset.id);

    // 1. Кэш: валидный манифест + сверка файла → готово без сети.
    const manifestRead = await readManifest(manifestPath);
    if (manifestRead.state === 'valid') {
      const { manifest } = manifestRead;
      if (manifest.file !== extractedName) {
        // Манифест о другом файле — считаем каталог артефакта некорректным.
        await rm(dir, { recursive: true, force: true });
      } else if (manifest.revision === revision && await fileMatchesManifest(extractedPath, manifest, signal)) {
        return { id: asset.id, path: extractedPath, manifest, fromCache: true };
      } else if (manifest.revision !== revision) {
        // Закреплённая ревизия сменилась: перезагрузим артефакт под новую ревизию.
        report('checking', asset.id, { detail: 'revision-changed' });
      } else {
        // Файл не соответствует манифесту: повреждение кэша.
        await rm(dir, { recursive: true, force: true });
        throw new ModelManagerError('integrity', asset.id,
          `Кэш модели повреждён: файл «${extractedName}» не совпадает с манифестом (sha256/размер). `
          + `Битый артефакт удалён из ${dir} — повторите скачивание.`);
      }
    }
    if (manifestRead.state === 'broken') {
      await rm(dir, { recursive: true, force: true });
      throw new ModelManagerError('integrity', asset.id,
        `Кэш модели повреждён: манифест «${MANIFEST_NAME}» некорректен. `
        + `Битый артефакт удалён из ${dir} — повторите скачивание.`);
    }

    // 2. Скачивание .gz в частичный файл с проверкой sha256/размера по каталогу.
    const url = buildAssetUrl(asset, catalog, revision);
    await mkdir(dir, { recursive: true });
    const partialGz = `${join(dir, asset.sourceFile)}.${randomUUID()}.part`;
    const partialExtracted = `${extractedPath}.${randomUUID()}.part`;
    try {
      let response;
      try {
        response = await fetcher(url, { signal, redirect: 'follow' });
      } catch (error) {
        if (signal?.aborted) {
          throw new ModelManagerError('aborted', asset.id, `Скачивание модели «${asset.id}» отменено.`);
        }
        throw new ModelManagerError('network', asset.id,
          `Сбой сети при скачивании модели «${asset.id}» (${url}): ${error?.message ?? error}. `
          + `Проверьте подключение к интернету и повторите.`, { cause: error });
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch?.(() => {});
        throw new ModelManagerError('http', asset.id,
          `HuggingFace ответил HTTP ${response.status} при скачивании модели «${asset.id}». `
          + `Повторите позже или проверьте адрес ревизии (${revision}).`);
      }

      const digest = createHash('sha256');
      let received = 0;
      const source = Readable.from(bodyToChunks(response.body));
      await pipeline(source,
        new Transform({
          transform(chunk, _encoding, callback) {
            received += chunk.length;
            if (received > asset.size) {
              callback(new ModelManagerError('integrity', asset.id,
                `Модель «${asset.id}» больше каталожного размера (${asset.size} байт) — файл на HuggingFace изменился.`));
              return;
            }
            digest.update(chunk);
            report('downloading', asset.id, { completedBytes: received, totalBytes: asset.size });
            callback(null, chunk);
          },
        }),
        createWriteStream(partialGz, { flags: 'wx', mode: 0o600 }),
        { signal });
      if (received !== asset.size || digest.digest('hex') !== asset.sha256) {
        throw new ModelManagerError('integrity', asset.id,
          `Модель «${asset.id}» не прошла проверку целостности: получен ${received} байт, `
          + `ожидалось ${asset.size}; sha256 не совпал с каталогом. Файл не сохранён — повторите скачивание.`);
      }
      signal?.throwIfAborted();

      // 3. Распаковка gzip → распакованный артефакт (нативный адаптер получает .tzf/.onnx).
      report('extracting', asset.id, { totalBytes: asset.size });
      const extractedDigest = createHash('sha256');
      let extractedBytes = 0;
      try {
        await pipeline(createReadStream(partialGz),
          createGunzip(),
          new Transform({
            transform(chunk, _encoding, callback) {
              extractedBytes += chunk.length;
              extractedDigest.update(chunk);
              callback(null, chunk);
            },
          }),
          createWriteStream(partialExtracted, { flags: 'wx', mode: 0o600 }),
          { signal });
      } catch (error) {
        if (error instanceof ModelManagerError) throw error;
        throw new ModelManagerError('integrity', asset.id,
          `Архив модели «${asset.id}» не распаковался (не gzip или повреждён): ${error?.message ?? error}. `
          + `Файл не сохранён — повторите скачивание.`, { cause: error });
      }
      signal?.throwIfAborted();
      await rename(partialExtracted, extractedPath);

      // 4. Манифест пишем последним: без него артефакт считается непроверенным.
      const manifest = {
        file: extractedName,
        sha256: extractedDigest.digest('hex'),
        size: extractedBytes,
        revision,
        source: { file: asset.sourceFile, sha256: asset.sha256, size: asset.size },
      };
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      return { id: asset.id, path: extractedPath, manifest, fromCache: false };
    } finally {
      await rm(partialGz, { force: true }).catch(() => {});
      await rm(partialExtracted, { force: true }).catch(() => {});
    }
  }

  /**
   * Подготовить один артефакт (семейство или общий) с кэшем и повторами.
   * @param assetId - id из каталога (`en-ru-uk`, `tinylid`, `silero-vad`, `tinypar`, …).
   * @param options.signal - отмена.
   * @returns `{ id, path, manifest, fromCache }`; `path` — распакованный артефакт для нативного адаптера.
   */
  async function ensureArtifact(assetId, { signal } = {}) {
    const running = inFlight.get(assetId);
    if (running !== undefined) return running;
    const promise = doEnsureArtifact(assetId, signal).finally(() => { inFlight.delete(assetId); });
    inFlight.set(assetId, promise);
    return promise;
  }

  /**
   * Подготовить модель языка по языковому коду (каноническое семейство из таблицы).
   * @param language - код tinyasr (`ru`, `en`, `uk`, …) или вариант (`pt-BR`, `zh-Hant`).
   */
  async function ensureLanguage(language, { signal } = {}) {
    const familyId = resolveFamilyId(language, catalog);
    if (familyId === null) {
      throw new ModelManagerError('not-found', String(language),
        `Язык «${language}» не входит в таблицу tinyasr (75 языков) — модель для него не определена.`);
    }
    return ensureArtifact(familyId, { signal });
  }

  /**
   * Первый комплект одной операцией: `en-ru-uk` + `tinylid` + `silero-vad`
   * (кнопка «Скачать и подготовить» / первая русская диктовка).
   * @returns ролевой объект `{ model, vad, lid }`: `model` — семейство en-ru-uk,
   *   `vad` — Silero VAD, `lid` — tinylid; каждый — `{ id, path, manifest, fromCache }`.
   *   Роли (а не ключи семейства) — контракт для провайдера: он не хардкодит id
   *   модели первого комплекта (finding S13 фикс-ревью).
   */
  async function prepareDefaults({ signal } = {}) {
    const results = await Promise.all(DEFAULT_FIRST_KIT.map((id) => ensureArtifact(id, { signal })));
    const byId = Object.fromEntries(DEFAULT_FIRST_KIT.map((id, index) => [id, results[index]]));
    return { model: byId['en-ru-uk'], vad: byId['silero-vad'], lid: byId.tinylid };
  }

  /**
   * Инспекция кэша без скачивания: есть ли артефакт и валиден ли он.
   * @returns `{ cached: boolean, reason?: string, manifest? }`.
   */
  async function inspect(assetId) {
    const asset = assetById(assetId, catalog);
    if (asset === null) return { cached: false, reason: `Неизвестная модель «${assetId}»` };
    const dir = join(cacheRoot, asset.id);
    const manifestPath = join(dir, MANIFEST_NAME);
    const manifestRead = await readManifest(manifestPath);
    if (manifestRead.state === 'missing') return { cached: false, reason: 'Нет в кэше' };
    if (manifestRead.state === 'broken') return { cached: false, reason: 'Манифест повреждён' };
    const { manifest } = manifestRead;
    if (manifest.revision !== revision) return { cached: false, reason: 'Другая ревизия', manifest };
    const ok = await fileMatchesManifest(join(dir, extractedFileName(asset.sourceFile)), manifest);
    return ok
      ? { cached: true, manifest }
      : { cached: false, reason: 'Файл не соответствует манифесту (повреждение)', manifest };
  }

  return Object.freeze({
    cacheRoot,
    revision,
    ensureArtifact,
    ensureLanguage,
    prepareDefaults,
    inspect,
  });
}

/** Экспорт для тестов/провайдера: sha256 произвольных байтов (hex). */
export { sha256Hex };