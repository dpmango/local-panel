import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { HealthTracker } from './activity.ts'
import { Controls } from './control.ts'
import { PanelError } from './errors.ts'
import { ExternalMonitor } from './external.ts'
import { localizeResponse, requestLocale } from './i18n.ts'
import { LogError, projectLogs, tailLog } from './logs.ts'
import { Notifications } from './notifications.ts'
import { Monitor, probe } from './scanner.ts'
import { suggestMonitoring } from './setup.ts'
import { SoftwareMonitor } from './software.ts'
import { Store } from './store.ts'
import type { ProjectConfig } from './types.ts'
import { AiUsage, isAiUsagePeriod } from './usage.ts'

const ROOT = resolve(import.meta.dir, '..')
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
}
export function allowedRequest(request: Request, port: number) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  if (!hosts.includes(request.headers.get('host') ?? new URL(request.url).host)) return false
  if (!new URL(request.url).pathname.startsWith('/api/')) return true
  const origin = request.headers.get('origin')
  return (
    (!origin || hosts.some((h) => origin === `http://${h}`)) &&
    request.headers.get('sec-fetch-site') !== 'cross-site'
  )
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: SECURITY_HEADERS })
}

async function body(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
    throw new PanelError('Ожидается JSON', 415)
  const reader = request.body?.getReader()
  if (!reader) throw new PanelError('Пустой запрос')
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 64 * 1024) {
      await reader.cancel()
      throw new PanelError('Настройки превышают допустимый размер', 413)
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new PanelError('Неверный JSON')
  }
}

export function validMutation(request: Request, token: string) {
  const supplied = request.headers.get('x-panel-token') ?? ''
  const actual = Buffer.from(supplied),
    expected = Buffer.from(token)
  return (
    request.headers.get('origin') === new URL(request.url).origin &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected)
  )
}

export async function startServer(
  port = 8480,
  options: {
    dbPath?: string
    seed?: ProjectConfig[]
    softwareNetwork?: boolean
    projectsRoot?: string
  } = {},
) {
  const seed =
    options.seed ??
    (() => JSON.parse(readFileSync(resolve(ROOT, 'projects.json'), 'utf8')) as ProjectConfig[])
  await mkdir(resolve(ROOT, 'data'), { recursive: true })
  const projectsRoot = options.projectsRoot ? await realpath(options.projectsRoot) : undefined
  if (projectsRoot && !(await stat(projectsRoot)).isDirectory())
    throw new Error('Expected a directory for --projects-root')
  const store = new Store(options.dbPath ?? resolve(ROOT, 'data/panel.sqlite'), seed, {
    projectsRoot,
  })
  let menuScale = store.getMenuScale()
  const controls = new Controls(store)
  const health = new HealthTracker(store.getOpenIssues())
  const notifications = new Notifications(store)
  const aiUsage = new AiUsage()
  const csrfToken = randomBytes(32).toString('hex')
  const version = (await Bun.file(resolve(ROOT, 'package.json')).json()).version
  let stopping = false
  const monitoringSettings = store.getMonitoringSettings()
  const monitor = new Monitor(
    store.getConfigs(),
    async (snapshot, config) => {
      if (snapshot.error) {
        snapshot.projectOrder = store.getProjectOrder()
        store.record(snapshot)
        return
      }
      await health.enrich(snapshot, config)
      for (const project of snapshot.projects) {
        const pc = config.find((p) => p.id === project.id)
        for (const service of project.services) {
          const sc = pc?.services.find((s) => `${pc.id}:${s.id}` === service.id)
          if (pc && sc) service.control = await controls.describe(pc, sc)
        }
      }
      if (config !== monitor.config) return false
      store.record(snapshot)
      void notifications.observe(snapshot)
      snapshot.projectOrder = store.getProjectOrder()
      snapshot.historySince = store.historySince
      for (const project of snapshot.projects) project.lastSeenAt = store.getLastSeen(project.id)
      monitor.config = store.getConfigs()
    },
    monitoringSettings.intervalMs,
    projectsRoot,
  )
  monitor.setHttpProbeIntervalMs(monitoringSettings.httpProbeIntervalMs)
  monitor.snapshot.projectOrder = store.getProjectOrder()
  const external = new ExternalMonitor(() => {
    const projectIds = new Set(monitor.config.map((project) => project.id))
    return store.getExternalServers().filter((server) => projectIds.has(server.projectId))
  })
  const snapshot = () => ({
    ...monitor.snapshot,
    menuScale,
    projects: monitor.snapshot.projects.map((project) => {
      const externalServers = external.forProject(project.id)
      return externalServers.length ? { ...project, externalServers } : project
    }),
  })
  const software = new SoftwareMonitor(
    store,
    () => ({ config: store.getConfigs(), snapshot: monitor.snapshot }),
    options.softwareNetwork ?? true,
    (report) => {
      void notifications.observeSoftware(report)
    },
  )
  const refresh = () => {
    monitor.config = store.getConfigs()
    monitor.snapshot.projectOrder = store.getProjectOrder()
    void monitor.scan()
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    idleTimeout: 30,
    async fetch(request, server) {
      const locale = requestLocale(request)
      const json = (data: unknown, status = 200) =>
        Response.json(localizeResponse(data, locale), {
          status,
          headers: { ...SECURITY_HEADERS, 'Content-Language': locale, Vary: 'Accept-Language' },
        })
      if (!allowedRequest(request, server.port))
        return json({ error: 'Доступ разрешён только из локальной панели' }, 403)
      const url = new URL(request.url)
      if (stopping) return json({ error: 'Панель завершает работу' }, 503)
      if (request.method !== 'GET') {
        if (
          !['POST', 'PUT', 'DELETE'].includes(request.method) ||
          !url.pathname.startsWith('/api/')
        )
          return json({ error: 'Метод не поддерживается' }, 405)
        if (!validMutation(request, csrfToken))
          return json(
            { error: 'Сессия устарела или запрос пришёл с другого сайта. Обнови страницу.' },
            403,
          )
        try {
          const input = await body(request)
          if (request.method === 'PUT' && url.pathname === '/api/monitoring') {
            const settings = store.saveMonitoringSettings(
              input?.intervalMs,
              input?.httpProbeIntervalMs,
            )
            monitor.setIntervalMs(settings.intervalMs)
            monitor.setHttpProbeIntervalMs(settings.httpProbeIntervalMs)
            return json(settings)
          }
          if (request.method === 'PUT' && url.pathname === '/api/menu-scale') {
            menuScale = store.saveMenuScale(input?.cpuPercent, input?.memoryGiB)
            return json(menuScale)
          }
          if (request.method === 'PUT' && url.pathname === '/api/notifications') {
            if (typeof input?.enabled !== 'boolean')
              throw new PanelError('Укажи enabled: true или false')
            return json(notifications.setEnabled(input.enabled))
          }
          if (request.method === 'POST' && url.pathname === '/api/notifications/test')
            return json(await notifications.test())
          if (request.method === 'POST' && url.pathname === '/api/software/refresh') {
            software.refresh(true)
            return json(software.report, 202)
          }
          if (request.method === 'PUT' && url.pathname === '/api/software/network') {
            if (typeof input?.enabled !== 'boolean')
              throw new PanelError('Укажи enabled: true или false')
            software.setNetwork(input.enabled)
            return json(software.report)
          }
          if (request.method === 'PUT' && url.pathname === '/api/projects/order') {
            const registry = store.reorderProjects(input?.projectOrder, input?.revision)
            refresh()
            return json(registry)
          }
          if (request.method === 'POST' && url.pathname === '/api/projects/setup') {
            const config = store.getConfigs().find((project) => project.id === input?.projectId)
            const project = monitor.snapshot.projects.find(
              (project) => project.id === config?.id && project.path === config.path,
            )
            if (!config || !project) return json([])
            if (monitor.snapshot.error) return json([])
            return json(
              await suggestMonitoring(
                config,
                project,
                (pids) => monitor.setupProcesses(pids),
                probe,
              ),
            )
          }
          if (request.method === 'PUT' && url.pathname === '/api/projects') {
            if (controls.busy(input?.project?.id))
              throw new PanelError('Дождись завершения операции с проектом', 409)
            const registry = await store.saveProject(input?.project, input?.revision, {
              createOnly: input?.createOnly === true,
              beforeCommit() {
                if (controls.busy(input?.project?.id))
                  throw new PanelError('Дождись завершения операции с проектом', 409)
              },
            })
            refresh()
            return json(registry)
          }
          if (request.method === 'DELETE' && url.pathname.startsWith('/api/projects/')) {
            const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length))
            if (controls.busy(id))
              throw new PanelError('Дождись завершения операции с проектом', 409)
            const registry = store.deleteProject(id, input?.revision)
            external.removeProject(id)
            refresh()
            return json(registry)
          }
          if (request.method === 'POST' && url.pathname === '/api/control') {
            const result = await controls.execute(input)
            refresh()
            return json(result)
          }
          return json({ error: 'Не найдено' }, 404)
        } catch (error) {
          return error instanceof PanelError
            ? json({ error: error.message, code: error.code }, error.status)
            : json({ error: 'Не удалось применить действие' }, 500)
        }
      }
      if (url.pathname === '/health') return json({ ok: true, name: 'Local Panel', version })
      if (url.pathname === '/api/session') return json({ csrfToken, version })
      if (url.pathname === '/api/notifications') return json(notifications.report)
      if (url.pathname === '/api/monitoring') return json(store.getMonitoringSettings())
      if (url.pathname === '/api/projects') return json(store.getRegistry())
      if (url.pathname === '/api/software') return json(software.report)
      if (url.pathname === '/api/ai-usage') {
        const period = url.searchParams.get('period') ?? 'month'
        if (!isAiUsagePeriod(period))
          return json({ error: 'Допустимы week, month, quarter и year' }, 400)
        return json(aiUsage.reportValue(period))
      }
      if (url.pathname === '/api/history') {
        const hours = Number(url.searchParams.get('hours') ?? 24)
        if (![1, 6, 24, 168, 720].includes(hours))
          return json({ error: 'Допустимы 1, 6, 24 часа, 7 или 30 дней' }, 400)
        try {
          return json(
            store.history(
              url.searchParams.get('project') || undefined,
              hours,
              url.searchParams.get('service') || undefined,
              url.searchParams.get('actions') === '1',
            ),
          )
        } catch (error) {
          return json(
            { error: error instanceof PanelError ? error.message : 'Не удалось прочитать историю' },
            error instanceof PanelError ? error.status : 500,
          )
        }
      }
      if (url.pathname === '/api/snapshot') return json(snapshot())
      if (url.pathname === '/api/logs') {
        const projectId = url.searchParams.get('project')
        if (projectId) {
          const project = monitor.snapshot.projects.find((p) => p.id === projectId)
          if (!project) return json({ error: 'Проект не найден' }, 404)
          try {
            return json(
              await projectLogs(
                project,
                monitor.logFiles,
                Number(url.searchParams.get('lines') ?? 200),
              ),
            )
          } catch (error) {
            return json(
              { error: error instanceof LogError ? error.message : 'Не удалось прочитать журнал' },
              error instanceof LogError ? error.status : 500,
            )
          }
        }
        const source = monitor.logFiles.get(url.searchParams.get('source') ?? '')
        if (!source)
          return json({ error: 'Источник логов не найден. Выбери его в карточке проекта.' }, 404)
        try {
          return json(await tailLog(source, Number(url.searchParams.get('lines') ?? 200)))
        } catch (error) {
          return json(
            { error: error instanceof LogError ? error.message : 'Не удалось прочитать лог' },
            error instanceof LogError ? error.status : 500,
          )
        }
      }
      if (url.pathname === '/api/events') {
        // Конечный SSE-ответ освобождает HTTP/1-слоты и сохраняет совместимость старых EventSource.
        return new Response(
          `retry: ${monitor.snapshot.intervalMs}\nevent: snapshot\ndata: ${JSON.stringify(localizeResponse(snapshot(), locale))}\n\n`,
          {
            headers: {
              ...SECURITY_HEADERS,
              'Content-Type': 'text/event-stream',
              'X-Accel-Buffering': 'no',
            },
          },
        )
      }
      const staticFiles: Record<string, [string, string]> = {
        '/': ['../dist/index.html', 'text/html; charset=utf-8'],
        '/app.js': ['../dist/app.js', 'text/javascript; charset=utf-8'],
        '/style.css': ['style.css', 'text/css; charset=utf-8'],
        '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
      }
      const file = staticFiles[url.pathname]
      if (file)
        return new Response(Bun.file(resolve(ROOT, 'public', file[0])), {
          headers: { ...SECURITY_HEADERS, 'Content-Type': file[1] },
        })
      return json({ error: 'Не найдено' }, 404)
    },
    error() {
      return json({ error: 'Внутренняя ошибка панели' }, 500)
    },
  })
  monitor.start()
  external.start()
  void monitor.scan(false).then(() => {
    if (!stopping) software.start()
  })
  const stop = async () => {
    if (stopping) return
    stopping = true
    const externalStopped = external.stop()
    await software.stop()
    aiUsage.stop()
    await monitor.stop()
    await externalStopped
    await notifications.close()
    await controls.close()
    server.stop(true)
    store.close()
    process.removeListener('SIGTERM', stop)
    process.removeListener('SIGINT', stop)
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  console.log(`Local Panel: http://127.0.0.1:${server.port}`)
  return { server, monitor, store, controls, software, notifications, stop }
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: { 'projects-root': { type: 'string' } },
  })
  await startServer(8480, { projectsRoot: values['projects-root'] })
}
