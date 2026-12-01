import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'

import { HealthTracker } from '../src/activity.ts'
import { PanelError } from '../src/errors.ts'
import { Store } from '../src/store.ts'
import type { ControlOutcome, ControlResult, ProjectConfig, Snapshot } from '../src/types.ts'

const folders: string[] = [],
  stores: Store[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function fixture(file = false) {
  const root = await mkdtemp(join(tmpdir(), 'panel-store-'))
  folders.push(root)
  const path = join(root, 'app')
  await mkdir(path)
  const project: ProjectConfig = {
    id: 'app',
    name: 'Application',
    path,
    stack: ['Bun'],
    services: [
      {
        id: 'web',
        name: 'Web',
        kind: 'web',
        runtime: 'Bun',
        port: 8481,
        logs: ['server.log'],
        expected: 'manual',
      },
    ],
  }
  const dbPath = file ? join(root, 'panel.sqlite') : ':memory:'
  const store = new Store(dbPath, [project], { projectsRoot: root })
  stores.push(store)
  return { root, project, store, dbPath }
}
function snapshot(project: ProjectConfig, at: number, cpu = 1, pid: number | null = 10): Snapshot {
  return {
    scannedAt: new Date(at).toISOString(),
    scanning: false,
    intervalMs: 5000,
    error: null,
    ports: [],
    projects: [
      {
        ...project,
        source: project.source ?? 'configured',
        temporary: false,
        status: pid ? 'running' : 'stopped',
        cpuPercent: cpu,
        memoryBytes: cpu * 1000,
        services: [
          {
            id: `${project.id}:web`,
            name: 'Web',
            kind: 'web',
            runtime: 'Bun',
            status: pid ? 'responding' : 'stopped',
            pids: pid ? [pid] : [],
            endpoints: pid ? [{ port: 8481, addresses: ['127.0.0.1'], scope: 'local' }] : [],
            cpuPercent: cpu,
            memoryBytes: cpu * 1000,
            uptime: null,
            url: null,
            probe: null,
            logs: [],
          },
        ],
      },
    ],
  }
}

test('seed runs once and registry edits survive reopening, including an empty registry', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const registry = await store.saveProject(
    { ...project, name: 'Renamed', favorite: true, group: 'Work' },
    store.getRegistry().revision,
  )
  expect(registry.projects[0]!.name).toBe('Renamed')
  store.close()
  const unreadableSeed = () => {
    throw new Error('Стартовый файл удалён или повреждён')
  }
  const reopened = new Store(dbPath, unreadableSeed, { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getConfigs()[0]!.favorite).toBe(true)
  reopened.deleteProject(project.id, reopened.getRegistry().revision)
  reopened.close()
  const empty = new Store(dbPath, unreadableSeed, { projectsRoot: root })
  stores.push(empty)
  expect(empty.getConfigs()).toEqual([])
})

test('create-only requests reject an existing ID without changing its settings or history', async () => {
  const { project, store } = await fixture()
  const before = store.getRegistry()
  await expect(
    store.saveProject({ ...project, name: 'Another project' }, before.revision, {
      createOnly: true,
    }),
  ).rejects.toMatchObject({ status: 409 })
  expect(store.getRegistry()).toEqual(before)
  expect(store.history(project.id).events).toEqual([])
})

test('rolled-back samples and last-seen timestamps can be retried immediately', async () => {
  const { project, store, dbPath } = await fixture(true)
  const db = new Database(dbPath)
  const now = Date.now() - 5000
  try {
    db.run(
      "CREATE TRIGGER reject_sample BEFORE UPDATE OF last_seen ON projects BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END",
    )
    expect(() => store.record(snapshot(project, now), now)).toThrow('fixture rollback')
    expect(store.getLastSeen(project.id)).toBeNull()
    db.run('DROP TRIGGER reject_sample')
    store.record(snapshot(project, now + 1000), now + 1000)
    expect(store.history(project.id).series[0]?.points).toHaveLength(1)
  } finally {
    db.close()
  }
})

test('mixed history buckets retain measured load regardless of gap order', async () => {
  const { project, store } = await fixture()
  const start = Math.floor(Date.now() / 60000) * 60000 - 240000
  for (const [index, known] of [false, true, true, false, false].entries()) {
    const at = start + index * 30000
    const value = snapshot(project, at, known ? 80 : 0)
    if (!known) value.projects[0]!.status = 'unknown'
    store.record(value, at)
  }
  const points = store.history(project.id).series[0]!.points
  expect(points.map((point) => [point.status, point.cpuPercent, point.memoryBytes])).toEqual([
    ['running', 80, 80000],
    ['running', 80, 80000],
    ['unknown', 0, 0],
  ])
  expect(points.map((point) => point.groups?.main.cpuPercent)).toEqual([80, 80, undefined])
})

test('concurrent edits cannot overwrite each other and labels stay unique', async () => {
  const { root, project, store } = await fixture()
  const revision = store.getRegistry().revision
  const edits = await Promise.allSettled([
    store.saveProject({ ...project, name: 'A' }, revision),
    store.saveProject({ ...project, name: 'B' }, revision),
  ])
  expect(edits.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(edits.filter((result) => result.status === 'rejected')).toHaveLength(1)
  const next = structuredClone(store.getConfigs()[0]!)
  next.services[0]!.launchd = 'local.fixture'
  await store.saveProject(next, store.getRegistry().revision)
  const path = join(root, 'second')
  await mkdir(path)
  await expect(
    store.saveProject({ ...next, id: 'second', path }, store.getRegistry().revision),
  ).rejects.toThrow('LaunchAgent')
})

test('renamed discovered components remain user text across saves and reopening', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const found = snapshot(project, Date.now())
  found.projects[0]!.services.push({
    ...found.projects[0]!.services[0]!,
    id: 'app:task-test-example',
    kind: 'discovered',
    name: 'Тесты · Bun',
    endpoints: [],
  })
  store.record(found)
  const config = store.getConfigs()[0]!
  expect(config.services[1]!.customName).toBeUndefined()
  config.services[1]!.name = 'Сборка · Bun'
  await store.saveProject(config, store.getRegistry().revision)
  config.services[1]!.customName = false
  await store.saveProject(config, store.getRegistry().revision)
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getConfigs()[0]!.services[1]).toMatchObject({
    name: 'Сборка · Bun',
    customName: true,
  })
})

test('archive survives rediscovery and reopening, and restoration preserves project settings', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const previous = store.getRegistry().revision
  await store.saveProject({ ...project, archived: true, favorite: true, group: 'Work' }, previous)
  await expect(store.saveProject({ ...project, archived: false }, previous)).rejects.toThrow(
    'Настройки уже изменились',
  )
  const found = snapshot({ ...project, source: 'discovered' }, Date.now())
  found.projects[0]!.services.push({
    ...found.projects[0]!.services[0]!,
    id: 'app:background-other',
    endpoints: [],
  })
  store.record(found)
  store.close()
  const reopened = new Store(dbPath, [project], { projectsRoot: root })
  stores.push(reopened)
  const archived = reopened.getConfigs()[0]!
  expect(archived).toMatchObject({ archived: true, favorite: true, group: 'Work' })
  expect(archived.services).toHaveLength(2)
  expect(
    reopened
      .history(project.id, 24, undefined, true)
      .events.some((event) => event.message.includes('перемещён в архив')),
  ).toBe(true)
  const restored = await reopened.saveProject(
    { ...archived, archived: false },
    reopened.getRegistry().revision,
  )
  expect(restored.projects[0]).toMatchObject({
    archived: false,
    favorite: true,
    group: 'Work',
    services: archived.services,
  })
  expect(reopened.history(project.id, 24, undefined, true).events[0]!.message).toContain(
    'возвращён из архива',
  )
  await expect(
    reopened.saveProject({ ...archived, archived: 'yes' }, restored.revision),
  ).rejects.toThrow('Архив')
})

test('project actions retain identity after deletion, survive pruning and filter before the event limit', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  await store.saveProject(
    { ...project, hidden: true, quiet: true, favorite: true, group: 'Tests' },
    store.getRegistry().revision,
  )
  const changed = store.history(project.id).events[0]!
  for (const detail of [
    'скрыт',
    'уведомления выключены',
    'добавлен в избранное',
    'Tests',
    project.name,
    project.path,
  ])
    expect(changed.message).toContain(detail)
  store.deleteProject(project.id, store.getRegistry().revision)
  const now = Date.now(),
    old = now - 2 * 24 * 60 * 60 * 1000
  store.addEvent(
    {
      projectId: project.id,
      kind: 'project_configured',
      level: 'info',
      message: 'Old project action',
    },
    old,
  )
  store.addEvent(
    { projectId: project.id, kind: 'status_changed', level: 'info', message: 'Old status' },
    old,
  )
  for (let i = 0; i < 205; i++)
    store.addEvent(
      { projectId: project.id, kind: 'status_changed', level: 'info', message: 'Recent status' },
      now,
    )
  store.record(
    {
      scannedAt: new Date(now).toISOString(),
      intervalMs: 5000,
      scanning: false,
      error: null,
      projects: [],
      ports: [],
    },
    now,
  )
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getConfigs()).toEqual([])
  expect(reopened.history(project.id, 720).events).toHaveLength(200)
  const actions = reopened.history(project.id, 720, undefined, true).events
  expect(actions).toHaveLength(3)
  expect(reopened.history(undefined, 720, undefined, true).events).toEqual(actions)
  expect(actions.find((event) => event.kind === 'project_removed')?.message).toContain(project.path)
  expect(actions.find((event) => event.kind === 'project_removed')?.message).toContain(project.name)
  expect(actions.some((event) => event.message === 'Old project action')).toBe(true)
  const raw = new Database(dbPath, { readonly: true })
  try {
    expect(raw.query('SELECT id FROM events WHERE message=?').get('Old status')).toBeNull()
  } finally {
    raw.close()
  }
})

test('excludes saved automatic work/tasks projects once, preserves history and ignores rediscovery', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const temporary = {
    ...project,
    id: 'temporary',
    path: join(root, 'work/tasks/run/copy'),
    source: 'discovered' as const,
  }
  const manual = {
    ...temporary,
    id: 'manual',
    path: join(root, 'work/tasks/manual'),
    source: 'configured' as const,
  }
  store.close()
  const raw = new Database(dbPath)
  try {
    for (const config of [temporary, manual])
      raw
        .query('INSERT INTO projects(id,config) VALUES(?,?)')
        .run(config.id, JSON.stringify(config))
    raw
      .query('INSERT INTO events(at,project_id,kind,level,message) VALUES(?,?,?,?,?)')
      .run(Date.now() - 1000, temporary.id, 'project_discovered', 'info', 'Original discovery')
    raw
      .query('INSERT INTO meta(key,value) VALUES(?,?)')
      .run('project_order', JSON.stringify([temporary.id, project.id, manual.id]))
  } finally {
    raw.close()
  }
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getConfigs().map((config) => config.id)).toEqual([project.id, manual.id])
  expect(reopened.getProjectOrder()).toEqual([project.id, manual.id])
  const revision = reopened.getRegistry().revision
  reopened.record(snapshot(temporary, Date.now()))
  expect(reopened.getRegistry().revision).toBe(revision)
  expect(reopened.getConfigs().some((config) => config.id === temporary.id)).toBe(false)
  const events = reopened.history(temporary.id).events
  expect(events.map((event) => event.kind)).toContain('project_discovered')
  expect(events.filter((event) => event.kind === 'project_excluded')).toHaveLength(1)
  expect(events.find((event) => event.kind === 'project_excluded')?.message).toContain(
    temporary.path,
  )
  reopened.close()
  const again = new Store(dbPath, [], { projectsRoot: root })
  stores.push(again)
  expect(again.getRegistry().revision).toBe(revision)
  expect(
    again.history(temporary.id).events.filter((event) => event.kind === 'project_excluded'),
  ).toHaveLength(1)
})

test('a guard rechecks a control that started during validation and prevents the commit', async () => {
  const { project, store } = await fixture()
  const before = store.getRegistry()
  let busy = false
  const pending = store.saveProject({ ...project, name: 'Changed' }, before.revision, {
    beforeCommit() {
      if (busy) throw new PanelError('Операция со службой уже выполняется', 409)
    },
  })
  busy = true
  await expect(pending).rejects.toThrow('Операция со службой')
  expect(store.getRegistry()).toEqual(before)
  expect(store.history(undefined).events).toEqual([])
})

test('records only real samples, buckets by minute, prunes 30 days and avoids descendant-PID noise', async () => {
  const { project, store } = await fixture()
  expect(store.history(project.id).series[0]!.points).toEqual([])
  const at = Math.floor(Date.now() / 60000) * 60000 - 120000 + 1000
  store.record(snapshot(project, at, 1), at)
  const second = snapshot(project, at + 10000, 9)
  second.projects[0]!.services[0]!.pids.push(11)
  store.record(second, at + 10000)
  store.record(snapshot(project, at + 40000, 3), at + 40000)
  const history = store.history(project.id)
  expect(history.series[0]!.points).toHaveLength(1)
  expect(history.series[0]!.points[0]!.cpuPercent).toBe(2)
  expect(history.events).toEqual([])
  store.record(snapshot(project, at + 45000, 3, 12), at + 45000)
  store.record(snapshot(project, at + 46000, 3, 12), at + 46000)
  expect(
    store.history(project.id).events.filter((e) => e.kind === 'process_replaced'),
  ).toHaveLength(1)
  const future = Date.now() + 31 * 24 * 60 * 60 * 1000
  store.record(snapshot(project, future), future)
  expect(store.history(project.id).series[0]!.points).toEqual([])
  expect(store.history(project.id).events).toEqual([])
})

test('retains 30 days of resource samples across reopening while events expire after a day', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const now = Date.now() - 1000,
    day = 24 * 60 * 60 * 1000
  for (const age of [31, 30, 29, 2, 0]) {
    const at = now - age * day
    store.record(snapshot(project, at, age + 1), at)
    if (age === 2)
      store.addEvent(
        { projectId: project.id, kind: 'status_changed', level: 'info', message: 'Old event' },
        at,
      )
  }
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  const raw = new Database(dbPath, { readonly: true })
  try {
    expect(raw.query('SELECT at FROM samples ORDER BY at').all()).toEqual(
      [30, 29, 2, 0].map((age) => ({ at: now - age * day })),
    )
  } finally {
    raw.close()
  }
  expect(reopened.history(project.id, 720).series[0]!.points).toHaveLength(3)
  expect(reopened.history(project.id, 168).series[0]!.points).toHaveLength(2)
  expect(reopened.history(project.id, 24).series[0]!.points).toHaveLength(1)
  expect(reopened.history(project.id, 720).events).toEqual([])
})

test('weekly and monthly charts bucket by hour, preserve maxima and latest status, and leave missing hours empty', async () => {
  const { project, store } = await fixture()
  const hour = 60 * 60 * 1000,
    at = Math.floor(Date.now() / hour) * hour - 5 * hour
  store.record(snapshot(project, at + 1000, 2), at + 1000)
  store.record(snapshot(project, at + 31 * 60 * 1000, 8, null), at + 31 * 60 * 1000)
  store.record(snapshot(project, at + 3 * hour, 4), at + 3 * hour)
  const monthly = store.history(project.id, 720)
  expect(monthly.bucketMs).toBe(hour)
  expect(monthly.series[0]!.points.map(({ groups, ...point }) => point)).toEqual([
    {
      at: new Date(at).toISOString(),
      cpuPercent: 5,
      memoryBytes: 5000,
      maxCpuPercent: 8,
      maxMemoryBytes: 8000,
      status: 'stopped',
    },
    {
      at: new Date(at + 3 * hour).toISOString(),
      cpuPercent: 4,
      memoryBytes: 4000,
      maxCpuPercent: 4,
      maxMemoryBytes: 4000,
      status: 'running',
    },
  ])
  const weekly = store.history(project.id, 168)
  expect(weekly.bucketMs).toBe(hour)
  expect(weekly.series[0]!.points).toEqual(monthly.series[0]!.points)
  expect(store.history(project.id, 24).bucketMs).toBe(60000)
  expect(store.history(project.id, 24).series[0]!.points).toHaveLength(3)
  expect(() => store.history(project.id, 721)).toThrow('30 дней')
})

test('project history separates managed services from tasks and other background processes, preserving independent peaks', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const at = Math.floor(Date.now() / 60000) * 60000 - 120000
  const sample = (offset: number, main: number, background: number) => {
    const value = snapshot(project, at + offset, main)
    const current = value.projects[0]!
    const web = current.services[0]!
    current.services.push(
      {
        ...web,
        id: 'app:managed',
        kind: 'discovered',
        expected: 'manual',
        control: { label: 'local.managed', available: true, reason: null },
        pids: [11],
        cpuPercent: 2,
        memoryBytes: 2000,
      },
      {
        ...web,
        id: 'app:task-test',
        kind: 'discovered',
        expected: 'manual',
        pids: [12],
        cpuPercent: background,
        memoryBytes: background * 1000,
      },
      {
        ...web,
        id: 'app:background-other',
        kind: 'discovered',
        expected: 'manual',
        pids: [13],
        cpuPercent: 3,
        memoryBytes: 3000,
      },
    )
    current.cpuPercent = main + background + 5
    current.memoryBytes = current.cpuPercent * 1000
    return value
  }
  store.record(sample(1000, 10, 40), at + 1000)
  store.record(sample(41000, 30, 0), at + 41000)
  const point = store.history(project.id, 1).series[0]!.points[0]!
  expect(point.groups).toEqual({
    main: { cpuPercent: 22, memoryBytes: 22000, maxCpuPercent: 32, maxMemoryBytes: 32000 },
    background: { cpuPercent: 23, memoryBytes: 23000, maxCpuPercent: 43, maxMemoryBytes: 43000 },
  })
  expect(point.cpuPercent).toBe(point.groups!.main.cpuPercent + point.groups!.background.cpuPercent)
  expect(point.memoryBytes).toBe(
    point.groups!.main.memoryBytes + point.groups!.background.memoryBytes,
  )
  expect(point.maxCpuPercent).toBe(55)
  expect(store.history(project.id, 168).series[0]!.points[0]!.groups).toEqual(point.groups)
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.history(project.id, 1).series[0]!.points[0]).toEqual(point)
})

test('legacy database keeps total history and records no invented split for legacy or partially migrated buckets', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  store.close()
  const at = Math.floor(Date.now() / 3600000) * 3600000 - 180000
  const db = new Database(dbPath)
  for (const column of ['main_cpu', 'main_memory', 'background_cpu', 'background_memory'])
    db.run(`ALTER TABLE samples DROP COLUMN ${column}`)
  const insert = db.query(
    'INSERT INTO samples(project_id,name,at,cpu,memory,status) VALUES(?,?,?,?,?,?)',
  )
  insert.run(project.id, project.name, at, 80, 80000, 'running')
  insert.run(project.id, project.name, at + 60000, 20, 20000, 'running')
  db.close()
  const migrated = new Store(dbPath, [], { projectsRoot: root })
  stores.push(migrated)
  migrated.record(snapshot(project, at + 100000, 10), at + 100000)
  migrated.record(snapshot(project, at + 140000, 5), at + 140000)
  const points = migrated.history(project.id, 6).series[0]!.points
  expect(points.map((point) => point.cpuPercent)).toEqual([80, 15, 5])
  expect(points[0]!.groups).toBeUndefined()
  expect(points[1]!.groups).toBeUndefined()
  expect(points[2]!.groups?.main.cpuPercent).toBe(5)
  expect(points[2]!.groups?.background.cpuPercent).toBe(0)
  expect(migrated.history(project.id, 168).series[0]!.points.every((point) => !point.groups)).toBe(
    true,
  )
  const future = Date.now() + 31 * 24 * 60 * 60 * 1000
  migrated.record(snapshot(project, future), future)
  expect(migrated.history(project.id, 720).series[0]!.points).toEqual([])
})

test('preserves discovered projects and user preferences after the listener stops', async () => {
  const { project, store } = await fixture()
  store.deleteProject(project.id, store.getRegistry().revision)
  const at = Date.now() - 1000
  const auto = { ...project, source: 'discovered' as const }
  store.record(snapshot(auto, at), at)
  const config = store.getConfigs()[0]!
  expect(config.services[0]!.port).toBe(8481)
  expect(config.services[0]!.control).toBe(false)
  const edited = await store.saveProject(
    { ...config, name: 'Saved auto', favorite: true, quiet: true },
    store.getRegistry().revision,
  )
  store.record(snapshot(auto, at + 100), at + 100)
  store.record({ ...snapshot(auto, at + 200), projects: [] }, at + 200)
  expect(store.getConfigs()[0]!.name).toBe('Saved auto')
  expect(store.getConfigs()[0]!.favorite).toBe(true)
  expect(store.getRegistry().revision).toBe(edited.revision)
  expect(store.getLastSeen(project.id)).not.toBeNull()
})

test('resource records capture between-sample spikes and independent CPU and RAM maxima', async () => {
  const { project, store } = await fixture()
  expect(store.history(project.id).series[0]!.peaks).toBeNull()
  const at = Date.now() - 120000
  store.record(snapshot(project, at, 1), at)
  const cpu = snapshot(project, at + 5000, 240)
  cpu.projects[0]!.memoryBytes = 500
  store.record(cpu, at + 5000)
  const ram = snapshot(project, at + 10000, 2)
  ram.projects[0]!.memoryBytes = 500000
  store.record(ram, at + 10000)
  store.record(ram, at + 15000)
  const unknown = snapshot(project, at + 20000, 900)
  unknown.projects[0]!.status = 'unknown'
  store.record(unknown, at + 20000)
  store.record({ ...unknown, error: 'Сбор не удался' }, at + 25000)
  expect(store.history(project.id).series[0]!.peaks).toEqual({
    since: new Date(at).toISOString(),
    cpuPercent: { value: 240, at: new Date(at + 5000).toISOString() },
    memoryBytes: { value: 500000, at: new Date(at + 10000).toISOString() },
  })
})

test('resource records survive pruning and reopening after raw history expires', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const now = Date.now(),
    old = now - 31 * 24 * 60 * 60 * 1000
  store.record(snapshot(project, old, 80), old)
  store.record(snapshot(project, now, 1), now)
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  const history = reopened.history(project.id)
  expect(history.series[0]!.points).toHaveLength(1)
  expect(history.series[0]!.peaks?.cpuPercent).toEqual({
    value: 80,
    at: new Date(old).toISOString(),
  })
  expect(history.series[0]!.peaks?.memoryBytes.value).toBe(80000)
})

test('existing samples seed resource records once and preserve minute maxima', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const at = Math.floor(Date.now() / 60000) * 60000 - 120000 + 1000
  store.record(snapshot(project, at, 1), at)
  store.record(snapshot(project, at + 40000, 9), at + 40000)
  store.close()
  const legacy = new Database(dbPath)
  legacy.run('DROP TABLE resource_peaks')
  legacy.query('DELETE FROM meta WHERE key=?').run('resource_peaks_seeded')
  legacy.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  const series = reopened.history(project.id).series[0]!
  expect(series.peaks?.cpuPercent).toEqual({ value: 9, at: new Date(at + 40000).toISOString() })
  expect(series.points[0]).toMatchObject({
    cpuPercent: 5,
    maxCpuPercent: 9,
    memoryBytes: 5000,
    maxMemoryBytes: 9000,
  })
  reopened.close()
  const again = new Store(dbPath, [], { projectsRoot: root })
  stores.push(again)
  expect(again.history(project.id).series[0]!.peaks).toEqual(series.peaks)
})

test('worker history uses its own samples, preserves peaks and survives reopening', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const at = Math.floor(Date.now() / 60000) * 60000 - 240000 + 1000
  const sample = (time: number, cpu: number) => {
    const data = snapshot(project, time, 80)
    data.projects[0]!.services.push({
      ...data.projects[0]!.services[0]!,
      id: 'app:worker',
      name: 'Worker',
      pids: [20],
      cpuPercent: cpu,
      memoryBytes: cpu * 1000,
      workerTasks: {
        state: 'missing',
        sampledAt: null,
        sampleAgeSeconds: null,
        error: null,
        activeJobs: [],
        longestJobId: null,
        lastProgressAt: null,
        lastProgressAgeSeconds: null,
        queue: null,
      },
    })
    return data
  }
  expect(store.history(project.id, 1, 'app:worker').series[0]!.points).toEqual([])
  store.record(sample(at, 2), at)
  store.record(sample(at + 10000, 99), at + 10000)
  store.record(sample(at + 30000, 10), at + 30000)
  const unknown = sample(at + 60000, 0)
  unknown.projects[0]!.services[1]!.status = 'unknown'
  store.record(unknown, at + 60000)
  store.record({ ...sample(at + 90000, 99), error: 'collector failed' }, at + 90000)
  store.record(sample(at + 90000, 6), at + 90000)
  const secondUnknown = sample(at + 120000, 0)
  secondUnknown.projects[0]!.services[1]!.status = 'unknown'
  store.record(secondUnknown, at + 120000)
  store.record(sample(at + 180000, 4), at + 180000)
  const series = store.history(project.id, 1, 'app:worker').series[0]!
  expect(series).toMatchObject({ projectId: 'app', serviceId: 'app:worker', peaks: null })
  expect(series.points).toHaveLength(4)
  expect(series.points[0]).toMatchObject({
    cpuPercent: 6,
    maxCpuPercent: 10,
    memoryBytes: 6000,
    maxMemoryBytes: 10000,
  })
  expect(series.points[1]!.cpuPercent).toBe(6)
  expect(series.points[2]!.status).toBe('unknown')
  expect(series.points[3]!.cpuPercent).toBe(4)
  expect(store.history(project.id).series[0]!.points[0]!.cpuPercent).toBe(80)
  expect(store.history('another-project', 1, 'app:worker').series[0]!.points).toEqual([])
  expect(() => store.history(undefined, 1, 'app:worker')).toThrow('укажите проект')
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.history(project.id, 1, 'app:worker').series[0]).toEqual(series)
})

test('worker samples expire with the existing 30-day resource retention', async () => {
  const { project, store } = await fixture()
  const now = Date.now()
  const old = snapshot(project, now - 31 * 86400000)
  old.projects[0]!.services[0]!.workerTasks = {
    state: 'missing',
    sampledAt: null,
    sampleAgeSeconds: null,
    error: null,
    activeJobs: [],
    longestJobId: null,
    lastProgressAt: null,
    lastProgressAgeSeconds: null,
    queue: null,
  }
  store.record(old, now - 31 * 86400000)
  store.record(snapshot(project, now), now)
  expect(store.history(project.id, 720, 'app:web').series[0]!.points).toEqual([])
})

test('stores explicit expectations, deduplicates completed operations and resume events', async () => {
  const { project, store } = await fixture()
  store.setExpected(project.id, 'app:web', 'stopped')
  expect(store.getConfigs()[0]!.services[0]!.expected).toBe('stopped')
  const result: ControlResult = {
    operationId: crypto.randomUUID(),
    action: 'stop',
    status: 'done',
    message: 'Stopped',
    projectId: project.id,
    serviceId: 'app:web',
    expected: 'stopped',
  }
  store.putOperation(result)
  store.putOperation({ ...result, message: 'Changed' })
  expect(store.getOperation(result.operationId)).toEqual(result)
  const at = Date.now() - 1000
  store.record(snapshot(project, at), at)
  const resumed = {
    ...snapshot(project, at + 100, 0, null),
    resumedAt: new Date(at + 100).toISOString(),
  }
  store.record(resumed, at + 100)
  store.record(resumed, at + 200)
  const events = store.history(undefined).events
  expect(events.filter((e) => e.kind === 'monitor_resumed')).toHaveLength(1)
  expect(events.filter((e) => e.kind === 'status_changed')).toHaveLength(0)
})

test('a pending claim survives reopening and can become an immutable failed outcome', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const identity = {
    operationId: crypto.randomUUID(),
    action: 'restart' as const,
    projectId: project.id,
    serviceId: 'app:web',
  }
  const pending: ControlOutcome = {
    ...identity,
    status: 'pending',
    message: 'Выполняется',
    statusCode: 409,
  }
  store.putOperation(pending)
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getOperation(identity.operationId)).toEqual(pending)
  const failed: ControlOutcome = {
    ...identity,
    status: 'failed',
    message: 'Проверка результата не прошла',
    statusCode: 502,
  }
  reopened.putOperation(failed)
  reopened.putOperation({ ...identity, status: 'done', message: 'Changed', expected: 'running' })
  reopened.putOperation(pending)
  expect(reopened.getOperation(identity.operationId)).toEqual(failed)
  reopened.close()
  const final = new Store(dbPath, [], { projectsRoot: root })
  stores.push(final)
  expect(final.getOperation(identity.operationId)).toEqual(failed)
})

test('issue history records opening and recovery once rather than on every poll', async () => {
  const { project, store } = await fixture()
  const at = Date.now() - 1000
  store.record(snapshot(project, at), at)
  const problem = snapshot(project, at + 100)
  problem.projects[0]!.services[0]!.issues = [
    {
      id: 'app:web:heartbeat',
      projectId: 'app',
      serviceId: 'app:web',
      level: 'warning',
      message: 'Heartbeat устарел',
      since: new Date(at + 100).toISOString(),
    },
  ]
  store.record(problem, at + 100)
  store.record(problem, at + 200)
  store.record(snapshot(project, at + 300), at + 300)
  store.record(snapshot(project, at + 400), at + 400)
  const events = store.history(project.id).events
  expect(events.filter((e) => e.kind === 'issue_opened')).toHaveLength(1)
  expect(events.filter((e) => e.kind === 'issue_resolved')).toHaveLength(1)
})

test('an HTTP outage keeps its original issue across panel restart and startup grace', async () => {
  const { root, project, store, dbPath } = await fixture(true)
  const tracker = new HealthTracker(),
    at = Date.now() - 60000
  const healthy = snapshot(project, at)
  await tracker.enrich(healthy, [project], at)
  store.record(healthy, at)
  const unavailable = (time: number) => {
    const value = snapshot(project, time)
    Object.assign(value.projects[0]!.services[0]!, {
      status: 'unavailable',
      probe: { code: null, latencyMs: null, error: 'HTTP timeout' },
    })
    return value
  }
  for (const offset of [5000, 10000, 15000, 20000]) {
    const value = unavailable(at + offset)
    await tracker.enrich(value, [project], at + offset)
    store.record(value, at + offset)
  }
  const original = store.getOpenIssues()[0]!
  expect(original.id).toBe('app:web:http')
  store.close()
  const reopened = new Store(dbPath, [], { projectsRoot: root })
  stores.push(reopened)
  const resumed = unavailable(at + 25000)
  await new HealthTracker(reopened.getOpenIssues()).enrich(resumed, [project], at + 25000)
  reopened.record(resumed, at + 25000)
  expect(resumed.issues).toEqual([original])
  expect(reopened.getOpenIssues()[0]!.since).toBe(original.since)
  expect(
    reopened.history(project.id).events.filter((e) => e.kind === 'issue_resolved'),
  ).toHaveLength(0)
})
