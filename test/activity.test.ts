import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { HealthTracker, readActivity } from '../src/activity.ts'
import type { Probe, ProjectConfig, Snapshot } from '../src/types.ts'

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((p) => rm(p, { recursive: true, force: true })))
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'panel-activity-'))
  folders.push(root)
  return root
}

test('heartbeat and successful job use real event timestamps, not file time', async () => {
  const root = await fixture()
  const at = '2026-11-11T10:00:00Z'
  await writeFile(join(root, 'worker.health.json'), JSON.stringify({ updated_at: at }))
  await writeFile(
    join(root, 'jobs.jsonl'),
    JSON.stringify({ occurred_at: at, code: 'JOB_DONE', title: 'done' }) + '\n',
  )
  const activity = await readActivity(
    root,
    { heartbeat: 'worker.health.json', successLog: 'jobs.jsonl', successContains: 'JOB_DONE' },
    Date.parse(at) + 1000,
  )
  expect(activity.state).toBe('ok')
  expect(
    (await readActivity(root, { heartbeat: 'worker*.health.json' }, Date.parse(at) + 1000)).state,
  ).toBe('ok')
  expect(activity.lastSuccessAt).toBe('2026-11-11T10:00:00.000Z')
  expect((await readActivity(root, undefined)).state).toBe('not-configured')
})

test('intentional stop is quiet and a resume gap does not create an immediate false outage', async () => {
  const root = await fixture()
  const config: ProjectConfig[] = [
    {
      id: 'p',
      name: 'P',
      path: root,
      stack: [],
      services: [
        { id: 'worker', name: 'worker', kind: 'worker', runtime: 'Bun', expected: 'stopped' },
      ],
    },
  ]
  const state = (): Snapshot => ({
    scannedAt: new Date().toISOString(),
    intervalMs: 5000,
    scanning: false,
    error: null,
    ports: [],
    projects: [
      {
        id: 'p',
        name: 'P',
        path: root,
        stack: [],
        source: 'configured',
        temporary: false,
        status: 'stopped',
        cpuPercent: 0,
        memoryBytes: 0,
        services: [
          {
            id: 'p:worker',
            name: 'worker',
            kind: 'worker',
            runtime: 'Bun',
            status: 'stopped',
            pids: [],
            endpoints: [],
            cpuPercent: 0,
            memoryBytes: 0,
            uptime: null,
            url: null,
            probe: null,
            logs: [],
          },
        ],
      },
    ],
  })
  const tracker = new HealthTracker()
  for (const at of [100000, 105000, 110000, 120000]) {
    const snapshot = state()
    await tracker.enrich(snapshot, config, at)
    expect(snapshot.issues).toEqual([])
  }
  config[0]!.services[0]!.expected = 'running'
  for (const at of [125000, 130000, 135000]) {
    const snapshot = state()
    await tracker.enrich(snapshot, config, at)
    if (at === 135000) expect(snapshot.issues).toHaveLength(1)
  }
  config[0]!.quiet = true
  const quiet = state()
  await tracker.enrich(quiet, config, 140000)
  expect(quiet.issues).toHaveLength(1)
  config[0]!.archived = true
  const archived = state()
  await tracker.enrich(archived, config, 145000)
  expect(archived.projects[0]!.archived).toBe(true)
  expect(archived.projects[0]!.issues).toHaveLength(1)
  expect(archived.issues).toEqual([])
  config[0]!.archived = false
  const restored = state()
  await tracker.enrich(restored, config, 150000)
  expect(restored.issues).toHaveLength(1)
  const fresh = new HealthTracker()
  await fresh.enrich(state(), config, 100000)
  const resumed = state()
  await fresh.enrich(resumed, config, 200000)
  expect(resumed.resumedAt).not.toBeNull()
  expect(resumed.issues).toEqual([])
})

test('one-second monitoring preserves failure confirmation and changing interval is not a resume gap', async () => {
  const root = await fixture()
  const config: ProjectConfig[] = [
    {
      id: 'p',
      name: 'P',
      path: root,
      stack: [],
      services: [
        { id: 'worker', name: 'Worker', kind: 'worker', runtime: 'Bun', expected: 'running' },
      ],
    },
  ]
  const snapshot = (running = false): Snapshot => ({
    scannedAt: new Date().toISOString(),
    intervalMs: 1000,
    scanning: false,
    error: null,
    ports: [],
    projects: [
      {
        id: 'p',
        name: 'P',
        path: root,
        stack: [],
        source: 'configured',
        temporary: false,
        status: running ? 'running' : 'stopped',
        cpuPercent: 0,
        memoryBytes: 0,
        services: [
          {
            id: 'p:worker',
            name: 'Worker',
            kind: 'worker',
            runtime: 'Bun',
            status: running ? 'running' : 'stopped',
            pids: running ? [100] : [],
            endpoints: [],
            cpuPercent: 0,
            memoryBytes: 0,
            uptime: null,
            url: null,
            probe: null,
            logs: [],
          },
        ],
      },
    ],
  })
  const tracker = new HealthTracker()
  for (let at = 100000; at <= 115000; at += 1000) await tracker.enrich(snapshot(true), config, at)
  for (let at = 116000; at < 126000; at += 1000) {
    const state = snapshot()
    await tracker.enrich(state, config, at)
    expect(state.issues).toHaveLength(0)
  }
  const failed = snapshot()
  await tracker.enrich(failed, config, 126000)
  expect(failed.issues).toHaveLength(1)
  const reconfigured = new HealthTracker()
  const slow = snapshot(true)
  slow.intervalMs = 30000
  await reconfigured.enrich(slow, config, 100000)
  const fast = snapshot(true)
  await reconfigured.enrich(fast, config, 130000)
  expect(fast.resumedAt).toBeNull()
})

test('an HTTP incident counts distinct probes and awaits a new response after restart', async () => {
  const root = await fixture()
  const config: ProjectConfig[] = [
    {
      id: 'p',
      name: 'P',
      path: root,
      stack: [],
      services: [
        {
          id: 'web',
          name: 'Web',
          kind: 'web',
          runtime: 'Bun',
          probe: 'http://127.0.0.1:8481/health',
        },
      ],
    },
  ]
  const tracker = new HealthTracker()
  const observe = async (probe: Probe | null, at: number) => {
    const snapshot: Snapshot = {
      scannedAt: new Date(at).toISOString(),
      intervalMs: 10000,
      scanning: false,
      error: null,
      ports: [],
      projects: [
        {
          id: 'p',
          name: 'P',
          path: root,
          stack: [],
          source: 'configured',
          temporary: false,
          status: 'running',
          cpuPercent: 0,
          memoryBytes: 0,
          services: [
            {
              id: 'p:web',
              name: 'Web',
              kind: 'web',
              runtime: 'Bun',
              status: probe?.error ? 'unavailable' : probe ? 'responding' : 'listening',
              pids: [100],
              endpoints: [],
              cpuPercent: 0,
              memoryBytes: 0,
              uptime: null,
              url: null,
              probe,
              logs: [],
            },
          ],
        },
      ],
    }
    await tracker.enrich(snapshot, config, at)
    return snapshot.issues ?? []
  }
  const failed: Probe = { code: 503, latencyMs: 1, error: 'HTTP 503' }
  for (const at of [100000, 110000, 120000]) expect(await observe(failed, at)).toEqual([])
  expect(await observe({ ...failed }, 130000)).toEqual([])
  const issues = await observe({ ...failed }, 140000)
  expect(issues).toHaveLength(1)
  expect(await observe(null, 150000)).toEqual(issues)
  expect(await observe({ code: 200, latencyMs: 1, error: null }, 160000)).toEqual([])
})
