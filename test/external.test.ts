import { expect, test } from 'bun:test'

import { parsePrometheusMetrics, prometheusCommand } from '../src/external-metrics.ts'
import { parseExternalUnits } from '../src/external.ts'
import { Store } from '../src/store.ts'

const server = {
  id: 'example-vps',
  projectId: 'app',
  name: 'Example VPS',
  host: 'vps.example.com',
  user: 'monitor',
  units: [
    { id: 'app.service', name: 'API' },
    { id: 'gone.service', name: 'Gone' },
    { id: 'absent.service', name: 'Absent' },
  ],
}

test('external services can only use safe SSH targets and named units on a registered project', () => {
  const store = new Store(':memory:', [
    { id: 'app', name: 'App', path: '/app', stack: [], services: [] },
  ])
  try {
    expect(() => store.saveExternalServer({ ...server, projectId: 'unknown' })).toThrow()
    expect(() => store.saveExternalServer({ ...server, host: '-oProxyCommand=sh' })).toThrow()
    expect(() => store.saveExternalServer({ ...server, user: 'user@other' })).toThrow()
    expect(() =>
      store.saveExternalServer({ ...server, units: [{ id: 'a.service; id' }] }),
    ).toThrow()
    expect(() =>
      store.saveExternalServer({ ...server, dashboardUrl: 'https://example.com/' }),
    ).toThrow()
    const dashboardUrl = 'http://127.0.0.1:3300/d/example/example'
    store.saveExternalServer(server)
    store.saveExternalServer({ ...server, name: 'New name', dashboardUrl })
    expect(store.getExternalServers()).toMatchObject([
      { ...server, name: 'New name', port: 22, dashboardUrl },
    ])
    expect(store.getRegistry().projects[0]).not.toHaveProperty('externalServers')
    store.deleteProject('app', store.getRegistry().revision)
    expect(store.getExternalServers()).toEqual([])
  } finally {
    store.close()
  }
})

test('systemd results are matched to configured units and missing results do not look stopped', () => {
  const output = [
    'Id=gone.service\nLoadState=not-found\nActiveState=inactive\nMainPID=0\nMemoryCurrent=[not set]',
    'Id=app.service\nLoadState=loaded\nActiveState=active\nMainPID=42\nMemoryCurrent=1048576',
    'Id=unlisted.service\nLoadState=loaded\nActiveState=active\nMainPID=99\nMemoryCurrent=0',
  ].join('\n\n')
  expect(parseExternalUnits(output, server.units)).toEqual([
    { ...server.units[0], status: 'active', pid: 42, memoryBytes: 1048576 },
    { ...server.units[1], status: 'missing', pid: null, memoryBytes: null },
    { ...server.units[2], status: 'unknown', pid: null, memoryBytes: null },
  ])
  expect(parseExternalUnits('', server.units).every((unit) => unit.status === 'unknown')).toBe(true)
})

test('a stopped service does not display its last Prometheus reading', () => {
  const units = [
    { id: 'api.service', name: 'API', prometheusLabel: 'api' },
    { id: 'worker.service', name: 'Worker', prometheusLabel: 'worker' },
  ]
  const states = [
    'Id=api.service\nLoadState=loaded\nActiveState=active\nMainPID=42',
    'Id=worker.service\nLoadState=loaded\nActiveState=inactive\nMainPID=0',
  ].join('\n\n')
  const [api, worker] = parseExternalUnits(states, units, () => ({
    cpuPercent: 6,
    workingSetBytes: 1048576,
  }))
  expect(api).toMatchObject({ status: 'active', cpuPercent: 6, workingSetBytes: 1048576 })
  expect(worker).toMatchObject({ status: 'inactive', pid: null })
  expect(worker).not.toHaveProperty('cpuPercent')
  expect(worker).not.toHaveProperty('workingSetBytes')
})

test('Prometheus readings keep host and service measurements separate and ignore unavailable data', () => {
  const command = prometheusCommand({ instance: "a' b", port: 9090, servicePrefix: 'example' })
  expect(command).toContain('http://127.0.0.1:9090/api/v1/query')
  expect(command).toContain('%27')
  const result = [
    { metric: { measure: 'cpu_count' }, value: [1, '4'] },
    { metric: { measure: 'cpu' }, value: [1, '97.5'] },
    { metric: { measure: 'ram_used' }, value: [1, '1890000000'] },
    { metric: { measure: 'ram_total' }, value: [1, '4000000000'] },
    { metric: { measure: 'unit_ram', service: 'database' }, value: [1, '750000000'] },
    { metric: { measure: 'unit_cpu', service: 'database' }, value: [1, 'NaN'] },
  ]
  const sample = parsePrometheusMetrics(
    JSON.stringify({ status: 'success', data: { resultType: 'vector', result } }),
  )
  expect(sample.host).toEqual({
    cpuCount: 4,
    cpuPercent: 97.5,
    usedMemoryBytes: 1890000000,
    totalMemoryBytes: 4000000000,
  })
  expect(sample.unit('database')).toEqual({ workingSetBytes: 750000000, cpuPercent: undefined })
  expect(parsePrometheusMetrics('').host.cpuPercent).toBeNull()
})
