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
 *   FAKE_INFERENCE_SECONDS         — метрика inferenceSeconds в ok-ответе (по умолчанию 0.05).
 *
 * Файл WAV проверяется по каноническим правилам DSH (16 kHz mono PCM16) — как это
 * делает настоящий адаптер: неканоничная запись получает ответ status=error.
 */
import { readFileSync, appendFileSync } from 'node:fs';

const logFile = process.env.FAKE_LOG;
const mode = process.env.FAKE_MODE ?? 'ok';

function respond(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

/** Каноническая запись DSH: RIFF/WAVE, 44-байтовый заголовок, 16 kHz, mono, PCM16. */
function wavProblem(path) {
  try {
    const buf = readFileSync(path);
    const ascii = (s, offset) => {
      for (let i = 0; i < s.length; i++) {
        if (buf[offset + i] !== s.charCodeAt(i)) return false;
      }
      return true;
    };
    if (buf.length < 46
      || !ascii('RIFF', 0) || !ascii('WAVE', 8) || !ascii('fmt ', 12)
      || buf.readUInt32LE(24) !== 16000 || buf.readUInt16LE(22) !== 1 || buf.readUInt16LE(34) !== 16) {
      return 'wav: запись не канонична (ожидается 16 kHz mono PCM16)';
    }
    return null;
  } catch (error) {
    return `wav: не удалось прочитать ${path}: ${error.message}`;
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