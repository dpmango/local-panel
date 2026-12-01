import { basename, dirname, relative, resolve, sep } from 'node:path'

import { isSafeRelativePath } from './config.ts'
import { logTimestamp, readProjectFile } from './logs.ts'
import type { Probe, Project, ProjectConfig, SetupRole, SetupSuggestion } from './types.ts'

const WEB_PACKAGES = ['next', 'vite', 'nuxt', 'astro', '@sveltejs/kit', 'react-scripts']
const API_PACKAGES = ['express', 'fastify', 'koa', '@nestjs/core', 'hono']
const ROUTE_FILES = [
  'server.ts',
  'server.js',
  'index.ts',
  'index.js',
  'src/server.ts',
  'src/index.ts',
  'main.py',
  'app.py',
  'app/main.py',
  'app/api.py',
]
const HEALTH_ROUTES = ['/health', '/healthz', '/ready', '/readyz', '/api/health', '/api/healthz']
const GET_ROUTES = [
  /^\s*(?:@[\w.]+|app|router)\.get\(\s*['"]([^'"]+)['"]/gm,
  /^\s*@route\(\s*[\w.]+,\s*['"]([^'"]+)['"]\s*,\s*methods\s*=\s*\[\s*['"]GET['"]\s*\]/gm,
]
const BUN_GET_ROUTE = /^\s*['"]([^'"]+)['"]\s*:\s*\{\s*GET\s*:/gm
const HEARTBEAT_FILES = [
  '.local/worker.health.json',
  '.local/runtime/worker/worker.json',
  'worker.health.json',
  'heartbeat.json',
]
const HEARTBEAT_FIELDS = ['updated_at', 'heartbeat_at', 'heartbeatAt', 'updatedAt', 'timestamp']
type ProcessEvidence = { cwd: string; command: string }

function processRole(command: string): SetupRole | undefined {
  if (
    /(?:^|[\s/])(?:celery\s+(?:[^\s]+\s+)*worker|rq\s+worker|(?:[\w.-]+\.)?worker(?:\.[cm]?[jt]s|\.py)?)(?:\s|$)/i.test(
      command,
    )
  )
    return 'worker'
  if (/(?:^|[\s/])(?:uvicorn|gunicorn|hypercorn|fastapi\s+run)(?:\s|$)/i.test(command)) return 'api'
  if (
    /(?:^|[\s/])(?:next(?:-server)?(?:\s+(?:dev|start|v[\d.]+))?|vite|nuxt|astro)(?:\s|$)/i.test(
      command,
    )
  )
    return 'web'
}

async function projectText(root: string, file: string): Promise<string> {
  if (!isSafeRelativePath(file)) return ''
  try {
    return (await readProjectFile({ root, path: resolve(root, file) }, 128 * 1024, false)).text
  } catch {
    return ''
  }
}

async function manifestRole(root: string, folders: string[]): Promise<SetupSuggestion['role']> {
  for (const folder of folders) {
    const manifest = relative(root, resolve(folder, 'package.json'))
    const source = await projectText(root, manifest)
    if (!source) continue
    try {
      const data = JSON.parse(source)
      const packages = { ...data.dependencies, ...data.devDependencies }
      const web = WEB_PACKAGES.some((name) => Object.hasOwn(packages, name))
      const api = API_PACKAGES.some((name) => Object.hasOwn(packages, name))
      if (web !== api) return { kind: web ? 'web' : 'api', manifest }
    } catch {}
  }
}

function entrypoints(root: string, evidence: ProcessEvidence[]) {
  return [
    ...new Set(
      evidence.flatMap(({ cwd, command }) => {
        const script = command.match(
          /^(?:\S*\/)?(?:bun|node)(?:\s+(?:run|--[\w-]+(?:=\S+)?))*\s+([\w./-]+\.[cm]?[jt]s)(?=\s|$)/,
        )?.[1]
        if (!script) return []
        const file = relative(root, resolve(cwd, script))
        return isSafeRelativePath(file) ? [file] : []
      }),
    ),
  ].slice(0, 4)
}

async function entrypointRole(root: string, files: string[]): Promise<SetupSuggestion['role']> {
  for (const source of files) {
    const code = await projectText(root, source)
    const bunWeb = code.includes('Bun.serve(') && /['"]\/\*['"]\s*:/.test(code)
    const nodeWeb =
      code.includes('http.createServer(') &&
      code.includes('createReadStream(') &&
      code.includes('text/html')
    if (bunWeb || nodeWeb) return { kind: 'web', source }
  }
}

async function healthProbe(
  root: string,
  files: Iterable<string>,
  port: number,
  request: (url: string) => Promise<Probe>,
): Promise<SetupSuggestion['probe']> {
  const tried = new Set<string>()
  for (const source of files) {
    const content = await projectText(root, source)
    const patterns = content.includes('Bun.serve(') ? [...GET_ROUTES, BUN_GET_ROUTE] : GET_ROUTES
    for (const declaration of patterns) {
      for (const [, path] of content.matchAll(declaration)) {
        if (!path || !HEALTH_ROUTES.includes(path) || tried.has(path)) continue
        if (tried.size >= 3) return
        tried.add(path)
        const url = `http://127.0.0.1:${port}${path}`
        const { code } = await request(url)
        if (code !== null && code >= 200 && code < 300) return { url, source, status: code }
      }
    }
  }
}

async function heartbeat(
  root: string,
  folders: string[],
  pids: number[],
): Promise<SetupSuggestion['heartbeat']> {
  const paths = new Set(
    folders.flatMap((folder) =>
      HEARTBEAT_FILES.map((file) => relative(root, resolve(folder, file))),
    ),
  )
  for (const path of paths) {
    const source = await projectText(root, path)
    if (!source) continue
    try {
      const data = JSON.parse(source)
      if (data.stopped || (data.pid !== undefined && !pids.includes(data.pid))) continue
      for (const field of HEARTBEAT_FIELDS) {
        const at = logTimestamp(data[field])
        if (at && Math.abs(Date.now() - Date.parse(at)) <= 120_000) return { path, field, at }
      }
    } catch {}
  }
}

export async function suggestMonitoring(
  config: ProjectConfig,
  snapshot: Project,
  processes: (pids: number[]) => ProcessEvidence[],
  request: (url: string) => Promise<Probe>,
): Promise<SetupSuggestion[]> {
  const root = resolve(config.path)
  const pending = config.services.map(async (component): Promise<SetupSuggestion | null> => {
    const live = snapshot.services.find((service) => service.id === `${config.id}:${component.id}`)
    if (!live?.pids.length || component.id.startsWith('task-')) return null
    const evidence = processes(live.pids).filter((item) => {
      const cwd = resolve(item.cwd)
      return cwd === root || (cwd.startsWith(root + sep) && isSafeRelativePath(relative(root, cwd)))
    })
    if (!evidence.length) return null
    const folders = [
      ...new Set(
        evidence.flatMap((item) => {
          const cwd = resolve(item.cwd),
            parent = dirname(cwd)
          return parent.startsWith(root + sep) ? [cwd, parent] : [cwd]
        }),
      ),
    ]
      .filter((folder) => !['node_modules', '.git'].includes(basename(folder)))
      .slice(0, 4)
    const observedEntrypoints = entrypoints(root, evidence)
    const roles = new Set(evidence.map((item) => processRole(item.command)).filter(Boolean))
    const role =
      component.kind !== 'discovered'
        ? undefined
        : roles.size === 1
          ? { kind: [...roles][0]! }
          : roles.size === 0 && live.endpoints.length
            ? ((await manifestRole(root, folders)) ??
              (await entrypointRole(root, observedEntrypoints)))
            : undefined
    const kind = role?.kind ?? component.kind
    const endpoints = live.endpoints.filter((endpoint) =>
      endpoint.addresses.some((address) => ['127.0.0.1', '*', '0.0.0.0'].includes(address)),
    )
    const port =
      endpoints.find((endpoint) => endpoint.port === component.port)?.port ??
      (endpoints.length === 1 ? endpoints[0]!.port : undefined)
    const routeFiles = new Set([
      ...observedEntrypoints,
      ...folders.flatMap((folder) =>
        ROUTE_FILES.map((filename) => relative(root, resolve(folder, filename))),
      ),
    ])
    const [probe, activity] = await Promise.all([
      (kind === 'api' || kind === 'web') && !component.probe && port
        ? healthProbe(root, routeFiles, port, request)
        : undefined,
      kind === 'worker' &&
      !component.activity?.heartbeat &&
      (component.launchd ||
        snapshot.services.filter(
          (service) =>
            service.pids.length && !service.endpoints.length && !service.id.includes(':task-'),
        ).length === 1)
        ? heartbeat(root, [...new Set([...folders, root])], live.pids)
        : undefined,
    ])
    return role || probe || activity
      ? { serviceId: component.id, role, probe, heartbeat: activity }
      : null
  })
  return (await Promise.all(pending)).filter((suggestion) => suggestion !== null)
}
