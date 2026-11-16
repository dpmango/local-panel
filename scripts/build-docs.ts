import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const site = resolve(import.meta.dir, '../docs-site');
const build = Bun.spawn(['bun', 'run', '--cwd', site, 'build'], {
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
});
const status = await build.exited;
if (status !== 0) process.exit(status);

// Preserve VitePress's /ru/ landing URL on static hosts.
await mkdir(resolve(site, 'out/ru'), { recursive: true });
await copyFile(resolve(site, 'out/ru.html'), resolve(site, 'out/ru/index.html'));
await writeFile(resolve(site, 'out/.nojekyll'), '');
