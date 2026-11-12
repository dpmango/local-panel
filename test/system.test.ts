import { expect, test } from 'bun:test';
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from '../src/system.ts';

test.skipIf(process.platform !== 'darwin')('lsof preserves Cyrillic process names and paths', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'panel-кириллица-')));
  const name = 'Тест Музыка';
  const executable = join(root, name);
  await copyFile('/bin/sleep', executable);
  const child = Bun.spawn([executable, '30'], { cwd: root, stdout: 'ignore', stderr: 'ignore' });
  try {
    const output = await runCommand(['/usr/sbin/lsof', '-a', '-p', String(child.pid), '-d', 'cwd', '-Fpcn']);
    expect(output).toContain(`\nc${name}\n`);
    expect(output).toContain(`\nn${root}\n`);
  } finally {
    child.kill();
    await child.exited;
    await rm(root, { recursive: true, force: true });
  }
});
