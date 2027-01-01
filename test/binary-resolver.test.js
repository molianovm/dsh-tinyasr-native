/**
 * Юнит-тесты шва резолвера бинарника Нативного адаптера (тикет #14):
 * packaged-layout «платформа-архитектура» `native/bin/<platform>-<arch>/`
 * и порядок разрешения TINYASR_ADAPTER_BIN → packaged-бинарник текущей
 * платформы → dev-путь `native/target/release`. Чистые вызовы резолвера,
 * без spawn процесса; packaged-бинарники эмулируются файлами во временном
 * каталоге (инъекция pluginRoot/platform/arch).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveAdapterBinary,
  packagedAdapterRelPath,
  binaryMissingMessage,
  BINARY_ENV_VAR,
} from '../lib/tinyasr-provider.js';

/** Создать временный корень плагина с packaged-бинарником для заданной платформы/архитектуры. */
async function makePluginRoot({ platform, arch, exe = true }) {
  const root = await mkdtemp(join(tmpdir(), 'tinyasr-resolver-'));
  const rel = packagedAdapterRelPath(platform, arch);
  const dir = join(root, join(...rel.split('/')));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, exe ? 'tinyasr-adapter.exe' : 'tinyasr-adapter'), '');
  return root;
}

test('resolveAdapterBinary: packaged-бинарник текущей платформы выбирается, если лежит в native/bin', async () => {
  const root = await makePluginRoot({ platform: 'win32', arch: 'x64' });
  try {
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'win32', arch: 'x64' }),
      join(root, 'native', 'bin', 'win32-x64', 'tinyasr-adapter.exe'),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('packagedAdapterRelPath: маппинт платформа-архитектура → каталог native/bin/<platform>-<arch>', () => {
  // Спека #13: пребилды win-x64 / macos-arm64 / macos-x64 / linux-x64;
  // вне win32 бинарник без .exe.
  assert.equal(packagedAdapterRelPath('win32', 'x64'), 'native/bin/win32-x64/tinyasr-adapter.exe');
  assert.equal(packagedAdapterRelPath('darwin', 'arm64'), 'native/bin/darwin-arm64/tinyasr-adapter');
  assert.equal(packagedAdapterRelPath('darwin', 'x64'), 'native/bin/darwin-x64/tinyasr-adapter');
  assert.equal(packagedAdapterRelPath('linux', 'x64'), 'native/bin/linux-x64/tinyasr-adapter');
  // Платформа/архитектура вне packaged-layout → null (резолвер уходит на dev-путь).
  assert.equal(packagedAdapterRelPath('freebsd', 'x64'), null);
  assert.equal(packagedAdapterRelPath('win32', 'ia32'), null);
});

test('resolveAdapterBinary: packaged-бинарник macos-arm64 выбирается по процессной платформе/архитектуре', async () => {
  const root = await makePluginRoot({ platform: 'darwin', arch: 'arm64', exe: false });
  try {
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'darwin', arch: 'arm64' }),
      join(root, 'native', 'bin', 'darwin-arm64', 'tinyasr-adapter'),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('resolveAdapterBinary: TINYASR_ADAPTER_BIN имеет приоритет над packaged-бинарником', async () => {
  const root = await makePluginRoot({ platform: 'win32', arch: 'x64' });
  try {
    const custom = 'D:\\tools\\tinyasr-adapter.exe';
    assert.equal(
      resolveAdapterBinary({ env: { [BINARY_ENV_VAR]: custom }, pluginRoot: root, platform: 'win32', arch: 'x64' }),
      custom,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('binaryMissingMessage: win32 — MSVC-инструкция (vcvars64 + cargo build --release), старые якоря сохранены', () => {
  const message = binaryMissingMessage('X:\\a.exe', 'win32');
  // Новый packaged-layout и dev-путь — оба упомянуты (тикет #14).
  assert.match(message, /native[\\/]bin[\\/]<platform>-<arch>/);
  assert.match(message, /native[\\/]target[\\/]release/);
  // Старые якоря инструкции сохранены (фикс ревью C1: сообщение Windows не
  // изменилось — MSVC-инструкция осталась).
  assert.match(message, /не найден/);
  assert.match(message, /native[\\]README\.md/);
  assert.match(message, /vcvars64/);
  assert.match(message, /cargo build --release/);
  assert.match(message, new RegExp(BINARY_ENV_VAR));
  // Dev-путь в сообщении — с .exe (win32).
  assert.match(message, /tinyasr-adapter\.exe/);
});

test('binaryMissingMessage: posix (darwin/linux) — универсальная «соберите cargo build --release в native/», без vcvars64 (фикс ревью C1)', () => {
  for (const platform of ['darwin', 'linux']) {
    const message = binaryMissingMessage('/home/user/tinyasr-adapter', platform);
    assert.match(message, /не найден/);
    assert.match(message, /native\/bin\/<platform>-<arch>/);
    // Dev-путь в posix-сообщении — без .exe.
    assert.match(message, /native\/target\/release\/tinyasr-adapter(?!\.exe)/);
    assert.match(message, /выполните cargo build --release в каталоге native\//);
    assert.ok(!message.includes('vcvars64'),
      `posix-сообщение не должно содержать MSVC-инструкцию (платформа ${platform})`);
    assert.match(message, new RegExp(BINARY_ENV_VAR));
  }
});

test('resolveAdapterBinary: dev-фолбэк — dev-путь native/target/release (.exe на win32, без расширения на posix)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tinyasr-resolver-'));
  try {
    // Dev-машина Windows: native/bin отсутствует, резолвер возвращает dev-путь
    // с .exe как раньше (поведение Windows не сломано).
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'win32', arch: 'x64' }),
      join(root, 'native', 'target', 'release', 'tinyasr-adapter.exe'),
    );
    // posix (darwin/linux): dev-путь БЕЗ .exe — cargo build на macOS/Linux
    // кладёт tinyasr-adapter без расширения (фикс ревью C1; правило то же,
    // что у packagedAdapterRelPath).
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'darwin', arch: 'arm64' }),
      join(root, 'native', 'target', 'release', 'tinyasr-adapter'),
    );
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'linux', arch: 'x64' }),
      join(root, 'native', 'target', 'release', 'tinyasr-adapter'),
    );
    // Платформа вне packaged-layout (гипотетическая, не win32) — тоже dev-путь
    // без .exe.
    assert.equal(
      resolveAdapterBinary({ env: {}, pluginRoot: root, platform: 'freebsd', arch: 'x64' }),
      join(root, 'native', 'target', 'release', 'tinyasr-adapter'),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
