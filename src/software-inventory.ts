import { createHash } from 'node:crypto'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, resolve, sep } from 'node:path'

import type { ProjectSoftware, SoftwareItem, VersionFact } from './software-types.ts'
import { runCommand } from './system.ts'
import type { ProjectConfig, Snapshot } from './types.ts'

const HOME = homedir()
const GO_SUMDB_LOOKUP = resolve(
  process.env.GOMODCACHE ||
    resolve(process.env.GOPATH?.split(delimiter)[0] || resolve(HOME, 'go'), 'pkg/mod'),
  'cache/download/sumdb/sum.golang.org/lookup',
)
const PUBLIC_GO_MODULES = new Set([
  'github.com/davecgh/go-spew',
  'github.com/gorilla/websocket',
  'github.com/jackc/pgpassfile',
  'github.com/jackc/pgservicefile',
  'github.com/jackc/pgx/v5',
  'github.com/jackc/puddle/v2',
  'github.com/pmezard/go-difflib',
  'github.com/stretchr/testify',
  'golang.org/x/sync',
  'golang.org/x/text',
  'gopkg.in/yaml.v3',
])
const SKIP = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '.next',
  'dist',
  'build',
  'data',
  'logs',
  '.local',
  '.cache',
  '.codex',
  '.claude',
  'vendor',
  'work',
])
const MAX_FILE = 8 * 1024 * 1024
const exact = (v: unknown): v is string =>
  typeof v === 'string' && /^\d+\.\d+(?:\.\d+)?(?:[a-zA-Z0-9.+_-]*)$/.test(v)
export function item(data: Omit<SoftwareItem, 'id'>): SoftwareItem {
  return {
    ...data,
    id: createHash('sha256')
      .update(
        JSON.stringify([
          data.ecosystem,
          data.name,
          data.version,
          data.location,
          ...(data.public ? [] : [false]),
        ]),
      )
      .digest('hex')
      .slice(0, 20),
  }
}
async function dirs(path: string) {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    return []
  }
}
async function customNpmRegistry(root: string, directory: string) {
  for (const folder of new Set(['', directory === '.' ? '' : directory])) {
    const prefix = folder ? `${folder}/` : ''
    const npmrc = await readProjectFile(root, `${prefix}.npmrc`)
    if (
      npmrc === null &&
      (await lstat(resolve(root, `${prefix}.npmrc`)).then(
        () => true,
        () => false,
      ))
    )
      return true
    if (
      npmrc
        ?.split('\n')
        .some(
          (line) =>
            /^\s*(?:@[^:]+:)?registry\s*=/.test(line) &&
            !/^\s*(?:@[^:]+:)?registry\s*=\s*https:\/\/registry\.npmjs\.org\/?\s*$/.test(line),
        )
    )
      return true
    const config = await readProjectFile(root, `${prefix}bunfig.toml`)
    if (
      config === null &&
      (await lstat(resolve(root, `${prefix}bunfig.toml`)).then(
        () => true,
        () => false,
      ))
    )
      return true
    if (config) {
      try {
        const install = (Bun.TOML.parse(config) as any).install
        if (
          install?.scopes ||
          (install?.registry &&
            install.registry !== 'https://registry.npmjs.org/' &&
            install.registry !== 'https://registry.npmjs.org')
        )
          return true
      } catch {
        return true
      }
    }
  }
  return false
}

export async function readProjectFile(root: string, path: string): Promise<string | null> {
  const target = resolve(root, path)
  if (
    !target.startsWith(resolve(root) + sep) ||
    path.split(/[\\/]/).some((p) => p.toLowerCase().startsWith('.env'))
  )
    return null
  let file
  try {
    const actualRoot = await realpath(root),
      actual = await realpath(target)
    if (
      !actual.startsWith(actualRoot + sep) ||
      actual
        .slice(actualRoot.length + 1)
        .split(sep)
        .some((p) => p.toLowerCase().startsWith('.env'))
    )
      return null
    file = await open(actual, 'r')
    const s = await file.stat()
    if (!s.isFile() || s.size > MAX_FILE) return null
    const data = Buffer.alloc(Math.min(s.size + 1, MAX_FILE + 1))
    const { bytesRead } = await file.read(data, 0, data.length, 0)
    if (bytesRead > MAX_FILE) return null
    return data.subarray(0, bytesRead).toString('utf8')
  } catch {
    return null
  } finally {
    await file?.close()
  }
}

export function runtimeFromPath(
  path: string,
): { runtime: SoftwareItem['runtime']; version: string } | null {
  let m = path.match(/\/\.nvm\/versions\/node\/v(\d+\.\d+\.\d+)\//)
  if (m) return { runtime: 'node', version: m[1]! }
  m = path.match(/\/Cellar\/(node(?:@\d+)?|python@\d+\.\d+|go|bun)\/([^/]+)\//)
  if (m)
    return {
      runtime: m[1]!.startsWith('node')
        ? 'node'
        : m[1]!.startsWith('python')
          ? 'python'
          : (m[1] as 'go' | 'bun'),
      version: m[2]!.split('_')[0]!,
    }
  m = path.match(/\/(?:cpython-|Python\.framework\/Versions\/)(\d+\.\d+\.\d+)/)
  if (m) return { runtime: 'python', version: m[1]! }
  m = path.match(/\/\.local\/share\/go\/(\d+\.\d+\.\d+)\//)
  if (m) return { runtime: 'go', version: m[1]! }
  return null
}

async function localSoftware(): Promise<SoftwareItem[]> {
  const result: SoftwareItem[] = []
  for (const cellar of ['/opt/homebrew/Cellar', '/usr/local/Cellar']) {
    for (const name of await dirs(cellar))
      for (const version of await dirs(resolve(cellar, name))) {
        const location = resolve(cellar, name, version)
        const receipt = await readProjectFile(location, 'INSTALL_RECEIPT.json')
        let tap = ''
        try {
          tap = JSON.parse(receipt ?? '{}').source?.tap ?? ''
        } catch {
          /* Неполная установка остаётся локальным фактом. */
        }
        result.push(
          item({
            name,
            version,
            ecosystem: 'Homebrew',
            runtime: runtimeFromPath(location + '/')?.runtime ?? null,
            location,
            source: 'Homebrew: установленная версия',
            public: tap === 'homebrew/core' || tap === 'mongodb/brew',
          }),
        )
      }
  }
  for (const version of await dirs(resolve(HOME, '.nvm/versions/node')))
    if (/^v\d+\.\d+\.\d+$/.test(version)) {
      result.push(
        item({
          name: 'Node.js',
          version: version.slice(1),
          ecosystem: 'runtime',
          runtime: 'node',
          location: resolve(HOME, '.nvm/versions/node', version),
          source: 'nvm: установленная версия',
          public: true,
        }),
      )
    }
  for (const parent of [resolve(HOME, '.local/share/uv/python'), resolve(HOME, '.pyenv/versions')])
    for (const name of await dirs(parent)) {
      const version = name.match(/(?:cpython-)?(\d+\.\d+\.\d+)/)?.[1]
      if (version)
        result.push(
          item({
            name: 'Python',
            version,
            ecosystem: 'runtime',
            runtime: 'python',
            location: resolve(parent, name),
            source: 'Каталог установленного Python',
            public: true,
          }),
        )
    }
  const bunPath = await realpath(process.execPath)
  result.push(
    item({
      name: 'Bun',
      version: Bun.version,
      ecosystem: 'runtime',
      runtime: 'bun',
      location: bunPath,
      source: 'Среда самой панели',
      public: true,
    }),
  )
  const goVersion = (await readProjectFile('/usr/local/go', 'VERSION'))?.match(
    /^go(\d+\.\d+\.\d+)/,
  )?.[1]
  if (goVersion)
    result.push(
      item({
        name: 'Go',
        version: goVersion,
        ecosystem: 'runtime',
        runtime: 'go',
        location: '/usr/local/go',
        source: 'Установленная среда Go',
        public: true,
      }),
    )
  for (const version of await dirs(resolve(HOME, '.local/share/go')))
    if (/^\d+\.\d+\.\d+$/.test(version))
      result.push(
        item({
          name: 'Go',
          version,
          ecosystem: 'runtime',
          runtime: 'go',
          location: resolve(HOME, '.local/share/go', version),
          source: 'Установленная среда Go',
          public: true,
        }),
      )
  return result
}

export function parsePackages(
  filename: string,
  text: string,
  location: string,
  publicRegistry = true,
): SoftwareItem[] {
  const found: SoftwareItem[] = []
  const add = (
    name: string,
    version: unknown,
    ecosystem: SoftwareItem['ecosystem'],
    isPublic: boolean,
    requirement?: string,
  ) => {
    if (!exact(version) || !/^(?:@[a-z0-9._-]+\/)?[a-zA-Z0-9][a-zA-Z0-9._/+-]*$/.test(name)) return
    found.push(
      item({
        name,
        version,
        ecosystem,
        runtime: null,
        location,
        source: filename,
        public: isPublic && (ecosystem !== 'npm' || publicRegistry),
        ...(requirement ? { requirement } : {}),
      }),
    )
  }
  if (filename === 'package-lock.json') {
    const lock = JSON.parse(text)
    for (const [key, p] of Object.entries(lock.packages ?? {}) as [string, any][]) {
      if (!key.includes('node_modules/') || p.link) continue
      add(
        p.name ?? key.split('node_modules/').at(-1),
        p.version,
        'npm',
        typeof p.resolved === 'string' && p.resolved.startsWith('https://registry.npmjs.org/'),
      )
    }
    const legacy = (deps: any) => {
      for (const [name, p] of Object.entries(deps ?? {}) as [string, any][]) {
        add(
          name,
          p.version,
          'npm',
          typeof p.resolved === 'string' && p.resolved.startsWith('https://registry.npmjs.org/'),
        )
        legacy(p.dependencies)
      }
    }
    if (!lock.packages) legacy(lock.dependencies)
  } else if (filename === 'bun.lock') {
    const lock = Bun.JSON5.parse(text)
    for (const p of Object.values(lock.packages ?? {}) as any[]) {
      if (!Array.isArray(p) || typeof p[0] !== 'string') continue
      const m = p[0].match(/^(.+)@(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)$/)
      if (m)
        add(
          m[1]!,
          m[2],
          'npm',
          p[1] === '' || String(p[1]).startsWith('https://registry.npmjs.org/'),
        )
    }
  } else if (filename === 'uv.lock') {
    const lock = Bun.TOML.parse(text) as any
    for (const p of lock.package ?? []) {
      if (
        p.source?.editable !== undefined ||
        p.source?.virtual !== undefined ||
        p.source?.directory !== undefined
      )
        continue
      add(p.name, p.version, 'PyPI', p.source?.registry === 'https://pypi.org/simple')
    }
  } else if (filename === 'go.sum') {
    for (const line of text.split('\n')) {
      const m = line.match(/^(\S+) v(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?) h1:/)
      if (m) add(m[1]!, m[2], 'Go', false)
    }
  } else if (/^requirements.*\.txt$/.test(filename)) {
    const custom = /(?:--(?:extra-)?index-url|--find-links|https?:|git\+)/.test(text)
    for (const line of text.split('\n')) {
      const m = line.match(/^([a-zA-Z0-9._-]+)(?:\[[\w, -]+\])?==([\d.]+)(?:\s*[;#].*)?$/)
      if (m) add(m[1]!, m[2], 'PyPI', !custom)
    }
  }
  return [...new Map(found.map((p) => [p.id, p])).values()]
}

export async function parseGoPackages(
  text: string,
  location: string,
  lookupRoot = GO_SUMDB_LOOKUP,
): Promise<SoftwareItem[]> {
  const sums = new Set(text.split(/\r?\n/))
  return Promise.all(
    parsePackages('go.sum', text, location).map(async (p) => {
      if (!PUBLIC_GO_MODULES.has(p.name)) return p
      const identity = `${p.name} v${p.version} h1:`
      const record = await readProjectFile(lookupRoot, `${p.name}@v${p.version}`)
      const confirmed = record
        ?.split(/\r?\n/)
        .some(
          (line) => line.startsWith(identity) && line.length > identity.length && sums.has(line),
        )
      return confirmed ? item({ ...p, public: true }) : p
    }),
  )
}

export function parseFacts(filename: string, text: string): VersionFact[] {
  const result: VersionFact[] = []
  const context =
    filename.includes('.github/') || filename.includes('gitlab-ci')
      ? 'ci'
      : /Dockerfile|deploy|ecosystem|\.ya?ml$/.test(filename)
        ? 'deploy'
        : 'local'
  const add = (runtime: string, version: unknown, kind?: VersionFact['kind']) => {
    if (typeof version === 'string' && /^[\w.*<>=!~^|, +:/@${}-]{1,120}$/.test(version.trim()))
      result.push({
        runtime,
        version: version.trim(),
        source: filename,
        context,
        ...(kind ? { kind } : {}),
      })
  }
  if (basename(filename) === 'package.json') {
    const p = JSON.parse(text)
    for (const [name, v] of Object.entries(p.engines ?? {}))
      if (['node', 'bun', 'npm'].includes(name)) add(name, v)
    if (typeof p.packageManager === 'string') {
      const m = p.packageManager.match(/^(bun|npm|pnpm|yarn)@([^+]+)/)
      if (m) add(m[1]!, m[2])
    }
  } else if (basename(filename) === 'pyproject.toml')
    add('python', (Bun.TOML.parse(text) as any).project?.['requires-python'])
  else if (/\.(?:nvmrc|node-version)$/.test(filename)) add('node', text)
  else if (filename.endsWith('.python-version')) add('python', text)
  else if (filename.endsWith('pyvenv.cfg')) {
    const m = text.match(/^version\s*=\s*(\S+)/m)
    if (m) add('python', m[1])
  } else if (filename.endsWith('go.mod')) {
    const minimum = text.match(/^\s*go[ \t]+(\S+)/m)
    if (minimum) add('go', minimum[1], 'minimum')
    const toolchain = text.match(/^\s*toolchain[ \t]+go(\S+)/m)
    if (toolchain) add('go', toolchain[1], 'toolchain')
  } else {
    for (const line of text.split('\n')) {
      let m = line.match(
        /^\s*(node|python|bun|go)-version\s*:\s*['"]?([^'"#\n]+?)['"]?\s*(?:#.*)?$/,
      )
      if (m) add(m[1]!, m[2])
      m = line.match(
        /^\s*(?:FROM\s+(?:--platform=\S+\s+)?|image:\s*['"]?)(?:docker\.io\/)?(?:library\/)?(node|python|golang|oven\/bun):([\w.-]+)/i,
      )
      if (m) add(m[1] === 'golang' ? 'go' : m[1] === 'oven/bun' ? 'bun' : m[1]!, m[2])
      m = line.match(/^\s*(?:nvm (?:use|install)|NODE_VERSION\s*=)\s*['"]?(v?[\d.]+)/)
      if (m) add('node', m[1])
      m = line.match(
        /^\s*(?:pyenv (?:local|global)|uv python install|PYTHON_VERSION\s*=)\s*['"]?([\d.]+)/,
      )
      if (m) add('python', m[1])
    }
  }
  return result
}

async function projectInventory(project: ProjectConfig): Promise<ProjectSoftware> {
  const result: ProjectSoftware = {
    projectId: project.id,
    name: project.name,
    facts: [],
    running: [],
    packages: [],
    notes: [],
  }
  let visited = 0
  const walk = async (directory: string, depth: number) => {
    if (++visited > 300) {
      if (visited === 301) result.notes.push('Достигнут предел 300 каталогов; покрытие неполное.')
      return
    }
    let entries
    try {
      entries = await readdir(resolve(project.path, directory), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = directory ? `${directory}/${entry.name}` : entry.name
      if (
        entry.isDirectory() &&
        depth < 3 &&
        !SKIP.has(entry.name) &&
        (!entry.name.startsWith('.') || entry.name === '.github')
      )
        await walk(path, depth + 1)
      if (
        !entry.isFile() ||
        (!/^(?:package\.json|package-lock\.json|bun\.lock|uv\.lock|pyproject\.toml|go\.(?:mod|sum)|requirements[\w.-]*\.txt|\.nvmrc|\.node-version|\.python-version|Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|compose\.ya?ml|\.gitlab-ci\.yml|.*deploy.*\.sh)$/.test(
          entry.name,
        ) &&
          !(path.startsWith('.github/workflows/') && /\.ya?ml$/.test(entry.name)))
      )
        continue
      const text = await readProjectFile(project.path, path)
      if (text === null) {
        result.notes.push(`${path}: файл недоступен или превышает 8 МиБ`)
        continue
      }
      try {
        result.facts.push(...parseFacts(path, text))
        const dir = dirname(path)
        const packages =
          entry.name === 'go.sum'
            ? await parseGoPackages(text, path)
            : parsePackages(entry.name, text, path, !(await customNpmRegistry(project.path, dir)))
        result.packages.push(...packages)
        if (entry.name === 'package.json') {
          const p = JSON.parse(text),
            dependencies = { ...p.dependencies, ...p.devDependencies }
          for (const [name, requirement] of Object.entries(dependencies))
            for (const dep of result.packages.filter(
              (v) => dirname(v.location) === dir && v.name === name,
            ))
              dep.requirement = String(requirement)
        }
      } catch {
        result.notes.push(`${path}: формат не поддержан или файл повреждён`)
      }
    }
  }
  await walk('', 0)
  for (const location of [
    ...new Set(
      result.packages.filter((p) => p.ecosystem === 'npm').map((p) => dirname(p.location)),
    ),
  ]) {
    const text = await readProjectFile(
      project.path,
      `${location === '.' ? '' : location + '/'}package.json`,
    )
    if (!text) continue
    try {
      const p = JSON.parse(text),
        deps = { ...p.dependencies, ...p.devDependencies }
      for (const dep of result.packages.filter((p) => dirname(p.location) === location))
        if (typeof deps[dep.name] === 'string') dep.requirement = deps[dep.name]
    } catch {
      /* Ошибка манифеста уже отмечена при обходе. */
    }
  }
  for (const prefix of ['', 'backend/', 'api/']) {
    const path = `${prefix}.venv/pyvenv.cfg`,
      text = await readProjectFile(project.path, path)
    if (text) result.facts.push(...parseFacts(path, text))
  }
  if (!result.packages.length)
    result.notes.push(
      'Точные зависимости не найдены. Поддерживаются package-lock.json, bun.lock, uv.lock, закреплённые requirements.txt и go.sum.',
    )
  if (result.packages.some((p) => !p.public))
    result.notes.push(
      'Пакеты с частным или неподтверждённым реестром проверяются только локально. Go-модули из go.sum не отправляются без подтверждённого публичного источника.',
    )
  if (result.packages.length > 5000) {
    result.packages = result.packages.slice(0, 5000)
    result.notes.push('Показаны первые 5000 зависимостей; покрытие неполное.')
  }
  return result
}

export async function inventory(config: ProjectConfig[], snapshot: Snapshot) {
  const local = await localSoftware(),
    projects: ProjectSoftware[] = []
  for (const project of config) projects.push(await projectInventory(project))
  const services = snapshot.projects.flatMap((p) =>
    p.services.map((s) => ({ ...s, projectId: p.id })),
  )
  const ids = [...new Set(services.flatMap((s) => s.pids))]
  if (ids.length) {
    let files = ''
    try {
      files = await runCommand(
        [
          '/usr/sbin/lsof',
          '-a',
          '-u',
          String(process.getuid!()),
          '-p',
          ids.join(','),
          '-d',
          'txt',
          '-Fpn',
        ],
        [0, 1],
      )
    } catch {
      for (const project of projects)
        project.notes.push('Не удалось прочитать исполняемые файлы процессов.')
    }
    let pid = 0
    for (const line of files.split('\n')) {
      if (line.startsWith('p')) pid = Number(line.slice(1))
      if (!line.startsWith('n')) continue
      const executable = line.slice(1),
        parsed = runtimeFromPath(executable)
      const matched = local.find(
        (i) => i.location === executable || executable.startsWith(i.location + sep),
      )
      if (!parsed && !matched?.runtime) continue
      let runtimeItem = matched
      if (!runtimeItem && parsed) {
        runtimeItem = item({
          name: parsed.runtime!,
          version: parsed.version,
          runtime: parsed.runtime,
          ecosystem: 'runtime',
          location: dirname(executable),
          source: 'Путь исполняемого файла процесса',
          public: true,
        })
        local.push(runtimeItem)
      }
      for (const service of services.filter((s) => s.pids.includes(pid))) {
        const project = projects.find((p) => p.projectId === service.projectId)
        if (project && !project.running.some((r) => r.pid === pid))
          project.running.push({
            serviceId: service.id,
            pid,
            itemId: runtimeItem?.id ?? null,
            executable,
          })
      }
    }
  }
  return { local, projects }
}
