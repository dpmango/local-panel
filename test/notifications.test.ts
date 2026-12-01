import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { Notifications } from '../src/notifications.ts'
import type { SoftwareItem, SoftwareReport } from '../src/software-types.ts'
import { Store } from '../src/store.ts'
import type { Issue, ProjectConfig, Snapshot } from '../src/types.ts'

const stores: Store[] = [],
  folders: string[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
function fixture(
  dbPath = ':memory:',
  initial: { config?: ProjectConfig[]; software?: SoftwareReport } = {},
) {
  const store = new Store(dbPath, initial.config)
  stores.push(store)
  if (initial.software) store.saveSoftwareState(initial.software)
  const messages: { title: string; body: string }[] = []
  const notifications = new Notifications(
    store,
    async (message) => {
      messages.push(message)
    },
    true,
  )
  return { store, messages, notifications }
}
function snapshot(
  ids: string[] = [],
  flags: {
    hidden?: boolean
    archived?: boolean
    quiet?: boolean
    expected?: 'running' | 'manual' | 'stopped'
  } = {},
): Snapshot {
  const issues: Issue[] = ids.map((id) => ({
    id: `example:worker:${id}`,
    projectId: 'example',
    serviceId: 'example:worker',
    level: 'error',
    message: `Воркер: ${id}`,
    since: new Date().toISOString(),
  }))
  return {
    scannedAt: new Date().toISOString(),
    intervalMs: 5000,
    scanning: false,
    error: null,
    ports: [],
    issues,
    projects: [
      {
        id: 'example',
        name: 'Пример',
        path: '/Users/example/projects/example',
        stack: [],
        source: 'configured',
        temporary: false,
        status: 'stopped',
        cpuPercent: 0,
        memoryBytes: 0,
        ...flags,
        services: [
          {
            id: 'example:worker',
            name: 'Воркер',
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
            expected: flags.expected ?? 'running',
            issues,
          },
        ],
      },
    ],
  }
}

test('server notifications work without browser subscribers, suppress existing issues and alert again after recovery', async () => {
  const { notifications, messages } = fixture()
  notifications.setEnabled(true)
  await notifications.observe(snapshot(['existing']))
  expect(messages).toHaveLength(0)
  await notifications.observe(snapshot(['existing', 'stopped']))
  expect(messages).toEqual([{ title: 'Пример: требуется внимание', body: 'Воркер: stopped' }])
  await notifications.observe(snapshot(['existing', 'stopped']))
  expect(messages).toHaveLength(1)
  await notifications.observe(snapshot())
  await notifications.observe(snapshot(['stopped']))
  expect(messages).toHaveLength(2)
  await notifications.close()
})

test('disabled, quiet, hidden, archived and non-running expectations stay quiet; new problems are grouped', async () => {
  for (const flags of [
    { hidden: true },
    { archived: true },
    { quiet: true },
    { expected: 'manual' as const },
    { expected: 'stopped' as const },
  ]) {
    const { notifications, messages } = fixture()
    notifications.setEnabled(true)
    await notifications.observe(snapshot())
    await notifications.observe(snapshot(['stopped'], flags))
    expect(messages).toHaveLength(0)
    await notifications.close()
  }
  const { notifications, messages } = fixture()
  await notifications.observe(snapshot())
  await notifications.observe(snapshot(['old']))
  expect(messages).toHaveLength(0)
  notifications.setEnabled(true)
  await notifications.observe(snapshot(['old']))
  expect(messages).toHaveLength(0)
  await notifications.observe(snapshot(['old', 'one', 'two', 'three', 'four']))
  expect(messages).toEqual([
    {
      title: '4 новых проблем в Local Panel',
      body: 'Пример: Воркер: one\nПример: Воркер: two\nПример: Воркер: three',
    },
  ])
  await notifications.close()
})

test('failed, stale and resumed snapshots do not create notifications', async () => {
  const { notifications, messages } = fixture()
  notifications.setEnabled(true)
  await notifications.observe(snapshot())
  await notifications.observe({ ...snapshot(['stopped']), error: 'Сбор не выполнен' })
  await notifications.observe({
    ...snapshot(['stopped']),
    scannedAt: new Date(Date.now() - 20000).toISOString(),
  })
  expect(messages).toHaveLength(0)
  await notifications.observe({ ...snapshot(['existing']), resumedAt: new Date().toISOString() })
  expect(messages).toHaveLength(0)
  await notifications.observe(snapshot(['existing', 'new']))
  expect(messages).toHaveLength(1)
  await notifications.close()
})

test('notification preference and open-issue baseline survive database reopening without duplicate alerts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'panel-notifications-'))
  folders.push(root)
  const path = join(root, 'panel.sqlite'),
    first = fixture(path)
  first.notifications.setEnabled(true)
  const current = snapshot(['stopped'])
  first.store.record(current)
  await first.notifications.observe(current)
  await first.notifications.test()
  await first.notifications.close()
  first.store.close()
  const reopened = fixture(path)
  expect(reopened.notifications.report).toMatchObject({ enabled: true, error: null })
  expect(reopened.notifications.report.lastSubmittedAt).not.toBeNull()
  await reopened.notifications.observe(current)
  await reopened.notifications.observe(current)
  expect(reopened.messages).toHaveLength(0)
  await reopened.notifications.observe(snapshot())
  await reopened.notifications.observe(snapshot(['stopped']))
  expect(reopened.messages).toHaveLength(1)
  await reopened.notifications.close()
})

test('system deliveries serialize, a disabled setting cancels queued delivery, and command errors are reported', async () => {
  const { store } = fixture()
  let release!: () => void,
    started!: () => void,
    calls = 0
  const start = new Promise<void>((resolve) => {
      started = resolve
    }),
    gate = new Promise<void>((resolve) => {
      release = resolve
    })
  const notifications = new Notifications(
    store,
    async () => {
      calls++
      started()
      await gate
    },
    true,
  )
  notifications.setEnabled(true)
  const first = notifications.test(),
    second = notifications.test()
  await start
  expect(calls).toBe(1)
  notifications.setEnabled(false)
  release()
  await first
  await expect(second).rejects.toThrow('Отправка отменена')
  expect(calls).toBe(1)
  await expect(notifications.test()).rejects.toThrow('Сначала включите')
  await notifications.close()
  const failing = new Notifications(
    store,
    async () => {
      throw new Error('osascript failed')
    },
    true,
  )
  failing.setEnabled(true)
  await expect(failing.test()).rejects.toThrow('Не удалось передать уведомление macOS')
  expect(failing.report.enabled).toBe(true)
  expect(failing.report.error).toContain('Не удалось передать')
  expect(store.history(undefined).events.some((event) => event.kind === 'notification_error')).toBe(
    true,
  )
  await failing.close()
})

function software(
  local: SoftwareItem[] = [],
  projects: SoftwareReport['projects'] = [],
): SoftwareReport {
  return {
    scannedAt: new Date().toISOString(),
    checkedAt: new Date().toISOString(),
    checking: false,
    networkEnabled: true,
    error: null,
    local,
    projects,
  }
}
function vulnerable(id = 'CVE-2026-10001', version = '1.0.0'): SoftwareItem {
  const at = new Date().toISOString()
  return {
    id: `dep:${version}`,
    name: 'dep',
    version,
    ecosystem: 'npm',
    runtime: null,
    location: '/local',
    source: 'fixture',
    public: true,
    check: {
      at,
      updateAt: null,
      securityAt: at,
      latest: null,
      compatible: null,
      update: 'unknown',
      updateError: null,
      security: 'risk',
      securityError: null,
      advisories: [
        {
          id: 'GHSA-fixture',
          aliases: [id],
          summary: 'Fixture',
          severity: 'critical',
          fixed: [],
          url: '',
        },
      ],
    },
  }
}

test('new CVE matches notify once across aliases, installations and later errors or disappearance', async () => {
  const old = vulnerable(),
    added = vulnerable('CVE-2026-10002')
  const { notifications, messages } = fixture(':memory:', { software: software([old]) })
  notifications.setEnabled(true)
  await notifications.observeSoftware(software([old]))
  expect(messages).toHaveLength(0)
  const duplicate = structuredClone(added)
  duplicate.id = 'other-location'
  duplicate.check!.advisories.push({
    ...duplicate.check!.advisories[0]!,
    id: 'CVE-2026-10002',
    aliases: ['CVE-2026-10002'],
  })
  await notifications.observeSoftware(software([old, added, duplicate]))
  expect(messages).toEqual([
    { title: 'Local Panel: новое совпадение CVE', body: 'CVE-2026-10002 — dep 1.0.0' },
  ])
  added.check!.securityError = 'Source timeout'
  await notifications.observeSoftware(software([added]))
  await notifications.observeSoftware(software())
  await notifications.observeSoftware(software([added]))
  expect(messages).toHaveLength(1)
  await notifications.close()
})

test('only critical CVEs notify, CVSS severity takes priority, and delayed critical scoring can still notify', async () => {
  const { notifications, messages } = fixture(':memory:', { software: software() })
  notifications.setEnabled(true)
  const items = ['unknown', 'low', 'medium', 'high', 'critical'].map((severity, index) => {
    const item = vulnerable(`CVE-2026-2000${index + 1}`)
    item.check!.advisories[0]!.severity = severity
    return item
  })
  const overridden = vulnerable('CVE-2026-20006')
  overridden.check!.advisories[0]!.cvss = {
    score: 8.9,
    version: '3.1',
    vector: null,
    source: 'NVD',
    severity: 'high',
  }
  const scored = vulnerable('CVE-2026-20007')
  scored.check!.advisories[0]!.severity = 'high'
  scored.check!.advisories[0]!.cvss = {
    score: 9,
    version: '3.1',
    vector: null,
    source: 'NVD',
    severity: 'critical',
  }
  await notifications.observeSoftware(software([...items, overridden, scored]))
  expect(messages).toEqual([
    {
      title: 'Local Panel: новые совпадения CVE (2)',
      body: 'CVE-2026-20005 — dep 1.0.0\nCVE-2026-20007 — dep 1.0.0',
    },
  ])
  items[0]!.check!.advisories[0]!.severity = 'CRITICAL'
  await notifications.observeSoftware(software(items))
  expect(messages).toHaveLength(2)
  expect(messages[1]!.body).toBe('CVE-2026-20001 — dep 1.0.0')
  await notifications.close()
})

test('CVE project filters suppress hidden, archived, quiet and deleted projects without later backlog', async () => {
  const config: ProjectConfig[] = ['active', 'hidden', 'archived', 'quiet'].map((id) => ({
    id,
    name: id,
    path: `/Users/example/projects/${id}`,
    stack: [],
    services: [],
    hidden: id === 'hidden',
    archived: id === 'archived',
    quiet: id === 'quiet',
  }))
  const { notifications, messages, store } = fixture(':memory:', { config, software: software() })
  notifications.setEnabled(true)
  const projects = [...config, { id: 'deleted', name: 'deleted' }].map((p, index) => ({
    projectId: p.id,
    name: p.name,
    facts: [],
    running: [],
    notes: [],
    packages: [vulnerable(`CVE-2026-1000${index + 1}`)],
  }))
  await notifications.observeSoftware(software([], projects))
  expect(messages).toEqual([
    { title: 'Local Panel: новое совпадение CVE', body: 'CVE-2026-10001 — dep 1.0.0' },
  ])
  for (const project of projects) project.projectId = 'active'
  await notifications.observeSoftware(software([], projects))
  expect(messages).toHaveLength(1)
  const newVersion = vulnerable('CVE-2026-10001', '1.0.1')
  await notifications.observeSoftware(
    software([newVersion], [{ ...projects[0]!, packages: [newVersion] }]),
  )
  expect(messages).toHaveLength(2)
  const noCve = vulnerable('GHSA-without-cve')
  await notifications.observeSoftware(software([noCve]))
  expect(messages).toHaveLength(2)
  expect(store.getCveNotificationKeys()).toHaveLength(6)
  await notifications.close()
})

test('CVE baseline and notified matches survive reopening; disabled discoveries do not flood on enable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'panel-cve-notifications-'))
  folders.push(root)
  const path = join(root, 'panel.sqlite'),
    first = fixture(path, { software: software([vulnerable()]) })
  first.notifications.setEnabled(true)
  const report = software([vulnerable(), vulnerable('CVE-2026-10002')])
  await first.notifications.observeSoftware(report)
  expect(first.messages).toHaveLength(1)
  await first.notifications.close()
  first.store.close()
  const reopened = fixture(path)
  await reopened.notifications.observeSoftware(report)
  expect(reopened.messages).toHaveLength(0)
  reopened.notifications.setEnabled(false)
  report.local.push(vulnerable('CVE-2026-10003'))
  await reopened.notifications.observeSoftware(report)
  reopened.notifications.setEnabled(true)
  await reopened.notifications.observeSoftware(report)
  expect(reopened.messages).toHaveLength(0)
  report.local.push(vulnerable('CVE-2026-10004'))
  await reopened.notifications.observeSoftware(report)
  expect(reopened.messages).toHaveLength(1)
  await reopened.notifications.close()
})

test('first CVE scan of an empty database is quiet and subsequent findings form one summary', async () => {
  const { notifications, messages } = fixture()
  notifications.setEnabled(true)
  await notifications.observeSoftware(software([vulnerable()]))
  expect(messages).toHaveLength(0)
  await notifications.observeSoftware(
    software([1, 2, 3, 4, 5].map((id) => vulnerable(`CVE-2026-1000${id}`))),
  )
  expect(messages).toHaveLength(1)
  expect(messages[0]!.title).toContain('(4)')
  expect(messages[0]!.body).toContain('Ещё совпадений: 1')
  expect(messages[0]!.body).not.toContain('CVE-2026-10005')
  await notifications.close()
})
