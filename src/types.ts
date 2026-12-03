export const PROJECT_ID_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*'
export type Endpoint = { port: number; addresses: string[]; scope: 'local' | 'network' }
export type LogSource = { id: string; label: string }
export type Probe = { code: number | null; latencyMs: number | null; error: string | null }
export type Expected = 'running' | 'stopped' | 'manual'
export type Issue = {
  id: string
  projectId: string
  serviceId: string
  level: 'warning' | 'error'
  message: string
  since: string
}
export type NotificationState = {
  enabled: boolean
  lastSubmittedAt: string | null
  error: string | null
}
export type NotificationReport = NotificationState & { available: boolean }
export const MONITORING_INTERVALS = [1000, 2000, 5000, 10000, 30000] as const
export const DEFAULT_MONITORING_INTERVAL_MS = 5000
export type MonitoringInterval = (typeof MONITORING_INTERVALS)[number]
export const HTTP_PROBE_INTERVALS = [10_000, 15_000, 20_000, 30_000, 60_000] as const
export const DEFAULT_HTTP_PROBE_INTERVAL_MS = 20_000
export type HttpProbeInterval = (typeof HTTP_PROBE_INTERVALS)[number]
export type MonitoringSettings = {
  intervalMs: MonitoringInterval
  httpProbeIntervalMs: HttpProbeInterval
}
export type MenuScale = { cpuPercent: number; memoryGiB: number }
export const DEFAULT_MENU_SCALE: MenuScale = { cpuPercent: 100, memoryGiB: 1 }
export type Activity = {
  state: 'ok' | 'stale' | 'unknown' | 'not-configured'
  heartbeatAt: string | null
  lastSuccessAt: string | null
  detail: string
}
export type ActivityConfig = {
  heartbeat?: string
  heartbeatField?: string
  maxAgeSeconds?: number
  successLog?: string
  successContains?: string
}
export type WorkerTask = {
  id: string
  kind: string
  attempt: number
  startedAt: string | null
  durationSeconds: number | null
  lastProgressAt: string | null
  progressAgeSeconds: number | null
  progressKind: 'started' | 'rpc_complete' | 'finished' | null
  pause: { reason: string; until: string; remainingSeconds: number } | null
}
export type WorkerTasks = {
  state: 'available' | 'missing' | 'stale' | 'unavailable'
  sampledAt: string | null
  sampleAgeSeconds: number | null
  error: string | null
  activeJobs: WorkerTask[]
  longestJobId: string | null
  lastProgressAt: string | null
  lastProgressAgeSeconds: number | null
  queue: {
    state: 'available' | 'stale'
    sampledAt: string
    sampleAgeSeconds: number
    readyCount: number | null
    oldestReady: { id: string; kind: string; readySince: string; waitSeconds: number } | null
    plannedCount: number | null
    planned: { reason: string; count: number; until: string | null }[]
  } | null
}
export type Service = {
  id: string
  name: string
  kind: string
  runtime: string
  customName?: boolean
  status: 'responding' | 'listening' | 'running' | 'stopped' | 'unavailable' | 'unknown'
  pids: number[]
  endpoints: Endpoint[]
  cpuPercent: number
  memoryBytes: number
  uptime: string | null
  url: string | null
  probe: Probe | null
  logs: LogSource[]
  expected?: Expected
  activity?: Activity
  issues?: Issue[]
  workerTasks?: WorkerTasks
  control?: { available: boolean; label: string | null; reason: string | null }
}
export type ComposeContainer = {
  id: string
  name: string
  composeProject: string
  service: string
  state: 'running' | 'paused' | 'restarting' | 'stopped' | 'unknown'
  health: 'healthy' | 'unhealthy' | 'starting' | null
  publishedTcp: string[]
}
export type ExternalUnitConfig = { id: string; name: string; prometheusLabel?: string }
export type ExternalPrometheusConfig = { instance: string; port: number; servicePrefix?: string }
export type ExternalServerConfig = {
  id: string
  projectId: string
  name: string
  host: string
  user: string
  port: number
  identityFile?: string
  dashboardUrl?: string
  prometheus?: ExternalPrometheusConfig
  units: ExternalUnitConfig[]
}
export type ExternalUnit = Pick<ExternalUnitConfig, 'id' | 'name'> & {
  status: 'active' | 'inactive' | 'failed' | 'transitioning' | 'missing' | 'unknown'
  pid: number | null
  memoryBytes: number | null
  workingSetBytes?: number
  cpuPercent?: number
}
export type ExternalHostMetrics = {
  cpuCount: number | null
  cpuPercent: number | null
  usedMemoryBytes: number | null
  totalMemoryBytes: number | null
}
export type ExternalServer = {
  id: string
  category: 'external'
  name: string
  status: 'checking' | 'reachable' | 'unavailable'
  checkedAt: string | null
  dashboardUrl?: string
  hostMetrics?: ExternalHostMetrics
  units: ExternalUnit[]
}
export type Project = {
  id: string
  name: string
  path: string
  stack: string[]
  source: 'configured' | 'discovered'
  temporary: boolean
  status: 'running' | 'partial' | 'stopped' | 'unknown'
  cpuPercent: number
  memoryBytes: number
  services: Service[]
  containers?: ComposeContainer[]
  externalServers?: ExternalServer[]
  favorite?: boolean
  hidden?: boolean
  archived?: boolean
  group?: string
  quiet?: boolean
  issues?: Issue[]
  lastSeenAt?: string | null
}
export type Port = Endpoint & {
  id: string
  pids: number[]
  process: string
  projectId: string | null
  projectName: string | null
  serviceId: string | null
  category: 'project' | 'infrastructure' | 'system'
  temporary: boolean
}
export type AiProcessGroup = {
  id: 'browser' | 'mcp' | 'repl' | 'core'
  processCount: number
  cpuPercent: number
  memoryBytes: number
}
export type ChatGPTProcessGroup = Omit<AiProcessGroup, 'id'> & {
  id: 'browser' | 'mcp' | 'repl' | 'codex'
}
export const AI_TOOLS = {
  chatgpt: 'ChatGPT / Codex',
  deepseek: 'DeepSeek Harness',
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  opencode: 'OpenCode',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  llama: 'llama.cpp',
  aider: 'Aider',
  vllm: 'vLLM',
} as const
export type AiToolId = keyof typeof AI_TOOLS
export type AiToolUsage = {
  id: AiToolId
  groups: AiProcessGroup[]
}
export const AI_USAGE_PERIODS = ['week', 'month', 'quarter', 'year'] as const
export type AiUsagePeriodKey = (typeof AI_USAGE_PERIODS)[number]
export const AI_USAGE_PERIOD_DAYS: Record<AiUsagePeriodKey, number> = {
  week: 7,
  month: 30,
  quarter: 90,
  year: 365,
}
export type AiUsageTokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
}
export type AiUsageTool = {
  id: string
  name: string
  tokens: number
  costUSD: number
  savingsUSD: number
  calls: number
}
export type AiUsageModel = {
  id: string
  name: string
  tokens: number
  costUSD: number
  calls: number
}
export type AiUsageDay = { date: string; tokens: number; costUSD: number; calls: number }
export type AiUsagePeriod = {
  tokens: AiUsageTokens
  costUSD: number
  savingsUSD: number
  calls: number
  tools: AiUsageTool[]
  models: AiUsageModel[]
}
export type AiUsageErrorCode = 'unavailable' | 'failed' | 'timeout' | null
export type AiUsageReport = {
  status: 'loading' | 'ready' | 'unavailable' | 'error'
  refreshing: boolean
  source: 'codeburn'
  version: string | null
  refreshedAt: string | null
  outdated: boolean
  errorCode: AiUsageErrorCode
  period: AiUsagePeriodKey
  usage: AiUsagePeriod | null
  previousTokens: number | null
  today: AiUsagePeriod | null
  daily: AiUsageDay[]
}
export type Snapshot = {
  scannedAt: string | null
  intervalMs: number
  scanning: boolean
  error: string | null
  httpProbeIntervalMs?: HttpProbeInterval
  projects: Project[]
  ports: Port[]
  host?: { cpuCount: number; memoryBytes: number }
  menuScale?: MenuScale
  chatgpt?: ChatGPTProcessGroup[]
  aiTools?: AiToolUsage[]
  issues?: Issue[]
  resumedAt?: string | null
  historySince?: string | null
  projectOrder?: string[]
}
export type ServiceConfig = {
  id: string
  name: string
  kind: string
  runtime: string
  customName?: boolean
  launchd?: string
  port?: number
  url?: string
  probe?: string
  logs?: string[]
  expected?: Expected
  control?: boolean
  activity?: ActivityConfig
}
export type ProjectConfig = {
  id: string
  name: string
  path: string
  stack: string[]
  services: ServiceConfig[]
  source?: 'configured' | 'discovered'
  favorite?: boolean
  hidden?: boolean
  archived?: boolean
  group?: string
  quiet?: boolean
}
export type Registry = { revision: number; projects: ProjectConfig[]; projectOrder: string[] }
export type SetupRole = 'web' | 'api' | 'worker'
export type SetupSuggestion = {
  serviceId: string
  role?: { kind: SetupRole; manifest?: string; source?: string }
  probe?: { url: string; source: string; status: number }
  heartbeat?: { path: string; field: string; at: string }
}
export type PanelEvent = {
  id: number
  at: string
  projectId: string | null
  serviceId: string | null
  kind: string
  level: 'info' | 'warning' | 'error'
  message: string
}
export type ResourcePeaks = {
  since: string
  cpuPercent: { value: number; at: string }
  memoryBytes: { value: number; at: string }
}
export type ResourceValues = {
  cpuPercent: number
  memoryBytes: number
  maxCpuPercent: number
  maxMemoryBytes: number
}
export type HistoryPoint = ResourceValues & {
  at: string
  status: string
  groups?: { main: ResourceValues; background: ResourceValues }
}
export type History = {
  since: string | null
  from: string
  to: string
  bucketMs: number
  series: {
    projectId: string
    serviceId?: string
    name: string
    peaks: ResourcePeaks | null
    points: HistoryPoint[]
  }[]
  events: PanelEvent[]
}
export type LogEntry = {
  id: string
  source: string
  label: string
  serviceId: string
  serviceName: string
  at: string | null
  fileUpdatedAt: string
  level: 'info' | 'warn' | 'error' | 'unknown'
  text: string
}
export type ProjectLog = {
  projectId: string
  entries: LogEntry[]
  truncated: boolean
  updatedAt: string
  errors: { source: string; error: string }[]
}
export type ControlResult = {
  operationId: string
  action: 'start' | 'stop' | 'restart'
  status: 'done'
  message: string
  projectId: string
  serviceId: string
  expected: Expected
  expectedLabel?: string
}
export type ControlOutcome =
  | ControlResult
  | {
      operationId: string
      action: 'start' | 'stop' | 'restart'
      status: 'pending' | 'failed'
      message: string
      statusCode: number
      projectId: string
      serviceId: string
      expectedLabel?: string
    }
