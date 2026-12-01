import { expect, test } from 'bun:test'

import { Controls } from '../src/control.ts'
import { Store } from '../src/store.ts'

test('a confirmation is bound to the launchd label shown to the user', async () => {
  const store = new Store(':memory:', [
    {
      id: 'app',
      name: 'App',
      path: import.meta.dir,
      stack: [],
      services: [
        {
          id: 'web',
          name: 'Web',
          kind: 'web',
          runtime: 'Bun',
          control: true,
          launchd: 'local.panel-fixture-current',
        },
      ],
    },
  ])
  const operationId = crypto.randomUUID()
  try {
    await expect(
      new Controls(store).execute({
        operationId,
        projectId: 'app',
        serviceId: 'app:web',
        action: 'restart',
        expectedLabel: 'local.panel-fixture-before-edit',
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(store.getOperation(operationId)).toBeNull()
  } finally {
    store.close()
  }
})

async function controlFixture(mode: 'ownership' | 'unloaded' | 'dedupe') {
  const root = new URL('../src/', import.meta.url).pathname
  const fixture = `
    import { mock } from 'bun:test';
    import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const mode = ${JSON.stringify(mode)};
    const home = await mkdtemp(join(tmpdir(), 'panel-control-'));
    const projects = join(home, 'projects'), app = join(projects, 'app'), other = join(projects, 'other');
    const agents = join(home, 'Library/LaunchAgents'), label = 'local.panel.test-fixture';
    await Promise.all([mkdir(app, { recursive: true }), mkdir(other, { recursive: true }), mkdir(agents, { recursive: true })]);
    await writeFile(join(agents, label + '.plist'), 'synthetic fixture');
    let loaded = mode !== 'unloaded', pid = 100, bootouts = 0, bootstraps = 0, failRead = true, liveDefinition = other;
    const live = new Set([100]), originalKill = process.kill;
    process.kill = (id, signal) => {
      if (signal !== 0) throw Error('Real process mutation forbidden');
      if (!live.has(id)) throw Object.assign(Error('gone'), { code: 'ESRCH' });
      return true;
    };
    mock.module('node:os', () => ({ homedir: () => home }));
    mock.module(${JSON.stringify(root + 'system.ts')}, () => ({
      runCommand: async args => {
        if (args[0] === '/usr/bin/plutil') return JSON.stringify({
          Label: label, WorkingDirectory: mode === 'unloaded' ? other : app,
          ProgramArguments: mode === 'unloaded' ? ['/usr/bin/python', join(other, 'server.py'), '--log', join(app, 'logs/server.log')] : ['/bin/sleep', '60']
        });
        if (args[0] === '/usr/sbin/lsof') return 'p' + pid + '\\nfcwd\\nn' + (mode === 'ownership' ? other : app) + '\\n';
        if (args[0] === '/bin/ps') return pid + ' 1 0.0 1000 01:00 /bin/sleep\\n';
        if (args[1] === 'bootout') { bootouts++; loaded = false; live.clear(); return ''; }
        if (args[1] === 'bootstrap') { bootstraps++; loaded = true; pid++; live.add(pid); return ''; }
        if (args[1] === 'print') {
          if (mode === 'dedupe' && bootstraps === 1 && failRead) { failRead = false; throw Error('Read failed after bootstrap'); }
          return loaded ? 'working directory = ' + liveDefinition + '\\narguments = {\\n/bin/sleep\\n60\\n}\\npid = ' + pid + '\\n' : '';
        }
        throw Error('Unexpected command');
      }, stopCommands() {}
    }));
    const { Store } = await import(${JSON.stringify(root + 'store.ts')});
    const { Controls } = await import(${JSON.stringify(root + 'control.ts')});
    const seed = [{ id: 'app', name: 'App', path: app, stack: [], services: [{ id: 'worker', name: 'Worker', kind: 'worker', runtime: 'Bun', launchd: label, control: true }] }];
    let store = new Store(join(home, 'fixture.sqlite'), seed, { projectsRoot: projects });
    try {
      let controls = new Controls(store);
      const request = { operationId: crypto.randomUUID(), projectId: 'app', serviceId: 'app:worker', action: 'restart' };
      const attempt = async () => { try { await controls.execute(request); return 200; } catch (error) { return error.status; } };
      if (mode === 'ownership') {
        const wrongDefinition = await attempt();
        liveDefinition = app;
        const wrongProcessCwd = await attempt();
        console.log(JSON.stringify({ wrongDefinition, wrongProcessCwd, bootouts, bootstraps }));
      } else if (mode === 'unloaded') {
        const rejected = await attempt();
        console.log(JSON.stringify({ rejected, bootouts, bootstraps }));
      } else {
        liveDefinition = app;
        const first = await attempt(), stored = store.getOperation(request.operationId);
        store.close();
        store = new Store(join(home, 'fixture.sqlite'), [], { projectsRoot: projects });
        controls = new Controls(store);
        const repeatedAfterReopen = await attempt();
        console.log(JSON.stringify({ first, storedStatus: stored?.status, repeatedAfterReopen, bootouts, bootstraps }));
      }
    } finally { process.kill = originalKill; store.close(); await rm(home, { recursive: true, force: true }); }
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  return JSON.parse(output)
}

test('rejects a loaded definition or PID belonging to another project before mutation', async () => {
  expect(await controlFixture('ownership')).toEqual({
    wrongDefinition: 403,
    wrongProcessCwd: 403,
    bootouts: 0,
    bootstraps: 0,
  })
})

test('same operation ID cannot repeat a partially applied restart after database reopening', async () => {
  expect(await controlFixture('dedupe')).toEqual({
    first: 502,
    storedStatus: 'failed',
    repeatedAfterReopen: 502,
    bootouts: 1,
    bootstraps: 1,
  })
})

test('a log argument inside a project does not authorize bootstrapping an unrelated agent', async () => {
  expect(await controlFixture('unloaded')).toEqual({ rejected: 403, bootouts: 0, bootstraps: 0 })
})
