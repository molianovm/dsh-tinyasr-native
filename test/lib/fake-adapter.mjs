/**
 * Фиктивный нативный адаптер tinyasr для контракт-тестов провайдера (тикет #5).
 *
 * Эмулирует JSON-lines serve-протокол tinyasr-adapter.exe (контракт в native/README.md):
 * запросы читаются из stdin по строке, ответы пишутся в stdout с flush. Реальный
 * Rust-бинарник для этих тестов не нужен — поведение управляется переменными окружения:
 *
 *   FAKE_LOG                       — файл, куда дописывается каждый принятый запрос
 *                                    (независимый источник фактов для проверок маршрутизации);
 *   FAKE_MODE                      — ok (по умолчанию) | error | hang | crash | bad-json;
 *   FAKE_ERROR                     — текст ошибки для FAKE_MODE=error;
 *   FAKE_TEXT                      — текст в ok-ответе;
 *   FAKE_AUDIO_SECONDS             — метрика audioSeconds в ok-ответе (по умолчанию 0.5);
 *   FAKE_INFERENCE_SECONDS         — метрика inferenceSeconds в ok-ответе (по умолчанию 0.05);
 *   FAKE_AUTO_LANG                 — эмуляция статуса outside-model (протокол «Авто», тикет
 *                                    P1): запросы БЕЗ поля lang (авто) получают ответ
 *                                    { status: 'outside-model', language: <FAKE_AUTO_LANG> }
 *                                    вместо текста — как настоящий адаптер, определивший язык
 *                                    вне загруженной модели;
 *   FAKE_OUTSIDE_ALWAYS            — '1': outside-model возвращается ВСЕГДА (даже для
 *                                    явного lang) — для теста исчерпания повторного пути.
 *
 * Файл WAV проверяется каноническими правилами DSH (lib/wav.js, 16 kHz mono PCM16) —
 * как это делает настоящий адаптер: неканоничная запись получает ответ status=error.
 */
import { readFileSync, appendFileSync } from 'node:fs';
import { wavDurationSeconds } from '../../lib/wav.js';

const logFile = process.env.FAKE_LOG;
const mode = process.env.FAKE_MODE ?? 'ok';
const autoLang = process.env.FAKE_AUTO_LANG;
const outsideAlways = process.env.FAKE_OUTSIDE_ALWAYS === '1';

function respond(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

/** Каноническая запись DSH: правила — lib/wav.js (единственный источник проверок WAV). */
function wavProblem(path) {
  try {
    wavDurationSeconds(readFileSync(path));
    return null;
  } catch (error) {
    return `wav: ${error.message}`;
  }
}

let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line.trim().length > 0) handle(line);
  }
});

function handle(line) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    respond({ status: 'error', error: 'запрос: не JSON' });
    return;
  }
  if (logFile !== undefined) appendFileSync(logFile, `${line}\n`);

  if (mode === 'hang') return; // адаптер молчит — для проверки отмены по signal
  if (mode === 'crash') process.exit(1); // адаптер падает без ответа
  if (mode === 'bad-json') { process.stdout.write('это не json\n'); return; }

  const problem = request.audioPath !== undefined
    ? wavProblem(request.audioPath)
    : (request.audioBase64 !== undefined ? null : 'запрос: нужен audioPath или audioBase64');
  if (problem !== null) {
    respond({ id: request.id, status: 'error', error: problem });
    return;
  }
  // Протокол «Авто» (P1): tinylid определил язык вне загруженной модели —
  // адаптер отвечает отдельным статусом вместо текста; провайдер догружает
  // семейство и повторяет диктовку с явным lang.
  if (outsideAlways || (autoLang !== undefined && request.lang === undefined)) {
    respond({ id: request.id, status: 'outside-model', language: autoLang ?? 'fr' });
    return;
  }
  if (mode === 'error') {
    respond({ id: request.id, status: 'error', error: process.env.FAKE_ERROR ?? 'искусственная ошибка адаптера' });
    return;
  }
  respond({
    id: request.id,
    status: 'ok',
    text: process.env.FAKE_TEXT ?? 'фиктивный распознанный текст',
    audioSeconds: Number(process.env.FAKE_AUDIO_SECONDS ?? '0.5'),
    inferenceSeconds: Number(process.env.FAKE_INFERENCE_SECONDS ?? '0.05'),
    language: request.lang ?? 'ru',
  });
}