import { expect, test } from 'bun:test'

import { parseFacts } from '../src/software-inventory.ts'
import {
  buildCatalog,
  projectVersions,
  securityStatus,
  selectCatalog,
  updateInfo,
  versionMatches,
} from '../web/lib/software.ts'

const at = new Date().toISOString()
const check = (changes = {}) => ({
  at,
  updateAt: at,
  securityAt: at,
  latest: '24.22.3',
  compatible: '24.22.3',
  update: 'available',
  updateError: null,
  security: 'clear',
  securityError: null,
  advisories: [],
  ...changes,
})
const pkg = (id, changes = {}) => ({
  id,
  name: 'Node.js',
  version: '24.22.2',
  ecosystem: 'runtime',
  runtime: 'node',
  location: '/runtime/' + id,
  source: 'fixture',
  public: true,
  check: check(),
  ...changes,
})
function fixture() {
  const local = [
    pkg('active'),
    pkg('old', {
      version: '18.16.0',
      check: check({
        security: 'risk',
        advisories: [{ id: 'CVE-old', aliases: [], severity: 'critical' }],
      }),
    }),
  ]
  const projects = [
    {
      projectId: 'one',
      name: 'Первый',
      facts: [],
      running: [{ itemId: 'active', serviceId: 'one:web', pid: 10 }],
      packages: [pkg('dependency', { name: 'dep', runtime: null, ecosystem: 'npm' })],
      notes: [],
    },
    {
      projectId: 'two',
      name: 'Второй',
      facts: [],
      running: [],
      packages: [pkg('dependency', { name: 'dep', runtime: null, ecosystem: 'npm' })],
      notes: [],
    },
  ]
  const snapshot = {
    scannedAt: at,
    error: null,
    intervalMs: 5000,
    projects: [{ id: 'one', services: [{ id: 'one:web', name: 'Web', pids: [10] }] }],
  }
  return { report: { scannedAt: at, local, projects }, snapshot }
}

test('only a fresh matching service and PID confirm current usage; lock entries remain project-specific', () => {
  const { report, snapshot } = fixture()
  const items = buildCatalog(report, snapshot)
  expect(items.filter((p) => p.used).map((p) => p.id)).toEqual(['active'])
  expect(new Set(items.map((p) => p.key)).size).toBe(4)
  expect(items.filter((p) => p.project).every((p) => !p.used)).toBe(true)
  expect(buildCatalog(report, snapshot, Date.parse(at) + 20_000).some((p) => p.used)).toBe(false)
  expect(
    buildCatalog(report, { ...snapshot, error: 'collector unavailable' }).some((p) => p.used),
  ).toBe(false)
  expect(
    buildCatalog(report, { ...snapshot, scannedAt: '2020-01-01T00:00:00Z' }).some((p) => p.used),
  ).toBe(false)
  snapshot.projects[0].services[0].pids = [11]
  expect(buildCatalog(report, snapshot).some((p) => p.used)).toBe(false)
})

test('summary counts share scope and search, active-CVE filter excludes inactive vulnerable installs', () => {
  const { report, snapshot } = fixture(),
    items = buildCatalog(report, snapshot)
  const local = selectCatalog(items)
  expect(local.counts).toMatchObject({ total: 2, risk: 0, update: 2 })
  expect(local.primary.map((p) => p.id)).toEqual(['active'])
  expect(local.other.map((p) => p.id)).toEqual(['old'])
  expect(selectCatalog(items, 'local', '', 'active-risk').selected).toEqual([])
  expect(selectCatalog(items, 'local', '', 'risk').selected.map((p) => p.id)).toEqual(['old'])
  expect(selectCatalog(items, 'one').counts.total).toBe(2)
  expect(selectCatalog(items, 'one').primary.filter((p) => p.used).length).toBe(1)
  expect(selectCatalog(items, 'all', 'CVE-old').counts.total).toBe(1)
  expect(selectCatalog(items, 'all', 'dep Первый').selected[0].project.projectId).toBe('one')
})

test('catalog sorting evaluates advisory scores once per package rather than per comparison', () => {
  let reads = 0
  const report = {
    local: Array.from({ length: 40 }, (_, index) =>
      pkg(String(index), {
        name: `Package ${40 - index}`,
        check: check({
          security: 'risk',
          advisories: [
            {
              severity: 'high',
              get cvss() {
                reads++
                return { score: 8 }
              },
            },
          ],
        }),
      }),
    ),
    projects: [],
  }
  const selected = selectCatalog(buildCatalog(report, null)).selected
  expect(selected).toHaveLength(40)
  expect(reads).toBe(80)
})

test('risk survives stale data or source failure, and unsupported/error/unknown remain distinct', () => {
  const old = '2020-01-01T00:00:00Z'
  expect(
    securityStatus(
      pkg('a', {
        check: check({
          security: 'risk',
          securityAt: old,
          securityError: 'timeout',
          advisories: [{ severity: 'high' }, { severity: 'critical' }],
        }),
      }),
    ),
  ).toMatchObject({
    kind: 'risk',
    severity: 'critical',
    incomplete: true,
    aged: true,
    failed: true,
  })
  expect(securityStatus(pkg('b', { check: check({ securityAt: old }) })).kind).toBe('stale')
  expect(securityStatus(pkg('c', { check: check({ securityError: 'timeout' }) })).kind).toBe(
    'error',
  )
  expect(
    securityStatus(
      pkg('d', { check: check({ security: 'unsupported', securityError: 'not supported' }) }),
    ).kind,
  ).toBe('unsupported')
  expect(securityStatus(pkg('e', { check: undefined })).kind).toBe('unknown')
  expect(
    securityStatus(
      pkg('score', {
        check: check({
          security: 'risk',
          advisories: [
            { severity: 'high', cvss: { score: 0 } },
            { severity: 'critical', cvss: { score: 9.8 } },
          ],
        }),
      }),
    ).cvss.score,
  ).toBe(9.8)
  expect(
    securityStatus(
      pkg('zero', {
        check: check({ security: 'risk', advisories: [{ severity: 'low', cvss: { score: 0 } }] }),
      }),
    ).cvss.score,
  ).toBe(0)
  expect(
    securityStatus(
      pkg('scale', {
        check: check({
          security: 'risk',
          advisories: [
            { severity: 'high', cvss: { score: 6, severity: 'medium', version: '4.0' } },
          ],
        }),
      }),
    ).severity,
  ).toBe('medium')
})

test('unconfirmed sources are skipped without disguising source failures or claiming a clean scan', () => {
  const p = pkg('private', {
    public: false,
    check: check({
      security: 'unknown',
      securityAt: null,
      securityError: 'Публичный реестр не подтверждён',
      updateError: 'Публичный реестр не подтверждён',
    }),
  })
  expect(securityStatus(p)).toMatchObject({
    kind: 'skipped',
    failed: false,
    incomplete: true,
    label: 'Проверка пропущена',
  })
  expect(updateInfo(p)).toMatchObject({
    primary: 'Проверка пропущена',
    failed: false,
    available: false,
  })
  expect(
    securityStatus(pkg('skipped', { check: check({ security: 'skipped', securityAt: null }) }))
      .kind,
  ).toBe('skipped')
})

test('branch update is primary, major/minor migration is separate and missing branch data is honest', () => {
  expect(updateInfo(pkg('a', { check: check({ latest: '26.13.1' }) }))).toMatchObject({
    primary: '24.22.3',
    available: true,
    other: '26.13.1',
  })
  expect(
    updateInfo(pkg('b', { check: check({ latest: '26.13.1', compatible: '24.22.2' }) })),
  ).toMatchObject({ primary: 'Ветка актуальна', available: false, other: '26.13.1' })
  expect(
    updateInfo(pkg('c', { check: check({ latest: '26.13.1', compatible: null }) })).primary,
  ).toBe('Ветка не проверена')
  expect(
    updateInfo(pkg('wrong-branch', { check: check({ latest: '26.13.1', compatible: '26.13.1' }) }))
      .branch,
  ).toBeNull()
  expect(
    updateInfo(
      pkg('d', {
        runtime: 'python',
        version: '3.13.5',
        check: check({ latest: '3.14.10', compatible: '3.13.18' }),
      }),
    ),
  ).toMatchObject({ primary: '3.13.18', other: '3.14.10' })
  expect(
    updateInfo(
      pkg('e', {
        runtime: null,
        ecosystem: 'npm',
        version: '1.0.0',
        check: check({ latest: '2.0.0', compatible: '2.0.0' }),
      }),
    ).primary,
  ).toBe('Ветка не проверена')
  expect(
    updateInfo(
      pkg('npm', {
        runtime: null,
        ecosystem: 'npm',
        version: '3.25.76',
        check: check({ latest: '4.6.7', compatible: '3.25.80', branchAt: at }),
      }),
    ),
  ).toMatchObject({ primary: '3.25.80', available: true, other: '4.6.7' })
  expect(
    updateInfo(
      pkg('preview', {
        runtime: null,
        ecosystem: 'npm',
        version: '2.0.0-beta.2',
        check: check({ latest: '3.0.0', compatible: '2.0.0', branchAt: at }),
      }),
    ),
  ).toMatchObject({ primary: '2.0.0', available: true, other: '3.0.0' })
  expect(
    updateInfo(
      pkg('current', {
        runtime: null,
        ecosystem: 'PyPI',
        version: '1.8.5',
        check: check({ latest: '2.0.0', compatible: '1.8.5', branchAt: at }),
      }),
    ),
  ).toMatchObject({ primary: 'Ветка актуальна', available: false, other: '2.0.0' })
  expect(
    updateInfo(
      pkg('absent', {
        runtime: null,
        ecosystem: 'npm',
        version: '1.0.0',
        check: check({ latest: '2.0.0', compatible: null, branchAt: at }),
      }),
    ).primary,
  ).toBe('В реестре нет выпусков ветки')
  expect(
    updateInfo(
      pkg('no-formula', {
        runtime: null,
        ecosystem: 'Homebrew',
        version: '1.0.0',
        check: check({ latest: '2.0.0', compatible: null, branchAt: at }),
      }),
    ).primary,
  ).toBe('Нет формулы текущей ветки')
  expect(
    updateInfo(
      pkg('post', {
        runtime: null,
        ecosystem: 'PyPI',
        version: '1.8.5.post1',
        check: check({ latest: '2.0.0', compatible: '1.8.5.post2', branchAt: at }),
      }),
    ),
  ).toMatchObject({ primary: '1.8.5.post2', available: true, other: '2.0.0' })
  expect(
    updateInfo(
      pkg('post-zero', {
        runtime: null,
        ecosystem: 'PyPI',
        version: '1.8.5',
        check: check({ latest: '2.0.0', compatible: '1.8.5.post0', branchAt: at }),
      }),
    ),
  ).toMatchObject({ primary: '1.8.5.post0', available: true })
})

test('version comparison recognizes bounded literals and ranges, leaving dynamic or unsupported conditions unknown', () => {
  for (const requirement of ['24', '24.x', '^24.0.0', '>=24 <25', '24.22.2-alpine', '22 || 24'])
    expect(versionMatches('24.22.2', requirement)).toBe(true)
  expect(versionMatches('3.13.18', '>=3.13.18,<3.14')).toBe(true)
  expect(versionMatches('3.13.5', '>=3.13.18,<3.14')).toBe(false)
  expect(versionMatches('24.22.2', '24.22.3')).toBe(false)
  expect(versionMatches('0.2.4', '^0.2.3')).toBe(true)
  expect(versionMatches('0.3.0', '^0.2.3')).toBe(false)
  for (const value of [
    '${{ matrix.node }}',
    'latest',
    '[22,24]',
    '24.x.2',
    '^0.0.0',
    '<=24',
    '==3.13',
  ])
    expect(versionMatches('24.22.2', value)).toBeNull()
})

test('project matrix highlights known disagreement without turning variables or stopped processes into conflicts', () => {
  const { report, snapshot } = fixture()
  report.projects[0].facts = [
    { runtime: 'node', version: '>=24 <25', context: 'local', source: 'package.json' },
    { runtime: 'node', version: '24.22.3', context: 'deploy', source: 'Dockerfile' },
    { runtime: 'node', version: '${{ matrix.node }}', context: 'ci', source: 'ci.yml' },
  ]
  const rows = projectVersions(report.projects[0], buildCatalog(report, snapshot))
  expect(rows[0]).toMatchObject({ conflict: true, unknown: true })
  expect(rows[0].facts.find((f) => f.context === 'local').results).toEqual([true])
  expect(rows[0].facts.find((f) => f.context === 'ci').results).toEqual([null])
  snapshot.projects[0].services[0].pids = []
  expect(projectVersions(report.projects[0], buildCatalog(report, snapshot))[0].conflict).toBe(
    false,
  )
})

test('Go module minimum accepts newer compilers and the suggested toolchain does not create a conflict', () => {
  const { report, snapshot } = fixture()
  report.local[0] = pkg('active', { name: 'Go', runtime: 'go', version: '1.27.4' })
  report.projects[0].facts = parseFacts('go.mod', 'go 1.26.11\ntoolchain go1.27.4\n')
  const row = () => projectVersions(report.projects[0], buildCatalog(report, snapshot))[0]
  for (const version of ['1.27.4', '1.28.0', '1.26.11']) {
    report.local[0].version = version
    expect(row()).toMatchObject({ conflict: false, unknown: false })
    expect(row().facts.find((f) => f.kind === 'toolchain').results).toEqual([])
  }
  report.local[0].version = '1.26.10'
  expect(row().conflict).toBe(true)
})
