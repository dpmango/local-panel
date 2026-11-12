import { expect, test } from 'bun:test';

test('new sources resume within the daily cache, stream to every project and preserve earlier CVEs until completion', async () => {
  const source = new URL('../src/', import.meta.url).pathname;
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
  `;
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect({ stdout: stdout.trim(), stderr, code }).toEqual({ stdout: 'ok', stderr: '', code: 0 });
});
