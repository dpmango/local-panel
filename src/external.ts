import { METRICS_SEPARATOR, parsePrometheusMetrics, prometheusCommand } from './external-metrics.ts'
import { runCommand } from './system.ts'
import type { ExternalServer, ExternalServerConfig, ExternalUnit } from './types.ts'

const INTERVAL_MS = 30_000
const TIMEOUT_MS = 7_000

const states: ReadonlyMap<string, ExternalUnit['status']> = new Map([
  ['active', 'active'],
  ['inactive', 'inactive'],
  ['failed', 'failed'],
  ['activating', 'transitioning'],
  ['deactivating', 'transitioning'],
  ['reloading', 'transitioning'],
  ['refreshing', 'transitioning'],
])

function systemdNumber(value: string | undefined, minimum: number): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= minimum ? number : null
}

export function parseExternalUnits(
  output: string,
  units: ExternalServerConfig['units'],
  readMetrics?: ReturnType<typeof parsePrometheusMetrics>['unit'],
) {
  const observed = new Map<string, Record<string, string>>()
  for (const block of output.split(/\r?\n\r?\n/)) {
    const fields = Object.fromEntries(
      [...block.matchAll(/^(Id|LoadState|ActiveState|MainPID|MemoryCurrent)=([^\r\n]*)/gm)].map(
        ([, name, value]) => [name!, value!],
      ),
    )
    if (fields.Id && fields.LoadState && fields.ActiveState) observed.set(fields.Id, fields)
  }
  return units.map((unit): ExternalUnit => {
    const fields = observed.get(unit.id)
    const status =
      fields?.LoadState === 'not-found'
        ? 'missing'
        : (states.get(fields?.ActiveState ?? '') ?? 'unknown')
    const metrics =
      (status === 'active' || status === 'transitioning') && unit.prometheusLabel
        ? readMetrics?.(unit.prometheusLabel)
        : undefined
    return {
      id: unit.id,
      name: unit.name,
      status,
      pid: systemdNumber(fields?.MainPID, 1),
      memoryBytes: systemdNumber(fields?.MemoryCurrent, 0),
      ...metrics,
    }
  })
}

function report(
  config: ExternalServerConfig,
  status: ExternalServer['status'],
  output = '',
): ExternalServer {
  const [serviceOutput = '', metricsOutput = ''] = output.split(METRICS_SEPARATOR, 2)
  const metrics = config.prometheus && parsePrometheusMetrics(metricsOutput)
  return {
    id: config.id,
    category: 'external',
    name: config.name,
    status,
    checkedAt: status === 'checking' ? null : new Date().toISOString(),
    dashboardUrl: config.dashboardUrl,
    ...(metrics && { hostMetrics: metrics.host }),
    units: parseExternalUnits(serviceOutput, config.units, metrics?.unit),
  }
}

async function observe(config: ExternalServerConfig): Promise<ExternalServer> {
  try {
    const unitsCommand = [
      '/usr/bin/systemctl',
      '--no-pager',
      '--plain',
      'show',
      '--property=Id,LoadState,ActiveState,MainPID,MemoryCurrent',
      '--',
      ...config.units.map((unit) => unit.id),
    ].join(' ')
    const command = config.prometheus
      ? `${unitsCommand} && { printf '${METRICS_SEPARATOR}'; ${prometheusCommand(config.prometheus)} || :; }`
      : unitsCommand
    const output = await runCommand(
      [
        '/usr/bin/ssh',
        '-F',
        '/dev/null',
        '-nT',
        '-oBatchMode=yes',
        '-oStrictHostKeyChecking=yes',
        '-oUpdateHostKeys=no',
        '-oClearAllForwardings=yes',
        '-oForwardAgent=no',
        '-oConnectTimeout=4',
        '-l',
        config.user,
        '-p',
        String(config.port),
        ...(config.identityFile ? ['-oIdentitiesOnly=yes', '-i', config.identityFile] : []),
        '--',
        config.host,
        command,
      ],
      [0],
      TIMEOUT_MS,
    )
    return report(config, 'reachable', output)
  } catch {
    return report(config, 'unavailable')
  }
}

export class ExternalMonitor {
  private samples = new Map<
    string,
    { config: ExternalServerConfig; key: string; report: ExternalServer }
  >()
  private timer?: ReturnType<typeof setInterval>
  private inFlight?: Promise<void>

  constructor(private readonly configs: () => ExternalServerConfig[]) {}

  forProject(projectId: string): ExternalServer[] {
    return [...this.samples.values()]
      .filter(({ config }) => config.projectId === projectId)
      .map(({ config, report: sample }) =>
        sample.checkedAt && Date.now() - Date.parse(sample.checkedAt) > INTERVAL_MS + TIMEOUT_MS
          ? report(config, 'checking')
          : sample,
      )
  }

  removeProject(projectId: string) {
    for (const [id, sample] of this.samples)
      if (sample.config.projectId === projectId) this.samples.delete(id)
  }

  start() {
    this.poll()
    this.timer = setInterval(() => this.poll(), INTERVAL_MS)
  }

  stop() {
    clearInterval(this.timer)
    return this.inFlight
  }

  private poll() {
    if (this.inFlight) return
    const previous = this.samples
    const entries = this.configs().map((config) => {
      const key = JSON.stringify(config)
      const old = previous.get(config.id)
      return { config, key, report: old?.key === key ? old.report : report(config, 'checking') }
    })
    this.samples = new Map(entries.map((entry) => [entry.config.id, entry]))
    this.inFlight = Promise.all(
      entries.map(async (entry) => {
        entry.report = await observe(entry.config)
      }),
    )
      .then(() => {})
      .finally(() => {
        this.inFlight = undefined
      })
  }
}
