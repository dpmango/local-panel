import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'

import type { Project, Snapshot, WorkerTasks } from '../src/types.ts'

test('native menu observes application appearance, not the status button', async () => {
  // Setting NSStatusBarButton.image/title emits effectiveAppearance KVO. Observing the button
  // and redrawing it from that callback loops forever (~95% CPU); observe the application instead.
  const source = await Bun.file(resolve(import.meta.dir, '..', 'native/menu.swift')).text()
  expect(source).toContain('NSApplication.shared.observe(')
  expect(source).not.toContain('button.observe(')
})

test.skipIf(process.platform !== 'darwin')(
  'native menu decodes the TS contract and expires stale observations',
  async () => {
    const now = '2026-11-13T09:00:00.000Z'
    const worker: WorkerTasks = {
      state: 'available',
      sampledAt: now,
      sampleAgeSeconds: 0,
      error: null,
      activeJobs: Array.from({ length: 8 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        kind: 'source.collect',
        attempt: 2,
        startedAt: '2026-11-13T08:58:00Z',
        durationSeconds: 120,
        lastProgressAt: now,
        progressAgeSeconds: 0,
        progressKind: 'rpc_complete',
        pause:
          index === 0
            ? { reason: 'comment_page', until: '2026-11-13T09:02:00Z', remainingSeconds: 120 }
            : null,
      })),
      longestJobId: '00000000-0000-4000-8000-000000000000',
      lastProgressAt: now,
      lastProgressAgeSeconds: 0,
      queue: {
        state: 'available',
        sampledAt: now,
        sampleAgeSeconds: 0,
        readyCount: 1,
        oldestReady: {
          id: '00000000-0000-4000-8000-000000000009',
          kind: 'source.collect',
          readySince: '2026-11-13T08:58:00Z',
          waitSeconds: 120,
        },
        plannedCount: 3,
        planned: [{ reason: 'model_capacity', count: 3, until: null }],
      },
    }
    const project: Project = {
      id: 'active',
      name: 'Рабочий проект',
      path: '/Users/example/projects/example',
      source: 'configured',
      temporary: false,
      stack: ['Bun'],
      status: 'running',
      cpuPercent: 230,
      memoryBytes: 1_500_000_000,
      issues: [
        {
          id: 'active:worker:http',
          projectId: 'active',
          serviceId: 'active:worker',
          level: 'error',
          message: 'Тестовая проблема',
          since: now,
        },
      ],
      services: [
        {
          id: 'active:worker',
          name: 'Worker',
          kind: 'worker',
          runtime: 'Python',
          status: 'running',
          pids: [123],
          endpoints: [],
          cpuPercent: 230,
          memoryBytes: 1_500_000_000,
          uptime: '02:00',
          url: null,
          probe: null,
          logs: [],
          workerTasks: worker,
        },
      ],
    }
    const base: Snapshot = {
      scannedAt: now,
      intervalMs: 5000,
      scanning: false,
      error: null,
      ports: [],
      projects: [project],
      host: { cpuCount: 8, memoryBytes: 16 * 1024 ** 3 },
    }
    const legacy = structuredClone(base)
    delete legacy.projects[0]!.services[0]!.workerTasks
    delete legacy.host
    const staleQueue = structuredClone(base)
    staleQueue.projects[0]!.services[0]!.workerTasks!.queue!.sampledAt = '2026-11-13T08:58:59Z'
    const fixtures: Record<string, Snapshot> = {
      fresh: {
        ...base,
        projectOrder: ['idle', 'active'],
        projects: [
          project,
          { ...project, id: 'hidden', hidden: true },
          { ...project, id: 'archive', archived: true },
          { ...project, id: 'idle', status: 'stopped', services: [], issues: [] },
        ],
      },
      stale: { ...base, scannedAt: '2026-11-13T08:59:44Z' },
      future: { ...base, scannedAt: '2026-11-13T09:01:00Z' },
      collectorError: { ...base, error: 'Сбор недоступен' },
      starting: { ...base, scannedAt: null },
      legacy,
      staleQueue,
      customScale: { ...base, menuScale: { cpuPercent: 400, memoryGiB: 2.5 } },
      partial: { ...base, projects: [{ ...project, status: 'partial' }] },
      external: {
        ...base,
        projects: [
          project,
          {
            ...project,
            id: 'linked',
            status: 'stopped',
            cpuPercent: 0,
            memoryBytes: 0,
            services: [],
            externalServers: [
              {
                id: 'remote',
                category: 'external',
                name: 'Example VPS',
                status: 'reachable',
                checkedAt: now,
                dashboardUrl: 'http://127.0.0.1:3300/d/example/example',
                hostMetrics: {
                  cpuCount: 4,
                  cpuPercent: 90,
                  usedMemoryBytes: 3000000000,
                  totalMemoryBytes: 4000000000,
                },
                units: [
                  {
                    id: 'example.service',
                    name: 'API',
                    status: 'active',
                    pid: 987,
                    memoryBytes: 9_000_000_000,
                    workingSetBytes: 100_000_000,
                    cpuPercent: 10,
                  },
                ],
              },
              {
                id: 'offline',
                category: 'external',
                name: 'Offline VPS',
                status: 'unavailable',
                checkedAt: now,
                dashboardUrl: 'https://example.com/',
                units: [
                  {
                    id: 'example.service',
                    name: 'API',
                    status: 'unknown',
                    pid: null,
                    memoryBytes: null,
                  },
                ],
              },
            ],
          },
        ],
      },
      unknown: { ...base, projects: [{ ...project, status: 'unknown' }] },
      coverage: {
        ...base,
        projects: [project, { ...project, id: 'unknown', status: 'unknown', cpuPercent: 999 }],
      },
      excess: {
        ...base,
        host: { cpuCount: 2, memoryBytes: 1024 ** 3 },
        projects: [{ ...project, cpuPercent: 300 }],
      },
      processTasks: {
        ...base,
        projects: [
          {
            ...project,
            services: [
              ['test', 'Тесты · Bun'],
              ['lint', 'Lint · ESLint'],
              ['typecheck', 'Проверка типов · TypeScript'],
              ['build', 'Сборка · Vite'],
            ].map(([kind, name], index) => ({
              ...project.services[0]!,
              id: `active:task-${kind}-fixture`,
              name: name!,
              kind: 'discovered',
              pids: [100 + index],
              workerTasks: undefined,
            })),
          },
        ],
      },
    }
    const webURLs = {
      web: 'http://127.0.0.1:3048/dashboard',
      webIPv6: 'https://[::1]:3048/',
      webRemote: 'http://example.com:3048/',
      webCredentials: 'http://user:password@127.0.0.1:3048/',
      webFile: 'file:///tmp/example',
      webWrongPort: 'http://127.0.0.1:9999/',
      webRelative: '/dashboard',
      webMissingURL: null,
    }
    for (const [key, url] of Object.entries(webURLs)) {
      fixtures[key] = {
        ...base,
        projects: [
          {
            ...project,
            services: [
              {
                ...project.services[0]!,
                kind: 'web',
                url,
                endpoints: [{ port: 3048, addresses: ['127.0.0.1'], scope: 'local' }],
              },
            ],
          },
        ],
      }
    }
    const work = await mkdtemp(join(tmpdir(), 'local-panel-menu-test-'))
    try {
      const root = resolve(import.meta.dir, '..'),
        binary = join(work, 'contract'),
        fixture = join(work, 'snapshot.json')
      await writeFile(fixture, JSON.stringify(fixtures))
      const compile = Bun.spawn(
        [
          '/usr/bin/xcrun',
          'swiftc',
          '-parse-as-library',
          join(root, 'native/menu-models.swift'),
          join(root, 'native/menu-status.swift'),
          join(root, 'native/menu-contract-tests.swift'),
          '-o',
          binary,
        ],
        { stdout: 'pipe', stderr: 'pipe' },
      )
      const diagnostics = new Response(compile.stderr).text()
      expect(await compile.exited, await diagnostics).toBe(0)
      const check = Bun.spawn([binary, fixture], { stdout: 'pipe', stderr: 'pipe' })
      const errors = new Response(check.stderr).text()
      expect(await check.exited, await errors).toBe(0)
      expect(await new Response(check.stdout).text()).toContain('Native API contract: passed')
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  },
  60_000,
)
