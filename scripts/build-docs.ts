import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { basePath } from '../docs-site/base-path.mjs'

const site = resolve(import.meta.dir, '../docs-site')
const build = Bun.spawn(['bun', 'run', '--cwd', site, 'build'], {
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
})
const status = await build.exited
if (status !== 0) process.exit(status)

// Preserve VitePress's /ru/ landing URL on static hosts.
await mkdir(resolve(site, 'out/ru'), { recursive: true })
await copyFile(resolve(site, 'out/ru.html'), resolve(site, 'out/ru/index.html'))
await writeFile(resolve(site, 'out/.nojekyll'), '')
const workerUrl = Bun.escapeHTML(`${basePath}/worker-tasks`)
await writeFile(
  resolve(site, 'out/outreach-worker-tasks.html'),
  `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${workerUrl}"><link rel="canonical" href="${workerUrl}"><title>Метрики воркеров</title></head><body><a href="${workerUrl}">Метрики воркеров</a></body></html>`,
)
