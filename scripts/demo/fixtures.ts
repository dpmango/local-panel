import { AI_USAGE_PERIOD_DAYS, DEFAULT_HTTP_PROBE_INTERVAL_MS } from '../../src/types.ts'
import type {
  AiToolUsage,
  AiUsagePeriodKey,
  AiUsageReport,
  Endpoint,
  History,
  HistoryPoint,
  Issue,
  LogEntry,
  PanelEvent,
  Port,
  Project,
  ProjectLog,
  Registry,
  Service,
  Snapshot,
  WorkerTasks,
} from '../../src/types.ts'
import { localDay, summarizeCodeburnModels } from '../../src/usage.ts'

const minute = 60_000
const mib = 1024 ** 2
const date = (time: number) => new Date(time).toISOString()
const started = Date.now()
export const intervalMs = 5000
const aiTools: AiToolUsage[] = [
  {
    id: 'chatgpt',
    groups: [
      { id: 'browser', processCount: 12, cpuPercent: 21.4, memoryBytes: 620 * mib },
      { id: 'mcp', processCount: 8, cpuPercent: 2.1, memoryBytes: 170 * mib },
      { id: 'repl', processCount: 6, cpuPercent: 0.5, memoryBytes: 94 * mib },
      { id: 'core', processCount: 3, cpuPercent: 3.8, memoryBytes: 210 * mib },
    ],
  },
  {
    id: 'deepseek',
    groups: [{ id: 'core', processCount: 6, cpuPercent: 12.3, memoryBytes: 840 * mib }],
  },
  {
    id: 'claude',
    groups: [
      { id: 'mcp', processCount: 3, cpuPercent: 1.1, memoryBytes: 54 * mib },
      { id: 'core', processCount: 2, cpuPercent: 5.7, memoryBytes: 180 * mib },
    ],
  },
  {
    id: 'ollama',
    groups: [{ id: 'core', processCount: 2, cpuPercent: 35.2, memoryBytes: 2960 * mib }],
  },
]
const usageModels = [
  {
    provider: 'codex',
    providerDisplayName: 'Codex',
    model: 'GPT-5.4',
    inputTokens: 36_000,
    outputTokens: 22_000,
    cacheReadTokens: 410_000,
    costUSD: 0.09,
    calls: 4,
  },
  {
    provider: 'dsh',
    providerDisplayName: 'DeepSeek Harness',
    model: 'DeepSeek V4 Flash',
    inputTokens: 15_000,
    outputTokens: 11_000,
    cacheReadTokens: 140_000,
    costUSD: 0.02,
    calls: 3,
  },
  {
    provider: 'dsh',
    providerDisplayName: 'DeepSeek Harness',
    model: 'Nemotron 3 Super',
    inputTokens: 10_000,
    outputTokens: 7_000,
    cacheReadTokens: 40_000,
    costUSD: 0,
    calls: 2,
  },
]

export function usage(period: AiUsagePeriodKey, now = new Date()): AiUsageReport {
  const periodDays = AI_USAGE_PERIOD_DAYS[period]
  const days = Array.from(
    { length: Math.max(AI_USAGE_PERIOD_DAYS.year, 2 * periodDays) },
    (_, offset) => {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
      const activity = offset === 0 ? 3 : (offset * 13 + Math.floor(offset / 7)) % 10
      const models = usageModels.map((model) => ({
        ...model,
        inputTokens: model.inputTokens * activity,
        outputTokens: model.outputTokens * activity,
        cacheReadTokens: model.cacheReadTokens * activity,
        costUSD: model.costUSD * activity,
        calls: model.calls * activity,
      }))
      return { date: localDay(day), models }
    },
  )
  return {
    status: 'ready',
    refreshing: false,
    source: 'codeburn',
    version: '0.9.28',
    refreshedAt: now.toISOString(),
    outdated: false,
    errorCode: null,
    period,
    today: summarizeCodeburnModels(days[0]!.models),
    usage: summarizeCodeburnModels(days.slice(0, periodDays).flatMap((day) => day.models)),
    previousTokens: summarizeCodeburnModels(
      days.slice(periodDays, 2 * periodDays).flatMap((day) => day.models),
    ).tokens.total,
    daily: days
      .slice(0, AI_USAGE_PERIOD_DAYS.year)
      .map((day) => {
        const { tokens, costUSD, calls } = summarizeCodeburnModels(day.models)
        return { date: day.date, tokens: tokens.total, costUSD, calls }
      })
      .reverse(),
  }
}

type ResourceValues = Pick<
  HistoryPoint,
  'cpuPercent' | 'memoryBytes' | 'maxCpuPercent' | 'maxMemoryBytes'
>

type Component = {
  key: string
  name: string
  runtime: string
  pid: number
  cpu: number
  ram: number
  port?: number
  latency?: number
  kind?: string
  network?: boolean
}

const definitions = [
  {
    id: 'email-outreach',
    name: 'Email Outreach',
    stack: ['TypeScript', 'Next.js', 'PostgreSQL', 'Redis'],
    components: [
      {
        key: 'web',
        name: 'Campaign Dashboard',
        runtime: 'Node.js',
        pid: 4101,
        cpu: 6.8,
        ram: 384,
        port: 3000,
        latency: 23,
      },
      {
        key: 'api',
        name: 'Campaign API',
        runtime: 'Node.js',
        pid: 4102,
        cpu: 11.2,
        ram: 246,
        port: 4000,
        latency: 17,
      },
      {
        key: 'worker',
        name: 'Delivery Worker',
        runtime: 'Node.js',
        pid: 4103,
        cpu: 28.4,
        ram: 178,
        kind: 'worker',
      },
      {
        key: 'db',
        name: 'PostgreSQL',
        runtime: 'PostgreSQL',
        pid: 4104,
        cpu: 1.1,
        ram: 181,
        port: 5432,
      },
      { key: 'cache', name: 'Redis', runtime: 'Redis', pid: 4105, cpu: 0.3, ram: 53, port: 6379 },
      {
        key: 'build',
        name: 'Next.js · Build',
        runtime: 'Node.js',
        pid: 4106,
        cpu: 17.4,
        ram: 156,
        kind: 'discovered',
      },
    ],
  },
  {
    id: 'game-asset-pipeline',
    name: 'Game Asset Pipeline',
    stack: ['Python', 'FastAPI', 'Pillow'],
    components: [
      {
        key: 'api',
        name: 'Asset API',
        runtime: 'Python',
        pid: 4201,
        cpu: 5.4,
        ram: 213,
        port: 8000,
        latency: 34,
      },
      {
        key: 'render',
        name: 'Texture Processor',
        runtime: 'Python',
        pid: 4202,
        cpu: 86.2,
        ram: 768,
        kind: 'worker',
      },
    ],
  },
  {
    id: 'delivery-routing',
    name: 'Delivery Routing',
    stack: ['Go', 'Chi', 'NATS'],
    components: [
      {
        key: 'api',
        name: 'Routing API',
        runtime: 'Go',
        pid: 4301,
        cpu: 3.1,
        ram: 94,
        port: 8080,
        latency: 11,
      },
      { key: 'nats', name: 'NATS', runtime: 'NATS', pid: 4302, cpu: 1.6, ram: 48, port: 4222 },
    ],
  },
  {
    id: 'team-notes',
    name: 'Team Notes',
    stack: ['Ruby', 'Rails', 'Sidekiq'],
    components: [
      {
        key: 'web',
        name: 'Notes API',
        runtime: 'Ruby',
        pid: 4401,
        cpu: 2.6,
        ram: 254,
        port: 3100,
        latency: 0,
      },
      {
        key: 'mail',
        name: 'Digest Worker',
        runtime: 'Ruby',
        pid: 4402,
        cpu: 0.8,
        ram: 95,
        kind: 'worker',
      },
    ],
  },
  {
    id: 'invoice-reconciliation',
    name: 'Invoice Reconciliation',
    stack: ['Rust', 'Axum', 'SQLite'],
    components: [
      {
        key: 'api',
        name: 'Reconciliation API',
        runtime: 'Rust',
        pid: 4501,
        cpu: 0.9,
        ram: 38,
        port: 9000,
        latency: 5,
        network: true,
      },
      {
        key: 'import',
        name: 'Statement Import',
        runtime: 'Rust',
        pid: 0,
        cpu: 0,
        ram: 0,
        kind: 'worker',
      },
    ],
  },
] satisfies { id: string; name: string; stack: string[]; components: Component[] }[]

const issue: Issue = {
  id: 'team-notes-health',
  projectId: 'team-notes',
  serviceId: 'team-notes:web',
  level: 'warning',
  message: 'Notes API health check timed out',
  since: date(started - 7 * minute),
}

function workerTasks(now: number): WorkerTasks {
  return {
    state: 'available',
    sampledAt: date(now - 1200),
    sampleAgeSeconds: 1,
    error: null,
    longestJobId: 'send-1842',
    lastProgressAt: date(now - 4000),
    lastProgressAgeSeconds: 4,
    activeJobs: [
      {
        id: 'send-1842',
        kind: 'campaign.send',
        attempt: 1,
        startedAt: date(now - 48000),
        durationSeconds: 48,
        lastProgressAt: date(now - 4000),
        progressAgeSeconds: 4,
        progressKind: 'rpc_complete',
        pause: null,
      },
    ],
    queue: {
      state: 'available',
      sampledAt: date(now - 1200),
      sampleAgeSeconds: 1,
      readyCount: 6,
      oldestReady: {
        id: 'send-1843',
        kind: 'campaign.send',
        readySince: date(now - 19000),
        waitSeconds: 19,
      },
      plannedCount: 3,
      planned: [{ reason: 'Scheduled send window', count: 3, until: date(now + 4 * minute) }],
    },
  }
}

function service(
  projectId: string,
  component: Component,
  now: number,
): Service & { customName: true } {
  const { key, name, runtime, pid, cpu, ram, port, latency, kind, network } = component
  const id = `${projectId}:${key}`
  const scope = network ? 'network' : 'local'
  const endpoints: Endpoint[] = port
    ? [{ port, scope, addresses: [network ? '*' : '127.0.0.1'] }]
    : []
  const probe =
    latency === undefined
      ? null
      : latency > 0
        ? { code: 200, latencyMs: latency, error: null }
        : { code: null, latencyMs: null, error: 'Request timed out' }
  const status = !pid
    ? 'stopped'
    : probe?.error
      ? 'unavailable'
      : probe
        ? 'responding'
        : port
          ? 'listening'
          : 'running'
  return {
    id,
    name,
    customName: true,
    kind: kind ?? (probe ? 'web' : 'service'),
    runtime,
    status,
    pids: pid ? [pid] : [],
    cpuPercent: cpu,
    memoryBytes: ram * mib,
    endpoints,
    probe,
    uptime: pid ? '02:18:34' : null,
    url: probe ? `/demo/health/${id}` : null,
    logs: pid ? [{ id: `${id}:log`, label: `${key}.log` }] : [],
    expected: kind === 'discovered' ? 'manual' : pid ? 'running' : 'stopped',
    ...(id === issue.serviceId ? { issues: [issue] } : {}),
    ...(id === 'email-outreach:worker'
      ? {
          workerTasks: workerTasks(now),
          activity: {
            state: 'ok',
            heartbeatAt: date(now - 2000),
            lastSuccessAt: date(now - 18000),
            detail: 'Campaign batch accepted by mail relay',
          },
        }
      : {}),
  }
}

export function snapshot(now = Date.now()): Snapshot {
  const projects: Project[] = definitions.map(({ id, name, stack, components }) => {
    const services = components.map((component) => service(id, component, now))
    return {
      id,
      name,
      path: `~/projects/${id}`,
      stack,
      services,
      status: id === issue.projectId ? 'partial' : 'running',
      source: 'configured',
      temporary: false,
      ...(id === 'email-outreach' ? { favorite: true } : {}),
      cpuPercent: Number(services.reduce((sum, item) => sum + item.cpuPercent, 0).toFixed(1)),
      memoryBytes: services.reduce((sum, item) => sum + item.memoryBytes, 0),
      ...(id === issue.projectId ? { issues: [issue] } : {}),
    }
  })
  const ports: Port[] = projects.flatMap((project) =>
    project.services.flatMap((item) =>
      item.endpoints.map((endpoint) => ({
        ...endpoint,
        id: `${item.id}:${endpoint.port}`,
        pids: item.pids,
        process: item.runtime,
        projectId: project.id,
        projectName: project.name,
        serviceId: item.id,
        category: 'project',
        temporary: false,
      })),
    ),
  )
  ports.push(
    {
      id: 'nginx-https',
      port: 8443,
      addresses: ['127.0.0.1'],
      scope: 'local',
      pids: [4601],
      process: 'nginx',
      projectId: null,
      projectName: null,
      serviceId: null,
      category: 'infrastructure',
      temporary: false,
    },
    {
      id: 'airplay',
      port: 7000,
      addresses: ['*'],
      scope: 'network',
      pids: [720],
      process: 'ControlCenter',
      projectId: null,
      projectName: null,
      serviceId: null,
      category: 'system',
      temporary: false,
    },
  )
  return {
    scannedAt: date(now),
    intervalMs,
    httpProbeIntervalMs: DEFAULT_HTTP_PROBE_INTERVAL_MS,
    scanning: false,
    error: null,
    projects,
    ports,
    issues: [issue],
    aiTools,
    host: { cpuCount: 10, memoryBytes: 32 * 1024 * mib },
    historySince: date(started - 30 * 24 * 60 * minute),
    projectOrder: projects.map((project) => project.id),
  }
}

export function registry(): Registry {
  const { projects, projectOrder = [] } = snapshot()
  return {
    revision: 1,
    projectOrder,
    projects: projects.map(({ id, name, path, stack, source, favorite, services }) => ({
      id,
      name,
      path,
      stack,
      source,
      favorite,
      services: services
        .filter((item) => item.kind !== 'discovered')
        .map((item) => ({
          id: item.id.slice(id.length + 1),
          name: item.name,
          customName: true,
          kind: item.kind,
          runtime: item.runtime,
          expected: item.expected,
          port: item.endpoints[0]?.port,
          probe: item.url ?? undefined,
          logs: item.logs.map((log) => `logs/${log.label}`),
        })),
    })),
  }
}

function events(): PanelEvent[] {
  return [
    {
      id: 3,
      at: issue.since,
      projectId: issue.projectId,
      serviceId: issue.serviceId,
      kind: 'issue_open',
      level: 'warning',
      message: issue.message,
    },
    {
      id: 2,
      at: date(started - 14 * minute),
      projectId: 'game-asset-pipeline',
      serviceId: 'game-asset-pipeline:render',
      kind: 'service_status',
      level: 'info',
      message: 'Texture Processor started',
    },
    {
      id: 0,
      at: date(started - 20 * minute),
      projectId: 'email-outreach',
      serviceId: null,
      kind: 'project_configured',
      level: 'info',
      message: '«Email Outreach» (~/projects/email-outreach): добавлен в панель',
    },
    {
      id: 1,
      at: date(started - 22 * minute),
      projectId: 'email-outreach',
      serviceId: 'email-outreach:api',
      kind: 'service_status',
      level: 'info',
      message: 'Campaign API is responding again',
    },
  ]
}

function reading(cpu: number, ram: number, sample: number): ResourceValues {
  const load = 0.3 + 0.35 * Math.sin(sample * 0.25) ** 2 + 0.61 * Math.sin(sample * 0.083 + 1) ** 8
  const cpuPercent = Number((cpu * load).toFixed(1))
  const memoryBytes = Math.round(
    ram * (0.81 + 0.12 * Math.sin(sample * 0.07) ** 2 + (sample % 60) / 600),
  )
  return {
    cpuPercent,
    memoryBytes,
    maxCpuPercent: Math.round(cpuPercent * 1.26),
    maxMemoryBytes: Math.round(memoryBytes * 1.03),
  }
}

export function history(params: URLSearchParams, now = Date.now()): History {
  const requestedHours = Number(params.get('hours') ?? 1)
  const hours = [1, 6, 24, 168, 720].includes(requestedHours) ? requestedHours : 1
  const projectId = params.get('project')
  const serviceId = params.get('service')
  const { projects, historySince } = snapshot(now)
  const from = now - hours * 60 * minute
  const bucketMs = hours > 24 ? 60 * minute : minute
  const firstBucket = Math.ceil(from / bucketMs) * bucketMs
  const series: History['series'] = []
  for (const project of projects) {
    if (projectId && project.id !== projectId) continue
    const component = project.services.find((item) => item.id === serviceId)
    if (serviceId && !component) continue
    const discovered = project.services.filter((item) => item.kind === 'discovered')
    const backgroundCpu = discovered.reduce((sum, item) => sum + item.cpuPercent, 0)
    const backgroundMemory = discovered.reduce((sum, item) => sum + item.memoryBytes, 0)
    const points: HistoryPoint[] = []
    const seed = project.services[0].pids[0]
    for (let at = firstBucket; at <= now; at += bucketMs) {
      const step = (Math.floor(at / bucketMs) % 1440) + seed
      if (step % 83 === 0 || step % 83 === 1) continue
      const main = reading(
        project.cpuPercent - backgroundCpu,
        project.memoryBytes - backgroundMemory,
        step,
      )
      const background = reading(backgroundCpu, backgroundMemory, step + 17)
      const totals = {
        cpuPercent: main.cpuPercent + background.cpuPercent,
        memoryBytes: main.memoryBytes + background.memoryBytes,
        maxCpuPercent: main.maxCpuPercent + background.maxCpuPercent,
        maxMemoryBytes: main.maxMemoryBytes + background.maxMemoryBytes,
      }
      points.push({
        at: date(at),
        status: component?.status ?? project.status,
        ...(component
          ? reading(component.cpuPercent, component.memoryBytes, step + 17)
          : { ...totals, groups: { main, background } }),
      })
    }
    const cpuPeak = points.reduce(
      (peak, point) => (point.maxCpuPercent > peak.maxCpuPercent ? point : peak),
      points[0],
    )
    const ramPeak = points.reduce(
      (peak, point) => (point.maxMemoryBytes > peak.maxMemoryBytes ? point : peak),
      points[0],
    )
    series.push({
      projectId: project.id,
      ...(component ? { serviceId: component.id } : {}),
      name: component?.name ?? project.name,
      peaks:
        cpuPeak && ramPeak
          ? {
              since: date(from),
              cpuPercent: { value: cpuPeak.maxCpuPercent, at: cpuPeak.at },
              memoryBytes: { value: ramPeak.maxMemoryBytes, at: ramPeak.at },
            }
          : null,
      points,
    })
  }
  return {
    since: historySince ?? null,
    from: date(from),
    to: date(now),
    bucketMs,
    series,
    events: events().filter((event) => {
      const at = Date.parse(event.at)
      return (
        at >= from &&
        at <= now &&
        (!projectId || event.projectId === projectId) &&
        (!serviceId || event.serviceId === serviceId) &&
        (params.get('actions') !== '1' || event.kind.startsWith('project_'))
      )
    }),
  }
}

const outreachLogs: [string, LogEntry['level'], string][] = [
  ['web', 'info', 'GET /campaigns 200 in 23 ms'],
  ['api', 'info', 'Campaign queued · 48 recipients'],
  ['worker', 'info', 'Mail relay accepted 24 messages'],
  ['worker', 'warn', 'Mail relay temporarily rate limited · retry in 30 s'],
  ['api', 'info', 'GET /health 200 in 17 ms'],
  ['web', 'info', 'GET /campaigns/1842 200 in 41 ms'],
]

export function logs(params: URLSearchParams):
  | ProjectLog
  | {
      source: string
      label: string
      lines: string[]
      entries: LogEntry[]
      truncated: boolean
      updatedAt: string
    } {
  const source = params.get('source')
  const projectId = params.get('project') ?? source?.split(':')[0] ?? ''
  const project = snapshot().projects.find((item) => item.id === projectId)
  const updatedAt = date(started)
  const messages: typeof outreachLogs =
    projectId === 'email-outreach'
      ? outreachLogs
      : (project?.services
          .filter((item) => item.logs.length)
          .map((item) => [
            item.id.split(':')[1],
            item.probe?.error ? 'error' : 'info',
            item.probe?.error ? 'Health check timed out' : `${item.name} is ready`,
          ]) ?? [])
  const entries = messages.flatMap(([key, level, text], index) => {
    const item = project?.services.find((service) => service.id === `${projectId}:${key}`)
    const log = item?.logs[0]
    if (!item || !log || (source && source !== log.id)) return []
    return [
      {
        id: `${log.id}:${index}`,
        source: log.id,
        label: log.label,
        serviceId: item.id,
        serviceName: item.name,
        at: date(started - (messages.length - index) * 6300),
        fileUpdatedAt: updatedAt,
        level,
        text,
      },
    ]
  })
  const common = { entries, updatedAt, truncated: false }
  return source
    ? {
        ...common,
        source,
        label: entries[0]?.label ?? source,
        lines: entries.map((entry) => entry.text),
      }
    : { ...common, projectId, errors: [] }
}
