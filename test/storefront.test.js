/**
 * Guard'ы витрины (тикет #18): детерминированные проверки ассетов карточки
 * в Маркете/Каталоге — screenshots.json по схеме каталога awesome-dsh-plugin
 * (массив или {screenshots: []} из 1–8 относительных путей растровых
 * изображений, файлы должны лежать в репозитории), иконка (PNG, квадрат,
 * сторона 96–256 px, ≤256 KiB — каталог рисует её ~96 px, вектор не принимает)
 * и locale-строки витрины (meta.title/description в каждой локали;
 * meta.detail, если объявлен, указывает на существующий .md в пакете;
 * тексты витрины готовятся под БУДУЩее имя пакета dsh-tinyasr-native —
 * старое имя пакета dsh-tinyasr-voice в них не встречается, идентификатор
 * провайдера tinyasr-voice при этом не меняется).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel));
const readText = (rel) => read(rel).toString('utf8');

const RASTER_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Стороны PNG из заголовка IHDR: сигнатура 0–8, тип чанка 12–16, стороны 16–24 (big-endian). */
function pngSize(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  assert.deepEqual([...buf.subarray(0, 8)], sig, 'asset не является PNG (сигнатура)');
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', 'в PNG нет чанка IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('screenshots.json: валиден по схеме каталога (1–8 относительных путей, файлы существуют)', () => {
  assert.ok(existsSync(join(ROOT, 'screenshots.json')),
    'в корне репозитория нет screenshots.json (каталог ищет его рядом с package.json)');
  const parsed = JSON.parse(readText('screenshots.json'));
  const list = Array.isArray(parsed) ? parsed : parsed?.screenshots;
  assert.ok(Array.isArray(list),
    'screenshots.json — массив путей или объект с полем screenshots (схема Каталога)');
  assert.ok(list.length >= 1 && list.length <= 8,
    `число скриншотов вне диапазона 1–8: ${list.length}`);
  for (const entry of list) {
    assert.equal(typeof entry, 'string', `запись не строка: ${JSON.stringify(entry)}`);
    assert.ok(entry.trim() !== '', 'пустая запись скриншота');
    assert.ok(!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(entry),
      `абсолютный URL недопустим, путь относительный: ${entry}`);
    assert.ok(!entry.startsWith('/') && !entry.startsWith('\\'),
      `путь не должен быть абсолютным: ${entry}`);
    assert.ok(!entry.includes('\\'), `используйте прямые слэши: ${entry}`);
    const dot = entry.lastIndexOf('.');
    const ext = dot === -1 ? '' : entry.slice(dot).toLowerCase();
    assert.ok(RASTER_EXT.has(ext),
      `каталог принимает только растр (png/jpg/jpeg/webp): ${entry}`);
    assert.ok(existsSync(join(ROOT, entry)), `файл скриншота отсутствует в репозитории: ${entry}`);
    assert.ok(read(entry).length > 0, `файл скриншота пуст: ${entry}`);
  }
});

test('icon: assets/icon.png — PNG-квадрат 96–256 px, ≤256 KiB', () => {
  assert.ok(existsSync(join(ROOT, 'assets', 'icon.png')),
    'нет растровой иконки assets/icon.png (каталог не принимает SVG, рисует ~96 px)');
  const buf = read(join('assets', 'icon.png'));
  const { width, height } = pngSize(buf);
  assert.equal(width, height, `иконка не квадратная: ${width}x${height}`);
  assert.ok(width >= 96 && width <= 256,
    `сторона иконки вне диапазона ~96 px (96–256): ${width}`);
  assert.ok(buf.length <= 256 * 1024, `иконка тяжелее 256 KiB: ${buf.length} байт`);
});

test('locale-витрина: meta.title/description в каждой локали, detail-документ существует, старое имя пакета не встречается', () => {
  const locales = ['en.json', 'ru.json'];
  const detailDocs = [];
  for (const name of locales) {
    const rel = join('locale', name);
    assert.ok(existsSync(join(ROOT, 'locale', name)), `нет локали ${name}`);
    const meta = JSON.parse(readText(rel)).meta ?? {};
    assert.equal(typeof meta.title, 'string');
    assert.ok(meta.title.trim() !== '', `${rel}: пустой meta.title`);
    assert.equal(typeof meta.description, 'string');
    assert.ok(meta.description.trim() !== '', `${rel}: пустой meta.description`);
    if (meta.detail !== undefined) {
      assert.equal(typeof meta.detail, 'string');
      assert.ok(!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(meta.detail),
        `${rel}: meta.detail — относительный путь: ${meta.detail}`);
      assert.ok(meta.detail.endsWith('.md') || meta.detail.endsWith('.markdown'),
        `${rel}: meta.detail оканчивается на .md: ${meta.detail}`);
      assert.ok(existsSync(join(ROOT, meta.detail)),
        `${rel}: объявленный detail-документ отсутствует: ${meta.detail}`);
      detailDocs.push(meta.detail);
    }
  }
  assert.ok(detailDocs.length > 0,
    'ни в одной локали не объявлен meta.detail — detail-документ витрины не подключён');
  // Витрина готовится под БУДУЩее имя пакета dsh-tinyasr-native (переименование — тикет #19):
  // старое имя пакета в текстах витрины не встречается. Идентификатор провайдера
  // tinyasr-voice (подстрока нового имени тоже) не затрагивается.
  const storefront = [
    ...locales.map((n) => readText(join('locale', n))),
    ...detailDocs.map((d) => readText(d)),
  ].join('\n');
  assert.ok(!storefront.includes('dsh-tinyasr-voice'),
    'тексты витрины содержат старое имя пакета dsh-tinyasr-voice — готовятся под dsh-tinyasr-native');
});
