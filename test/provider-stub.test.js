/**
 * Контракт-тест провайдера `tinyasr-voice` (тикет #2).
 *
 * Основной шов из спеки: провайдер собирается с фиктивным контекстом.
 * Фиктивный реестр `speechToText` повторяет правила официального реестра
 * из исходников @deepseek-ai/dsh-experimental-speech-to-text v0.3.0-rc.5
 * (src/index.ts, register()): зарезервированный id `auto`, обязательный
 * hint `auto` в languages, запрет дубликатов, возврат disposer'а.
 *
 * Запуск: node --test test/provider-*.js из папки плагина; раннер — Node.js
 * из runtime DSH (C:\Users\molianovm\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, createStubProvider, wavDurationSeconds, PROVIDER_ID, STUB_TEXT, LANGUAGES } from '../index.js';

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

test('apply регистрирует провайдера tinyasr-voice в реестре speechToText', () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.equal(ctx.providers.size, 1);
  const provider = ctx.providers.get(PROVIDER_ID);
  assert.ok(provider, `провайдер ${PROVIDER_ID} не зарегистрирован`);
  assert.equal(provider.info.id, PROVIDER_ID);
  assert.equal(provider.info.location, 'host-local');
  assert.equal(typeof provider.info.name, 'string');
  assert.ok(provider.info.name.length > 0);
  // Контракт реестра: languages обязан включать 'auto'.
  assert.ok(provider.info.languages.includes('auto'));
  // Заглушка сразу готова к записи: preparation отсутствует.
  assert.equal(provider.preparation, undefined);
});

test('transcribe возвращает Transcript ожидаемой формы для WAV-фикстура', async () => {
  const provider = createStubProvider();
  // 0.5 секунды: 16000 Гц * 2 байта * 0.5 с = 16000 байт PCM-данных.
  const audio = buildWav(16000);
  const result = await provider.transcribe({ audio, language: 'auto' }, new AbortController().signal);
  assert.deepEqual(Object.keys(result).sort(), ['audioSeconds', 'inferenceSeconds', 'text']);
  assert.equal(typeof result.text, 'string');
  assert.ok(result.text.length > 0, 'заглушка должна возвращать нетестовый текст');
  assert.ok(Math.abs(result.audioSeconds - 0.5) < 1e-9, `audioSeconds=${result.audioSeconds}, ожидалось 0.5`);
  assert.equal(typeof result.inferenceSeconds, 'number');
  assert.ok(Number.isFinite(result.inferenceSeconds) && result.inferenceSeconds >= 0);
});

test('transcribe принимает каждую языковую подсказку провайдера', async () => {
  const provider = createStubProvider();
  for (const language of LANGUAGES) {
    const result = await provider.transcribe({ audio: buildWav(3200), language }, new AbortController().signal);
    assert.equal(result.text, STUB_TEXT);
    assert.ok(Math.abs(result.audioSeconds - 0.1) < 1e-9);
  }
});

test('transcribe отклоняет неканонический WAV', async () => {
  const provider = createStubProvider();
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
});

test('transcribe уважает уже отменённый сигнал', async () => {
  const provider = createStubProvider();
  const controller = new AbortController();
  controller.abort(new Error('cancelled by test'));
  await assert.rejects(provider.transcribe({ audio: buildWav(3200), language: 'auto' }, controller.signal),
    /cancelled by test/);
});

test('дубликат регистрации отклоняется правилом реестра', () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.throws(() => ctx.speechToText.register(createStubProvider()), /already registered/);
});

test('disposer из ctx.effect снимает провайдера из реестра', async () => {
  const ctx = makeFakeCtx();
  apply(ctx);
  assert.equal(ctx.providers.size, 1);
  await ctx.disposers[0]();
  assert.equal(ctx.providers.size, 0);
  // Повторная регистрация после снятия — без ошибки дубликата.
  ctx.speechToText.register(createStubProvider());
  assert.equal(ctx.providers.size, 1);
});

test('wavDurationSeconds считает длительность канонической записи', () => {
  // Пустая запись неканонична: официальный validateWave требует минимум 46 байт.
  assert.throws(() => wavDurationSeconds(buildWav(0)), /canonical/);
  assert.ok(Math.abs(wavDurationSeconds(buildWav(2)) - 2 / 32000) < 1e-12);
  assert.ok(Math.abs(wavDurationSeconds(buildWav(32000)) - 1) < 1e-12);
  assert.throws(() => wavDurationSeconds(new Uint8Array([1, 2, 3])), /canonical/);
});
