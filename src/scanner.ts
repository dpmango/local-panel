import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { cpus, homedir, totalmem } from 'node:os'
import { basename, dirname, relative, resolve, sep } from 'node:path'

import { isTaskPath } from './config.ts'
import { collectComposeContainers, matchesPublishedTcp, type ComposeObservation } from './docker.ts'
import { latestProjectFile, type LogFile } from './logs.ts'
import { runCommand as command, stopCommands } from './system.ts'
import type {
  AiProcessGroup,
  AiToolId,
  AiToolUsage,
  Endpoint,
  Port,
  Probe,
  Project,
  ProjectConfig,
  Service,
  Snapshot,
} from './types.ts'
import {
  AI_TOOLS,
  DEFAULT_HTTP_PROBE_INTERVAL_MS,
  DEFAULT_MONITORING_INTERVAL_MS,
  type HttpProbeInterval,
  type MonitoringInterval,
} from './types.ts'

const DISCOVERY_INTERVAL_MS = 10000
const POSTGRES_MEMORY_INTERVAL_MS = 20000
const POSTGRES_MEMORY_MAX_AGE_MS = 60000
const DEFAULT_PROJECTS_ROOT = resolve(homedir(), 'projects')
const OWN_ROOT = resolve(import.meta.dir, '..')
type Proc = {
  pid: number
  parent: number
  cpu: number
  memory: number
  uptime: string
  executable: string
}
type Listener = { pid: number; name: string; address: string; port: number }
type Files = { cwd: string; logs: string[] }
type ProbeSample = {
  url: string
  pid: number
  startedAt: number
  pending: boolean
  result: Probe | null
}
type PostgresMemorySample = {
  roots: string
  startedAt: number
  pending: boolean
  result: { at: number; bytes: number } | null
}

export function parseProcesses(text: string): Map<number, Proc> {
  const result = new Map<number, Proc>()
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s+(.+)$/)
    if (!m) continue
    const pid = Number(m[1])
    result.set(pid, {
      pid,
      parent: Number(m[2]),
      cpu: Number(m[3]!.replace(',', '.')),
      memory: Number(m[4]) * 1024,
      uptime: m[5]!,
      executable: m[6]!,
    })
  }
  return result
}

export function parseListeners(text: string): Listener[] {
  const listeners: Listener[] = []
  let pid = 0,
    name = ''
  const seen = new Set<string>()
  for (const line of text.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1))
    else if (line[0] === 'c') name = line.slice(1)
    else if (line[0] === 'n') {
      const match = line.slice(1).match(/^(.*):(\d+)$/)
      if (!match || !pid) continue
      const key = `${pid}:${match[1]}:${match[2]}`
      if (seen.has(key)) continue
      seen.add(key)
      listeners.push({ pid, name, address: match[1]!, port: Number(match[2]) })
    }
  }
  return listeners
}

function parseFiles(text: string): Map<number, Files> {
  const result = new Map<number, Files>()
  let current: Files | undefined,
    fd = '',
    type = ''
  for (const line of text.split('\n')) {
    if (line[0] === 'p') {
      current = { cwd: '', logs: [] }
      result.set(Number(line.slice(1)), current)
    } else if (line[0] === 'f') {
      fd = line.slice(1)
      type = ''
    } else if (line[0] === 't') type = line.slice(1)
    else if (line[0] === 'n' && current) {
      if (fd === 'cwd') current.cwd = line.slice(1)
      else if (type === 'REG' && /^(1|2)(\D|$)/.test(fd)) current.logs.push(line.slice(1))
    }
  }
  return result
}

export function descendants(pid: number, processes: Map<number, Proc>): number[] {
  if (!processes.has(pid)) return []
  const ids = new Set([pid])
  let changed = true
  while (changed) {
    changed = false
    for (const p of processes.values())
      if (ids.has(p.parent) && !ids.has(p.pid)) {
        ids.add(p.pid)
        changed = true
      }
  }
  return [...ids]
}

function runtime(name: string): string {
  if (/python/i.test(name)) return 'Python'
  if (/^bun(?:$|\s)/i.test(name)) return 'Bun'
  if (/node/i.test(name)) return 'Node.js'
  if (/postgres/i.test(name)) return 'PostgreSQL'
  if (/redis/i.test(name)) return 'Redis'
  if (/mongod/i.test(name)) return 'MongoDB'
  return name
}
type ProcessTask = { kind: 'test' | 'lint' | 'typecheck' | 'build'; tool: string }
const TASK_NAMES = { test: 'Тесты', lint: 'Lint', typecheck: 'Проверка типов', build: 'Сборка' }

export function processTask(command: string): ProcessTask | null {
  const tokens = (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((token) =>
    token.replace(/^(["'])(.*)\1$/, '$2'),
  )
  const program = (token = '') =>
    basename(token)
      .replace(/\.(?:[cm]?js|py|cmd)$/i, '')
      .toLowerCase()
  let name = program(tokens.shift())
  if (/^(?:node|bun|deno|python[\d.]*)$/.test(name)) {
    while (tokens[0]?.startsWith('-')) {
      const flag = tokens.shift()!
      if (/^(?:-e|--eval|-p|--print|-c)$/.test(flag) || /^(?:--eval|--print)=/.test(flag))
        return null
      if (name === 'node' && flag === '--test') return { kind: 'test', tool: 'Node.js' }
      if (flag === '-m') break
      if (['--cwd', '--import', '--require', '-r', '--loader'].includes(flag)) tokens.shift()
      else if (
        ![
          '--watch',
          '--hot',
          '--smol',
          '--silent',
          '--enable-source-maps',
          '--experimental-strip-types',
          '-u',
          '-B',
        ].includes(flag)
      )
        return null
    }
    if (name !== 'bun' || !/^(?:run|test|build|x)$/.test(tokens[0] ?? ''))
      name = program(tokens.shift())
  }
  if (name === 'npx') {
    if (tokens[0] === '-y' || tokens[0] === '--yes') tokens.shift()
    name = program(tokens.shift())
  }
  if (['bun', 'npm', 'pnpm', 'yarn'].includes(name)) {
    while (tokens[0]?.startsWith('-')) {
      if (['--cwd', '--prefix', '--filter', '-C', '-F'].includes(tokens.shift()!)) tokens.shift()
    }
    if (tokens[0] === 'run' || tokens[0] === 'run-script') tokens.shift()
    if (tokens[0] === 'x' || tokens[0] === 'exec' || tokens[0] === 'dlx') {
      tokens.shift()
      name = program(tokens.shift())
    } else {
      const script = tokens[0] ?? ''
      const kind = /^(?:test)(?::|$)/.test(script)
        ? 'test'
        : /^lint(?::|$)/.test(script)
          ? 'lint'
          : /^(?:typecheck|type-check|check-types|check:types)(?::|$)/.test(script)
            ? 'typecheck'
            : /^build(?::|$)/.test(script)
              ? 'build'
              : null
      return kind
        ? { kind, tool: { bun: 'Bun', npm: 'npm', pnpm: 'pnpm', yarn: 'Yarn' }[name]! }
        : null
    }
  }
  if (['vitest', 'jest', 'mocha', 'ava', 'pytest', 'py.test', 'unittest'].includes(name)) {
    return {
      kind: 'test',
      tool: {
        vitest: 'Vitest',
        jest: 'Jest',
        mocha: 'Mocha',
        ava: 'AVA',
        pytest: 'pytest',
        'py.test': 'pytest',
        unittest: 'unittest',
      }[name]!,
    }
  }
  if (['eslint', 'oxlint', 'pylint', 'flake8'].includes(name))
    return {
      kind: 'lint',
      tool: { eslint: 'ESLint', oxlint: 'Oxlint', pylint: 'Pylint', flake8: 'Flake8' }[name]!,
    }
  if (name === 'ruff' && tokens[0] === 'check') return { kind: 'lint', tool: 'Ruff' }
  if (name === 'biome' && ['lint', 'check'].includes(tokens[0] ?? ''))
    return { kind: 'lint', tool: 'Biome' }
  if (['tsc', 'vue-tsc'].includes(name))
    return {
      kind:
        name === 'vue-tsc' || tokens.includes('--noEmit') || tokens.includes('--noEmit=true')
          ? 'typecheck'
          : 'build',
      tool: name === 'tsc' ? 'TypeScript' : 'vue-tsc',
    }
  if (['mypy', 'pyright', 'basedpyright'].includes(name)) return { kind: 'typecheck', tool: name }
  if (['vite', 'next', 'nuxt', 'astro'].includes(name) && tokens[0] === 'build')
    return {
      kind: 'build',
      tool: { vite: 'Vite', next: 'Next.js', nuxt: 'Nuxt', astro: 'Astro' }[name]!,
    }
  if (['webpack', 'rollup', 'esbuild', 'tsup'].includes(name)) return { kind: 'build', tool: name }
  if (['go', 'cargo'].includes(name)) {
    const kind =
      tokens[0] === 'test'
        ? 'test'
        : tokens[0] === 'build'
          ? 'build'
          : name === 'cargo' && tokens[0] === 'check'
            ? 'typecheck'
            : null
    return kind ? { kind, tool: name === 'go' ? 'Go' : 'Cargo' } : null
  }
  return null
}
function backgroundProcess(proc: Proc, args: string): boolean {
  const name = basename(proc.executable)
  if (
    proc.pid === process.pid ||
    proc.executable.includes('.app/') ||
    /^(?:-?(?:zsh|bash|sh|fish)|ps|lsof|launchctl|git|rg|fd|ssh|sudo|sleep|caffeinate|codex|claude|dsh|deepseek|node_repl)$/.test(
      name,
    )
  )
    return false
  if (
    /^\/(?:usr\/)?s?bin\//.test(proc.executable) &&
    !/^(?:node|bun|deno|python[\d.]*|ruby|perl|php[\d.]*|java|dotnet)$/.test(name)
  )
    return false
  return !/(?:\bmcp\b|[\w-]+-mcp\b|\bnode_repl\b|\b(?:codex|claude|tsserver|typescript-language-server)\b)/i.test(
    args,
  )
}
function backgroundId(cwd: string, executable: string): string {
  return `background-${createHash('sha256')
    .update(JSON.stringify([cwd, executable]))
    .digest('hex')
    .slice(0, 12)}`
}
function scope(addresses: string[]): Endpoint['scope'] {
  return addresses.every(
    (a) => a === 'localhost' || a === '[::1]' || a === '::1' || /^127\./.test(a),
  )
    ? 'local'
    : 'network'
}
function endpointsFor(listeners: Listener[]): Endpoint[] {
  const result = new Map<number, Set<string>>()
  for (const l of listeners) {
    if (!result.has(l.port)) result.set(l.port, new Set())
    result.get(l.port)!.add(l.address)
  }
  return [...result].map(([port, addresses]) => ({
    port,
    addresses: [...addresses].sort(),
    scope: scope([...addresses]),
  }))
}
function metrics(pids: number[], processes: Map<number, Proc>) {
  const entries = pids.map((pid) => processes.get(pid)).filter((p): p is Proc => !!p)
  return {
    cpuPercent: Math.round(entries.reduce((a, p) => a + p.cpu, 0) * 10) / 10,
    memoryBytes: entries.reduce((a, p) => a + p.memory, 0),
    uptime: entries[0]?.uptime ?? null,
  }
}

function runtimeEntry(proc: Proc, command: string): string {
  if (!/^(?:node|bun|deno|npx|uvx|python[\d.]*)$/.test(basename(proc.executable))) return ''
  const argv = command.startsWith(proc.executable + ' ')
    ? command.slice(proc.executable.length + 1)
    : command.replace(/^\S+\s*/, '')
  return argv.match(/^\s*(?:(?:-m|-y|--yes|-B|-u|run)\s+)*(\S+)/)?.[1] ?? ''
}

const aiBinaries = new Map<string, AiToolId>([
  ['codex', 'chatgpt'],
  ['dsh', 'deepseek'],
  ['deepseek', 'deepseek'],
  ['deepseek-harness', 'deepseek'],
  ['claude', 'claude'],
  ['gemini', 'gemini'],
  ['grok', 'grok'],
  ['opencode', 'opencode'],
  ['ollama', 'ollama'],
  ['ollama app', 'ollama'],
  ['llama-cli', 'llama'],
  ['llama-server', 'llama'],
  ['aider', 'aider'],
  ['vllm', 'vllm'],
])
const aiApps = new Map<string, AiToolId>([
  ['ChatGPT', 'chatgpt'],
  ['Codex', 'chatgpt'],
  ['DeepSeek Harness', 'deepseek'],
  ['Claude', 'claude'],
  ['Gemini', 'gemini'],
  ['Grok', 'grok'],
  ['Grok Build', 'grok'],
  ['OpenCode', 'opencode'],
  ['Ollama', 'ollama'],
  ['LM Studio', 'lmstudio'],
])

function identifyAiTool(executable: string, name: string, entry: string): AiToolId | undefined {
  const app = executable.match(/\/([^/]+)\.app\/Contents\/MacOS\/[^/]+$/)?.[1]
  if (app) return aiApps.get(app)
  if (entry.includes('/@google/gemini-cli/') || entry === '@google/gemini-cli') return 'gemini'
  if (entry.includes('/@anthropic-ai/claude-code/') || entry === '@anthropic-ai/claude-code')
    return 'claude'
  if (entry.startsWith('vllm.')) return 'vllm'
  return aiBinaries.get(name.toLowerCase()) || aiBinaries.get(basename(entry))
}

function isMcpProcess(proc: Proc, name: string, entry: string, parent?: Proc): boolean {
  const mcp = /(?:^|[./@_-])mcp(?:$|[./_-])/i
  // The bundled app tools server uses a relative entry point under the Codex app server.
  return (
    mcp.test(name) ||
    mcp.test(entry) ||
    entry.includes('@modelcontextprotocol/') ||
    (entry === './server.mjs' &&
      proc.executable.endsWith('/Contents/Resources/cua_node/bin/node') &&
      parent !== undefined &&
      basename(parent.executable) === 'codex')
  )
}

export function summarizeAiTools(
  processes: Map<number, Proc>,
  args: ReadonlyMap<number, string>,
): AiToolUsage[] {
  type Group = AiProcessGroup['id']
  type Owner = { tool: AiToolId; group: Group }
  const activeBundles = new Map<string, AiToolId>()
  for (const { executable } of processes.values()) {
    const main = executable.match(/^(.*\/([^/]+)\.app)\/Contents\/MacOS\/[^/]+$/)
    if (!main) continue
    const tool = aiApps.get(main[2]!)
    if (tool) activeBundles.set(main[1]!, tool)
  }
  const owners = new Map<number, Owner | null>()
  const owner = (proc: Proc): Owner | null => {
    if (owners.has(proc.pid)) return owners.get(proc.pid)!
    const parent = proc.parent > 1 ? processes.get(proc.parent) : undefined
    const inherited = parent ? owner(parent) : null
    const name = basename(proc.executable)
    const entry = runtimeEntry(proc, args.get(proc.pid) ?? '')
    const framework = proc.executable.split('/Contents/Frameworks/', 1)[0]!
    const helper =
      /^(?:Codex \(Aperitif(?: [^)]+)?\)|chrome_crashpad_handler)$/.test(name) ||
      / Helper(?: \([^)]+\))?$/.test(name)
    const browser = helper ? activeBundles.get(framework) : undefined
    const explicit = identifyAiTool(proc.executable, name, entry)
    const tool = browser || explicit || inherited?.tool
    const result: Owner | null = !tool
      ? null
      : {
          tool,
          group:
            (browser && tool !== 'deepseek') || name === 'app_mode_loader'
              ? 'browser'
              : name === 'node_repl'
                ? 'repl'
                : isMcpProcess(proc, name, entry, parent)
                  ? 'mcp'
                  : inherited?.tool === tool
                    ? inherited.group
                    : 'core',
        }
    owners.set(proc.pid, result)
    return result
  }

  const byTool = new Map<AiToolId, Record<Group, number[]>>()
  for (const proc of processes.values()) {
    const processOwner = owner(proc)
    if (!processOwner) continue
    const { tool, group } = processOwner
    let groups = byTool.get(tool)
    if (!groups) byTool.set(tool, (groups = { browser: [], mcp: [], repl: [], core: [] }))
    groups[group].push(proc.pid)
  }
  return (Object.keys(AI_TOOLS) as AiToolId[]).flatMap((id) => {
    const groups = byTool.get(id)
    if (!groups) return []
    return [
      {
        id,
        groups: (['browser', 'mcp', 'repl', 'core'] as const).map((group) => {
          const { cpuPercent, memoryBytes } = metrics(groups[group], processes)
          return { id: group, processCount: groups[group].length, cpuPercent, memoryBytes }
        }),
      },
    ]
  })
}

function summarize(project: Project, processes: Map<number, Proc>) {
  const active = project.services.filter((s) => !['stopped', 'unknown'].includes(s.status))
  project.status =
    project.services.length > 0 && project.services.every((s) => s.status === 'unknown')
      ? 'unknown'
      : !active.length
        ? 'stopped'
        : project.services.some((s) => ['stopped', 'unavailable', 'unknown'].includes(s.status))
          ? 'partial'
          : 'running'
  const totals = metrics([...new Set(project.services.flatMap((s) => s.pids))], processes)
  project.cpuPercent = totals.cpuPercent
  project.memoryBytes = totals.memoryBytes
}

async function residentFootprint(pids: number[]): Promise<number | null> {
  try {
    const text = await command(
      [
        '/usr/bin/footprint',
        '-f',
        'bytes',
        '--swapped',
        ...pids.flatMap((pid) => ['-p', String(pid)]),
      ],
      [0],
      1500,
    )
    const measured = new Set(
      Array.from(text.matchAll(/^.+ \[(\d+)\]: \d+-bit\s+Footprint:/gm), (match) =>
        Number(match[1]),
      ),
    )
    if (pids.some((pid) => !measured.has(pid))) return null
    const summary = text.lastIndexOf('\nSummary Footprint:')
    if (pids.length > 1 && summary < 0) return null
    const totals = Array.from(
      text
        .slice(Math.max(0, summary))
        .matchAll(/^ *(\d+) B +(\d+) B +\d+ B +\d+ B +\d+ +TOTAL *$/gm),
    ).at(-1)
    if (!totals) return null
    // The Dirty column includes the uncompressed size of swapped and compressed pages.
    const resident = Number(totals[1]) - Number(totals[2])
    return Number.isSafeInteger(resident) && resident >= 0 ? resident : null
  } catch {
    return null
  }
}

export async function probe(url: string): Promise<Probe> {
  const start = performance.now()
  try {
    const target = new URL(url)
    if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:')
      return { code: null, latencyMs: null, error: 'Проверка допускается только на 127.0.0.1' }
    // Локальные пробы не должны уходить через HTTP_PROXY.
    const response = await fetch(url, {
      redirect: 'manual',
      proxy: false,
      signal: AbortSignal.timeout(1500),
    })
    await response.body?.cancel()
    return {
      code: response.status,
      latencyMs: Math.round(performance.now() - start),
      error:
        response.status < 400 || [401, 403].includes(response.status)
          ? null
          : `HTTP ${response.status}`,
    }
  } catch {
    return { code: null, latencyMs: null, error: 'Нет HTTP-ответа за 1,5 секунды' }
  }
}

async function projectRoot(cwd: string, projectsRoot: string, roots: Map<string, string>) {
  if (!cwd.startsWith(projectsRoot + sep) || isTaskPath(cwd, projectsRoot)) return null
  if (roots.has(cwd)) return roots.get(cwd)!
  let candidate = cwd
  let manifest: string | null = null
  while (candidate !== projectsRoot && candidate.startsWith(projectsRoot + sep)) {
    const has = async (name: string) => {
      try {
        await stat(resolve(candidate, name))
        return true
      } catch {
        return false
      }
    }
    if (await has('.git')) {
      roots.set(cwd, candidate)
      return candidate
    }
    if (
      !manifest &&
      ((await has('package.json')) || (await has('pyproject.toml')) || (await has('Cargo.toml')))
    )
      manifest = candidate
    const parent = dirname(candidate)
    if (parent === projectsRoot) break
    candidate = parent
  }
  const root = manifest ?? candidate
  roots.set(cwd, root)
  return root
}

export class Monitor {
  private roots = new Map<string, string>()
  snapshot: Snapshot = {
    scannedAt: null,
    intervalMs: DEFAULT_MONITORING_INTERVAL_MS,
    scanning: false,
    error: null,
    projects: [],
    ports: [],
    host: { cpuCount: cpus().length, memoryBytes: totalmem() },
  }
  logFiles = new Map<string, LogFile>()
  subscribers = new Set<(state: Snapshot) => void>()
  private timer: ReturnType<typeof setInterval> | undefined
  private inFlight: Promise<void> | null = null
  private readonly probeSamples = new Map<string, ProbeSample>()
  private readonly postgresMemorySamples = new Map<string, PostgresMemorySample>()
  setupProcesses(pids: number[]) {
    const discovery = this.discovery
    if (!discovery) return []
    const selected = new Set(pids)
    return discovery.argsText.split('\n').flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(.+)$/)
      const pid = Number(match?.[1])
      const cwd = discovery.files.get(pid)?.cwd
      return match && selected.has(pid) && cwd ? [{ cwd, command: match[2]! }] : []
    })
  }

  private discoveryRequested = false
  private discovery?: {
    at: number
    listeners: (Listener & { executable: string })[]
    argsText: string
    launchd: (readonly [string, number])[]
    files: Map<number, Files>
    compose: ComposeObservation[]
  }
  constructor(
    public config: ProjectConfig[],
    private onSnapshot?: (snapshot: Snapshot, config: ProjectConfig[]) => Promise<void | false>,
    intervalMs: MonitoringInterval = DEFAULT_MONITORING_INTERVAL_MS,
    private readonly projectsRoot = DEFAULT_PROJECTS_ROOT,
  ) {
    this.snapshot.intervalMs = intervalMs
  }

  private schedule() {
    this.timer = setInterval(() => void this.scan(false), this.snapshot.intervalMs)
  }
  start() {
    void this.scan()
    this.schedule()
  }
  setIntervalMs(intervalMs: MonitoringInterval) {
    if (this.snapshot.intervalMs === intervalMs) return
    this.snapshot.intervalMs = intervalMs
    if (this.timer) {
      clearInterval(this.timer)
      this.schedule()
    }
  }
  setHttpProbeIntervalMs(intervalMs: HttpProbeInterval) {
    this.snapshot.httpProbeIntervalMs = intervalMs
  }
  stop() {
    clearInterval(this.timer)
    this.timer = undefined
    this.discoveryRequested = false
    stopCommands()
    return this.inFlight ?? Promise.resolve()
  }

  scan(forceDiscovery = true): Promise<void> {
    this.discoveryRequested ||= forceDiscovery
    if (this.inFlight) return this.inFlight
    const discover = this.discoveryRequested
    this.discoveryRequested = false
    this.inFlight = this.collect(discover).finally(() => {
      this.inFlight = null
      if (this.discoveryRequested && this.timer) void this.scan(false)
    })
    return this.inFlight
  }

  private readProbe(id: string, url: string, pid: number): Probe | null {
    const now = Date.now()
    const previous = this.probeSamples.get(id)
    const sample =
      previous?.url === url && previous.pid === pid
        ? previous
        : { url, pid, startedAt: -Infinity, pending: false, result: null }
    const intervalMs = this.snapshot.httpProbeIntervalMs ?? DEFAULT_HTTP_PROBE_INTERVAL_MS
    if (!sample.pending && (now < sample.startedAt || now - sample.startedAt >= intervalMs)) {
      sample.startedAt = now
      sample.pending = true
      this.probeSamples.set(id, sample)
      void probe(url).then((result) => {
        sample.result = result
        sample.pending = false
      })
    }
    return sample.result
  }

  private async postgresMemory(
    groupId: string,
    pids: number[],
    processes: Map<number, Proc>,
    now: number,
  ): Promise<number | null> {
    const members = new Set(pids)
    const roots = pids.filter((pid) => !members.has(processes.get(pid)!.parent)).join(',')
    const previous = this.postgresMemorySamples.get(groupId)
    const sample =
      previous?.roots === roots
        ? previous
        : { roots, startedAt: -Infinity, pending: false, result: null }
    if (
      !sample.pending &&
      (now < sample.startedAt || now - sample.startedAt >= POSTGRES_MEMORY_INTERVAL_MS)
    ) {
      sample.startedAt = now
      sample.pending = true
      this.postgresMemorySamples.set(groupId, sample)
      const request = residentFootprint(pids).then((bytes) => {
        sample.pending = false
        if (bytes !== null) sample.result = { at: now, bytes }
      })
      if (sample !== previous) await request
    }
    return sample.result &&
      now >= sample.result.at &&
      now - sample.result.at <= POSTGRES_MEMORY_MAX_AGE_MS
      ? sample.result.bytes
      : null
  }

  private async collect(forceDiscovery: boolean) {
    if (this.snapshot.scanning) return
    this.snapshot.scanning = true
    const configUsed = this.config
    try {
      const labels = [
        ...new Set(
          configUsed.flatMap((p) =>
            p.services.map((s) => s.launchd).filter((s): s is string => !!s),
          ),
        ),
      ]
      const now = Date.now(),
        cached = this.discovery
      const discover =
        forceDiscovery || !cached || now < cached.at || now - cached.at >= DISCOVERY_INTERVAL_MS
      const [socketText, psText, argsText, launchd, freshCompose] = await Promise.all([
        discover
          ? command(['/usr/sbin/lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], [0, 1])
          : null,
        command(['/bin/ps', '-axo', 'pid=,ppid=,pcpu=,rss=,etime=,comm=']),
        discover ? command(['/bin/ps', '-axo', 'pid=,args=']) : cached!.argsText,
        discover
          ? Promise.all(
              labels.map(async (label) => {
                const text = await command(
                  ['/bin/launchctl', 'print', `gui/${process.getuid!()}/${label}`],
                  [0, 113],
                )
                return [label, Number(text.match(/^\s*pid = (\d+)/m)?.[1]) || 0] as const
              }),
            )
          : cached!.launchd,
        discover ? collectComposeContainers() : cached!.compose,
      ])
      const compose =
        freshCompose ??
        (cached?.compose ?? []).map((container) => ({
          ...container,
          state: 'unknown' as const,
          health: null,
          publishedTcp: [],
        }))
      const processes = parseProcesses(psText)
      const listeners =
        socketText === null
          ? cached!.listeners.filter(
              (listener) => processes.get(listener.pid)?.executable === listener.executable,
            )
          : parseListeners(socketText).flatMap((listener) => {
              const proc = processes.get(listener.pid)
              return proc ? [{ ...listener, executable: proc.executable }] : []
            })
      const args = new Map(
        argsText.split('\n').flatMap((line) => {
          const match = line.trim().match(/^(\d+)\s+(.+)$/)
          return match ? [[Number(match[1]), match[2]!] as const] : []
        }),
      )
      const backgroundPids = new Set(
        [...processes.values()]
          .filter((p) => backgroundProcess(p, args.get(p.pid) ?? ''))
          .map((p) => p.pid),
      )
      const tasks = new Map(
        [...backgroundPids].flatMap((pid) => {
          const task = processTask(args.get(pid) ?? '')
          return task ? [[pid, task] as const] : []
        }),
      )
      const launchPids = new Map(launchd)
      const ids = [
        ...new Set([
          ...listeners.map((l) => l.pid),
          ...backgroundPids,
          ...[...tasks.keys(), ...launchPids.values()].flatMap((pid) =>
            descendants(pid, processes),
          ),
        ]),
      ].filter(Boolean)
      const files = discover
        ? ids.length
          ? parseFiles(
              await command(
                [
                  '/usr/sbin/lsof',
                  '-a',
                  '-u',
                  String(process.getuid!()),
                  '-p',
                  ids.join(','),
                  '-d',
                  'cwd,1,2',
                  '-Fpfnt',
                ],
                [0, 1],
              ),
            )
          : new Map<number, Files>()
        : cached!.files
      if (discover) this.discovery = { at: now, listeners, argsText, launchd, files, compose }
      const taskGroups = new Map<
        string,
        { cwd: string; name: string; runtime: string; pids: number[] }
      >()
      const taskPids = new Set<number>()
      for (const proc of processes.values()) {
        const cwd = files.get(proc.pid)?.cwd
        if (!cwd) continue
        let leader: Proc | undefined = proc
        while (leader && !tasks.has(leader.pid)) leader = processes.get(leader.parent)
        if (!leader) continue
        let ancestor = processes.get(leader.parent)
        while (ancestor) {
          const parentTask = tasks.get(ancestor.pid)
          if (parentTask) {
            if (
              parentTask.kind !== tasks.get(leader.pid)!.kind ||
              files.get(ancestor.pid)?.cwd !== files.get(leader.pid)?.cwd
            )
              break
            leader = ancestor
          }
          ancestor = processes.get(ancestor.parent)
        }
        const leaderCwd = files.get(leader.pid)?.cwd
        if (!leaderCwd || (cwd !== leaderCwd && !cwd.startsWith(leaderCwd + sep))) continue
        const task = tasks.get(leader.pid)!
        const id = `task-${task.kind}-${createHash('sha256')
          .update(JSON.stringify([leaderCwd, task.tool]))
          .digest('hex')
          .slice(0, 12)}`
        let group = taskGroups.get(id)
        if (!group) {
          group = {
            cwd: leaderCwd,
            name: `${TASK_NAMES[task.kind]} · ${task.tool}`,
            runtime: runtime(basename(leader.executable)),
            pids: [],
          }
          taskGroups.set(id, group)
        }
        group.pids.push(proc.pid)
        taskPids.add(proc.pid)
      }
      const projects: Project[] = []
      const assignments = new Map<number, { project: Project; service: Service }>()
      const logFiles = new Map<string, LogFile>()
      const discoveredProject = async (cwd: string) => {
        const root = await projectRoot(cwd, this.projectsRoot, this.roots)
        if (!root) return
        let project = projects.find(
          (p) => p.path === root || cwd === p.path || cwd.startsWith(p.path + sep),
        )
        if (!project && root !== OWN_ROOT) {
          const id = `auto-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`
          project = {
            id,
            name: basename(root),
            path: root,
            stack: [],
            source: 'discovered',
            temporary: root.startsWith(resolve(this.projectsRoot, 'work') + sep),
            status: 'unknown',
            cpuPercent: 0,
            memoryBytes: 0,
            services: [],
          }
          projects.push(project)
        }
        return project
      }
      const register = (project: Project, service: Service, path: string, identity = path) => {
        const file = resolve(project.path, path)
        if (!file.startsWith(project.path + sep) || basename(file).startsWith('.env')) return
        if (
          [...logFiles.values()].some(
            (l) => l.path === file && service.logs.some((s) => s.id === l.id),
          )
        )
          return
        const id = `${project.id}:${service.id}:${createHash('sha256').update(resolve(project.path, identity)).digest('hex').slice(0, 12)}`
        const label = relative(project.path, file)
        logFiles.set(id, { id, label, path: file, root: project.path })
        service.logs.push({ id, label })
      }
      const activeProbes = new Set<string>()
      for (const config of configUsed) {
        if (config.source === 'discovered' && isTaskPath(config.path, this.projectsRoot)) continue
        const project: Project = {
          id: config.id,
          name: config.name,
          path: resolve(config.path),
          stack: config.stack,
          source: config.source ?? 'configured',
          temporary: config.path.startsWith(resolve(this.projectsRoot, 'work') + sep),
          status: 'unknown',
          cpuPercent: 0,
          memoryBytes: 0,
          services: [],
        }
        const services = [...config.services].sort(
          (a, b) =>
            Number(a.kind === 'discovered' && !a.launchd) -
            Number(b.kind === 'discovered' && !b.launchd),
        )
        const databases = services.filter(
          (c) => c.kind === 'database' && !c.launchd && c.port === undefined,
        )
        const ownedPids = databases.length
          ? [
              ...new Set(
                services.flatMap((c) =>
                  descendants(launchPids.get(c.launchd ?? '') ?? 0, processes),
                ),
              ),
            ]
          : []
        const databasePids = new Map(
          databases.map(
            (c) =>
              [
                c.id,
                ownedPids.filter((pid) => {
                  const cwd = files.get(pid)?.cwd
                  return (
                    (cwd === project.path || cwd?.startsWith(project.path + sep)) &&
                    runtime(basename(processes.get(pid)!.executable)) === c.runtime
                  )
                }),
              ] as const,
          ),
        )
        const separatedPids = new Set([...databasePids.values()].flat())
        for (const c of services) {
          const pids = new Set(
            databasePids.get(c.id) ?? descendants(launchPids.get(c.launchd ?? '') ?? 0, processes),
          )
          for (const l of listeners)
            if (
              l.port === c.port &&
              (files.get(l.pid)?.cwd === project.path ||
                files.get(l.pid)?.cwd.startsWith(project.path + sep))
            )
              pids.add(l.pid)
          if (c.id.startsWith('background-'))
            for (const pid of backgroundPids) {
              const cwd = files.get(pid)?.cwd
              if (
                !cwd ||
                (cwd !== project.path && !cwd.startsWith(project.path + sep)) ||
                backgroundId(cwd, processes.get(pid)!.executable) !== c.id
              )
                continue
              for (const child of descendants(pid, processes)) {
                const childCwd = files.get(child)?.cwd
                if (childCwd === project.path || childCwd?.startsWith(project.path + sep))
                  pids.add(child)
              }
            }
          if (c.id.startsWith('task-'))
            for (const pid of taskGroups.get(c.id)?.pids ?? []) {
              const cwd = files.get(pid)?.cwd
              if (cwd === project.path || cwd?.startsWith(project.path + sep)) pids.add(pid)
            }
          const automatic = c.kind === 'discovered' && !c.launchd
          const matched = [...pids].filter((pid) => processes.has(pid))
          const list = matched.filter(
            (pid) =>
              (c.id.startsWith('task-') || !taskPids.has(pid)) &&
              (!automatic || !assignments.has(pid)) &&
              (databasePids.has(c.id) || !separatedPids.has(pid)),
          )
          if (automatic && matched.length && !list.length) continue
          const sockets = listeners.filter((l) => list.includes(l.pid))
          const endpoints = endpointsFor(sockets)
          const id = `${project.id}:${c.id}`
          const probePid = sockets.find((l) => l.port === c.port)?.pid ?? list[0]
          const result =
            c.probe && probePid !== undefined ? this.readProbe(id, c.probe, probePid) : null
          if (c.probe && probePid !== undefined) activeProbes.add(id)
          const service: Service = {
            id,
            name: c.name,
            kind: c.kind,
            runtime: c.runtime,
            ...(c.customName ? { customName: true } : {}),
            status: !list.length
              ? 'stopped'
              : result
                ? result.error
                  ? 'unavailable'
                  : 'responding'
                : endpoints.length
                  ? 'listening'
                  : 'running',
            pids: list,
            endpoints,
            ...metrics(list, processes),
            url: c.url ?? null,
            probe: result,
            logs: [],
          }
          for (const path of c.logs ?? []) {
            try {
              const file = await latestProjectFile(project.path, path, Date.now())
              if (file) register(project, service, file, path)
            } catch {}
          }
          project.services.push(service)
          for (const pid of list) assignments.set(pid, { project, service })
        }
        summarize(project, processes)
        projects.push(project)
      }
      for (const id of this.probeSamples.keys())
        if (!activeProbes.has(id)) this.probeSamples.delete(id)
      for (const [id, group] of taskGroups) {
        const pids = group.pids.filter((pid) => !assignments.has(pid))
        if (!pids.length) continue
        const project = await discoveredProject(group.cwd)
        if (!project) continue
        const service: Service = {
          id: `${project.id}:${id}`,
          name: group.name,
          kind: 'discovered',
          runtime: group.runtime,
          status: 'running',
          pids,
          endpoints: [],
          ...metrics(pids, processes),
          url: null,
          probe: null,
          logs: [],
        }
        project.services.push(service)
        for (const pid of pids) assignments.set(pid, { project, service })
        if (!project.stack.includes(group.runtime)) project.stack.push(group.runtime)
      }
      for (const listener of listeners) {
        if (assignments.has(listener.pid) || listener.pid === process.pid) continue
        const cwd = files.get(listener.pid)?.cwd
        if (!cwd) continue
        const project = await discoveredProject(cwd)
        if (!project || project.path === OWN_ROOT) continue
        const rt = runtime(listener.name)
        // Родитель reloader и дочерний сервер могут держать один унаследованный сокет.
        const sockets = listeners.filter((l) => l.pid === listener.pid)
        const matches = project.services.filter(
          (s) =>
            s.kind === 'discovered' &&
            s.endpoints.some((e) =>
              sockets.some((l) => e.port === l.port && e.addresses.includes(l.address)),
            ),
        )
        let service = matches[0]
        if (!service) {
          service = {
            id: `${project.id}:pid-${listener.pid}`,
            name: rt,
            kind: 'discovered',
            runtime: rt,
            status: 'listening',
            pids: [],
            endpoints: endpointsFor(sockets),
            cpuPercent: 0,
            memoryBytes: 0,
            uptime: null,
            url: null,
            probe: null,
            logs: [],
          }
          project.services.push(service)
        }
        for (const other of matches.slice(1)) {
          service.pids.push(...other.pids)
          project.services = project.services.filter((s) => s !== other)
          for (const pid of other.pids) assignments.set(pid, { project, service })
        }
        service.pids.push(listener.pid)
        service.endpoints = endpointsFor(listeners.filter((l) => service.pids.includes(l.pid)))
        assignments.set(listener.pid, { project, service })
        if (!project.stack.includes(rt)) project.stack.push(rt)
      }
      for (const [pid, owner] of assignments) {
        if (owner.service.kind !== 'discovered') continue
        for (const child of descendants(pid, processes)) {
          const cwd = files.get(child)?.cwd
          if (
            assignments.has(child) ||
            taskPids.has(child) ||
            !cwd ||
            (cwd !== owner.project.path && !cwd.startsWith(owner.project.path + sep))
          )
            continue
          owner.service.pids.push(child)
          assignments.set(child, owner)
        }
      }
      for (const pid of backgroundPids) {
        if (assignments.has(pid)) continue
        const cwd = files.get(pid)?.cwd
        if (!cwd) continue
        const project = await discoveredProject(cwd)
        if (!project || project.path === OWN_ROOT) continue
        let leader = processes.get(pid)!
        while (backgroundPids.has(leader.parent) && !assignments.has(leader.parent)) {
          const parentCwd = files.get(leader.parent)?.cwd
          if (
            !parentCwd ||
            (parentCwd !== project.path && !parentCwd.startsWith(project.path + sep))
          )
            break
          leader = processes.get(leader.parent)!
        }
        const leaderCwd = files.get(leader.pid)!.cwd
        const id = `${project.id}:${backgroundId(leaderCwd, leader.executable)}`
        const rt = runtime(basename(leader.executable))
        let service = project.services.find((s) => s.id === id)
        if (!service) {
          service = {
            id,
            name: `${rt} (фоновый)`,
            kind: 'discovered',
            runtime: rt,
            status: 'running',
            pids: [],
            endpoints: [],
            cpuPercent: 0,
            memoryBytes: 0,
            uptime: null,
            url: null,
            probe: null,
            logs: [],
          }
          project.services.push(service)
        }
        for (const child of descendants(leader.pid, processes)) {
          const childCwd = files.get(child)?.cwd
          if (
            assignments.has(child) ||
            taskPids.has(child) ||
            !childCwd ||
            (childCwd !== project.path && !childCwd.startsWith(project.path + sep))
          )
            continue
          service.pids.push(child)
          assignments.set(child, { project, service })
        }
        service.status = 'running'
        if (!project.stack.includes(rt)) project.stack.push(rt)
      }
      const composePaths = new Map<string, Promise<string | null>>()
      for (const { workingDirectory, ...container } of compose) {
        if (!workingDirectory.startsWith(this.projectsRoot + sep)) continue
        if (!composePaths.has(workingDirectory)) {
          const directory = realpath(workingDirectory).then(async (path) =>
            (await stat(path)).isDirectory() ? path : null,
          )
          composePaths.set(
            workingDirectory,
            directory.catch(() => null),
          )
        }
        const directory = await composePaths.get(workingDirectory)
        if (!directory) continue
        const project = await discoveredProject(directory)
        if (!project) continue
        ;(project.containers ??= []).push(container)
        if (!project.stack.includes('Docker Compose')) project.stack.push('Docker Compose')
      }
      const activePostgresGroups = new Set<string>()
      await Promise.all(
        projects.map(async (project) => {
          for (const service of project.services.filter((s) => s.kind === 'discovered')) {
            service.pids = [...new Set(service.pids)]
            const owned = new Set(service.pids)
            service.endpoints = endpointsFor(listeners.filter((l) => owned.has(l.pid)))
            if (service.pids.length && service.endpoints.length) service.status = 'listening'
            Object.assign(service, metrics(service.pids, processes))
            for (const pid of service.pids)
              for (const path of files.get(pid)?.logs ?? []) {
                if (/\.(log|out|err)(\.\d+)?$/i.test(path)) register(project, service, path)
              }
          }
          summarize(project, processes)
          const samples = await Promise.all(
            project.services.map(async (service) => {
              if (runtime(service.runtime) !== 'PostgreSQL') return null
              const pids = service.pids
                .filter((pid) => /^postgres(?::|$)/.test(basename(processes.get(pid)!.executable)))
                .sort((a, b) => a - b)
              if (!pids.length) return null
              activePostgresGroups.add(service.id)
              const bytes = await this.postgresMemory(service.id, pids, processes, now)
              return bytes === null ? null : { service, pids, bytes }
            }),
          )
          const accounted = new Set<number>()
          for (const sample of samples) {
            if (!sample) continue
            const { service, pids, bytes } = sample
            const adjustment = bytes - metrics(pids, processes).memoryBytes
            service.memoryBytes += adjustment
            if (pids.some((pid) => accounted.has(pid))) continue
            for (const pid of pids) accounted.add(pid)
            project.memoryBytes += adjustment
          }
        }),
      )
      for (const id of this.postgresMemorySamples.keys())
        if (!activePostgresGroups.has(id)) this.postgresMemorySamples.delete(id)
      const portGroups = new Map<string, Port>()
      for (const l of listeners) {
        const owner = assignments.get(l.pid)
        const dockerProject =
          !owner && /^(?:com\.docker\.backend|docker-proxy)$/i.test(l.name)
            ? projects.find((project) =>
                project.containers?.some((container) =>
                  container.publishedTcp.some((binding) =>
                    matchesPublishedTcp(binding, l.address, l.port),
                  ),
                ),
              )
            : undefined
        const project = owner?.project ?? dockerProject
        const key = `${owner?.service.id ?? (dockerProject ? `docker-${dockerProject.id}` : `pid-${l.pid}`)}:${l.port}`
        let port = portGroups.get(key)
        if (!port) {
          port = {
            id: key,
            port: l.port,
            addresses: [],
            scope: 'local',
            pids: [],
            process: l.name,
            projectId: project?.id ?? null,
            projectName: project?.name ?? null,
            serviceId: owner?.service.id ?? null,
            category: project
              ? 'project'
              : /postgres|redis|mongod|mysql|docker/i.test(l.name) || l.pid === process.pid
                ? 'infrastructure'
                : 'system',
            temporary: project?.temporary ?? false,
          }
          portGroups.set(key, port)
        }
        if (!port.pids.includes(l.pid)) port.pids.push(l.pid)
        if (!port.addresses.includes(l.address)) port.addresses.push(l.address)
        port.scope = scope(port.addresses)
      }
      const aiTools = summarizeAiTools(processes, args)
      const chatgpt =
        aiTools
          .find((tool) => tool.id === 'chatgpt')
          ?.groups.map((group) => ({
            ...group,
            id: group.id === 'core' ? ('codex' as const) : group.id,
          })) ?? []
      const next: Snapshot = {
        scannedAt: new Date().toISOString(),
        intervalMs: this.snapshot.intervalMs,
        httpProbeIntervalMs: this.snapshot.httpProbeIntervalMs,
        scanning: false,
        error: null,
        projects,
        ports: [...portGroups.values()].sort((a, b) => a.port - b.port),
        host: this.snapshot.host,
        chatgpt,
        aiTools,
      }
      if (this.config !== configUsed || (await this.onSnapshot?.(next, configUsed)) === false) {
        this.snapshot.scanning = false
        return
      }
      next.intervalMs = this.snapshot.intervalMs
      next.httpProbeIntervalMs = this.snapshot.httpProbeIntervalMs
      this.logFiles = logFiles
      this.snapshot = next
    } catch (error) {
      this.snapshot = {
        ...this.snapshot,
        scanning: false,
        error: error instanceof Error ? error.message : 'Ошибка сбора состояния',
      }
      if (this.onSnapshot) {
        try {
          await this.onSnapshot(this.snapshot, configUsed)
        } catch {}
      }
    }
    for (const publish of this.subscribers) publish(this.snapshot)
  }
}
