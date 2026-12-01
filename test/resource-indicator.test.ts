import { expect, test } from 'bun:test'

import { resourceMetrics } from '../web/lib/format.ts'

const snapshot = {
  scannedAt: new Date().toISOString(),
  intervalMs: 5000,
  error: null,
  host: { cpuCount: 8, memoryBytes: 16 * 1024 ** 3 },
}
const service = { status: 'running', pids: [100], cpuPercent: 400, memoryBytes: 4 * 1024 ** 3 }

function render(value = service, data: any = snapshot) {
  const metrics = resourceMetrics(value, data)
  return {
    title: metrics.title,
    cpuOffset: metrics.cpuOffset,
    ramOffset: metrics.ramOffset,
    cpuColor: metrics.cpuColor,
    ramColor: metrics.ramColor,
    readings: [`${metrics.cpuText} CPU`, `${metrics.ramText} RAM`],
  }
}

test('rings fill at one core and one GiB and keep actual readings before smaller labels', () => {
  const result = render()
  expect(result).toMatchObject({
    cpuOffset: '0',
    ramOffset: '0',
    readings: ['400% CPU', '4 ГБ RAM'],
  })
  expect(result.title).toContain('50% всех CPU Mac')
  expect(result.title).toContain('25% памяти Mac')
  expect(render({ ...service, cpuPercent: 50, memoryBytes: 512 * 1024 ** 2 })).toMatchObject({
    cpuOffset: '50',
    ramOffset: '50',
    readings: ['50% CPU', '512 МБ RAM'],
  })
  expect(render({ ...service, pids: undefined, services: [{ pids: [100] }] } as any)).toEqual(
    result,
  )
})

test('missing, failed, stale and stopped observations never look like current zero load', () => {
  expect(
    resourceMetrics(service, snapshot, Date.parse(snapshot.scannedAt) + 20_000).available,
  ).toBe(false)
  for (const data of [
    null,
    { ...snapshot, error: 'Ошибка сбора' },
    { ...snapshot, scannedAt: '2020-01-01T00:00:00Z' },
  ]) {
    expect(render(service, data)).toMatchObject({
      cpuOffset: '100',
      ramOffset: '100',
      readings: ['— CPU', '— RAM'],
    })
  }
  for (const value of [
    { ...service, pids: [] },
    { ...service, status: 'unknown' },
  ])
    expect(render(value)).toMatchObject({ readings: ['— CPU', '— RAM'] })
  expect(render(service, { ...snapshot, host: undefined })).toMatchObject({
    cpuOffset: '0',
    ramOffset: '0',
    cpuColor: 'var(--muted)',
    ramColor: 'var(--muted)',
    readings: ['400% CPU', '4 ГБ RAM'],
  })
})

test('ring geometry caps at capacity while numeric values keep over-capacity measurements', () => {
  expect(render({ ...service, cpuPercent: 900, memoryBytes: 32 * 1024 ** 3 })).toMatchObject({
    cpuOffset: '0',
    ramOffset: '0',
    cpuColor: 'hsl(0 60% 60%)',
    ramColor: 'hsl(0 60% 60%)',
    readings: ['900% CPU', '32 ГБ RAM'],
  })
})

test('CPU transitions smoothly from green through yellow to red while RAM changes independently', () => {
  const colors = [100, 150, 300, 450, 600, 800].map((cpuPercent) =>
    render({ ...service, cpuPercent, memoryBytes: 1024 ** 3 }),
  )
  expect(colors.map((result) => result.cpuColor)).toEqual([
    'hsl(120 60% 60%)',
    'hsl(105 60% 60%)',
    'hsl(60 60% 60%)',
    'hsl(30 60% 60%)',
    'hsl(0 60% 60%)',
    'hsl(0 60% 60%)',
  ])
  expect(colors.every((result) => result.ramColor === 'hsl(120 60% 60%)')).toBe(true)
  expect(
    [1, 6, 12].map((gib) => render({ ...service, memoryBytes: gib * 1024 ** 3 }).ramColor),
  ).toEqual(['hsl(120 60% 60%)', 'hsl(60 60% 60%)', 'hsl(0 60% 60%)'])
})

test('color thresholds adapt to smaller and larger Mac capacities without changing ring scale', () => {
  const value = { ...service, cpuPercent: 150, memoryBytes: 3 * 1024 ** 3 }
  const smaller = { ...snapshot, host: { cpuCount: 4, memoryBytes: 8 * 1024 ** 3 } }
  expect(render(value, smaller)).toMatchObject({
    cpuOffset: '0',
    ramOffset: '0',
    cpuColor: 'hsl(60 60% 60%)',
    ramColor: 'hsl(60 60% 60%)',
  })
  expect(render({ ...value, cpuPercent: 300, memoryBytes: 6 * 1024 ** 3 }, smaller)).toMatchObject({
    cpuColor: 'hsl(0 60% 60%)',
    ramColor: 'hsl(0 60% 60%)',
  })
  const larger = { ...snapshot, host: { cpuCount: 16, memoryBytes: 32 * 1024 ** 3 } }
  expect(render({ ...value, cpuPercent: 600, memoryBytes: 12 * 1024 ** 3 }, larger)).toMatchObject({
    cpuOffset: '0',
    ramOffset: '0',
    cpuColor: 'hsl(60 60% 60%)',
    ramColor: 'hsl(60 60% 60%)',
  })
})
