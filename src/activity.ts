import { latestProjectFile, logTimestamp, parseLogLine, readProjectFile } from './logs.ts'
import { readOutreachWorkerTasks, readWorkerBinding } from './outreach-worker.ts'
import { projectHasWorkloads } from './resources.ts'
import type { Activity, ActivityConfig, Issue, Probe, ProjectConfig, Snapshot } from './types.ts'

const FAILURE_SAMPLES = 3
const FAILURE_CONFIRMATION_MS = 10000
const RESUME_GRACE_MS = 15000

export async function readActivity(
  root: string,
  config: ActivityConfig | undefined,
  now = Date.now(),
): Promise<Activity> {
  if (!config?.heartbeat && !config?.successLog)
    return {
      state: 'not-configured',
      heartbeatAt: null,
      lastSuccessAt: null,
      detail: 'Источник активности не настроен',
    }
  let heartbeatAt: string | null = null,
    lastSuccessAt: string | null = null
  let state: Activity['state'] = 'unknown',
    detail = 'Нет данных об активности'
  if (config.heartbeat) {
    try {
      const path = await latestProjectFile(root, config.heartbeat, now)
      if (path) {
        const data = await readProjectFile({ root, path }, 64 * 1024, false)
        if (!data.missing) {
          const record = JSON.parse(data.text)
          const value = (config.heartbeatField ?? 'updated_at')
            .split('.')
            .reduce((v, key) => v?.[key], record)
          heartbeatAt = logTimestamp(value)
          if (record.stopped) detail = 'Последний экземпляр завершён'
          else if (heartbeatAt) {
            const age = now - Date.parse(heartbeatAt)
            state =
              age < -60000
                ? 'unknown'
                : age <= (config.maxAgeSeconds ?? 120) * 1000
                  ? 'ok'
                  : 'stale'
            detail =
              state === 'ok'
                ? 'Свежий heartbeat'
                : state === 'stale'
                  ? 'Heartbeat давно не обновлялся'
                  : 'Время heartbeat находится в будущем'
          } else detail = 'В heartbeat нет достоверного времени'
        } else detail = 'Файл heartbeat ещё не создан'
      } else detail = 'Файл heartbeat не найден'
    } catch {
      detail = 'Источник heartbeat недоступен или имеет неверный формат'
    }
  }
  if (config.successLog && config.successContains) {
    try {
      const path = await latestProjectFile(root, config.successLog, now)
      if (path) {
        const data = await readProjectFile({ root, path }, 256 * 1024)
        for (const line of data.text.split(/\r?\n/)) {
          const parsed = parseLogLine(line)
          if (
            (parsed.code
              ? parsed.code === config.successContains
              : line.includes(config.successContains)) &&
            parsed.at &&
            Date.parse(parsed.at) <= now + 60000
          )
            lastSuccessAt = parsed.at
        }
      }
    } catch {}
  }
  return { state, heartbeatAt, lastSuccessAt, detail }
}

export class HealthTracker {
  private lastScan = 0
  private lastIntervalMs = 0
  private graceUntil = 0
  private failures = new Map<string, { count: number; since: number }>()
  private active = new Map<string, Issue>()
  private successes = new Map<string, string>()
  private observedHttpFailures = new WeakSet<Probe>()
  constructor(
    issues: Issue[] = [],
    private readonly workerBinding = readWorkerBinding(),
  ) {
    for (const issue of issues) this.active.set(issue.id, issue)
  }

  async enrich(snapshot: Snapshot, config: ProjectConfig[], now = Date.now()) {
    if (!this.lastScan) this.graceUntil = now + RESUME_GRACE_MS
    const resumed =
      this.lastScan > 0 &&
      now - this.lastScan > Math.max(this.lastIntervalMs, snapshot.intervalMs) * 3
    if (resumed) {
      this.graceUntil = now + RESUME_GRACE_MS
      this.failures.clear()
    }
    this.lastScan = now
    this.lastIntervalMs = snapshot.intervalMs
    snapshot.resumedAt = resumed ? new Date(now).toISOString() : null
    const activeKeys = new Set<string>()
    for (const project of snapshot.projects) {
      const pc = config.find((p) => p.id === project.id)
      Object.assign(project, {
        favorite: pc?.favorite ?? false,
        hidden: pc?.hidden ?? false,
        archived: pc?.archived ?? false,
        group: pc?.group ?? '',
        quiet: pc?.quiet ?? false,
      })
      project.issues = []
      for (const service of project.services) {
        const sc = pc?.services.find((s) => `${pc.id}:${s.id}` === service.id)
        service.expected = sc?.expected ?? 'manual'
        service.activity = await readActivity(project.path, sc?.activity, now)
        if (
          this.workerBinding?.projectId === project.id &&
          sc?.launchd === this.workerBinding.launchd
        )
          service.workerTasks = await readOutreachWorkerTasks(project.path, service.pids, now)
        if (service.activity.lastSuccessAt)
          this.successes.set(service.id, service.activity.lastSuccessAt)
        else service.activity.lastSuccessAt = this.successes.get(service.id) ?? null
        service.issues = []
        service.control = {
          available: Boolean(sc?.control && sc.launchd),
          label: sc?.launchd ?? null,
          reason:
            sc?.control && sc.launchd ? null : 'Управление не разрешено в настройках компонента',
        }
        const conditions: [string, boolean, Issue['level'], string][] = [
          [
            'stopped',
            service.expected === 'running' && service.status === 'stopped',
            'error',
            `${service.name}: ожидается работа, но процесс не найден`,
          ],
          [
            'http',
            service.pids.length > 0 && service.status === 'unavailable',
            'error',
            `${service.name}: ${service.probe?.error ?? 'HTTP недоступен'}`,
          ],
          [
            'heartbeat',
            service.pids.length > 0 &&
              (service.activity.state === 'stale' ||
                (service.activity.state === 'unknown' &&
                  this.active.has(`${service.id}:heartbeat`))),
            'warning',
            `${service.name}: heartbeat давно не обновлялся`,
          ],
          [
            'activity-unavailable',
            service.pids.length > 0 &&
              Boolean(sc?.activity?.heartbeat) &&
              service.activity.state === 'unknown',
            'warning',
            `${service.name}: источник heartbeat недоступен`,
          ],
          [
            'unexpected-running',
            service.expected === 'stopped' && service.pids.length > 0,
            'warning',
            `${service.name}: работает, хотя ожидается остановка`,
          ],
        ]
        for (const [kind, failed, level, message] of conditions) {
          const id = `${service.id}:${kind}`
          activeKeys.add(id)
          const httpProbe = kind === 'http' ? service.probe : null
          const awaitingHttp = kind === 'http' && sc?.probe && service.pids.length > 0 && !httpProbe
          if (awaitingHttp) this.failures.delete(id)
          else if (!failed) {
            this.failures.delete(id)
            this.active.delete(id)
            continue
          } else if (!httpProbe || !this.observedHttpFailures.has(httpProbe)) {
            if (httpProbe) this.observedHttpFailures.add(httpProbe)
            const failure = this.failures.get(id) ?? { count: 0, since: now }
            failure.count++
            this.failures.set(id, failure)
            if (
              now >= this.graceUntil &&
              failure.count >= FAILURE_SAMPLES &&
              now - failure.since >= FAILURE_CONFIRMATION_MS &&
              !this.active.has(id)
            )
              this.active.set(id, {
                id,
                projectId: project.id,
                serviceId: service.id,
                level,
                message,
                since: new Date(now).toISOString(),
              })
          }
          const issue = this.active.get(id)
          if (issue) {
            service.issues.push(issue)
            project.issues.push(issue)
          }
        }
      }
      const active = projectHasWorkloads(project)
      const composeUnknown =
        project.containers?.length &&
        project.containers.every((container) => container.state === 'unknown')
      const unexpected =
        project.services.some(
          (s) =>
            s.status === 'unknown' ||
            s.status === 'unavailable' ||
            (s.status === 'stopped' && s.expected === 'running') ||
            (s.issues?.length ?? 0) > 0,
        ) ||
        project.containers?.some(
          (container) =>
            ['paused', 'restarting', 'unknown'].includes(container.state) ||
            container.health === 'unhealthy',
        )
      project.status = !active
        ? composeUnknown
          ? 'unknown'
          : 'stopped'
        : unexpected
          ? 'partial'
          : 'running'
    }
    for (const key of this.active.keys())
      if (!activeKeys.has(key)) {
        this.active.delete(key)
        this.failures.delete(key)
      }
    snapshot.issues = snapshot.projects
      .filter((p) => !p.hidden && !p.archived)
      .flatMap((p) => p.issues ?? [])
  }
}
