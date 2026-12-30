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