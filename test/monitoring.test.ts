import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'

import { startServer } from '../src/server.ts'
import { Store } from '../src/store.ts'
import { HTTP_PROBE_INTERVALS, MONITORING_INTERVALS } from '../src/types.ts'

test('monitoring and HTTP intervals validate independently and persist', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'panel-monitoring-'))
  const path = join(folder, 'panel.sqlite')
  let store = new Store(path)
  try {
    expect(store.getMonitoringSettings()).toEqual({ intervalMs: 5000, httpProbeIntervalMs: 20000 })
    for (const value of [null, undefined, '1000', 0, -1000, 1500, 60000, {}]) {
      expect(() => store.saveMonitoringSettings(value, undefined)).toThrow()
      expect(store.getMonitoringSettings().intervalMs).toBe(5000)
    }
    for (const interval of MONITORING_INTERVALS)
      expect(store.saveMonitoringSettings(interval, undefined).intervalMs).toBe(interval)
    store.saveMonitoringSettings(1000, undefined)
    for (const interval of HTTP_PROBE_INTERVALS) {
      expect(store.saveMonitoringSettings(undefined, interval)).toEqual({
        intervalMs: 1000,
        httpProbeIntervalMs: interval,
      })
    }
    expect(() => store.saveMonitoringSettings(30000, 1000)).toThrow()
    store.close()
    store = new Store(path)
    expect(store.getMonitoringSettings()).toEqual({ intervalMs: 1000, httpProbeIntervalMs: 60000 })
  } finally {
    store.close()
    await rm(folder, { recursive: true, force: true })
  }
})

test('monitoring API enforces CSRF and updates the running collector', async () => {
  const app = await startServer(0, { dbPath: ':memory:', seed: [], softwareNetwork: false })
  const base = `http://127.0.0.1:${app.server.port}`
  try {
    expect(await (await fetch(`${base}/api/monitoring`)).json()).toEqual({
      intervalMs: 5000,
      httpProbeIntervalMs: 20000,
    })
    const { csrfToken } = await (await fetch(`${base}/api/session`)).json()
    const headers = { Origin: base, 'X-Panel-Token': csrfToken, 'Content-Type': 'application/json' }
    const put = (body: unknown, changes: Record<string, string> = {}) =>
      fetch(`${base}/api/monitoring`, {
        method: 'PUT',
        headers: { ...headers, ...changes },
        body: JSON.stringify(body),
      })
    expect((await put({ intervalMs: 1000 }, { Origin: 'http://other.example' })).status).toBe(403)
    expect((await put({ intervalMs: 1000 }, { 'X-Panel-Token': 'expired' })).status).toBe(403)
    expect((await put({ intervalMs: '1000' })).status).toBe(400)
    expect((await put({ intervalMs: 1500 })).status).toBe(400)
    expect(app.monitor.snapshot.intervalMs).toBe(5000)
    expect((await put({ httpProbeIntervalMs: 30000 }, { 'X-Panel-Token': 'expired' })).status).toBe(
      403,
    )
    expect((await put({ httpProbeIntervalMs: '30000' })).status).toBe(400)
    const httpOnly = await put({ httpProbeIntervalMs: 30000 })
    expect(httpOnly.status).toBe(200)
    expect(await httpOnly.json()).toEqual({ intervalMs: 5000, httpProbeIntervalMs: 30000 })
    for (const intervalMs of MONITORING_INTERVALS) {
      const response = await put({ intervalMs })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ intervalMs, httpProbeIntervalMs: 30000 })
      expect(app.monitor.snapshot.intervalMs).toBe(intervalMs)
    }
    const snapshot = await (await fetch(`${base}/api/snapshot`)).json()
    expect(snapshot.httpProbeIntervalMs).toBe(30000)
    expect(app.store.getMonitoringSettings()).toEqual({
      intervalMs: 30000,
      httpProbeIntervalMs: 30000,
    })
  } finally {
    await app.stop()
  }
}, 15000)

test('menu scale defaults, validates both values, and survives a server restart', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'panel-menu-scale-'))
  const options = { dbPath: join(folder, 'panel.sqlite'), seed: [], softwareNetwork: false }
  let app = await startServer(0, options)
  const base = () => `http://127.0.0.1:${app.server.port}`
  const scale = async () => (await (await fetch(`${base()}/api/snapshot`)).json()).menuScale
  const wanted = { cpuPercent: 200, memoryGiB: 2.5 }
  try {
    expect(await scale()).toEqual({ cpuPercent: 100, memoryGiB: 1 })
    const { csrfToken } = await (await fetch(`${base()}/api/session`)).json()
    const put = (body: object, token = csrfToken) =>
      fetch(`${base()}/api/menu-scale`, {
        method: 'PUT',
        headers: { Origin: base(), 'X-Panel-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await put(wanted, 'expired')).status).toBe(403)
    const saved = await put(wanted)
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual(wanted)
    expect((await put({ cpuPercent: 400, memoryGiB: 0 })).status).toBe(400)
    expect((await put({ cpuPercent: '400', memoryGiB: 1 })).status).toBe(400)
    expect(await scale()).toEqual(wanted)
    await app.stop()
    app = await startServer(0, options)
    expect(await scale()).toEqual(wanted)
  } finally {
    await app.stop()
    await rm(folder, { recursive: true, force: true })
  }
}, 15000)

test('fast samples reuse discovery for ten seconds and changing interval replaces the timer', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { homedir } from 'node:os';
    let now = 100000, cpu = 1, metrics = 0, discovery = 0, addedPort = false, listenerGone = false;
    Date.now = () => now;
    const timers = new Map();
    globalThis.setInterval = (fn, ms) => { const timer = {}; timers.set(timer, { fn, ms }); return timer; };
    globalThis.clearInterval = timer => timers.delete(timer);
    const root = homedir() + '/projects/panel-monitoring-fixture';
    Bun.spawn = args => {
      let output;
      if (args[0] === '/bin/ps') {
        if (args.includes('pid=,args=')) output = '100 bun server.ts\\n';
        else if (listenerGone) { metrics++; output = ''; }
        else { metrics++; output = '100 1 ' + cpu + ' 2048 00:30 /usr/local/bin/bun\\n'; }
      } else if (args[0] === '/bin/launchctl') output = 'pid = 100';
      else if (args.includes('-iTCP')) { discovery++; output = 'p100\\ncbun\\nn127.0.0.1:8481\\n' + (addedPort ? 'n127.0.0.1:9999\\n' : ''); }
      else output = 'p100\\nfcwd\\ntDIR\\nn' + root + '\\n';
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const monitor = new Monitor([{ id: 'p', name: 'P', path: root, stack: [], services: [{ id: 'api', name: 'API', kind: 'server', runtime: 'Bun', launchd: 'local.fixture' }] }]);
    monitor.start(); await monitor.scan(false);
    const initialTimer = [...timers.values()][0].ms;
    monitor.setIntervalMs(1000);
    const resourceTimer = [...timers.keys()][0];
    monitor.setIntervalMs(1000);
    monitor.setHttpProbeIntervalMs(60000);
    const sameTimer = timers.has(resourceTimer);
    const activeTimers = timers.size, interval = [...timers.values()][0].ms;
    for (let i = 1; i < 10; i++) { now += 1000; cpu++; addedPort = true; await monitor.scan(false); }
    const before = { metrics, discovery, cpu: monitor.snapshot.projects[0].cpuPercent, ports: monitor.snapshot.ports.map(p => p.port) };
    now += 1000;
    const first = monitor.scan(false), second = monitor.scan(false);
    const shared = first === second;
    await first;
    const after = { metrics, discovery, ports: monitor.snapshot.ports.map(p => p.port) };
    const sampling = monitor.scan(false);
    monitor.scan();
    await sampling;
    await monitor.scan(false);
    const queued = discovery;
    await monitor.scan();
    const forced = discovery;
    listenerGone = true;
    await monitor.scan(false);
    const stalePorts = monitor.snapshot.ports.length;
    const previous = monitor.snapshot;
    const staleScan = monitor.scan();
    monitor.config = [];
    await staleScan;
    const discarded = previous === monitor.snapshot && !monitor.snapshot.scanning;
    await monitor.stop();
    console.log(JSON.stringify({ initialTimer, activeTimers, sameTimer, interval, before, after, queued, forced, shared, stalePorts, discarded, remainingTimers: timers.size, error: monitor.snapshot.error }));
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  const result = JSON.parse(output)
  expect(result.error).toBeNull()
  expect(result.initialTimer).toBe(5000)
  expect(result.activeTimers).toBe(1)
  expect(result.sameTimer).toBe(true)
  expect(result.interval).toBe(1000)
  expect(result.before).toEqual({ metrics: 10, discovery: 1, cpu: 10, ports: [8481] })
  expect(result.after).toEqual({ metrics: 11, discovery: 2, ports: [8481, 9999] })
  expect(result.queued).toBe(3)
  expect(result.forced).toBe(4)
  expect(result.stalePorts).toBe(0)
  expect(result.discarded).toBe(true)
  expect(result.shared).toBe(true)
  expect(result.remainingTimers).toBe(0)
})
