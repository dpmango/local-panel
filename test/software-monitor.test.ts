import { expect, test } from 'bun:test'

test('permanent source failures do not postpone the daily full check, including after restart', async () => {
  const source = new URL('../src/', import.meta.url).pathname
  const script = `
    import { mock } from 'bun:test';
    import assert from 'node:assert/strict';
    import { Store } from ${JSON.stringify(source + 'store.ts')};
    const NativeDate = Date, start = NativeDate.parse('2026-11-17T00:00:00Z');
    let clock = start;
    globalThis.Date = class extends NativeDate {
      constructor(value) { super(value === undefined ? clock : value); }
      static now() { return clock; }
    };
    const at = new Date().toISOString(), hour = 3600000;
    const good = { at, updateAt: at, securityAt: at, security: 'clear', securityError: null, updateError: null, advisories: [] };
    const packages = ['healthy', 'down'].map(id => ({ id, name: id, version: '24.22.2', ecosystem: 'runtime', runtime: 'node', public: true,
      check: id === 'healthy' ? good : { ...good, security: 'risk', securityError: 'source unavailable', advisories: [{ id: 'CVE-previous' }] }
    }));
    packages.push({ ...packages[0], id: 'go-module', ecosystem: 'Go', runtime: null, check: undefined });
    const calls = [];
    mock.module(${JSON.stringify(source + 'software-inventory.ts')}, () => ({ inventory: async () => ({ local: packages.map(p => ({ ...p, check: undefined })), projects: [] }) }));
    mock.module(${JSON.stringify(source + 'software-checks.ts')}, () => ({
      hasSecuritySource: () => true, softwareCheckBudget: () => 10000,
      checkSoftware: async (items, signal, publish, reuse) => {
        calls.push({ at: clock, full: !reuse, ids: items.map(p => p.id) });
        const now = new Date().toISOString();
        return new Map(items.map(p => [p.id, { ...good, at: now, updateAt: p.ecosystem === 'Go' ? null : now,
          security: p.id === 'down' ? 'unknown' : 'clear', securityAt: p.id === 'down' ? null : now,
          securityError: p.id === 'down' ? 'source unavailable' : null
        }]));
      }
    }));
    const store = new Store(':memory:');
    store.saveSoftwareState({ scannedAt: at, checkedAt: at, checking: false, networkEnabled: true, error: null, local: packages, projects: [] });
    const { SoftwareMonitor } = await import(${JSON.stringify(source + 'software.ts')});
    let finished;
    const create = () => new SoftwareMonitor(store, () => ({ config: [], snapshot: { projects: [] } }), true, () => finished());
    let monitor = create();
    const scan = async (force = false) => {
      const done = new Promise(resolve => finished = resolve);
      monitor.refresh(force); await done;
    };
    try {
      for (let tick = 1; tick <= 26 * 12; tick++) {
        clock = start + tick * 5 * 60000;
        if (tick === 12 * 12) { await monitor.stop(); monitor = create(); }
        await scan();
      }
      const full = calls.filter(call => call.full);
      assert.equal(full.length, 1);
      assert.equal(full[0].at, start + 24 * hour);
      assert.deepEqual(full[0].ids, ['healthy', 'down', 'go-module']);
      assert.equal(calls.filter(call => !call.full).length, 311);
      const partial = calls.filter(call => !call.full);
      assert.deepEqual(partial[0].ids, ['down', 'go-module']);
      assert.ok(partial.slice(1).every(call => call.ids.length === 1 && call.ids[0] === 'down'));
      assert.equal(monitor.report.checkedAt, new Date(start + 24 * hour).toISOString());
      assert.equal(store.getSoftwareState().checkedAt, monitor.report.checkedAt);
      assert.equal(monitor.report.local[1].check.advisories[0].id, 'CVE-previous');
      await scan(true);
      const forcedAt = new Date().toISOString();
      assert.equal(calls.at(-1).full, true);
      assert.equal(monitor.report.checkedAt, forcedAt);
      clock += 5 * 60000; await scan();
      assert.equal(calls.at(-1).full, false);
      assert.equal(monitor.report.checkedAt, forcedAt);
      assert.equal(monitor.report.local[1].check.updateAt, new Date().toISOString());
    } finally { await monitor.stop(); store.close(); globalThis.Date = NativeDate; }
    console.log('ok');
  `
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ stdout: stdout.trim(), stderr, code }).toEqual({ stdout: 'ok', stderr: '', code: 0 })
})

test('new sources resume within the daily cache, stream to every project and preserve earlier CVEs until completion', async () => {
  const source = new URL('../src/', import.meta.url).pathname
  const script = `
    import { mock } from 'bun:test';
    import assert from 'node:assert/strict';
    const now = new Date().toISOString(), originalNow = Date.now;
    const old = { at: now, updateAt: now, branchAt: now, branchRevision: 1, securityAt: now, latest: '1.0.0', compatible: null, update: 'current', updateError: null, security: 'risk', securityError: null, advisories: [{ id: 'old-risk' }] };
    const shared = { id: 'shared', name: 'dep', version: '1.0.0', ecosystem: 'npm', public: true, check: { ...old, securityError: 'earlier failure' } };
    const local = [{ ...shared, id: 'new', name: 'ffmpeg', ecosystem: 'Homebrew', check: { ...old, security: 'unsupported', securityAt: null, securityError: 'no source', advisories: [] } }, { ...shared, id: 'running', check: old }, { ...shared, id: 'score', check: { ...old, advisories: [{ id: 'CVE-score', cvssError: 'timeout' }] } }, { ...shared, id: 'update-missing', check: { ...old, updateAt: null, latest: null, update: 'unknown', security: 'clear', advisories: [] } }, { ...shared, id: 'update-failed', check: { ...old, updateError: 'timeout', security: 'clear', advisories: [] } }, { ...shared, id: 'unsupported-new', check: undefined }];
    const projects = ['one', 'two'].map(projectId => ({ projectId, name: projectId, facts: [], running: [], notes: [], packages: [{ ...shared }] }));
    local.push({ ...shared, id: 'branch-missing', check: { ...old, branchAt: undefined, security: 'clear', advisories: [] } });
    local.push({ ...shared, id: 'branch-legacy', check: { ...old, branchRevision: undefined, security: 'clear', advisories: [] } });
    local.push({ ...shared, id: 'public-legacy-skipped', check: { ...old, security: 'skipped', advisories: [] } });
    local.push({ ...shared, id: 'public-legacy-skipped', public: false, check: { ...old, security: 'skipped', advisories: [] } });
    let saved = [], targets = [], reports = [], complete, started, release;
    const start = new Promise(r => started = r), gate = new Promise(r => release = r);
    const done = () => new Promise(r => complete = r);
    const good = { ...old, security: 'clear', securityError: null, advisories: [] };
    mock.module(${JSON.stringify(source + 'software-inventory.ts')}, () => ({ inventory: async () => ({ local: local.map(p => ({ ...p, id: p.public ? p.id : p.id + '-private', check: undefined })), projects: projects.map(p => ({ ...p, packages: p.packages.map(p => ({ ...p, check: undefined })) })) }) }));
    mock.module(${JSON.stringify(source + 'software-checks.ts')}, () => ({
      hasSecuritySource: p => p.id !== 'unsupported-new', softwareCheckBudget: () => 360000,
      checkSoftware: async (items, signal, publish) => {
        targets.push(items.map(p => p.id));
        if (targets.length === 1) {
          Date.now = () => originalNow() + 31000;
          publish(['shared'], { ...good, security: 'unknown', securityAt: null, securityError: 'waiting', update: 'unknown', updateAt: null });
          publish(['new'], good); started(); await gate;
        }
        for (const p of items) publish([p.id], good);
        return new Map();
      }
    }));
    const store = { getSoftwareState: () => ({ scannedAt: now, checkedAt: now, checking: false, networkEnabled: true, error: null, local, projects }), saveSoftwareState: report => { saved.push(JSON.parse(JSON.stringify(report))); if (!report.checking) complete?.(); } };
    const { SoftwareMonitor } = await import(${JSON.stringify(source + 'software.ts')});
    const monitor = new SoftwareMonitor(store, () => ({ config: [], snapshot: { projects: [] } }), true, report => reports.push(JSON.parse(JSON.stringify(report))));
    const first = done(); monitor.refresh(); await start;
    assert.equal(monitor.report.checking, true);
    for (const p of monitor.report.projects) { assert.equal(p.packages[0].check.security, 'risk'); assert.equal(p.packages[0].check.advisories[0].id, 'old-risk'); }
    assert.equal(monitor.report.local.find(p => p.id === 'running').check.security, 'risk');
    assert.equal(monitor.report.local.find(p => p.id === 'new').check.security, 'clear');
    assert.equal(saved.length, 2); assert.equal(saved.at(-1).checking, true);
    assert.equal(saved.at(-1).projects[0].packages[0].check.securityError, 'waiting');
    assert.equal(targets[0].includes('running'), false);
    assert.equal(targets[0].includes('score'), true);
    for (const id of ['update-missing', 'update-failed', 'unsupported-new', 'branch-missing', 'branch-legacy', 'public-legacy-skipped']) assert.equal(targets[0].includes(id), true, id);
    assert.equal(reports.length, 0); release(); await first;
    assert.equal(reports.length, 1); assert.equal(reports[0].checking, false);
    assert.equal(reports[0].projects[0].packages[0].check.security, 'clear');
    for (const p of monitor.report.projects) assert.equal(p.packages[0].check.security, 'clear');
    const forced = done(); monitor.refresh(true); await forced;
    assert.equal(targets[1].includes('running'), true);
    monitor.setNetwork(false); const offline = done(); monitor.refresh(true); await offline;
    assert.equal(targets.length, 2);
    Date.now = originalNow; await monitor.stop(); console.log('ok');
  `
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ stdout: stdout.trim(), stderr, code }).toEqual({ stdout: 'ok', stderr: '', code: 0 })
})
