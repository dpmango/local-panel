import { compareSoftwareVersions, versionBranch } from '../../src/software-versions.ts'
import { localeTag, t } from '../i18n.ts'
import type {
  Advisory,
  Cvss,
  ProjectSoftware,
  Snapshot,
  SoftwareFilter,
  SoftwareItem,
  SoftwareReport,
  VersionFact,
} from '../types.ts'
import { isFreshSnapshot } from './format.ts'

export type ScoredCvss = Cvss & { score: number }
export type SecurityKind =
  'risk' | 'clear' | 'skipped' | 'unsupported' | 'error' | 'stale' | 'unknown'
export interface SecurityStatus {
  kind: SecurityKind
  severity: string
  cvss: ScoredCvss | null
  aged: boolean
  failed: boolean
  incomplete: boolean
  label: string
}
export interface CatalogUsage {
  canOpen: boolean
  id: string
  name: string
  services?: Set<string>
}
export type CatalogItem = SoftwareItem & {
  key: string
  project: ProjectSoftware | null
  usage: CatalogUsage[]
  used: boolean
}
export interface CatalogCounts {
  risk: number
  lockRisk: number
  update: number
  unknown: number
  checked: number
  total: number
}
export interface CatalogSelection {
  base: CatalogItem[]
  counts: CatalogCounts
  selected: CatalogItem[]
  primary: CatalogItem[]
  other: CatalogItem[]
}
export interface UpdateInfo {
  branch?: string | null
  primary: string
  available: boolean
  other: string | null
  failed: boolean
  aged: boolean
}
export type MatrixFact = VersionFact & { results: (boolean | null)[] }
export interface VersionRow {
  runtime: string
  live: CatalogItem[]
  facts: MatrixFact[]
  conflict: boolean
  unknown: boolean
}

export const RUNTIMES: Readonly<Record<string, string | undefined>> = {
  node: 'Node.js',
  python: 'Python',
  bun: 'Bun',
  go: 'Go',
}
export const SEVERITY: Record<string, readonly [string, number]> = {
  critical: ['Критическая', 4],
  high: ['Высокая', 3],
  medium: ['Средняя', 2],
  moderate: ['Средняя', 2],
  low: ['Низкая', 1],
  none: ['Нулевая', 0],
  unknown: ['Не указана', 0],
}
const parts = (v: string | null | undefined): number[] | null =>
  String(v)
    .replace(/^v/, '')
    .match(/^\d+(?:\.\d+){0,2}(?:_\d+)?$/)?.[0]
    .split(/[._]/)
    .map(Number) || null
const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const n = (a[i] || 0) - (b[i] || 0)
    if (n) return Math.sign(n)
  }
  return 0
}
export const nameOf = (p: Pick<SoftwareItem, 'runtime' | 'name'>): string =>
  p.runtime ? RUNTIMES[p.runtime] || p.name : p.name
export const familyOf = (p: Pick<SoftwareItem, 'runtime' | 'ecosystem' | 'name'>): string =>
  p.runtime || `${p.ecosystem}:${p.name}`
const stale = (at: string | null | undefined): boolean =>
  Boolean(at && Date.now() - Date.parse(at) > 48 * 3600_000)
export function scoreOf(advisory: Pick<Advisory, 'cvss'> | null | undefined): ScoredCvss | null {
  const cvss = advisory?.cvss
  return cvss &&
    typeof cvss.score === 'number' &&
    Number.isFinite(cvss.score) &&
    cvss.score >= 0 &&
    cvss.score <= 10
    ? { ...cvss, score: cvss.score }
    : null
}
export const maxScore = (values: (ScoredCvss | null | undefined)[]): ScoredCvss | null =>
  values
    .filter((value): value is ScoredCvss => value != null)
    .sort((a, b) => b.score - a.score)[0] || null

export function securityStatus(p: Pick<SoftwareItem, 'public' | 'check'>): SecurityStatus {
  const c = p.check,
    advisories = c?.advisories || []
  const severity =
    advisories
      .map((v) => String(scoreOf(v)?.severity || v.severity).toLowerCase())
      .sort((a, b) => (SEVERITY[b]?.[1] || 0) - (SEVERITY[a]?.[1] || 0))[0] || 'unknown'
  const skipped = p.public === false || c?.security === 'skipped'
  const aged = stale(c?.securityAt),
    failed = Boolean(!skipped && c?.securityError && c.security !== 'unsupported')
  const cvss = maxScore(advisories.map(scoreOf))
  const kind: SecurityKind =
    c?.security === 'risk'
      ? 'risk'
      : skipped
        ? 'skipped'
        : c?.security === 'unsupported'
          ? 'unsupported'
          : failed
            ? 'error'
            : aged
              ? 'stale'
              : c?.security === 'clear'
                ? 'clear'
                : 'unknown'
  return {
    kind,
    severity,
    cvss,
    aged,
    failed,
    incomplete: !['clear', 'risk'].includes(kind) || aged || failed,
    label: {
      risk: t('Совпадений: {0}', { '0': advisories.length }),
      get clear() {
        return t('Нет совпадений')
      },
      get skipped() {
        return t('Проверка пропущена')
      },
      get unsupported() {
        return t('Нет источника')
      },
      get error() {
        return t('Ошибка проверки')
      },
      get stale() {
        return t('Данные устарели')
      },
      get unknown() {
        return t('Не проверено')
      },
    }[kind],
  }
}

export function buildCatalog(
  report: SoftwareReport | null,
  snapshot: Snapshot | null,
  now = Date.now(),
  fresh = !snapshot || isFreshSnapshot(snapshot, now),
): CatalogItem[] {
  if (!report) return []
  const visibleProjects = new Set(
    snapshot?.projects.filter((project) => !project.hidden).map((project) => project.id),
  )
  const usage = new Map<string | null, Map<string, CatalogUsage & { services: Set<string> }>>()
  if (fresh)
    for (const project of report.projects)
      for (const proc of project.running) {
        const service = snapshot?.projects
          .find((p) => p.id === project.projectId)
          ?.services.find((s) => s.id === proc.serviceId && s.pids.includes(proc.pid))
        if (snapshot && !service) continue
        let projects = usage.get(proc.itemId)
        if (!projects) {
          projects = new Map()
          usage.set(proc.itemId, projects)
        }
        let projectUsage = projects.get(project.projectId)
        if (!projectUsage) {
          projectUsage = {
            id: project.projectId,
            name: project.name,
            canOpen: visibleProjects.has(project.projectId),
            services: new Set<string>(),
          }
          projects.set(project.projectId, projectUsage)
        }
        projectUsage.services.add(
          service?.name || proc.serviceId.split(':').at(-1) || proc.serviceId,
        )
      }
  return [
    ...report.local.map((p) => ({
      ...p,
      key: `local:${p.id}`,
      project: null,
      usage: [...(usage.get(p.id)?.values() || [])],
      used: usage.has(p.id),
    })),
    ...report.projects.flatMap((project) =>
      project.packages.map((p) => ({
        ...p,
        key: `${project.projectId}:${p.id}`,
        project,
        usage: [
          {
            id: project.projectId,
            name: project.name,
            canOpen: visibleProjects.has(project.projectId),
          },
        ],
        used: false,
      })),
    ),
  ]
}

export function selectCatalog(
  items: CatalogItem[],
  scope = 'local',
  query = '',
  filter: SoftwareFilter = 'all',
): CatalogSelection {
  const words = query.trim().toLocaleLowerCase(localeTag()).split(/\s+/).filter(Boolean)
  const base = items.filter(
    (p) =>
      (scope === 'all' ||
        (scope === 'local' && !p.project) ||
        p.project?.projectId === scope ||
        (!p.project && p.usage.some((u) => u.id === scope))) &&
      words.every((word) =>
        `${nameOf(p)} ${p.name} ${p.version} ${p.usage.map((p) => p.name).join(' ')} ${p.check?.advisories.map((v) => [v.id, ...v.aliases].join(' ')).join(' ') || ''}`
          .toLocaleLowerCase(localeTag())
          .includes(word),
      ),
  )
  const statuses = new Map(base.map((item) => [item, securityStatus(item)]))
  const status = (item: CatalogItem) => statuses.get(item)!
  const counts = {
    risk: base.filter((p) => p.used && status(p).kind === 'risk').length,
    lockRisk: base.filter((p) => p.project && status(p).kind === 'risk').length,
    update: base.filter((p) => p.check?.update === 'available').length,
    unknown: base.filter((p) => status(p).incomplete).length,
    checked: base.filter((p) => p.check?.securityAt).length,
    total: base.length,
  }
  const selected = base.filter(
    (p) =>
      filter === 'all' ||
      (filter === 'active-risk' && p.used && status(p).kind === 'risk') ||
      (filter === 'lock-risk' && p.project && status(p).kind === 'risk') ||
      (filter === 'risk' && status(p).kind === 'risk') ||
      (filter === 'update' && p.check?.update === 'available') ||
      (filter === 'unknown' && status(p).incomplete),
  )
  selected.sort(
    (a, b) =>
      Number(b.used) - Number(a.used) ||
      Number(status(b).kind === 'risk') - Number(status(a).kind === 'risk') ||
      (SEVERITY[status(b).severity]?.[1] || 0) - (SEVERITY[status(a).severity]?.[1] || 0) ||
      Number(b.check?.update === 'available') - Number(a.check?.update === 'available') ||
      nameOf(a).localeCompare(nameOf(b), localeTag()) ||
      compare(parts(b.version) || [], parts(a.version) || []),
  )
  return {
    base,
    counts,
    selected,
    primary: selected.filter((p) => p.used || p.project),
    other: selected.filter((p) => !p.used && !p.project),
  }
}

export function updateInfo(p: SoftwareItem): UpdateInfo {
  if (p.public === false || p.check?.security === 'skipped')
    return {
      get primary() {
        return t('Проверка пропущена')
      },
      available: false,
      other: null,
      failed: false,
      aged: false,
    }
  const c = p.check,
    installed = versionBranch(p)
  const same = (value: string | null | undefined): boolean => {
    return Boolean(installed && value && versionBranch(p, value) === installed)
  }
  const compatible = c?.compatible
  const branch =
    compatible && same(compatible) ? compatible : same(c?.latest) ? (c?.latest ?? null) : null
  const newer = Boolean(branch && (compareSoftwareVersions(branch, p.version) ?? 0) > 0)
  return {
    branch,
    primary:
      newer && branch
        ? branch
        : branch
          ? t('Ветка актуальна')
          : c?.branchAt
            ? !installed
              ? t('Формат версии не распознан')
              : p.ecosystem === 'Homebrew'
                ? t('Нет формулы текущей ветки')
                : t('В реестре нет выпусков ветки')
            : c?.latest && !installed
              ? c.latest
              : t('Ветка не проверена'),
    available: Boolean(newer),
    other:
      c?.latest && installed && versionBranch(p, c.latest) && !same(c.latest) ? c.latest : null,
    failed: Boolean(c?.updateError),
    aged: stale(c?.updateAt),
  }
}

export function versionMatches(actual: string, requirement: string): boolean | null {
  const current = parts(actual),
    text = String(requirement)
      .trim()
      .replace(/^v/, '')
      .replace(/-(?:alpine|slim|bookworm|bullseye|buster)(?:[\d.-]*)$/, '')
  if (!current || !text || /[$\[\]{}]/.test(text)) return null
  if (text.includes('||')) {
    const results = text.split('||').map((p) => versionMatches(actual, p))
    return results.includes(true) ? true : results.includes(null) ? null : false
  }
  const clauses = text.match(/(?:>=|<=|~=|==|!=|>|<|=|\^|~)?\s*\d+(?:\.(?:\d+|x|\*)){0,2}/g)
  if (!clauses || clauses.map((p) => p.replace(/\s/g, '')).join('') !== text.replace(/[\s,]/g, ''))
    return null
  let unknown = false
  for (const clause of clauses) {
    const m = clause.trim().match(/^(>=|<=|~=|==|!=|>|<|=|\^|~)?\s*([\d.x*]+)$/)!,
      op = m[1] || '',
      fields = m[2].split('.'),
      values = fields.filter((p) => /^\d+$/.test(p)).map(Number),
      delta = compare(current, values)
    if (
      fields.some((v, i) => /[x*]/.test(v) && fields.slice(i + 1).some((v) => /^\d+$/.test(v))) ||
      (op && fields.some((v) => /[x*]/.test(v))) ||
      (op === '^' && values.every((v) => v === 0))
    )
      return null
    if (['=', '==', '!='].includes(op) && values.length < 3) return null
    if ((op === '>' || op === '<=') && values.length !== 3) {
      unknown = true
      continue
    }
    let ok
    if (!op || op === '=' || op === '==' || op === '!=') {
      ok = current.slice(0, values.length).join('.') === values.join('.')
      if (op === '!=') ok = !ok
    } else if (op === '>=') ok = delta >= 0
    else if (op === '<') ok = delta < 0
    else if (op === '>') ok = delta > 0
    else if (op === '<=') ok = delta <= 0
    else {
      const upper = [...values],
        index =
          op === '^'
            ? Math.max(
                0,
                values.findIndex((v) => v !== 0),
              )
            : op === '~='
              ? Math.max(0, values.length - 2)
              : values.length > 1
                ? 1
                : 0
      upper[index] = (upper[index] || 0) + 1
      upper.splice(index + 1)
      ok = delta >= 0 && compare(current, upper) < 0
    }
    if (!ok) return false
  }
  return unknown ? null : true
}

export function projectVersions(project: ProjectSoftware, items: CatalogItem[]): VersionRow[] {
  const running = items.filter((p) => !p.project && p.usage.some((u) => u.id === project.projectId))
  return [
    ...new Set([
      ...running.map((p) => p.runtime || p.name),
      ...project.facts.map((f) => f.runtime),
    ]),
  ].map((runtime) => {
    const live = running.filter((p) => (p.runtime || p.name) === runtime),
      facts = project.facts
        .filter((f) => f.runtime === runtime)
        .map((f) => ({
          ...f,
          results:
            f.kind === 'toolchain'
              ? []
              : live.map((p) =>
                  versionMatches(
                    p.version.split('_')[0],
                    f.kind === 'minimum' ? `>=${f.version}` : f.version,
                  ),
                ),
        }))
    return {
      runtime,
      live,
      facts,
      conflict: facts.some((f) => f.results.includes(false)),
      unknown: facts.some((f) => f.results.includes(null)),
    }
  })
}
