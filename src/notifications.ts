import { resolve } from 'node:path'

import { PanelError } from './errors.ts'
import { resolveLocale, translateRendered } from './i18n.ts'
import type { SoftwareItem, SoftwareReport } from './software-types.ts'
import type { Store } from './store.ts'
import { runCommand } from './system.ts'
import type { NotificationReport, NotificationState, ProjectConfig, Snapshot } from './types.ts'

const NOTIFIER = resolve(
  import.meta.dir,
  '..',
  'data',
  'Local Panel.app',
  'Contents',
  'MacOS',
  'notify',
)
type Message = { title: string; body: string }
type CveFinding = { cve: string; name: string; version: string; eligible: boolean }

function cveFindings(report: SoftwareReport, config: ProjectConfig[]) {
  const findings = new Map<string, CveFinding>()
  const add = (item: SoftwareItem, eligible: boolean) => {
    if (item.check?.security !== 'risk') return
    for (const advisory of item.check.advisories) {
      const severity =
        advisory.cvss?.score != null
          ? advisory.cvss.severity || advisory.severity
          : advisory.severity
      if (String(severity).toLowerCase() !== 'critical') continue
      for (const id of [advisory.id, ...advisory.aliases]) {
        if (!/^CVE-\d{4}-\d{4,}$/i.test(id)) continue
        const cve = id.toUpperCase(),
          key = JSON.stringify([item.ecosystem, item.name.toLowerCase(), item.version, cve])
        const existing = findings.get(key)
        if (existing) existing.eligible ||= eligible
        else findings.set(key, { cve, name: item.name, version: item.version, eligible })
      }
    }
  }
  for (const item of report.local) add(item, true)
  const projects = new Map(config.map((project) => [project.id, project]))
  for (const project of report.projects) {
    const setting = projects.get(project.projectId),
      eligible = Boolean(setting && !setting.hidden && !setting.archived && !setting.quiet)
    for (const item of project.packages) add(item, eligible)
  }
  return findings
}

let notificationLocale: Promise<string> | undefined
export async function sendMacNotification(message: Message) {
  notificationLocale ??= runCommand(['/usr/bin/defaults', 'read', '-g', 'AppleLanguages'])
    .then((value) => resolveLocale(value.match(/[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*/g) ?? []))
    .catch(() => resolveLocale([Intl.DateTimeFormat().resolvedOptions().locale]))
  const locale = await notificationLocale
  await runCommand([
    NOTIFIER,
    translateRendered(locale, message.title),
    message.body
      .split('\n')
      .map((line) => translateRendered(locale, line))
      .join('\n'),
  ])
}

export class Notifications {
  private state: NotificationState
  private seen: Set<string>
  private initialized = false
  private pending = Promise.resolve()
  private closed = false
  private cveSeen: Set<string> | null

  constructor(
    private store: Store,
    private send = sendMacNotification,
    private available = process.platform === 'darwin',
  ) {
    this.state = store.getNotificationState() ?? {
      enabled: false,
      lastSubmittedAt: null,
      error: null,
    }
    this.seen = new Set(store.getOpenIssues().map((issue) => issue.id))
    const savedCves = store.getCveNotificationKeys(),
      software = store.getSoftwareState()
    this.cveSeen =
      savedCves !== null
        ? new Set(savedCves)
        : software?.scannedAt
          ? new Set(cveFindings(software, store.getConfigs()).keys())
          : null
    if (savedCves === null && this.cveSeen) store.saveCveNotificationKeys([...this.cveSeen])
  }

  get report(): NotificationReport {
    return { ...this.state, available: this.available }
  }

  setEnabled(enabled: boolean): NotificationReport {
    if (enabled && !this.available)
      throw new PanelError('Системные уведомления доступны только на macOS', 409)
    this.state.enabled = enabled
    this.state.error = null
    this.store.saveNotificationState(this.state)
    return this.report
  }

  async observe(snapshot: Snapshot, now = Date.now()) {
    if (
      this.closed ||
      snapshot.error ||
      !snapshot.scannedAt ||
      now - Date.parse(snapshot.scannedAt) >= 15000
    )
      return
    const issues = snapshot.issues ?? []
    const projects = new Map(snapshot.projects.map((project) => [project.id, project]))
    const fresh = issues.filter((issue) => {
      const project = projects.get(issue.projectId),
        service = project?.services.find((item) => item.id === issue.serviceId)
      return (
        !this.seen.has(issue.id) &&
        project &&
        !project.hidden &&
        !project.archived &&
        !project.quiet &&
        service?.expected === 'running'
      )
    })
    const notify =
      this.initialized &&
      !snapshot.resumedAt &&
      this.state.enabled &&
      this.available &&
      fresh.length > 0
    this.seen = new Set(issues.map((issue) => issue.id))
    this.initialized = true
    if (!notify) return
    const first = fresh[0]!,
      project = projects.get(first.projectId)!
    const message = {
      title:
        fresh.length === 1
          ? `${project.name}: требуется внимание`
          : `${fresh.length} новых проблем в Local Panel`,
      body:
        fresh.length === 1
          ? first.message
          : fresh
              .slice(0, 3)
              .map((issue) => `${projects.get(issue.projectId)!.name}: ${issue.message}`)
              .join('\n'),
    }
    await this.submit(message).catch(() => {})
  }

  async test(): Promise<NotificationReport> {
    if (!this.state.enabled) throw new PanelError('Сначала включите системные уведомления', 409)
    await this.submit({
      title: 'Local Panel: проверка уведомлений',
      body: 'Это тестовое уведомление от локальной службы. Вкладку панели можно закрыть.',
    })
    return this.report
  }

  async observeSoftware(report: SoftwareReport) {
    if (this.closed || !report.scannedAt) return
    const findings = cveFindings(report, this.store.getConfigs())
    const seen = this.cveSeen ?? new Set<string>(),
      size = seen.size
    const fresh = this.cveSeen
      ? [...findings]
          .filter(([key, finding]) => !seen.has(key) && finding.eligible)
          .map(([, finding]) => finding)
      : []
    for (const key of findings.keys()) seen.add(key)
    if (this.cveSeen === null || seen.size !== size) this.store.saveCveNotificationKeys([...seen])
    this.cveSeen = seen
    if (!this.state.enabled || !this.available || !fresh.length) return
    const body = fresh
      .slice(0, 3)
      .map((finding) => `${finding.cve} — ${finding.name} ${finding.version}`)
    if (fresh.length > 3) body.push(`Ещё совпадений: ${fresh.length - 3}`)
    await this.submit({
      title:
        fresh.length === 1
          ? 'Local Panel: новое совпадение CVE'
          : `Local Panel: новые совпадения CVE (${fresh.length})`,
      body: body.join('\n'),
    }).catch(() => {})
  }

  private submit(message: Message): Promise<void> {
    const delivery = this.pending.then(async () => {
      if (this.closed || !this.state.enabled || !this.available)
        throw new PanelError(
          'Отправка отменена: системные уведомления выключены или служба останавливается',
          409,
        )
      try {
        await this.send({ title: message.title.slice(0, 200), body: message.body.slice(0, 1000) })
        this.state.lastSubmittedAt = new Date().toISOString()
        this.state.error = null
      } catch {
        const error =
          'Не удалось передать уведомление macOS. Проверьте разрешение Local Panel в системных настройках уведомлений.'
        if (this.state.error !== error)
          this.store.addEvent({ kind: 'notification_error', level: 'warning', message: error })
        this.state.error = error
        throw new PanelError(error, 503)
      } finally {
        this.store.saveNotificationState(this.state)
      }
    })
    this.pending = delivery.catch(() => {})
    return delivery
  }

  async close() {
    this.closed = true
    await this.pending
  }
}
