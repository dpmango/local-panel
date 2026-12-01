import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { AI_USAGE_PERIOD_DAYS } from './types.ts'
import type {
  AiUsageDay,
  AiUsageErrorCode,
  AiUsageModel,
  AiUsagePeriod,
  AiUsagePeriodKey,
  AiUsageReport,
  AiUsageTokens,
  AiUsageTool,
} from './types.ts'

const READY_REFRESH_MS = 5 * 60 * 1000
const RETRY_REFRESH_MS = 60 * 1000
const TOP_MODELS = 3
const COMMAND_TIMEOUT_MS = 120 * 1000
const MAX_STDOUT_BYTES = 4 * 1024 * 1024
const MAX_STDERR_BYTES = 512 * 1024
const MIN_DSH_FORMAT_VERSION = '0.9.28'
const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/g

type CommandResult = { stdout: string; stderr: string; exitCode: number }
type CodeburnRow = Record<string, unknown>

const amount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '')
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000

function tokensOf(row: CodeburnRow): AiUsageTokens {
  const input = count(row.inputTokens)
  const output = count(row.outputTokens)
  const cacheRead = count(row.cacheReadTokens)
  const cacheWrite = count(row.cacheWriteTokens)
  const total = count(row.totalTokens) || input + output + cacheRead + cacheWrite
  return { input, output, cacheRead, cacheWrite, total }
}

export function isAiUsagePeriod(value: string | null): value is AiUsagePeriodKey {
  return value !== null && Object.hasOwn(AI_USAGE_PERIOD_DAYS, value)
}

export function localDay(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function daysAgo(date: Date, days: number) {
  return localDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() - days))
}

export function summarizeCodeburnModels(value: unknown): AiUsagePeriod {
  if (!Array.isArray(value)) throw new Error('codeburn returned an unexpected models payload')
  const tools = new Map<string, AiUsageTool>()
  const models = new Map<string, AiUsageModel>()
  const total: AiUsageTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  let costUSD = 0
  let savingsUSD = 0
  let calls = 0
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row = item as CodeburnRow
    const tokens = tokensOf(row)
    const rowCost = amount(row.costUSD)
    const rowSavings = amount(row.savingsUSD)
    const provider = text(row.provider) || 'unknown'
    const name = text(row.providerDisplayName) || provider
    const rowCalls = count(row.calls)
    if (tokens.total === 0 && rowCost === 0 && rowCalls === 0) continue
    total.input += tokens.input
    total.output += tokens.output
    total.cacheRead += tokens.cacheRead
    total.cacheWrite += tokens.cacheWrite
    total.total += tokens.total
    costUSD += rowCost
    savingsUSD += rowSavings
    calls += rowCalls
    const tool = tools.get(provider) ?? {
      id: provider,
      name,
      tokens: 0,
      costUSD: 0,
      savingsUSD: 0,
      calls: 0,
    }
    tool.tokens += tokens.total
    tool.costUSD += rowCost
    tool.savingsUSD += rowSavings
    tool.calls += rowCalls
    tools.set(provider, tool)
    const modelName = text(row.modelDisplayName) || text(row.model)
    if (modelName) {
      const model = models.get(modelName) ?? {
        id: modelName,
        name: modelName,
        tokens: 0,
        costUSD: 0,
        calls: 0,
      }
      model.tokens += tokens.total
      model.costUSD += rowCost
      model.calls += rowCalls
      models.set(modelName, model)
    }
  }
  return {
    tokens: total,
    costUSD: round(costUSD),
    savingsUSD: round(savingsUSD),
    calls,
    tools: [...tools.values()]
      .map((tool) => ({
        ...tool,
        costUSD: round(tool.costUSD),
        savingsUSD: round(tool.savingsUSD),
      }))
      .sort((a, b) => b.costUSD - a.costUSD || b.tokens - a.tokens || a.name.localeCompare(b.name)),
    models: [...models.values()]
      .filter((model) => model.tokens > 0)
      .map((model) => ({ ...model, costUSD: round(model.costUSD) }))
      .sort((a, b) => b.tokens - a.tokens || b.costUSD - a.costUSD || a.name.localeCompare(b.name))
      .slice(0, TOP_MODELS),
  }
}

export function summarizeCodeburnDaily(value: unknown): AiUsageDay[] {
  if (!Array.isArray(value)) return []
  const days = new Map<string, AiUsageDay>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row = item as CodeburnRow
    const date = text(row.date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const tokens =
      count(row.inputTokens) +
      count(row.outputTokens) +
      count(row.cacheReadTokens) +
      count(row.cacheWriteTokens)
    days.set(date, { date, tokens, costUSD: round(amount(row.cost)), calls: count(row.calls) })
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export function versionAtLeast(version: string | null, minimum: string): boolean {
  if (!version) return false
  const parse = (value: string) =>
    value
      .split('-')[0]!
      .split('.')
      .map((part) => Number(part))
  const actual = parse(version)
  const wanted = parse(minimum)
  for (let index = 0; index < Math.max(actual.length, wanted.length); index += 1) {
    const left = actual[index] ?? 0
    const right = wanted[index] ?? 0
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false
    if (left !== right) return left > right
  }
  return true
}

async function isFile(path: string) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function findCodeburn(): Promise<string | null> {
  const candidates: string[] = []
  if (process.env.CODEBURN_BIN) candidates.push(process.env.CODEBURN_BIN)
  const which = Bun.which('codeburn')
  if (which) candidates.push(which)
  candidates.push(
    join(homedir(), '.local/bin/codeburn'),
    join(homedir(), '.bun/bin/codeburn'),
    join(homedir(), '.volta/bin/codeburn'),
    join(homedir(), '.asdf/shims/codeburn'),
  )
  const nvm = join(homedir(), '.nvm/versions/node')
  const versions = await readdir(nvm).catch(() => [] as string[])
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const version of versions) candidates.push(join(nvm, version, 'bin/codeburn'))
  candidates.push('/opt/homebrew/bin/codeburn', '/usr/local/bin/codeburn')
  for (const candidate of candidates) if (candidate && (await isFile(candidate))) return candidate
  return null
}

async function packageVersion(cli: string): Promise<string | null> {
  try {
    const real = await realpath(cli)
    const pkg = JSON.parse(
      await readFile(join(dirname(dirname(real)), 'package.json'), 'utf8'),
    ) as { version?: unknown }
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : null
  } catch {
    return null
  }
}

function commandEnv(cli: string): Record<string, string> {
  const values: Record<string, string | undefined> = {
    HOME: process.env.HOME || homedir(),
    PATH: [dirname(cli), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    TMPDIR: process.env.TMPDIR,
    USER: process.env.USER,
    TZ: process.env.TZ,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
    LANG: process.env.LANG || 'C',
    LC_ALL: 'C',
    DSH_HOME: process.env.DSH_HOME,
    CODEBURN_CACHE_DIR: process.env.CODEBURN_CACHE_DIR,
    CODEBURN_PRICING_SNAPSHOT_ONLY: '1',
    CODEBURN_FX_NO_FETCH: '1',
    NO_COLOR: '1',
  }
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

async function readCapped(stream: ReadableStream<Uint8Array>, limit: number): Promise<string> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('output too large')
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

type PeriodState = { period: AiUsagePeriod; at: number; day: string }
type PeriodFailure = { code: AiUsageErrorCode; at: number }
type DailyCache = { days: AiUsageDay[]; through: string | null }

function failureCode(error: unknown): AiUsageErrorCode {
  return error instanceof Error && error.message === 'timeout' ? 'timeout' : 'failed'
}

export class AiUsage {
  private periods = new Map<AiUsagePeriodKey, PeriodState>()
  private previous = new Map<AiUsagePeriodKey, { day: string; tokens: number }>()
  private failures = new Map<AiUsagePeriodKey, PeriodFailure>()
  private today: PeriodState | null = null
  private daily: AiUsageDay[] = []
  private lastDailyAttempt: string | null = null
  private version: string | null = null
  private outdated = false
  private inFlight: Promise<void> | null = null
  private stopped = false
  private children = new Set<ReturnType<typeof Bun.spawn>>()

  reportValue(period: AiUsagePeriodKey): AiUsageReport {
    const day = localDay(new Date())
    const cached = this.periods.get(period)
    const state = cached?.day === day ? cached : undefined
    const previous = this.previous.get(period)
    const failure = this.failures.get(period)
    if (!this.inFlight) this.schedule(period, state, failure)
    const today = this.today?.day === day ? this.today.period : null
    const daily = today
      ? [
          ...this.daily,
          { date: day, tokens: today.tokens.total, costUSD: today.costUSD, calls: today.calls },
        ]
      : this.daily
    return {
      status: state
        ? 'ready'
        : failure?.code === 'unavailable'
          ? 'unavailable'
          : failure
            ? 'error'
            : 'loading',
      refreshing: this.inFlight !== null,
      source: 'codeburn',
      version: this.version,
      refreshedAt: state ? new Date(state.at).toISOString() : null,
      outdated: this.outdated,
      errorCode: failure?.code ?? null,
      period,
      usage: state?.period ?? null,
      previousTokens: state && previous?.day === day ? previous.tokens : null,
      today,
      daily,
    }
  }

  refresh(period: AiUsagePeriodKey): Promise<void> {
    if (!this.inFlight)
      this.inFlight = this.load(period).finally(() => {
        this.inFlight = null
      })
    return this.inFlight
  }

  private schedule(
    period: AiUsagePeriodKey,
    state: PeriodState | undefined,
    failure: PeriodFailure | undefined,
  ) {
    const last = Math.max(state?.at ?? 0, failure?.at ?? 0)
    const retrying = !state || (failure !== undefined && failure.at > state.at)
    if (Date.now() - last < (retrying ? RETRY_REFRESH_MS : READY_REFRESH_MS)) return
    void this.refresh(period)
  }

  private fail(period: AiUsagePeriodKey, code: AiUsageErrorCode) {
    this.failures.set(period, { code, at: Date.now() })
  }

  stop() {
    this.stopped = true
    for (const child of this.children) child.kill()
    this.children.clear()
  }

  private async run(
    cli: string,
    args: string[],
    timeoutMs = COMMAND_TIMEOUT_MS,
  ): Promise<CommandResult> {
    if (this.stopped) throw new Error('stopped')
    const child = Bun.spawn([cli, ...args], {
      cwd: homedir(),
      env: commandEnv(cli),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    this.children.add(child)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        readCapped(child.stdout, MAX_STDOUT_BYTES),
        readCapped(child.stderr, MAX_STDERR_BYTES),
        child.exited,
      ])
      if (timedOut) throw new Error('timeout')
      return { stdout, stderr, exitCode }
    } catch (error) {
      child.kill()
      throw error
    } finally {
      clearTimeout(timer)
      this.children.delete(child)
    }
  }

  private async loadModels(cli: string, from: string, to: string) {
    const result = await this.run(cli, [
      'models',
      '--from',
      from,
      '--to',
      to,
      '--min-cost',
      '0',
      '--format',
      'json',
    ])
    if (result.exitCode !== 0) throw new Error('failed')
    const start = result.stdout.indexOf('[')
    const end = result.stdout.lastIndexOf(']')
    if (start < 0 || end < start) throw new Error('failed')
    let payload: unknown
    try {
      payload = JSON.parse(result.stdout.slice(start, end + 1).replace(ANSI, ''))
    } catch {
      throw new Error('failed')
    }
    return {
      period: summarizeCodeburnModels(payload),
      outdated: /skipping DSH sessions written in session format version/i.test(result.stderr),
    }
  }

  private async loadDaily(now: Date): Promise<DailyCache | null> {
    const from = daysAgo(now, AI_USAGE_PERIOD_DAYS.year - 1)
    const today = localDay(now)
    const override = process.env.CODEBURN_CACHE_DIR
    const xdg = process.env.XDG_CACHE_HOME
    const dirs = override?.trim()
      ? [override]
      : [join(homedir(), '.cache/codeburn'), ...(xdg ? [join(xdg, 'codeburn')] : [])]
    for (const dir of dirs) {
      try {
        const files = await readdir(dir)
        const candidates = files
          .map((name) => {
            const match = /^daily-cache(?:\.v(\d+))?\.json$/.exec(name)
            return match ? { name, version: Number(match[1] ?? 0) } : null
          })
          .filter((candidate): candidate is { name: string; version: number } => candidate !== null)
          .sort((a, b) => b.version - a.version)
        if (candidates.length === 0) continue
        const payload = JSON.parse(await readFile(join(dir, candidates[0]!.name), 'utf8')) as {
          days?: unknown
          lastComputedDate?: unknown
          complete?: unknown
        }
        if (!Array.isArray(payload.days)) continue
        return {
          days: summarizeCodeburnDaily(payload.days).filter(
            (day) => day.date >= from && day.date < today,
          ),
          through: payload.complete === true ? text(payload.lastComputedDate) || null : null,
        }
      } catch {
        /* Try the next cache location. */
      }
    }
    return null
  }

  private async refreshDaily(cli: string, now: Date) {
    const today = localDay(now)
    const cache = await this.loadDaily(now)
    this.daily = cache?.days ?? []
    if ((cache?.through ?? '') < daysAgo(now, 1) && this.lastDailyAttempt !== today) {
      this.lastDailyAttempt = today
      try {
        // The compact status command refreshes codeburn's daily cache without exporting session details.
        const result = await this.run(cli, ['status', '--format', 'json'])
        if (result.exitCode === 0) this.daily = (await this.loadDaily(now))?.days ?? this.daily
      } catch {
        /* The calendar can still show cached days. */
      }
    }
  }

  private async load(period: AiUsagePeriodKey) {
    try {
      const cli = await findCodeburn()
      if (!cli) {
        this.fail(period, 'unavailable')
        return
      }
      this.version = await packageVersion(cli)
      const now = new Date()
      const day = localDay(now)
      const days = AI_USAGE_PERIOD_DAYS[period]
      try {
        const selected = await this.loadModels(cli, daysAgo(now, days - 1), day)
        this.periods.set(period, { period: selected.period, at: Date.now(), day })
        this.failures.delete(period)
        this.outdated =
          (this.version !== null && !versionAtLeast(this.version, MIN_DSH_FORMAT_VERSION)) ||
          selected.outdated
      } catch (error) {
        this.fail(period, failureCode(error))
      }
      const dailyNow = new Date()
      const today = localDay(dailyNow)
      if (this.today?.day !== today || Date.now() - this.today.at >= READY_REFRESH_MS) {
        try {
          this.today = {
            period: (await this.loadModels(cli, today, today)).period,
            at: Date.now(),
            day: today,
          }
        } catch {
          /* Today's card is optional. */
        }
      }
      await this.refreshDaily(cli, dailyNow)
      if (this.periods.get(period)?.day === day && this.previous.get(period)?.day !== day) {
        try {
          const previous = await this.loadModels(
            cli,
            daysAgo(now, 2 * days - 1),
            daysAgo(now, days),
          )
          this.previous.set(period, { day, tokens: previous.period.tokens.total })
        } catch {
          /* The current period remains available if comparison fails. */
        }
      }
    } catch (error) {
      this.fail(period, failureCode(error))
    }
  }
}
