import { expect, test } from 'bun:test'

test('one-second samples reuse CVE state while PID, report and freshness changes stay reactive', async () => {
  const stateModule = new URL('../web/state.ts', import.meta.url).pathname
  const fixture = `
    import { createRoot } from 'solid-js';
    let time = Date.parse('2026-11-17T12:00:05Z');
    Date.now = () => time;
    globalThis.document = Object.assign(new EventTarget(), { hidden: false });
    globalThis.location = { hash: '#/projects?project=one' };
    globalThis.window = Object.assign(new EventTarget(), { history: {}, scrollTo() {} });
    const timers = new Map();
    globalThis.setInterval = (fn, ms) => { const id = {}; timers.set(id, { fn, ms }); return id; };
    globalThis.clearInterval = id => timers.delete(id);
    globalThis.setTimeout = () => 1;
    globalThis.clearTimeout = () => {};
    let snapshot = { scannedAt: new Date(time).toISOString(), intervalMs: 1000, error: null, ports: [], projects: [
      { id: 'one', name: 'One', cpuPercent: 1, memoryBytes: 10, services: [{ id: 'one:web', name: 'Web', pids: [10], logs: [] }] }
    ] };
    const check = { security: 'risk', securityAt: snapshot.scannedAt, advisories: [{ id: 'CVE-fixture', severity: 'high', cvss: { score: 8 } }] };
    const report = { local: [{ id: 'runtime', name: 'Runtime', version: '1', check }], projects: [
      { projectId: 'one', name: 'One', running: [{ itemId: 'runtime', serviceId: 'one:web', pid: 10 }], packages: [] }
    ] };
    let samples = 0;
    globalThis.fetch = async path => { if (path === '/api/snapshot') samples++; return { ok: true, json: async () => structuredClone({
      '/api/session': { csrfToken: 'fixture' }, '/api/notifications': {},
      '/api/snapshot': snapshot, '/api/software': report,
      '/api/projects': { revision: 1, projects: [], projectOrder: [] }
    }[path]) }; };
    const { createPanel } = await import(${JSON.stringify(stateModule)});
    let panel, dispose;
    createRoot(stop => { dispose = stop; panel = createPanel(); });
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    await flush();
    const tick = async () => { for (const timer of [...timers.values()]) if (timer.ms === 1000) timer.fn(); await flush(); };
    const catalog = panel.softwareCatalog(), summary = panel.security();
    let reused = summary.activeRisk.length === 1;
    samples = 0;
    for (let i = 0; i < 10; i++) {
      time += 1000;
      snapshot.scannedAt = new Date(time).toISOString();
      snapshot.projects[0].cpuPercent++;
      await tick();
      reused &&= panel.softwareCatalog() === catalog && panel.security() === summary;
    }
    const live = panel.snapshot().projects[0].cpuPercent;
    const sampled = samples;
    snapshot.projects[0].services[0].pids = [];
    await panel.refreshSnapshot();
    const stopped = panel.security().activeRisk.length === 0;
    snapshot.projects[0].services[0].pids = [10];
    await panel.refreshSnapshot();
    const running = panel.security().activeRisk.length === 1;
    panel.acceptSoftware({ ...report, local: [{ ...report.local[0], check: { ...check, security: 'clear', advisories: [] } }] });
    const cleared = panel.security().activeRisk.length === 0 && panel.security().incomplete === 0;
    panel.acceptSoftware(report);
    time += 20000; await tick();
    const stale = panel.security().activeRisk.length === 0;
    time += 49 * 3600000; await tick();
    const aged = panel.security().incomplete === 1;
    const intervals = [...timers.values()].map(timer => timer.ms);
    dispose();
    console.log(JSON.stringify({ reused, live, sampled, stopped, running, cleared, stale, aged, intervals, remaining: timers.size }));
  `
  const child = Bun.spawn([process.execPath, '--conditions=browser', '--eval', fixture], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    reused: true,
    live: 11,
    sampled: 10,
    stopped: true,
    running: true,
    cleared: true,
    stale: true,
    aged: true,
    intervals: [1000, 1000],
    remaining: 0,
  })
})
