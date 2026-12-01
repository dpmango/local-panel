import { checkSoftware, hasSecuritySource, softwareCheckBudget } from './software-checks.ts'
import { inventory } from './software-inventory.ts'
import type { SoftwareCheck, SoftwareItem, SoftwareReport } from './software-types.ts'
import {
  hasPackageBranchSource,
  hasUpdateSource,
  PACKAGE_BRANCH_REVISION,
} from './software-versions.ts'
import type { Store } from './store.ts'
import type { ProjectConfig, Snapshot } from './types.ts'

const LOCAL_INTERVAL = 5 * 60_000
const CHECK_INTERVAL = 24 * 60 * 60_000
export class SoftwareMonitor {
  report: SoftwareReport
  private timer?: ReturnType<typeof setInterval>
  private work: Promise<void> | null = null
  private abort = new AbortController()
  private stopped = false
  constructor(
    private store: Store,
    private getInput: () => { config: ProjectConfig[]; snapshot: Snapshot },
    networkEnabled = true,
    private onReport?: (report: SoftwareReport) => void,
  ) {
    this.report = store.getSoftwareState() ?? {
      scannedAt: null,
      checkedAt: null,
      checking: false,
      networkEnabled,
      error: null,
      local: [],
      projects: [],
    }
    this.report.checking = false
  }
  start() {
    this.refresh()
    this.timer = setInterval(() => this.refresh(), LOCAL_INTERVAL)
  }
  refresh(forceOnline = false) {
    if (this.stopped || this.work) return
    this.report.checking = true
    this.work = this.collect(forceOnline)
      .catch(() => {
        this.report.error = 'Не удалось собрать версии. Предыдущие сведения сохранены.'
      })
      .finally(() => {
        this.report.checking = false
        this.store.saveSoftwareState(this.report)
        if (!this.stopped) this.onReport?.(this.report)
        this.work = null
      })
  }
  setNetwork(enabled: boolean) {
    this.report.networkEnabled = enabled
    if (!enabled) this.abort.abort()
    this.store.saveSoftwareState(this.report)
    if (enabled) {
      if (this.work) void this.work.then(() => this.refresh(true))
      else this.refresh(true)
    }
  }
  private async collect(forceOnline: boolean) {
    const old = new Map(
      [...this.report.local, ...this.report.projects.flatMap((p) => p.packages)]
        .filter((p) => p.public && p.check?.security !== 'skipped')
        .map((p) => [p.id, p.check]),
    )
    const input = this.getInput(),
      fresh = await inventory(input.config, input.snapshot)
    if (this.stopped) return
    for (const p of [...fresh.local, ...fresh.projects.flatMap((p) => p.packages)])
      if (old.get(p.id)) p.check = old.get(p.id)
    Object.assign(this.report, fresh, { scannedAt: new Date().toISOString(), error: null })
    this.store.saveSoftwareState(this.report)
    if (!this.report.networkEnabled) return
    const items = [...this.report.local, ...this.report.projects.flatMap((p) => p.packages)]
    const allDue =
      forceOnline ||
      !this.report.checkedAt ||
      Date.now() - Date.parse(this.report.checkedAt) >= CHECK_INTERVAL
    const targets = allDue
      ? items
      : items.filter((p) => {
          if (!p.public) return false
          const check = p.check
          return (
            (hasUpdateSource(p) && (!check?.updateAt || check.updateError)) ||
            (hasPackageBranchSource(p) &&
              (!check?.branchAt || check.branchRevision !== PACKAGE_BRANCH_REVISION)) ||
            (hasSecuritySource(p) &&
              (!check?.securityAt ||
                check.security === 'unsupported' ||
                check.security === 'unknown' ||
                check.securityError ||
                check.advisories.some((a) => a.cvssError)))
          )
        })
    if (!targets.length) return
    this.abort = new AbortController()
    const budget = softwareCheckBudget(targets),
      signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(budget)])
    const byId = new Map<string, SoftwareItem[]>()
    for (const p of items) {
      if (!byId.has(p.id)) byId.set(p.id, [])
      byId.get(p.id)!.push(p)
    }
    let savedAt = Date.now()
    const apply = (ids: string[], check: SoftwareCheck) => {
      if (this.stopped) return
      for (const id of ids)
        for (const p of byId.get(id)!) {
          const previous = old.get(id),
            next: SoftwareCheck = { ...check }
          if (next.security === 'unknown' && previous?.securityAt)
            Object.assign(next, {
              security: previous.security,
              securityAt: previous.securityAt,
              advisories: previous.advisories,
            })
          if (!next.updateAt && previous?.updateAt)
            Object.assign(next, {
              latest: previous.latest,
              compatible: previous.compatible,
              branchAt: previous.branchAt,
              branchRevision: previous.branchRevision,
              update: previous.update,
              updateAt: previous.updateAt,
            })
          p.check = next
        }
      if (Date.now() - savedAt >= 30_000) {
        this.store.saveSoftwareState(this.report)
        savedAt = Date.now()
      }
    }
    const checks = await checkSoftware(targets, signal, apply, !allDue)
    if (this.stopped) return
    for (const [id, check] of checks) apply([id], check)
    if (allDue) this.report.checkedAt = new Date().toISOString()
    if (signal.aborted)
      this.report.error = `Проверка прервана или превысила ${Math.ceil(budget / 60_000)} мин. Непроверенные пакеты отмечены явно.`
  }
  async stop() {
    this.stopped = true
    clearInterval(this.timer)
    this.abort.abort()
    await this.work
  }
}
