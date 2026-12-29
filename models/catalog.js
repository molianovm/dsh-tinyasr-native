/**
 * Каталог моделей tinyasr: репозиторий HuggingFace `TelegramMessenger/TinyASR` (Apache-2.0).
 *
 * Единственный источник фактов о моделях для менеджера (`manager.js`):
 *  - `FAMILIES` — 38 семейств «язык → файл модели» (`*.tzf.gz`, INT4 Zipformer, 30–39 МиБ);
 *  - `SHARED_ASSETS` — общие артефакты: tinylid (определение языка), Silero VAD, tinypar;
 *  - `LANGUAGE_TO_FAMILY` — канонический маппинг всех 75 языковых кодов tinyasr на семейство;
 *  - `HF_REVISION` — закреплённая ревизия (commit sha ветки main) и контрольные суммы sha256
 *    каждого файла (LFS oid из API HuggingFace), чтобы сверять скачанное и обнаруживать
 *    повреждение/подмену.
 *
 * Снимок получен из API 2026-12-29:
 *   https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models (имена, размеры, LFS sha256)
 *   https://huggingface.co/api/models/TelegramMessenger/TinyASR (sha ревизии)
 *
 * Чистый данные-модуль: при импорте не выполняется ни одного побочного действия.
 *
 * Правила маппинга (см. также models/README.md):
 *  - каждый языковой код маппится РОВНО на одно каноническое семейство;
 *  - `en` встречается в четырёх именах семейств, канонический выбор — `en-ru-uk`
 *    (бенчмарк tinyasr приводит английский именно под этой моделью, 31.9 МиБ);
 *  - `fa` и `bn` имеют отдельные семейства, хотя входят и в составные (`en-fa`, `gu-bn-pa-si-or-as`);
 *  - `km` (кхмерский) существует только в паре с английским — семейство `en-km`;
 *  - варианты письма и диалекты (напр. `zh-Hant`, `sr-Latn`, `uz-Cyrl`, `pt-BR`) сводятся
 *    `resolveFamilyId` к базовому коду языка и маппятся на его семейство
 *    (китайский традиционный/упрощённый → `zh`, узбекский кириллица/латиница → `uz` и т.д.);
 *  - норвежский: макроязык `no` и варианты `nb` (bokmål) / `nn` (nynorsk) → `nl-sv-no-da-is-af`.
 */

/** Репозиторий HuggingFace с моделями tinyasr. */
export const MODEL_REPO = 'TelegramMessenger/TinyASR';

/** Закреплённая ревизия (commit sha `main` на момент снимка каталога). */
export const HF_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';

/**
 * Семейства языков: 38 файлов `models/<id>.tzf.gz`.
 * `sha256` — sha256 содержимого .gz (LFS oid API HuggingFace), `size` — размер .gz в байтах.
 * @typedef {{ id: string, sourceFile: string, label: string, languages: string[], sha256: string, size: number, note?: string }} Family
 */
export const FAMILIES = Object.freeze([
  { id: 'am', sourceFile: 'am.tzf.gz', label: 'амхарский', languages: ['am'], sha256: '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827', size: 36730123 },
  { id: 'ar', sourceFile: 'ar.tzf.gz', label: 'арабский', languages: ['ar'], sha256: 'ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3', size: 31288180 },
  { id: 'be', sourceFile: 'be.tzf.gz', label: 'белорусский', languages: ['be'], sha256: '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744', size: 36771925 },
  { id: 'bg-sr-hr-bs-sl-mk', sourceFile: 'bg-sr-hr-bs-sl-mk.tzf.gz', label: 'южнославянский', languages: ['bg', 'sr', 'hr', 'bs', 'sl', 'mk'], sha256: '5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189', size: 36792910 },
  { id: 'bn', sourceFile: 'bn.tzf.gz', label: 'бенгальский', languages: ['bn'], sha256: 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791', size: 35834382 },
  { id: 'el', sourceFile: 'el.tzf.gz', label: 'греческий', languages: ['el'], sha256: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361', size: 35845004 },
  { id: 'en-es-it-pt', sourceFile: 'en-es-it-pt.tzf.gz', label: 'английский+романские', languages: ['es', 'it', 'pt'], sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20', size: 32201841, note: 'содержит и en, но канонический английский — en-ru-uk' },
  { id: 'en-fa', sourceFile: 'en-fa.tzf.gz', label: 'английский+фарси (смешанная)', languages: [], sha256: '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411', size: 30111631, note: 'смешанная модель en+fa; ни один язык не маппится канонически (fa → fa, en → en-ru-uk)' },
  { id: 'en-km', sourceFile: 'en-km.tzf.gz', label: 'английский+кхмерский', languages: ['km'], sha256: '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590', size: 30127841, note: 'кхмерский существует только в паре с en' },
  { id: 'en-ru-uk', sourceFile: 'en-ru-uk.tzf.gz', label: 'русский+английский+украинский', languages: ['en', 'ru', 'uk'], sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53', size: 33400935 },
  { id: 'fa', sourceFile: 'fa.tzf.gz', label: 'фарси (персидский)', languages: ['fa'], sha256: '88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f', size: 35815690 },
  { id: 'fr-de', sourceFile: 'fr-de.tzf.gz', label: 'французский+немецкий', languages: ['fr', 'de'], sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226', size: 32274593 },
  { id: 'gu-bn-pa-si-or-as', sourceFile: 'gu-bn-pa-si-or-as.tzf.gz', label: 'индоарийский (гуджарати и др.)', languages: ['gu', 'pa', 'si', 'or', 'as'], sha256: '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d', size: 38290793, note: 'содержит и bn, но канонический бенгальский — bn' },
  { id: 'he', sourceFile: 'he.tzf.gz', label: 'иврит', languages: ['he'], sha256: 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365', size: 37799563 },
  { id: 'hi-mr-ur', sourceFile: 'hi-mr-ur.tzf.gz', label: 'хинди+маратхи+урду', languages: ['hi', 'mr', 'ur'], sha256: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed', size: 31845582 },
  { id: 'hu-fi-et', sourceFile: 'hu-fi-et.tzf.gz', label: 'венгерский+финский+эстонский', languages: ['hu', 'fi', 'et'], sha256: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353', size: 37774766 },
  { id: 'id-ms', sourceFile: 'id-ms.tzf.gz', label: 'индонезийский+малайский', languages: ['id', 'ms'], sha256: '5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac', size: 31307736 },
  { id: 'ja', sourceFile: 'ja.tzf.gz', label: 'японский', languages: ['ja'], sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7', size: 38764152 },
  { id: 'ka-hy', sourceFile: 'ka-hy.tzf.gz', label: 'грузинский+армянский', languages: ['ka', 'hy'], sha256: '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b', size: 36813389 },
  { id: 'kk-ky', sourceFile: 'kk-ky.tzf.gz', label: 'казахский+киргизский', languages: ['kk', 'ky'], sha256: '9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12', size: 37766858 },
  { id: 'ko', sourceFile: 'ko.tzf.gz', label: 'корейский', languages: ['ko'], sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0', size: 37771646 },
  { id: 'ku', sourceFile: 'ku.tzf.gz', label: 'курдский', languages: ['ku'], sha256: '142e1985f19571e75761fecd7d40d27d67f6c21090e4245cdebbb28205b08ae8', size: 36787158 },
  { id: 'lt-lv', sourceFile: 'lt-lv.tzf.gz', label: 'литовский+латышский', languages: ['lt', 'lv'], sha256: '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991', size: 36807639 },
  { id: 'mn', sourceFile: 'mn.tzf.gz', label: 'монгольский', languages: ['mn'], sha256: '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295', size: 36715471 },
  { id: 'my', sourceFile: 'my.tzf.gz', label: 'бирманский', languages: ['my'], sha256: 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce', size: 35838550 },
  { id: 'nl-sv-no-da-is-af', sourceFile: 'nl-sv-no-da-is-af.tzf.gz', label: 'германский (нидерл./сканд./африкаанс)', languages: ['nl', 'sv', 'no', 'da', 'is', 'af', 'nb', 'nn'], sha256: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234', size: 38278216 },
  { id: 'pl-cs-sk', sourceFile: 'pl-cs-sk.tzf.gz', label: 'польский+чешский+словацкий', languages: ['pl', 'cs', 'sk'], sha256: '66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd', size: 31813763 },
  { id: 'ro-sq', sourceFile: 'ro-sq.tzf.gz', label: 'румынский+албанский', languages: ['ro', 'sq'], sha256: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91', size: 36809390 },
  { id: 'ta-te-kn-ml', sourceFile: 'ta-te-kn-ml.tzf.gz', label: 'дравидийский', languages: ['ta', 'te', 'kn', 'ml'], sha256: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853', size: 38749394 },
  { id: 'tg', sourceFile: 'tg.tzf.gz', label: 'таджикский', languages: ['tg'], sha256: '362f72d70df36b7c7dfeb78b440165d2c3035468dcb39eed0997aa371ebe2f69', size: 36742394 },
  { id: 'th-lo', sourceFile: 'th-lo.tzf.gz', label: 'тайский+лаосский', languages: ['th', 'lo'], sha256: '0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8', size: 36804870 },
  { id: 'tk', sourceFile: 'tk.tzf.gz', label: 'туркменский', languages: ['tk'], sha256: '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967', size: 36778359 },
  { id: 'tr-az', sourceFile: 'tr-az.tzf.gz', label: 'турецкий+азербайджанский', languages: ['tr', 'az'], sha256: '8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78', size: 31313496 },
  { id: 'tt-ba', sourceFile: 'tt-ba.tzf.gz', label: 'татарский+башкирский', languages: ['tt', 'ba'], sha256: '3417ec872ce7cd9fff0935534a01d788d05b66d5c3e1b6c84f2b46d020442052', size: 37754681 },
  { id: 'uz', sourceFile: 'uz.tzf.gz', label: 'узбекский', languages: ['uz'], sha256: '28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546', size: 34192838 },
  { id: 'vi', sourceFile: 'vi.tzf.gz', label: 'вьетнамский', languages: ['vi'], sha256: '57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe', size: 36794068 },
  { id: 'yue', sourceFile: 'yue.tzf.gz', label: 'кантонский', languages: ['yue'], sha256: '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e', size: 39728127 },
  { id: 'zh', sourceFile: 'zh.tzf.gz', label: 'китайский', languages: ['zh'], sha256: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59', size: 37248428 },
]);

/**
 * Общие артефакты, не относящиеся к семейству языков.
 * @typedef {{ id: string, sourceFile: string, label: string, sha256: string, size: number }} SharedAsset
 */
export const SHARED_ASSETS = Object.freeze([
  { id: 'tinylid', sourceFile: 'tinylid.bin.gz', label: 'определение языка (tinylid, 78 языков)', sha256: '40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876', size: 3877996 },
  { id: 'silero-vad', sourceFile: 'silero_vad.onnx.gz', label: 'Silero VAD (обнаружение речи)', sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', size: 1936861 },
  { id: 'tinypar', sourceFile: 'tinypar.tpar.gz', label: 'разбиение на абзацы (tinypar, текст >300 символов)', sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50', size: 714826 },
]);

/**
 * Канонический маппинг «языковой код → семейство». 75 кодов tinyasr
 * (74 кода из карточки модели на HuggingFace + макроязык `no`).
 * Ключи — нижний регистр; варианты (`zh-Hant`, `sr-Latn`, `uz-Cyrl`, `pt-BR` …)
 * обрабатывает `resolveFamilyId` отбрасыванием региона/письменности.
 */
export const LANGUAGE_TO_FAMILY = Object.freeze({
  af: 'nl-sv-no-da-is-af',
  am: 'am',
  ar: 'ar',
  as: 'gu-bn-pa-si-or-as',
  az: 'tr-az',
  ba: 'tt-ba',
  be: 'be',
  bg: 'bg-sr-hr-bs-sl-mk',
  bn: 'bn',
  bs: 'bg-sr-hr-bs-sl-mk',
  cs: 'pl-cs-sk',
  da: 'nl-sv-no-da-is-af',
  de: 'fr-de',
  el: 'el',
  en: 'en-ru-uk',
  es: 'en-es-it-pt',
  et: 'hu-fi-et',
  fa: 'fa',
  fi: 'hu-fi-et',
  fr: 'fr-de',
  gu: 'gu-bn-pa-si-or-as',
  he: 'he',
  hi: 'hi-mr-ur',
  hr: 'bg-sr-hr-bs-sl-mk',
  hu: 'hu-fi-et',
  hy: 'ka-hy',
  id: 'id-ms',
  is: 'nl-sv-no-da-is-af',
  it: 'en-es-it-pt',
  ja: 'ja',
  ka: 'ka-hy',
  kk: 'kk-ky',
  km: 'en-km',
  kn: 'ta-te-kn-ml',
  ko: 'ko',
  ku: 'ku',
  ky: 'kk-ky',
  lo: 'th-lo',
  lt: 'lt-lv',
  lv: 'lt-lv',
  mk: 'bg-sr-hr-bs-sl-mk',
  ml: 'ta-te-kn-ml',
  mn: 'mn',
  mr: 'hi-mr-ur',
  ms: 'id-ms',
  my: 'my',
  nb: 'nl-sv-no-da-is-af',
  nl: 'nl-sv-no-da-is-af',
  nn: 'nl-sv-no-da-is-af',
  no: 'nl-sv-no-da-is-af',
  or: 'gu-bn-pa-si-or-as',
  pa: 'gu-bn-pa-si-or-as',
  pl: 'pl-cs-sk',
  pt: 'en-es-it-pt',
  ro: 'ro-sq',
  ru: 'en-ru-uk',
  si: 'gu-bn-pa-si-or-as',
  sk: 'pl-cs-sk',
  sl: 'bg-sr-hr-bs-sl-mk',
  sq: 'ro-sq',
  sr: 'bg-sr-hr-bs-sl-mk',
  sv: 'nl-sv-no-da-is-af',
  ta: 'ta-te-kn-ml',
  te: 'ta-te-kn-ml',
  tg: 'tg',
  th: 'th-lo',
  tk: 'tk',
  tr: 'tr-az',
  tt: 'tt-ba',
  uk: 'en-ru-uk',
  ur: 'hi-mr-ur',
  uz: 'uz',
  vi: 'vi',
  yue: 'yue',
  zh: 'zh',
});

/**
 * Первый комплект: скачивается одной операцией (`prepareDefaults`) для первой русской диктовки.
 * Модель `en-ru-uk` (ru/en/uk) + tinylid (определение языка) + Silero VAD.
 */
export const DEFAULT_FIRST_KIT = Object.freeze(['en-ru-uk', 'tinylid', 'silero-vad']);

/** Имя файла распакованного артефакта: `x.tzf.gz` → `x.tzf`. */
export function extractedFileName(sourceFile) {
  return sourceFile.endsWith('.gz') ? sourceFile.slice(0, -'.gz'.length) : sourceFile;
}

/** Все артефакты каталога (семейства + общие) как единый список. */
export function allAssets(catalog = DEFAULT_CATALOG) {
  return [...catalog.families, ...catalog.sharedAssets];
}

/** Найти артефакт по id (семейство или общий), иначе null. */
export function assetById(id, catalog = DEFAULT_CATALOG) {
  return allAssets(catalog).find((asset) => asset.id === id) ?? null;
}

/**
 * Каноническое семейство для языкового кода. Принимает как точный код (`ru`, `yue`),
 * так и вариант с регионом/письменностью (`pt-BR`, `zh-Hant`, `sr-Cyrl`, `uz_Cyrl`).
 * @param language - языковой код или подсказка из tinylid.
 * @param catalog - каталог (по умолчанию настоящий); инъекция для тестов.
 * @returns id семейства или null, если язык не поддержан tinyasr.
 */
export function resolveFamilyId(language, catalog = DEFAULT_CATALOG) {
  if (typeof language !== 'string') return null;
  const normalized = language.trim().toLowerCase();
  if (normalized.length === 0) return null;
  const direct = catalog.languageToFamily[normalized];
  if (direct !== undefined) return direct;
  const base = normalized.split(/[-_]/)[0];
  return catalog.languageToFamily[base] ?? null;
}

/**
 * Канонический базовый код языка из таблицы tinyasr: нормализация регистра,
 * пробелов и региона/письменности (`zh-Hant` → `zh`, `pt-BR` → `pt`,
 * `uz_Cyrl` → `uz`). Единственный источник нормализации кодов — каталог:
 * провайдер (`canonicalLanguageCode` в lib/tinyasr-provider.js) переиспользует
 * эту функцию, а не дублирует правила (finding S8 фикс-ревью).
 * @param language - исходный код языка или подсказка (строка).
 * @param catalog - каталог (по умолчанию настоящий); инъекция для тестов.
 * @returns базовый канонический код или null, если язык не поддержан tinyasr.
 */
export function normalizeLanguageCode(language, catalog = DEFAULT_CATALOG) {
  if (typeof language !== 'string') return null;
  const normalized = language.trim().toLowerCase();
  if (normalized.length === 0) return null;
  const base = normalized.split(/[-_]/)[0];
  return catalog.languageToFamily[base] !== undefined ? base : null;
}

/** Отсортированный список всех поддерживаемых языковых кодов (75). */
export function supportedLanguages(catalog = DEFAULT_CATALOG) {
  return Object.keys(catalog.languageToFamily).sort();
}

/** URL скачивания файла из HuggingFace по закреплённой ревизии. */
export function buildAssetUrl(asset, catalog = DEFAULT_CATALOG, revision = catalog.revision) {
  return `https://huggingface.co/${catalog.repo}/resolve/${revision}/models/${asset.sourceFile}`;
}

/** Каталог по умолчанию: настоящий снимок HuggingFace (см. шапку файла). */
export const DEFAULT_CATALOG = Object.freeze({
  repo: MODEL_REPO,
  revision: HF_REVISION,
  families: FAMILIES,
  sharedAssets: SHARED_ASSETS,
  languageToFamily: LANGUAGE_TO_FAMILY,
});