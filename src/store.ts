import { chmodSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { Database } from 'bun:sqlite'

import {
  isSafeRelativePath,
  isTaskPath,
  validateExternalServer,
  validateProject,
} from './config.ts'
import { PanelError } from './errors.ts'
import { hasHostResourceData, projectHasWorkloads, resourceGroups } from './resources.ts'
import {
  DEFAULT_HTTP_PROBE_INTERVAL_MS,
  DEFAULT_MENU_SCALE,
  DEFAULT_MONITORING_INTERVAL_MS,
  HTTP_PROBE_INTERVALS,
  MONITORING_INTERVALS,
  type HttpProbeInterval,
  type MenuScale,
  type MonitoringInterval,
  type MonitoringSettings,
} from './types.ts'
import type {
  ControlOutcome,
  Expected,
  ExternalServerConfig,
  History,
  Issue,
  PanelEvent,
  ProjectConfig,
  Registry,
  ResourcePeaks,
  Snapshot,
} from './types.ts'

const DAY = 24 * 60 * 60 * 1000
const RESOURCE_RETENTION = 30 * DAY
const SAMPLE_INTERVAL = 30_000
const OWN_ROOT = resolve(import.meta.dir, '..')
type EventInput = {
  projectId?: string | null
  serviceId?: string | null
  kind: string
  level: 'info' | 'warning' | 'error'
  message: string
}
type Baseline = {
  services: Record<
    string,
    { projectId: string; name: string; status: string; pid: number | null; ports: string }
  >
  issues: Record<
    string,
    {
      projectId: string
      serviceId: string
      level: 'warning' | 'error'
      message: string
      since?: string
    }
  >
  resumedAt: string | null
}
const STATUS: Record<string, string> = {
  responding: 'HTTP отвечает',
  listening: 'порт открыт',
  running: 'процесс работает',
  stopped: 'остановлен',
  unavailable: 'нет HTTP-ответа',
  unknown: 'нет данных',
}

export class Store {
  private db: Database
  private projectsRoot: string
  private lastSample = new Map<string, number>()
  private lastSeen = new Map<string, number>()
  private baseline: Baseline | null
  private collectorError: string | null

  constructor(
    dbPath: string,
    seed: ProjectConfig[] | (() => ProjectConfig[]) = [],
    options: { projectsRoot?: string } = {},
  ) {
    this.projectsRoot = options.projectsRoot ?? resolve(homedir(), 'projects')
    if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true, mode: 0o700 })
    this.db = new Database(dbPath, { create: true, strict: true })
    if (dbPath !== ':memory:') {
      chmodSync(dbPath, 0o600)
      this.db.run('PRAGMA journal_mode=WAL')
    }
    this.db.run('PRAGMA busy_timeout=2000')
    this.db.run(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, config TEXT NOT NULL, last_seen INTEGER);
      CREATE TABLE IF NOT EXISTS samples (project_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, cpu REAL NOT NULL, memory INTEGER NOT NULL, status TEXT NOT NULL, PRIMARY KEY(project_id,at));
      CREATE INDEX IF NOT EXISTS samples_at ON samples(at);
      CREATE TABLE IF NOT EXISTS worker_samples (project_id TEXT NOT NULL, service_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, cpu REAL NOT NULL, memory INTEGER NOT NULL, status TEXT NOT NULL, PRIMARY KEY(project_id,service_id,at));
      CREATE INDEX IF NOT EXISTS worker_samples_at ON worker_samples(at);
      CREATE TABLE IF NOT EXISTS resource_peaks (project_id TEXT PRIMARY KEY, since INTEGER NOT NULL, cpu REAL NOT NULL, cpu_at INTEGER NOT NULL, memory INTEGER NOT NULL, memory_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, project_id TEXT, service_id TEXT, kind TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_at ON events(at);
      CREATE INDEX IF NOT EXISTS events_project_at ON events(project_id,at);
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, at INTEGER NOT NULL, result TEXT NOT NULL);
    `)
    const sampleColumns = new Set(
      (this.db.query('PRAGMA table_info(samples)').all() as { name: string }[]).map(
        (column) => column.name,
      ),
    )
    this.db.transaction(() => {
      for (const column of ['main_cpu', 'main_memory', 'background_cpu', 'background_memory']) {
        if (!sampleColumns.has(column)) this.db.run(`ALTER TABLE samples ADD COLUMN ${column} REAL`)
      }
    })()
    this.db.transaction(() => {
      if (this.meta('seeded')) return
      for (const project of typeof seed === 'function' ? seed() : seed)
        this.db
          .query('INSERT INTO projects(id,config) VALUES(?,?)')
          .run(project.id, JSON.stringify({ ...project, source: project.source ?? 'configured' }))
      this.setMeta('revision', '1')
      this.setMeta('seeded', '1')
    })()
    this.db.transaction(() => {
      const excluded = this.getConfigs().filter(
        (project) => project.source === 'discovered' && isTaskPath(project.path, this.projectsRoot),
      )
      if (!excluded.length) return
      for (const project of excluded) {
        this.db.query('DELETE FROM projects WHERE id=?').run(project.id)
        this.addEvent({
          projectId: project.id,
          kind: 'project_excluded',
          level: 'info',
          message: `«${project.name}» (${project.path}): исключён из автообнаружения — временная папка work/tasks`,
        })
      }
      const ids = new Set(excluded.map((project) => project.id))
      this.setMeta(
        'project_order',
        JSON.stringify(this.getProjectOrder().filter((id) => !ids.has(id))),
      )
      this.bump()
    })()
    this.db.transaction(() => {
      if (this.meta('resource_peaks_seeded')) return
      for (const row of this.db
        .query("SELECT project_id,at,cpu,memory FROM samples WHERE status<>'unknown' ORDER BY at")
        .all() as any[])
        this.recordPeaks(row.project_id, row.cpu, row.memory, row.at)
      this.setMeta('resource_peaks_seeded', '1')
    })()
    this.baseline = this.meta('baseline') ? JSON.parse(this.meta('baseline')!) : null
    this.collectorError = this.meta('collector_error')
    for (const row of this.db
      .query('SELECT project_id, MAX(at) AS at FROM samples GROUP BY project_id')
      .all() as any[])
      this.lastSample.set(row.project_id, row.at)
    for (const row of this.db
      .query('SELECT id,last_seen FROM projects WHERE last_seen IS NOT NULL')
      .all() as any[])
      this.lastSeen.set(row.id, row.last_seen)
  }

  private meta(key: string): string | null {
    return (
      (this.db.query('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | null)
        ?.value ?? null
    )
  }
  private setMeta(key: string, value: string) {
    this.db
      .query(
        'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, value)
  }
  private recordPeaks(projectId: string, cpu: number, memory: number, at: number) {
    this.db
      .query(
        `INSERT INTO resource_peaks(project_id,since,cpu,cpu_at,memory,memory_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(project_id) DO UPDATE SET
      cpu_at=CASE WHEN excluded.cpu>resource_peaks.cpu THEN excluded.cpu_at ELSE resource_peaks.cpu_at END,
      memory_at=CASE WHEN excluded.memory>resource_peaks.memory THEN excluded.memory_at ELSE resource_peaks.memory_at END,
      cpu=MAX(resource_peaks.cpu,excluded.cpu), memory=MAX(resource_peaks.memory,excluded.memory)
      WHERE excluded.cpu>resource_peaks.cpu OR excluded.memory>resource_peaks.memory`,
      )
      .run(projectId, at, cpu, at, memory, at)
  }
  private resourcePeaks(projectId: string): ResourcePeaks | null {
    const row = this.db.query('SELECT * FROM resource_peaks WHERE project_id=?').get(projectId) as {
      since: number
      cpu: number
      cpu_at: number
      memory: number
      memory_at: number
    } | null
    return row
      ? {
          since: new Date(row.since).toISOString(),
          cpuPercent: { value: row.cpu, at: new Date(row.cpu_at).toISOString() },
          memoryBytes: { value: row.memory, at: new Date(row.memory_at).toISOString() },
        }
      : null
  }
  private bump() {
    this.setMeta('revision', String(Number(this.meta('revision') ?? 0) + 1))
  }
  private checkRevision(revision: number) {
    if (!Number.isSafeInteger(revision) || revision !== Number(this.meta('revision')))
      throw new PanelError(
        'Настройки уже изменились. Обнови список проектов и повтори изменение.',
        409,
        'revision_conflict',
      )
  }
  get historySince(): string | null {
    return this.meta('history_since')
  }
  getSoftwareState(): import('./software-types.ts').SoftwareReport | null {
    const value = this.meta('software')
    return value ? JSON.parse(value) : null
  }
  saveSoftwareState(report: import('./software-types.ts').SoftwareReport) {
    this.setMeta('software', JSON.stringify({ ...report, checking: false }))
  }
  getNotificationState(): import('./types.ts').NotificationState | null {
    const value = this.meta('notifications')
    return value ? JSON.parse(value) : null
  }
  saveNotificationState(state: import('./types.ts').NotificationState) {
    this.setMeta('notifications', JSON.stringify(state))
  }
  getMonitoringSettings(): MonitoringSettings {
    return {
      intervalMs: Number(
        this.meta('monitoring_interval_ms') ?? DEFAULT_MONITORING_INTERVAL_MS,
      ) as MonitoringInterval,
      httpProbeIntervalMs: Number(
        this.meta('http_probe_interval_ms') ?? DEFAULT_HTTP_PROBE_INTERVAL_MS,
      ) as HttpProbeInterval,
    }
  }
  saveMonitoringSettings(intervalMs: unknown, httpProbeIntervalMs: unknown): MonitoringSettings {
    if (
      (intervalMs !== undefined || httpProbeIntervalMs === undefined) &&
      !MONITORING_INTERVALS.some((value) => value === intervalMs)
    )
      throw new PanelError('Выбери интервал мониторинга: 1, 2, 5, 10 или 30 секунд')
    if (
      httpProbeIntervalMs !== undefined &&
      !HTTP_PROBE_INTERVALS.some((value) => value === httpProbeIntervalMs)
    )
      throw new PanelError('Выбери интервал HTTP-проверок: 10, 15, 20, 30 или 60 секунд')
    this.db.transaction(() => {
      if (intervalMs !== undefined) this.setMeta('monitoring_interval_ms', String(intervalMs))
      if (httpProbeIntervalMs !== undefined)
        this.setMeta('http_probe_interval_ms', String(httpProbeIntervalMs))
    })()
    return this.getMonitoringSettings()
  }
  getMenuScale(): MenuScale {
    const stored = this.meta('menu_scale')
    return stored ? JSON.parse(stored) : DEFAULT_MENU_SCALE
  }
  saveMenuScale(cpuPercent: unknown, memoryGiB: unknown): MenuScale {
    if (
      typeof cpuPercent !== 'number' ||
      !Number.isFinite(cpuPercent) ||
      cpuPercent <= 0 ||
      typeof memoryGiB !== 'number' ||
      !Number.isFinite(memoryGiB) ||
      memoryGiB <= 0
    ) {
      throw new PanelError('Укажи положительные значения для шкал CPU и RAM')
    }
    const scale = { cpuPercent, memoryGiB }
    this.setMeta('menu_scale', JSON.stringify(scale))
    return scale
  }
  getCveNotificationKeys(): string[] | null {
    const value = this.meta('notification_cves')
    return value ? JSON.parse(value) : null
  }
  saveCveNotificationKeys(keys: string[]) {
    this.setMeta('notification_cves', JSON.stringify(keys))
  }
  getOpenIssues(): Issue[] {
    return Object.entries(this.baseline?.issues ?? {}).map(([id, issue]) => ({
      ...issue,
      id,
      since: issue.since ?? this.historySince ?? new Date().toISOString(),
    }))
  }
  getLastSeen(projectId: string): string | null {
    const at = this.lastSeen.get(projectId)
    return at === undefined ? null : new Date(at).toISOString()
  }
  getConfigs(): ProjectConfig[] {
    return (
      this.db.query('SELECT config FROM projects ORDER BY rowid').all() as { config: string }[]
    ).map((row) => JSON.parse(row.config))
  }
  getExternalServers(): ExternalServerConfig[] {
    return JSON.parse(this.meta('external_servers') ?? '[]')
  }
  saveExternalServer(input: unknown) {
    const server = validateExternalServer(input)
    this.db
      .transaction(() => {
        if (!this.db.query('SELECT 1 FROM projects WHERE id=?').get(server.projectId))
          throw new PanelError('Local project not found')
        const current = this.getExternalServers()
        this.setMeta(
          'external_servers',
          JSON.stringify([...current.filter((item) => item.id !== server.id), server]),
        )
      })
      .immediate()
  }
  deleteExternalServer(id: string) {
    this.db
      .transaction(() => {
        const current = this.getExternalServers()
        this.setMeta('external_servers', JSON.stringify(current.filter((item) => item.id !== id)))
      })
      .immediate()
  }
  getProjectOrder(): string[] {
    return JSON.parse(this.meta('project_order') ?? '[]')
  }
  getRegistry(): Registry {
    return {
      revision: Number(this.meta('revision')),
      projects: this.getConfigs(),
      projectOrder: this.getProjectOrder(),
    }
  }

  reorderProjects(input: unknown, revision: number): Registry {
    this.db.transaction(() => {
      this.checkRevision(revision)
      const ids = new Set(this.getConfigs().map((project) => project.id))
      if (
        !Array.isArray(input) ||
        input.length !== ids.size ||
        new Set(input).size !== ids.size ||
        input.some((id) => typeof id !== 'string' || !ids.has(id))
      )
        throw new PanelError('Передай полный список проектов без повторов')
      this.setMeta('project_order', JSON.stringify(input))
      this.bump()
    })()
    return this.getRegistry()
  }

  async saveProject(
    input: unknown,
    revision: number,
    options: { beforeCommit?: () => void; createOnly?: boolean } = {},
  ): Promise<Registry> {
    const project = await validateProject(input, this.projectsRoot)
    this.db.transaction(() => {
      options.beforeCommit?.()
      this.checkRevision(revision)
      const configs = this.getConfigs()
      const previous = configs.find((p) => p.id === project.id)
      if (options.createOnly && previous)
        throw new PanelError('Этот ID проекта уже используется', 409)
      for (const other of configs.filter((p) => p.id !== project.id)) {
        if (other.path === project.path)
          throw new PanelError('Эта папка уже добавлена в панель', 409)
        const labels = new Set(other.services.map((s) => s.launchd).filter(Boolean))
        if (project.services.some((s) => s.launchd && labels.has(s.launchd)))
          throw new PanelError('Этот LaunchAgent уже связан с другим проектом', 409)
      }
      for (const service of project.services) {
        if (service.kind !== 'discovered') continue
        const before = previous?.services.find((item) => item.id === service.id)
        if (
          !before ||
          before.kind !== 'discovered' ||
          before.customName ||
          before.name !== service.name
        )
          service.customName = true
      }
      const changes: string[] = []
      if (previous) {
        if (!!previous.archived !== !!project.archived)
          changes.push(project.archived ? 'перемещён в архив' : 'возвращён из архива')
        if (!!previous.hidden !== !!project.hidden)
          changes.push(project.hidden ? 'скрыт' : 'показан')
        if (!!previous.favorite !== !!project.favorite)
          changes.push(project.favorite ? 'добавлен в избранное' : 'убран из избранного')
        if (!!previous.quiet !== !!project.quiet)
          changes.push(project.quiet ? 'уведомления выключены' : 'уведомления включены')
        if (previous.name !== project.name)
          changes.push(`имя: «${previous.name}» → «${project.name}»`)
        if (previous.path !== project.path)
          changes.push(`папка: ${previous.path} → ${project.path}`)
        if ((previous.group || '') !== (project.group || ''))
          changes.push(
            `группа: «${previous.group || 'без группы'}» → «${project.group || 'без группы'}»`,
          )
        if (JSON.stringify(previous.stack) !== JSON.stringify(project.stack))
          changes.push('изменён стек')
        if (JSON.stringify(previous.services) !== JSON.stringify(project.services))
          changes.push('изменены настройки компонентов')
      }
      this.db
        .query(
          'INSERT INTO projects(id,config) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config',
        )
        .run(project.id, JSON.stringify(project))
      this.bump()
      this.addEvent({
        projectId: project.id,
        kind: 'project_configured',
        level: 'info',
        message: `«${project.name}» (${project.path}): ${previous ? changes.join('; ') || 'настройки сохранены без изменений' : 'добавлен в панель'}`,
      })
    })()
    return this.getRegistry()
  }

  deleteProject(id: string, revision: number): Registry {
    this.db.transaction(() => {
      this.checkRevision(revision)
      const project = this.getConfigs().find((p) => p.id === id)
      if (!project) throw new PanelError('Проект не найден', 404)
      this.db.query('DELETE FROM projects WHERE id=?').run(id)
      const external = this.getExternalServers()
      const remaining = external.filter((item) => item.projectId !== id)
      if (remaining.length !== external.length)
        this.setMeta('external_servers', JSON.stringify(remaining))
      this.setMeta(
        'project_order',
        JSON.stringify(this.getProjectOrder().filter((projectId) => projectId !== id)),
      )
      this.bump()
      this.addEvent({
        projectId: id,
        kind: 'project_removed',
        level: 'info',
        message: `«${project.name}» (${project.path}): удалён из панели`,
      })
    })()
    this.lastSeen.delete(id)
    return this.getRegistry()
  }

  setExpected(projectId: string, qualifiedServiceId: string, expected: Expected): Registry {
    if (!['running', 'stopped', 'manual'].includes(expected))
      throw new PanelError('Неизвестное ожидаемое состояние')
    this.db.transaction(() => {
      const project = this.getConfigs().find((p) => p.id === projectId)
      const service = project?.services.find((s) => `${projectId}:${s.id}` === qualifiedServiceId)
      if (!project || !service) throw new PanelError('Компонент не найден', 404)
      if (service.expected === expected) return
      service.expected = expected
      this.db
        .query('UPDATE projects SET config=? WHERE id=?')
        .run(JSON.stringify(project), projectId)
      this.bump()
      const names = {
        running: 'должен работать',
        stopped: 'должен быть остановлен',
        manual: 'ручной режим',
      }
      this.addEvent({
        projectId,
        serviceId: qualifiedServiceId,
        kind: 'project_expected_changed',
        level: 'info',
        message: `«${project.name}» (${project.path}): ${service.name} — ${names[expected]}`,
      })
    })()
    return this.getRegistry()
  }

  addEvent(event: EventInput, now = Date.now()): PanelEvent {
    const row = this.db
      .query(
        'INSERT INTO events(at,project_id,service_id,kind,level,message) VALUES(?,?,?,?,?,?) RETURNING id',
      )
      .get(
        now,
        event.projectId ?? null,
        event.serviceId ?? null,
        event.kind,
        event.level,
        event.message.slice(0, 1000),
      ) as { id: number }
    return {
      ...event,
      id: row.id,
      at: new Date(now).toISOString(),
      projectId: event.projectId ?? null,
      serviceId: event.serviceId ?? null,
    }
  }

  private discoveries(snapshot: Snapshot, now: number) {
    let changed = false
    const existing = this.getConfigs()
    for (const project of snapshot.projects) {
      if (
        resolve(project.path) === OWN_ROOT ||
        (project.source === 'discovered' && isTaskPath(project.path, this.projectsRoot))
      )
        continue
      let config = existing.find((p) => p.id === project.id || p.path === project.path)
      if (!config && project.source !== 'discovered') continue
      const fresh = !config
      if (!config)
        config = {
          id: project.id,
          name: project.name,
          path: project.path,
          stack: [...project.stack],
          services: [],
          source: 'discovered',
          favorite: false,
          hidden: false,
          quiet: false,
          group: '',
        }
      let projectChanged = fresh
      for (const service of project.services) {
        const port = service.endpoints[0]?.port
        const id = service.id.startsWith(project.id + ':')
          ? service.id.slice(project.id.length + 1)
          : ''
        if (
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
          config.services.some((s) => s.id === id || (port !== undefined && s.port === port)) ||
          config.services.length >= 32
        )
          continue
        const available = 24 - config.services.reduce((n, s) => n + (s.logs?.length ?? 0), 0)
        config.services.push({
          id,
          name: service.name,
          kind: 'discovered',
          runtime: service.runtime,
          ...(port ? { port } : {}),
          logs: service.logs
            .map((l) => l.label)
            .filter(isSafeRelativePath)
            .slice(0, Math.max(0, available)),
          expected: 'manual',
          control: false,
        })
        projectChanged = true
      }
      if (projectChanged) {
        this.db
          .query(
            'INSERT INTO projects(id,config,last_seen) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config',
          )
          .run(config.id, JSON.stringify(config), now)
        if (fresh) existing.push(config)
        this.addEvent(
          {
            projectId: config.id,
            kind: fresh ? 'project_discovered' : 'project_services_discovered',
            level: 'info',
            message: `«${config.name}» (${config.path}): ${fresh ? 'обнаружен автоматически' : 'автоматически добавлены компоненты'}`,
          },
          now,
        )
        changed = true
      }
    }
    if (changed) this.bump()
  }

  record(snapshot: Snapshot, now = Date.now()): void {
    if (!snapshot.error && !snapshot.scannedAt) return
    const sampled: string[] = [],
      seen: string[] = []
    const baseline = this.db.transaction(() => {
      if (snapshot.error) {
        if (snapshot.error !== this.collectorError)
          this.addEvent({ kind: 'monitor_error', level: 'error', message: snapshot.error }, now)
        this.setMeta('collector_error', snapshot.error)
        this.prune(now)
        return this.baseline
      }
      if (this.collectorError)
        this.addEvent(
          { kind: 'monitor_recovered', level: 'info', message: 'Сбор состояния восстановлен' },
          now,
        )
      this.db.query('DELETE FROM meta WHERE key=?').run('collector_error')
      if (!this.historySince) this.setMeta('history_since', new Date(now).toISOString())
      this.discoveries(snapshot, now)
      const next: Baseline = { services: {}, issues: {}, resumedAt: snapshot.resumedAt ?? null }
      for (const project of snapshot.projects) {
        const resourcesKnown = hasHostResourceData(project)
        if (resourcesKnown)
          this.recordPeaks(project.id, project.cpuPercent, project.memoryBytes, now)
        const active = projectHasWorkloads(project)
        if (active) seen.push(project.id)
        for (const service of project.services) {
          next.services[service.id] = {
            projectId: project.id,
            name: service.name,
            status: service.status,
            pid: service.pids[0] ?? null,
            ports: JSON.stringify(
              service.endpoints
                .map((e) => [e.port, [...e.addresses].sort()])
                .sort((a, b) => Number(a[0]) - Number(b[0])),
            ),
          }
          for (const issue of service.issues ?? [])
            next.issues[issue.id] = {
              projectId: project.id,
              serviceId: service.id,
              level: issue.level,
              message: issue.message,
              since: issue.since,
            }
        }
        const previous = this.lastSample.get(project.id)
        if (previous === undefined || now < previous || now - previous >= SAMPLE_INTERVAL) {
          const groups = resourcesKnown ? resourceGroups(project) : null
          this.db
            .query(
              'INSERT OR IGNORE INTO samples(project_id,name,at,cpu,memory,status,main_cpu,main_memory,background_cpu,background_memory) VALUES(?,?,?,?,?,?,?,?,?,?)',
            )
            .run(
              project.id,
              project.name,
              now,
              project.cpuPercent,
              project.memoryBytes,
              resourcesKnown ? project.status : 'unknown',
              groups?.main.cpuPercent ?? null,
              groups?.main.memoryBytes ?? null,
              groups?.background.cpuPercent ?? null,
              groups?.background.memoryBytes ?? null,
            )
          for (const service of project.services.filter((service) => service.workerTasks)) {
            this.db
              .query(
                'INSERT OR IGNORE INTO worker_samples(project_id,service_id,name,at,cpu,memory,status) VALUES(?,?,?,?,?,?,?)',
              )
              .run(
                project.id,
                service.id,
                service.name,
                now,
                service.cpuPercent,
                service.memoryBytes,
                service.status,
              )
          }
          sampled.push(project.id)
          this.db
            .query('UPDATE projects SET last_seen=? WHERE id=?')
            .run(active ? now : (this.lastSeen.get(project.id) ?? null), project.id)
        }
      }
      const resumed = !!next.resumedAt && next.resumedAt !== this.baseline?.resumedAt
      if (resumed)
        this.addEvent(
          {
            kind: 'monitor_resumed',
            level: 'info',
            message: 'Наблюдение возобновлено после перерыва',
          },
          now,
        )
      if (this.baseline && !resumed) {
        for (const [id, state] of Object.entries(next.services)) {
          const old = this.baseline.services[id]
          if (!old) continue
          if (state.status !== old.status)
            this.addEvent(
              {
                projectId: state.projectId,
                serviceId: id,
                kind: 'status_changed',
                level: state.status === 'unavailable' ? 'warning' : 'info',
                message: `${state.name}: ${STATUS[old.status] ?? old.status} → ${STATUS[state.status] ?? state.status}`,
              },
              now,
            )
          if (state.pid !== null && old.pid !== null && state.pid !== old.pid)
            this.addEvent(
              {
                projectId: state.projectId,
                serviceId: id,
                kind: 'process_replaced',
                level: 'info',
                message: `${state.name}: изменился основной процесс`,
              },
              now,
            )
          if (state.ports !== old.ports)
            this.addEvent(
              {
                projectId: state.projectId,
                serviceId: id,
                kind: 'ports_changed',
                level: 'info',
                message: `${state.name}: изменились слушающие порты`,
              },
              now,
            )
        }
        for (const [id, issue] of Object.entries(next.issues))
          if (!this.baseline.issues[id]) this.addEvent({ ...issue, kind: 'issue_opened' }, now)
        for (const [id, issue] of Object.entries(this.baseline.issues))
          if (!next.issues[id])
            this.addEvent(
              {
                projectId: issue.projectId,
                serviceId: issue.serviceId,
                kind: 'issue_resolved',
                level: 'info',
                message: 'Проблема больше не наблюдается: ' + issue.message,
              },
              now,
            )
      }
      const encoded = JSON.stringify(next)
      if (encoded !== JSON.stringify(this.baseline)) this.setMeta('baseline', encoded)
      this.prune(now)
      return next
    })()
    this.collectorError = snapshot.error
    this.baseline = baseline
    for (const id of sampled) this.lastSample.set(id, now)
    for (const id of seen) this.lastSeen.set(id, now)
  }

  private prune(now: number) {
    this.db.query('DELETE FROM samples WHERE at<?').run(now - RESOURCE_RETENTION)
    this.db.query('DELETE FROM worker_samples WHERE at<?').run(now - RESOURCE_RETENTION)
    this.db.query("DELETE FROM events WHERE at<? AND kind NOT GLOB 'project_*'").run(now - DAY)
    this.db
      .query(
        'DELETE FROM operations WHERE at<? OR id IN (SELECT id FROM operations ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 1000)',
      )
      .run(now - DAY)
  }

  history(
    projectId: string | undefined,
    hours = 24,
    serviceId?: string,
    projectActions = false,
  ): History {
    if (![1, 6, 24, 168, 720].includes(hours))
      throw new PanelError('История доступна за 1, 6, 24 часа, 7 или 30 дней')
    if (serviceId && !projectId) throw new PanelError('Для истории компонента укажите проект')
    const to = Date.now(),
      from = to - hours * 60 * 60 * 1000
    const bucketMs = hours > 24 ? 60 * 60 * 1000 : 60000
    const series: History['series'] = []
    if (projectId) {
      const table = serviceId ? 'worker_samples' : 'samples'
      const scope = serviceId ? 'project_id=? AND service_id=?' : 'project_id=?'
      const latestScope = serviceId
        ? 'latest.project_id=? AND latest.service_id=?'
        : 'latest.project_id=?'
      const ids = serviceId ? [projectId, serviceId] : [projectId]
      const cpu = "CASE WHEN status<>'unknown' THEN cpu END"
      const memory = "CASE WHEN status<>'unknown' THEN memory END"
      const groups = serviceId
        ? ''
        : `, COUNT(${cpu}) AS sample_count, COUNT(main_cpu) AS group_count,
        AVG(main_cpu) AS main_cpu, AVG(main_memory) AS main_memory, MAX(main_cpu) AS main_cpu_max, MAX(main_memory) AS main_memory_max,
        AVG(background_cpu) AS background_cpu, AVG(background_memory) AS background_memory, MAX(background_cpu) AS background_cpu_max, MAX(background_memory) AS background_memory_max`
      const rows = this.db
        .query(
          `WITH buckets AS (
        SELECT (at / ?) * ? AS at, AVG(${cpu}) AS cpu, AVG(${memory}) AS memory, MAX(${cpu}) AS cpu_max, MAX(${memory}) AS memory_max, MAX(name) AS name, COALESCE(MAX(CASE WHEN status<>'unknown' THEN at END), MAX(at)) AS latest_at${groups}
        FROM ${table} WHERE ${scope} AND at>=? AND at<=? GROUP BY at / ?
      ) SELECT buckets.*, latest.status FROM buckets
        JOIN ${table} latest ON ${latestScope} AND latest.at=buckets.latest_at ORDER BY buckets.at`,
        )
        .all(bucketMs, bucketMs, ...ids, from, to, bucketMs, ...ids) as any[]
      const project = this.getConfigs().find((p) => p.id === projectId)
      const name =
        (serviceId
          ? project?.services.find((s) => `${projectId}:${s.id}` === serviceId)?.name
          : project?.name) ??
        rows.at(-1)?.name ??
        serviceId ??
        projectId
      series.push({
        projectId,
        ...(serviceId ? { serviceId } : {}),
        name,
        peaks: serviceId ? null : this.resourcePeaks(projectId),
        points: rows.map((r) => ({
          at: new Date(r.at).toISOString(),
          cpuPercent: Math.round(r.cpu * 10) / 10,
          memoryBytes: Math.round(r.memory),
          maxCpuPercent: r.cpu_max,
          maxMemoryBytes: r.memory_max,
          status: r.status,
          ...(!serviceId && r.sample_count > 0 && r.group_count === r.sample_count
            ? {
                groups: {
                  main: {
                    cpuPercent: Math.round(r.main_cpu * 10) / 10,
                    memoryBytes: Math.round(r.main_memory),
                    maxCpuPercent: r.main_cpu_max,
                    maxMemoryBytes: r.main_memory_max,
                  },
                  background: {
                    cpuPercent: Math.round(r.background_cpu * 10) / 10,
                    memoryBytes: Math.round(r.background_memory),
                    maxCpuPercent: r.background_cpu_max,
                    maxMemoryBytes: r.background_memory_max,
                  },
                },
              }
            : {}),
        })),
      })
    }
    const filter = projectActions ? " AND kind GLOB 'project_*'" : ''
    const rows = (
      serviceId
        ? this.db
            .query(
              `SELECT * FROM events WHERE project_id=? AND service_id=? AND at>=? AND at<=?${filter} ORDER BY at DESC,id DESC LIMIT 200`,
            )
            .all(projectId!, serviceId, from, to)
        : projectId
          ? this.db
              .query(
                `SELECT * FROM events WHERE project_id=? AND at>=? AND at<=?${filter} ORDER BY at DESC,id DESC LIMIT 200`,
              )
              .all(projectId, from, to)
          : this.db
              .query(
                `SELECT * FROM events WHERE at>=? AND at<=?${filter} ORDER BY at DESC,id DESC LIMIT 200`,
              )
              .all(from, to)
    ) as any[]
    return {
      since: this.historySince,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      bucketMs,
      series,
      events: rows.map((r) => ({
        id: r.id,
        at: new Date(r.at).toISOString(),
        projectId: r.project_id,
        serviceId: r.service_id,
        kind: r.kind,
        level: r.level,
        message: r.message,
      })),
    }
  }

  getOperation(operationId: string): ControlOutcome | null {
    const row = this.db
      .query('SELECT result FROM operations WHERE id=? AND at>=?')
      .get(operationId, Date.now() - DAY) as { result: string } | null
    return row ? JSON.parse(row.result) : null
  }
  putOperation(result: ControlOutcome): void {
    this.db.transaction(() => {
      const previous = this.getOperation(result.operationId)
      if (previous && (previous.status !== 'pending' || result.status === 'pending')) return
      this.db
        .query(
          'INSERT INTO operations(id,at,result) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,result=excluded.result',
        )
        .run(result.operationId, Date.now(), JSON.stringify(result))
      this.prune(Date.now())
    })()
  }
  close(): void {
    this.db.close()
  }
}
