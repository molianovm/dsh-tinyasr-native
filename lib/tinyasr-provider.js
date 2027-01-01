/**
 * Настоящий провайдер `tinyasr-voice` (тикет #5): WAV из DSH → нативный адаптер
 * tinyasr (резидентный serve-режим, JSON-lines) → текст + метрики.
 *
 * Поток провайдера (docs/spec.md, Implementation Decisions):
 *  1. WAV валидируется по каноническим правилам DSH (lib/wav.js);
 *  2. язык «Авто» → prepareDefaults (en-ru-uk + tinylid + silero-vad); адаптеру
 *     уходит полный список кандидатов tinylid (--candidates, 75 кодов каталога):
 *     если tinylid определил язык ВНЕ загруженной модели, адаптер отвечает статусом
 *     outside-model, провайдер догружает семейство детектированного языка
 *     (ensureLanguage) и повторяет диктовку один раз с явным каноническим кодом
 *     (исчерпание повторного пути — понятная русская ошибка);
 *     явная подсказка (любой из 75 языков каталога, тикет #6) →
 *     ensureLanguage(семейство) — догрузка по требованию, если семейства нет
 *     в кэше — + silero-vad + tinylid; адаптеру уходит канонический код
 *     языка (варианты zh-Hant/pt-BR/… свёрнуты к базовому коду таблицы);
 *  3. резидентный serve-процесс адаптера живёт между диктовками (модель грузится
 *     один раз), запрос диктовки — {"id","audioPath","lang"?} по протоколу
 *     native/README.md; метрики text/audioSeconds/inferenceSeconds берутся из ответа;
 *  4. ошибки маппятся в понятные русские сообщения (TinyAsrProviderError):
 *     отсутствие бинарника, сбой запуска, сбой загрузки модели, ошибка адаптера,
 *     сбой протокола, отмена.
 *
 * Дизайн-решение — поиск бинарника tinyasr-adapter (тикет #5; packaged-layout
 * — тикет #14, spec #13; задокументировано в README.md):
 *  1. переменная окружения `TINYASR_ADAPTER_BIN` — явное переопределение пути
 *     (разработка, нестандартные сборки, CI);
 *  2. packaged-бинарник текущей платформы `<корень>/native/bin/<platform>-<arch>/`
 *     (пребилды win32-x64/darwin-arm64/darwin-x64/linux-x64 кладёт CI при упаковке;
 *     выбирается, если файл существует);
 *  3. dev-путь `<корень>/native/target/release/tinyasr-adapter[.exe]` (`.exe`
 *     на win32, без расширения на posix — фикс ревью C1) — локальная разработка
 *     (native/target — gitignored: бинарник не лежит в git, собирается локально
 *     по инструкции native/README.md: Windows — vcvars64 + cargo build --release;
 *     posix — cargo build --release);
 *  4. бинарник отсутствует → понятная русская ошибка с packaged-layout и dev-путём,
 *     а preparation провайдера переходит в фазу 'failed' с тем же сообщением.
 *
 * Инъекции для тестов: `launchAdapter` (запуск нативного процесса), `modelManager`
 * (менеджер моделей тикета #4), `binaryPath`, `tempDir`, `env`.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModelManager, ModelManagerError } from '../models/manager.js';
import { supportedLanguages, normalizeLanguageCode } from '../models/catalog.js';
import { wavDurationSeconds } from './wav.js';

/** Переменная окружения с явным переопределением пути к бинарнику адаптера. */
export const BINARY_ENV_VAR = 'TINYASR_ADAPTER_BIN';

/** Платформы packaged-layout «платформа-архитектура» (тикет #14). */
const PACKAGED_PLATFORMS = new Set(['win32', 'darwin', 'linux']);

/** Архитектуры packaged-layout «платформа-архитектура» (тикет #14). */
const PACKAGED_ARCHES = new Set(['x64', 'arm64']);

/** Корень плагина: lib/ лежит на уровень выше index.js. */
function defaultPluginRoot() {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

/**
 * Относительный путь packaged-бинарника Нативного адаптера в layout
 * «платформа-архитектура»: `native/bin/<platform>-<arch>/tinyasr-adapter`
 * (`.exe` на win32). Каталог и имя — из спеки #13 (CI кладёт туда пребилды
 * win-x64 / macos-arm64 / macos-x64 / linux-x64).
 * @param platform - process.platform (win32/darwin/linux).
 * @param arch - process.arch (x64/arm64).
 * @returns путь через «/» или null, если платформа/архитектура вне packaged-layout.
 */
export function packagedAdapterRelPath(platform, arch) {
  if (!PACKAGED_PLATFORMS.has(platform) || !PACKAGED_ARCHES.has(arch)) return null;
  const exe = platform === 'win32' ? '.exe' : '';
  return `native/bin/${platform}-${arch}/tinyasr-adapter${exe}`;
}

/**
 * Найти бинарник Нативного адаптера (тикет #14). Порядок разрешения:
 *  1. `TINYASR_ADAPTER_BIN` — явное переопределение пути (разработка,
 *     нестандартные сборки, CI);
 *  2. packaged-бинарник текущей платформы `native/bin/<platform>-<arch>/`
 *     (пребилды из пакета; выбирается, если файл существует);
 *  3. dev-путь `native/target/release/tinyasr-adapter[.exe]` (`.exe` на win32,
 *     без расширения на posix — фикс ревью C1) — локальная сборка по инструкции
 *     native/README.md (существование не проверяется).
 * @param options.env - переменные окружения (по умолчанию process.env).
 * @param options.pluginRoot - корень плагина (инъекция для тестов).
 * @param options.platform - process.platform (инъекция для тестов).
 * @param options.arch - process.arch (инъекция для тестов).
 * @returns путь к бинарнику.
 */
export function resolveAdapterBinary(options = {}) {
  const env = options.env ?? process.env;
  const override = typeof env[BINARY_ENV_VAR] === 'string' ? env[BINARY_ENV_VAR].trim() : '';
  if (override.length > 0) return override;
  const root = options.pluginRoot ?? defaultPluginRoot();
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const packagedRel = packagedAdapterRelPath(platform, arch);
  if (packagedRel !== null) {
    const packagedPath = join(root, ...packagedRel.split('/'));
    if (existsSync(packagedPath)) return packagedPath;
  }
  // Dev-путь (фикс ревью C1): на win32 — tinyasr-adapter.exe как раньше;
  // на posix (darwin/linux и прочие не-win32 платформы) — без расширения
  // (cargo build кладёт tinyasr-adapter). Правило то же, что у
  // packagedAdapterRelPath.
  const exe = platform === 'win32' ? '.exe' : '';
  return join(root, 'native', 'target', 'release', `tinyasr-adapter${exe}`);
}

/**
 * Список языковых подсказок провайдера (тикет #6): «Авто» + все 75 кодов
 * каталога tinyasr (models/catalog.js — единственный источник фактов о языках).
 * Штатный селектор DSH показывает этот список; модель языка вне кэша догружается
 * по требованию при диктовке (менеджер моделей ensureLanguage).
 */
export const PROVIDER_LANGUAGES = Object.freeze(['auto', ...supportedLanguages()]);

/**
 * Канонический код языка для запроса адаптеру (тикет #6): варианты письма
 * и региона сводятся к базовому коду таблицы tinyasr (`zh-Hant` → `zh`,
 * `pt-BR` → `pt`, `uz_Cyrl` → `uz`) — нативный адаптер знает только коды
 * загруженной модели. Нормализация переиспользуется из каталога
 * (`normalizeLanguageCode` в models/catalog.js — единственный источник
 * правил, finding S8); неизвестный код → null (провайдер к этому моменту
 * уже упал на not-found).
 * @param language - исходная подсказка языка (строка).
 * @returns канонический код или null.
 */
export function canonicalLanguageCode(language) {
  return normalizeLanguageCode(language);
}

/**
 * Понятное русское сообщение об отсутствии бинарника: packaged-layout + dev-путь.
 * Платформенно-осмысленное (фикс ревью C1): на win32 — MSVC-инструкция
 * (vcvars64 + cargo build --release, якоря старых проверок сохранены); на
 * posix (darwin/linux) — универсальная «соберите cargo build --release
 * в каталоге native/» без vcvars64; разделитель путей в сообщении —
 * платформенный.
 * @param binaryPath - разрешённый путь к бинарнику.
 * @param platform - process.platform (по умолчанию текущий).
 */
export function binaryMissingMessage(binaryPath, platform = process.platform) {
  if (platform === 'win32') {
    return `Нативный адаптер tinyasr не найден: ${binaryPath}. `
      + 'Ожидаемый packaged-бинарник пакета — native\\bin\\<platform>-<arch>\\tinyasr-adapter[.exe] '
      + '(пребилды win32-x64, darwin-arm64, darwin-x64, linux-x64 кладёт CI в каталог native\\bin при упаковке). '
      + 'Если бинарник не поставлен пакетом, соберите его из исходников (инструкция — native\\README.md): '
      + 'активируйте x64-окружение MSVC (vcvars64) и выполните cargo build --release в каталоге native\\ '
      + '(dev-путь — native\\target\\release\\tinyasr-adapter.exe). '
      + `Либо укажите путь к уже собранному tinyasr-adapter в переменной окружения ${BINARY_ENV_VAR}.`;
  }
  return `Нативный адаптер tinyasr не найден: ${binaryPath}. `
    + 'Ожидаемый packaged-бинарник пакета — native/bin/<platform>-<arch>/tinyasr-adapter '
    + '(пребилды win32-x64, darwin-arm64, darwin-x64, linux-x64 кладёт CI в каталог native/bin при упаковке). '
    + 'Если бинарник не поставлен пакетом, соберите его из исходников: выполните cargo build --release '
    + 'в каталоге native/ (dev-путь — native/target/release/tinyasr-adapter). '
    + `Либо укажите путь к уже собранному tinyasr-adapter в переменной окружения ${BINARY_ENV_VAR}.`;
}

/**
 * Ошибка провайдера с маппируемым кодом для UI (стабильный контракт):
 *  - `binary-missing` — бинарник адаптера не найден (сообщение содержит инструкцию сборки);
 *  - `spawn` — не удалось запустить процесс адаптера;
 *  - `model` — сбой загрузки/скачивания модели (сообщение из менеджера моделей);
 *  - `not-found` — язык/модель вне таблицы tinyasr (сообщение из менеджера моделей, тикет #6);
 *  - `adapter` — адаптер сообщил об ошибке диктовки (status=error);
 *  - `protocol` — адаптер завершился/ответил некорректно;
 *  - `cancelled` — диктовку отменили.
 */
export class TinyAsrProviderError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'TinyAsrProviderError';
    this.code = code;
  }
}

/** Запуск резидентного адаптера по умолчанию: spawn бинарника с аргументами serve. */
function defaultLaunchAdapter({ binaryPath, args }) {
  return spawn(binaryPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
}

/**
 * Собрать настоящего провайдера. Чистая фабрика: тесты инъектируют фиктивный
 * адаптер и менеджер моделей; боевой провайдер получает значения по умолчанию.
 * @param options.binaryPath - путь к бинарнику (по умолчанию resolveAdapterBinary).
 * @param options.launchAdapter - ({ binaryPath, args }) => ChildProcess; по умолчанию spawn.
 * @param options.modelManager - менеджер моделей (по умолчанию createModelManager).
 * @param options.tempDir - каталог временных WAV-файлов диктовок (по умолчанию os.tmpdir).
 * @param options.env - переменные окружения для resolveAdapterBinary.
 */
export function createTinyAsrProvider(options = {}) {
  const binaryPath = options.binaryPath ?? resolveAdapterBinary({ env: options.env });
  const launchAdapter = options.launchAdapter ?? defaultLaunchAdapter;
  const tempDir = options.tempDir ?? tmpdir();

  // --- preparation: состояние для кнопки «Скачать и подготовить» --------------
  let prepState = { phase: 'unprepared' };
  const prepListeners = new Set();
  let prepRun = null; // { controller, done }

  const setPrepState = (next) => {
    prepState = next;
    for (const listener of [...prepListeners]) {
      try { listener(); } catch { /* сломанный слушатель не роняет провайдера */ }
    }
  };

  // Менеджер моделей создаётся с прогрессом только если не инъектирован:
  // прогресс скачивания проецируется в preparation-состояние 'downloading'.
  const modelManager = options.modelManager ?? createModelManager({
    onProgress: ({ phase, resource, completedBytes, totalBytes }) => {
      if (phase === 'downloading' && prepRun !== null) {
        setPrepState({ phase: 'downloading', resource, completedBytes: completedBytes ?? 0, totalBytes });
      }
    },
  });

  /** Обёртка ошибок менеджера моделей: коды → коды провайдера, сообщения русские. */
  async function withModelErrors(operation) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ModelManagerError) {
        const code = error.code === 'aborted' ? 'cancelled'
          : error.code === 'not-found' ? 'not-found'
            : 'model';
        throw new TinyAsrProviderError(code, error.message, { cause: error });
      }
      throw error;
    }
  }

  // --- резидентный serve-процесс адаптера ------------------------------------
  let session = null; // { proc, key, buffer, pending: Map<id, {resolve,reject}> }

  /**
   * Общий билдер сообщения о сбое нативного адаптера (finding S9): используется
   * и при сбое запуска (launch catch), и при runtime-ошибке процесса (proc.on('error')).
   */
  function adapterFailureMessage(binaryPath, error) {
    return `Не удалось запустить нативный адаптер tinyasr (${binaryPath}): ${error?.message ?? error}. `
      + 'Проверьте, что бинарник собран (native\\README.md).';
  }

  /**
   * Общий teardown сессии (finding S9): снять всех ожидающих диктовок указанной
   * ошибкой, освободить потоки и (при killProc) убить процесс. Раньше killSession
   * и failSession дублировали этот код.
   */
  function closeSession(error, { killProc }) {
    if (session === null) return;
    const { proc, pending } = session;
    session = null;
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
    if (killProc) {
      try { proc.kill(); } catch { /* процесс уже мёртв */ }
    }
    proc.stdout?.destroy();
    proc.stdin?.destroy();
  }

  /** Убить текущий адаптер и снять всех ожидающих диктовок с ошибкой отмены. */
  function killSession() {
    closeSession(
      new TinyAsrProviderError('cancelled', 'Диктовка отменена: адаптер tinyasr остановлен.'),
      { killProc: true },
    );
  }

  /** Завершить сессию ошибкой (адаптер упал/ответил некорректно) и снять всех ожидающих. */
  function failSession(error) {
    closeSession(error, { killProc: false });
  }

  /**
   * Гарантировать резидентный адаптер с указанными путями моделей: новый процесс,
   * если сессии нет, она мертва или пути сменились (модель перегружается один раз).
   * Параллельные вызовы сериализованы (тикет #6): две одновременные диктовки
   * одного семейства переиспользуют одну сессию, а не плодят процессы.
   */
  let sessionQueue = Promise.resolve();

  function ensureSession(spec) {
    const task = sessionQueue.then(() => doEnsureSession(spec));
    // Очередь не должна «залипать» на ошибке: следующий вызов стартует независимо.
    sessionQueue = task.then(() => {}, () => {});
    return task;
  }

  async function doEnsureSession({ modelPath, vadPath, lidPath }) {
    const key = JSON.stringify([modelPath, vadPath, lidPath]);
    if (session !== null && session.key === key && session.proc.exitCode === null && !session.proc.killed) {
      return session;
    }
    killSession();
    try {
      await access(binaryPath);
    } catch {
      throw new TinyAsrProviderError('binary-missing', binaryMissingMessage(binaryPath));
    }
    const args = ['serve', '--model', modelPath, '--vad', vadPath, '--lid', lidPath, '--lang', 'auto',
      // P2 фикс-ревью: beamwidth передаётся явно (спека: beam=4 — максимальное качество).
      '--beam', '4',
      // P1 фикс-ревью: полный список кандидатов tinylid (75 кодов каталога) —
      // при «Авто» адаптер определяет язык среди всех кандидатов; если язык
      // вне загруженной модели, отвечает статусом outside-model (см. transcribe).
      '--candidates', supportedLanguages().join(',')];
    let proc;
    try {
      proc = await launchAdapter({ binaryPath, args });
    } catch (error) {
      throw new TinyAsrProviderError('spawn', adapterFailureMessage(binaryPath, error), { cause: error });
    }
    const next = { proc, key, buffer: '', pending: new Map() };
    session = next;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      next.buffer += chunk;
      let newline;
      while ((newline = next.buffer.indexOf('\n')) >= 0) {
        const line = next.buffer.slice(0, newline);
        next.buffer = next.buffer.slice(newline + 1);
        if (line.trim().length === 0) continue;
        let response;
        try {
          response = JSON.parse(line);
        } catch {
          failSession(new TinyAsrProviderError('protocol',
            `Нативный адаптер tinyasr ответил не JSON: ${line.slice(0, 120)}`));
          continue;
        }
        const entry = next.pending.get(response?.id);
        if (entry === undefined) continue; // ответ на уже снятый запрос (отмена/таймаут)
        next.pending.delete(response.id);
        entry.resolve(response);
      }
    });
    proc.on('error', (error) => {
      failSession(new TinyAsrProviderError('spawn', adapterFailureMessage(binaryPath, error), { cause: error }));
    });
    proc.on('exit', (code, signal) => {
      if (session !== next) return; // сессия уже снята (dispose/отмена) — это ожидаемо
      failSession(new TinyAsrProviderError('protocol',
        `Нативный адаптер tinyasr завершился неожиданно (код ${code ?? 'null'}, сигнал ${signal ?? 'null'}). `
        + 'Повторите диктовку; если ошибка повторяется — пересоберите адаптер (native\\README.md).'));
    });
    return next;
  }

  /**
   * Отправить одну диктовку в резидентный адаптер и дождаться ответа.
   * Семантика отмены (P5/S14 фикс-ревью; задокументировано также в README,
   * «Известные ограничения», и зафиксировано тестом provider-real):
   * per-request отмена через протокол адаптера нетривиальна — tinyasr синхронен
   * в инференсе и занят до ответа, поэтому отмена активной диктовки завершает
   * всю резидентную сессию: остальные in-flight диктовки отклоняются кодом
   * `cancelled` с понятным сообщением, следующая диктовка перегружает модель.
   */
  function sendRequest(current, { id, audioPath, lang, signal }) {
    return new Promise((resolve, reject) => {
      if (session !== current) {
        reject(new TinyAsrProviderError('protocol', 'Резидентный адаптер tinyasr недоступен — повторите диктовку.'));
        return;
      }
      const onAbort = () => {
        if (current.pending.get(id) !== entry) return;
        current.pending.delete(id);
        killSession();
        reject(signal?.reason instanceof Error ? signal.reason
          : new TinyAsrProviderError('cancelled', 'Диктовка отменена.'));
      };
      const entry = {
        resolve: (value) => { signal?.removeEventListener('abort', onAbort); resolve(value); },
        reject: (error) => { signal?.removeEventListener('abort', onAbort); reject(error); },
      };
      current.pending.set(id, entry);
      signal?.addEventListener('abort', onAbort, { once: true });
      const request = { id, audioPath };
      if (lang !== undefined) request.lang = lang;
      try {
        current.proc.stdin.write(`${JSON.stringify(request)}\n`, (error) => {
          if (error !== null && error !== undefined) {
            if (current.pending.get(id) === entry) {
              current.pending.delete(id);
              reject(new TinyAsrProviderError('protocol',
                `Не удалось отправить диктовку адаптеру tinyasr: ${error.message}`, { cause: error }));
            }
          }
        });
      } catch (error) {
        if (current.pending.get(id) === entry) {
          current.pending.delete(id);
          reject(new TinyAsrProviderError('protocol',
            `Не удалось отправить диктовку адаптеру tinyasr: ${error?.message ?? error}`, { cause: error }));
        }
      }
    });
  }

  // --- контракт SpeechProvider ------------------------------------------------
  const provider = {
    info: {
      id: 'tinyasr-voice',
      name: 'tinyasr',
      location: 'host-local',
      languages: PROVIDER_LANGUAGES,
    },

    async transcribe(input, signal) {
      if (signal?.aborted) throw signal.reason ?? new Error('Speech transcription cancelled');
      wavDurationSeconds(input.audio); // канонические правила WAV DSH; иначе — понятная ошибка

      // 1. Модели — ролевой комплект { model, vad, lid } (finding S13: провайдер
      //    не хардкодит ключи семейств):
      //    «Авто» — prepareDefaults менеджера (model=en-ru-uk, tinylid определит
      //    язык внутри адаптера среди кандидатов);
      //    явная подсказка — семейство языка (догрузка по требованию, тикет #6)
      //    + VAD + tinylid (serve всегда с --lang auto).
      const isAuto = input.language === 'auto';
      const kit = await withModelErrors(async () => {
        if (isAuto) return modelManager.prepareDefaults({ signal });
        const family = await modelManager.ensureLanguage(input.language, { signal });
        const [vad, lid] = await Promise.all([
          modelManager.ensureArtifact('silero-vad', { signal }),
          modelManager.ensureArtifact('tinylid', { signal }),
        ]);
        return { model: family, vad, lid };
      });

      // 2. Резидентный адаптер с путями моделей из ролей комплекта.
      let current = await ensureSession({
        modelPath: kit.model.path,
        vadPath: kit.vad.path,
        lidPath: kit.lid.path,
      });

      // 3. WAV-файл диктовки → запросы по JSON-lines протоколу.
      const audioPath = join(tempDir, `tinyasr-dictation-${randomUUID()}.wav`);
      await writeFile(audioPath, input.audio);
      try {
        // Адаптеру — канонический код (варианты типа zh-Hant/pt-BR свёрнуты);
        // для «Авто» язык определяет tinylid внутри адаптера.
        let lang = isAuto ? undefined : canonicalLanguageCode(input.language);
        let retried = false;
        for (;;) {
          const response = await sendRequest(current, { id: randomUUID(), audioPath, lang, signal });
          // Протокол «Авто» с догрузкой (P1 фикс-ревью): tinylid определил язык
          // вне загруженной модели (статус outside-model) → ensureLanguage(код)
          // → перезапуск сессии с моделью семейства → ОДИН повтор диктовки.
          if (response.status === 'outside-model' && isAuto) {
            const detected = typeof response.language === 'string' ? response.language : '';
            if (retried) {
              throw new TinyAsrProviderError('adapter',
                `Автоопределение языка: адаптер tinyasr определил язык «${detected}», `
                + 'но он не распознаётся загруженной моделью даже после догрузки семейства — '
                + 'повторите диктовку или выберите язык вручную.');
            }
            retried = true;
            const retryKit = await withModelErrors(async () => {
              const family = await modelManager.ensureLanguage(detected, { signal });
              const [vad, lid] = await Promise.all([
                modelManager.ensureArtifact('silero-vad', { signal }),
                modelManager.ensureArtifact('tinylid', { signal }),
              ]);
              return { model: family, vad, lid };
            });
            current = await ensureSession({
              modelPath: retryKit.model.path,
              vadPath: retryKit.vad.path,
              lidPath: retryKit.lid.path,
            });
            lang = canonicalLanguageCode(detected) ?? detected;
            continue;
          }
          if (response.status !== 'ok') {
            throw new TinyAsrProviderError('adapter',
              `Нативный адаптер tinyasr сообщил об ошибке распознавания: ${response.error ?? 'без описания'}`);
          }
          // Метрики — из ответа адаптера (он меряет инференс; audioSeconds — из записи).
          return {
            text: typeof response.text === 'string' ? response.text : '',
            audioSeconds: response.audioSeconds,
            inferenceSeconds: response.inferenceSeconds,
          };
        }
      } finally {
        await rm(audioPath, { force: true }).catch(() => {});
      }
    },

    // --- preparation: «Скачать и подготовить» ---------------------------------
    preparation: {
      snapshot() { return prepState; },
      subscribe(listener) {
        prepListeners.add(listener);
        return () => { prepListeners.delete(listener); };
      },
      prepare() {
        if (prepRun !== null) return; // текущая подготовка уже идёт — присоединяемся
        const controller = new AbortController();
        const run = { controller, done: null };
        prepRun = run;
        run.done = (async () => {
          try {
            setPrepState({ phase: 'checking', startedAt: Date.now() });
            try {
              await access(binaryPath);
            } catch {
              setPrepState({ phase: 'failed', message: binaryMissingMessage(binaryPath) });
              return;
            }
            await withModelErrors(() => modelManager.prepareDefaults({ signal: controller.signal }));
            setPrepState({ phase: 'ready' });
          } catch (error) {
            if (controller.signal.aborted) {
              setPrepState({ phase: 'cancelled' });
            } else {
              setPrepState({ phase: 'failed', message: error?.message ?? String(error) });
            }
          } finally {
            prepRun = null;
          }
        })();
      },
      async cancel() {
        if (prepRun === null) return;
        const run = prepRun;
        run.controller.abort();
        await run.done.catch(() => {});
      },
    },

    /** Остановить резидентный адаптер и подготовку (вызывается при выгрузке плагина). */
    async dispose() {
      killSession();
      if (prepRun !== null) {
        const run = prepRun;
        run.controller.abort();
        await run.done.catch(() => {});
      }
    },
  };

  return Object.freeze(provider);
}
