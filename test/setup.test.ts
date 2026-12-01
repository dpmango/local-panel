import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { suggestMonitoring } from '../src/setup.ts'
import type { Endpoint, Project, ProjectConfig, Service } from '../src/types.ts'

const folders: string[] = []
afterEach(() =>
  Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))),
)

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'local-panel-setup-')))
  folders.push(root)
  for (const folder of ['frontend', 'backend', 'worker']) await mkdir(join(root, folder))
  const config: ProjectConfig = {
    id: 'example',
    path: root,
    name: 'Example',
    stack: [],
    services: ['web', 'api', 'jobs'].map((id) => ({
      id,
      name: id,
      kind: 'discovered',
      runtime: 'Bun',
    })),
  }
  const service = (id: string, pid: number, port?: number): Service => ({
    id: `example:${id}`,
    name: id,
    kind: 'discovered',
    runtime: 'Bun',
    pids: [pid],
    status: 'running',
    endpoints: port ? [{ port, addresses: ['127.0.0.1'], scope: 'local' } satisfies Endpoint] : [],
    cpuPercent: 0,
    memoryBytes: 0,
    uptime: null,
    url: null,
    probe: null,
    logs: [],
  })
  const snapshot: Project = {
    id: config.id,
    name: config.name,
    path: root,
    stack: [],
    source: 'discovered',
    temporary: false,
    status: 'running',
    cpuPercent: 0,
    memoryBytes: 0,
    services: [service('web', 1, 3000), service('api', 2, 8000), service('jobs', 3)],
  }
  const spawned = [
    { cwd: join(root, 'frontend'), command: 'node app.js' },
    { cwd: join(root, 'backend'), command: 'python -m uvicorn main:app' },
    { cwd: join(root, 'worker'), command: 'bun worker.ts' },
  ]
  const processes = (pids: number[]) => pids.map((pid) => spawned[pid - 1]!)
  return { root, config, snapshot, processes }
}

test('suggests roles, a declared responding check, and a fresh worker heartbeat', async () => {
  const { root, config, snapshot, processes } = await fixture()
  await writeFile(
    join(root, 'frontend/package.json'),
    JSON.stringify({ devDependencies: { vite: '1' } }),
  )
  await writeFile(join(root, 'backend/main.py'), '@app.get("/health")\n@app.get("/ready")\n')
  const at = new Date().toISOString()
  await writeFile(join(root, 'worker/heartbeat.json'), JSON.stringify({ pid: 3, heartbeatAt: at }))
  const requested: string[] = []
  const result = await suggestMonitoring(config, snapshot, processes, async (url) => {
    requested.push(url)
    return { code: url.endsWith('/ready') ? 200 : 404, latencyMs: 1, error: null }
  })

  expect(requested).toEqual(['http://127.0.0.1:8000/health', 'http://127.0.0.1:8000/ready'])
  expect(result).toEqual([
    { serviceId: 'web', role: { kind: 'web', manifest: 'frontend/package.json' } },
    {
      serviceId: 'api',
      role: { kind: 'api' },
      probe: { url: 'http://127.0.0.1:8000/ready', status: 200, source: 'backend/main.py' },
    },
    {
      serviceId: 'jobs',
      role: { kind: 'worker' },
      heartbeat: { path: 'worker/heartbeat.json', field: 'heartbeatAt', at },
    },
  ])
  expect(config.services.map((component) => component.kind)).toEqual([
    'discovered',
    'discovered',
    'discovered',
  ])
})

test('preserves manual fields and leaves an unverified heartbeat or out-of-project source empty', async () => {
  const { root, config, snapshot, processes } = await fixture()
  config.services[1] = {
    ...config.services[1]!,
    kind: 'api',
    probe: 'http://127.0.0.1:8000/manual',
  }
  await writeFile(join(root, 'backend/main.py'), '@app.get("/health")\n')
  await writeFile(
    join(root, 'worker/heartbeat.json'),
    JSON.stringify({ pid: 42, heartbeatAt: Date.now() }),
  )
  const privateFolder = await mkdtemp(join(tmpdir(), 'local-panel-outside-'))
  folders.push(privateFolder)
  await writeFile(
    join(privateFolder, 'package.json'),
    JSON.stringify({ dependencies: { vite: '1' } }),
  )
  await symlink(join(privateFolder, 'package.json'), join(root, 'frontend/package.json'))
  const result = await suggestMonitoring(config, snapshot, processes, async () => {
    throw new Error('Unexpected probe')
  })
  expect(result).toEqual([{ serviceId: 'jobs', role: { kind: 'worker' } }])
})

test('reads a combined Bun web server and an explicitly declared Python health route', async () => {
  const { root, config, snapshot, processes } = await fixture()
  await writeFile(
    join(root, 'frontend/app.js'),
    `Bun.serve({ routes: {
    '/api/health': { GET: handler },
    '/*': index,
  } });`,
  )
  await writeFile(
    join(root, 'backend/main.py'),
    `@route(app, "/ready", methods=["POST"])
@route(app, "/health", methods=["GET"])`,
  )
  const observed = (pids: number[]) =>
    processes(pids).map((process) =>
      process.command === 'node app.js' ? { ...process, command: 'bun --hot app.js' } : process,
    )
  const requested: string[] = []
  const result = await suggestMonitoring(config, snapshot, observed, async (url) => {
    requested.push(url)
    return { code: 200, latencyMs: 1, error: null }
  })
  expect(requested.sort()).toEqual([
    'http://127.0.0.1:3000/api/health',
    'http://127.0.0.1:8000/health',
  ])
  expect(result).toMatchObject([
    {
      serviceId: 'web',
      role: { kind: 'web', source: 'frontend/app.js' },
      probe: { source: 'frontend/app.js', status: 200 },
    },
    { serviceId: 'api', role: { kind: 'api' }, probe: { source: 'backend/main.py', status: 200 } },
    { serviceId: 'jobs', role: { kind: 'worker' } },
  ])
})
