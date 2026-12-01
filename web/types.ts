import type { Accessor } from 'solid-js'

import type { SoftwareReport } from '../src/software-types.ts'
import type {
  AiUsagePeriodKey,
  AiUsageReport,
  ControlResult,
  History,
  LogEntry,
  MenuScale,
  MonitoringSettings,
  NotificationReport,
  Project,
  ProjectLog,
  Registry,
  SetupSuggestion,
  Snapshot,
} from '../src/types.ts'
import { t } from './i18n.ts'
import type { summarizeSecurity } from './lib/dashboard.ts'
import type { CatalogItem } from './lib/software.ts'

export { PROJECT_ID_PATTERN } from '../src/types.ts'

export {
  AI_TOOLS,
  AI_USAGE_PERIOD_DAYS,
  AI_USAGE_PERIODS,
  DEFAULT_HTTP_PROBE_INTERVAL_MS,
  DEFAULT_MENU_SCALE,
  DEFAULT_MONITORING_INTERVAL_MS,
  HTTP_PROBE_INTERVALS,
  MONITORING_INTERVALS,
} from '../src/types.ts'

export type {
  Snapshot,
  AiToolUsage,
  AiUsageDay,
  AiUsageModel,
  AiUsagePeriod,
  AiUsagePeriodKey,
  AiUsageReport,
  AiUsageTool,
  Registry,
  Project,
  Service,
  LogSource,
  LogEntry,
  ProjectLog,
  History,
  HistoryPoint,
  ResourcePeaks,
  ProjectConfig,
  ServiceConfig,
  PanelEvent,
  WorkerTask,
  WorkerTasks,
  ControlResult,
  NotificationReport,
  MonitoringSettings,
  MenuScale,
} from '../src/types.ts'
export type {
  SoftwareReport,
  SoftwareItem,
  SoftwareCheck,
  Advisory,
  Cvss,
  VersionFact,
  ProjectSoftware,
} from '../src/software-types.ts'

export type View = 'dashboard' | 'projects' | 'ai' | 'ports' | 'history' | 'software' | 'settings'
export type Period = 1 | 6 | 24 | 168 | 720
export type ProjectFilter = 'active' | 'all' | 'archive'
export type SoftwareFilter = 'all' | 'active-risk' | 'lock-risk' | 'risk' | 'update' | 'unknown'
export interface Route {
  view: View
  projectId: string
  serviceId: string
  sourceId: string
  projectFilter: ProjectFilter
  hours: Period
  historyActions: boolean
  workerHours: Period
  scope: string
  filter: SoftwareFilter
  query: string
  logLevel: 'all' | 'error' | 'warning'
  portCategory: 'all' | 'project' | 'infrastructure' | 'system'
  portQuery: string
  usagePeriod: AiUsagePeriodKey
}
export type RouteOptions = { replace?: boolean }
export type SourceLog = {
  source: string
  label: string
  lines: string[]
  entries?: LogEntry[]
  truncated: boolean
  updatedAt: string
  missing?: boolean
}
export type LogReport = Omit<ProjectLog, 'projectId'> & {
  projectId?: string
  legacy?: boolean
  missing?: boolean
}
export type SoftwareEndpoint = '/api/software' | '/api/software/refresh' | '/api/software/network'
export type ApiResult<Path extends string> = Path extends '/api/projects/setup'
  ? SetupSuggestion[]
  : Path extends '/api/menu-scale'
    ? MenuScale
    : Path extends '/api/session'
      ? { csrfToken: string }
      : Path extends '/api/snapshot'
        ? Snapshot
        : Path extends '/api/monitoring'
          ? MonitoringSettings
          : Path extends `/api/projects${string}`
            ? Registry
            : Path extends `/api/history${string}`
              ? History
              : Path extends `/api/notifications${string}`
                ? NotificationReport
                : Path extends `/api/software${string}`
                  ? SoftwareReport
                  : Path extends `/api/ai-usage${string}`
                    ? AiUsageReport
                    : Path extends `/api/logs${string}`
                      ? ProjectLog | SourceLog
                      : Path extends '/api/control'
                        ? ControlResult
                        : unknown
export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}
export interface ConfirmOptions {
  title: string
  description?: string
  message?: string
  confirmLabel?: string
  danger?: boolean
}
export interface Notice {
  text: string
  error: boolean
}
export interface Panel {
  api<Path extends string>(path: Path, options?: ApiOptions): Promise<ApiResult<Path>>
  route: Accessor<Route>
  setRoute(patch: Partial<Route>, options?: RouteOptions): void
  snapshot: Accessor<Snapshot | null>
  registry: Accessor<Registry | null>
  software: Accessor<SoftwareReport | null>
  aiUsage: Accessor<AiUsageReport | null>
  aiUsageError: Accessor<string>
  refreshAiUsage(): Promise<void>
  softwareCatalog: Accessor<CatalogItem[] | null>
  security: Accessor<ReturnType<typeof summarizeSecurity>>
  softwareError: Accessor<string>
  visible: Accessor<boolean>
  now: Accessor<number>
  connected: Accessor<boolean>
  transportError: Accessor<string>
  sessionError: Accessor<string>
  sessionReady: Accessor<boolean>
  refreshSnapshot(): Promise<void>
  refreshRegistry(): Promise<Registry>
  refreshSoftware(): Promise<void>
  acceptRegistry(registry: Registry): void
  acceptSoftware(report: SoftwareReport): void
  project: Accessor<Project | null>
  navigate(view: View, options?: Partial<Route>): void
  selectProject(id: string, serviceId?: string): void
  notify(text: string, error?: boolean): void
  notice: Accessor<Notice | null>
  editor: Accessor<string | null | undefined>
  openEditor(id?: string | null): void
  closeEditor(): void
  confirm(options: ConfirmOptions): Promise<boolean>
  confirmation: Accessor<ConfirmOptions | null>
  answerConfirmation(accepted: boolean): void
  notificationReport: Accessor<NotificationReport | null>
  notificationPending: Accessor<boolean>
  changeNotifications(): Promise<void>
  monitoringPending: Accessor<boolean>
  changeMonitoringSettings(changes: Partial<MonitoringSettings>): Promise<void>
  changeMenuScale(scale: MenuScale): Promise<boolean>
}
export type PanelProps = { panel: Panel }

export class ApiError extends Error {
  status?: number
  unknown = false
  revisionConflict = false
}

export function errorMessage(error: unknown, fallback = t('Не удалось выполнить запрос.')): string {
  return error instanceof Error ? error.message : fallback
}
