import { expect, test } from 'bun:test'

import { summarizeResources, summarizeSecurity } from '../web/lib/dashboard.ts'
import { isFreshSnapshot } from '../web/lib/format.ts'
import { buildCatalog } from '../web/lib/software.ts'

const at = new Date().toISOString()
const project = (id, cpuPercent, memoryBytes, extra = {}) => ({
  id,
  name: id,
  status: 'running',
  cpuPercent,
  memoryBytes,
  services: [{ id: `${id}:web`, pids: [id === 'cpu' ? 10 : 20] }],
  ...extra,
})
const snapshot = () => ({
  scannedAt: at,
  intervalMs: 5000,
  error: null,
  ports: [],
  projects: [
    project('cpu', 240, 100),
    project('ram', 60, 900),
    project('hidden', 999, 999, { hidden: true }),
    project('archived', 999, 999, { archived: true }),
    project('unknown', 500, 500, { status: 'unknown' }),
  ],
  issues: [
    { id: 'cpu:issue', projectId: 'cpu' },
    { id: 'hidden:issue', projectId: 'hidden' },
  ],
})

test('CPU and RAM rank independently, preserve multicore totals and exclude hidden, archived or unknown metrics', () => {
  const data = summarizeResources(snapshot())
  expect(data.cpu.map((project) => project.id)).toEqual(['cpu', 'ram', 'unknown'])
  expect(data.memory.map((project) => project.id)).toEqual(['ram', 'cpu', 'unknown'])
  expect(data).toMatchObject({
    fresh: true,
    cpuPercent: 300,
    memoryBytes: 1000,
    running: 2,
    processes: 2,
  })
  expect(data.issues.map((issue) => issue.id)).toEqual(['cpu:issue'])
})

test('missing or failed observations cannot be presented as current zero consumption', () => {
  expect(summarizeResources(null)).toMatchObject({
    fresh: false,
    cpuPercent: null,
    memoryBytes: null,
  })
  expect(summarizeResources({ ...snapshot(), error: 'collector failed' }).fresh).toBe(false)
  expect(summarizeResources({ ...snapshot(), scannedAt: '2020-01-01T00:00:00Z' }).fresh).toBe(false)
  expect(
    summarizeResources({
      ...snapshot(),
      projects: [project('unknown', 500, 500, { status: 'unknown' })],
    }),
  ).toMatchObject({ cpuPercent: null, memoryBytes: null, running: 0, processes: 0 })
})

test('CVE summary separates verified running versions, other installations and lock entries', () => {
  const risk = {
    security: 'risk',
    securityAt: at,
    securityError: null,
    advisories: [{ id: 'CVE-fixture', aliases: [], severity: 'high' }],
    update: 'available',
  }
  const pkg = (id, check = risk) => ({ id, name: id, version: '1.0.0', ecosystem: 'npm', check })
  const data = snapshot()
  const report = {
    local: [pkg('active'), pkg('old'), pkg('unsupported', { security: 'unsupported' })],
    projects: [
      {
        projectId: 'cpu',
        name: 'cpu',
        running: [{ itemId: 'active', serviceId: 'cpu:web', pid: 10 }],
        packages: [pkg('lock')],
      },
    ],
  }
  const summarize = (snapshot = data) =>
    summarizeSecurity(buildCatalog(report, snapshot, Date.now(), isFreshSnapshot(snapshot)))!
  const summary = summarize()
  expect(summary.activeRisk.map((item) => item.id)).toEqual(['active'])
  expect(summary.otherRisk.map((item) => item.id)).toEqual(['old'])
  expect(summary.lockRisk.map((item) => item.id)).toEqual(['lock'])
  expect(summary).toMatchObject({ checked: 3, incomplete: 1, total: 4, updates: 2 })
  expect(summarize({ ...data, error: 'collector failed' }).activeRisk).toEqual([])
  expect(summarize(null).activeRisk).toEqual([])
  risk.securityAt = '2020-01-01T00:00:00Z'
  expect(summarize()).toMatchObject({ checked: 0, incomplete: 4 })
  expect(summarize().activeRisk).toHaveLength(1)
})
