import { expect, test } from 'bun:test';
import { descendants, parseListeners, parseProcesses } from '../src/scanner.ts';

test('inherited socket preserves both PIDs but removes duplicate lsof records', () => {
  const sockets = parseListeners('p100\ncpython\nn127.0.0.1:8048\nn127.0.0.1:8048\np101\ncpython\nn127.0.0.1:8048\n');
  expect(sockets.map(s => s.pid)).toEqual([100, 101]);
  const ps = parseProcesses('100 1 0.0 1000 01:00 /bin/python\n101 100 2.0 2000 00:30 /bin/python\n102 1 0.0 500 00:20 /bin/bun');
  expect(descendants(100, ps)).toEqual([100, 101]);
  expect(descendants(999, ps)).toEqual([]);
});

test('autodiscovery groups inherited sockets across a multi-port process tree', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname;
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { homedir } from 'node:os';
    const sockets = 'p100\\ncpython\\nn127.0.0.1:8048\\nn127.0.0.1:9048\\np101\\ncpython\\nn127.0.0.1:9048\\nn127.0.0.1:10048\\np102\\ncpython\\nn127.0.0.1:10048\\n';
    const processes = '100 1 0.0 1000 01:00 /bin/python\\n101 100 2.0 2000 00:30 /bin/python\\n102 101 0.0 500 00:20 /bin/python\\n';
    const files = [100, 101, 102].map(pid => 'p' + pid + '\\nfcwd\\ntDIR\\nn' + homedir() + '/projects/local-panel-fixture\\n').join('');
    Bun.spawn = args => ({
      stdout: new Blob([args[0] === '/bin/ps' ? processes : args.includes('cwd,1,2') ? files : sockets]).stream(),
      exited: Promise.resolve(0), kill() {}
    });
    const monitor = new Monitor([]);
    await monitor.scan();
    console.log(JSON.stringify({
      error: monitor.snapshot.error,
      services: monitor.snapshot.projects.flatMap(p => p.services.map(s => ({ pids: s.pids, ports: s.endpoints.map(e => e.port) }))),
      ports: monitor.snapshot.ports.map(p => p.port)
    }));
  `;
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' });
  const output = await child.stdout.text();
  const error = await child.stderr.text();
  expect(await child.exited, error).toBe(0);
  expect(JSON.parse(output)).toEqual({
    error: null,
    services: [{ pids: [100, 101, 102], ports: [8048, 9048, 10048] }],
    ports: [8048, 9048, 10048],
  });
});

test('collector failures and recovery reach the history recorder', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname;
  const store = new URL('../src/store.ts', import.meta.url).pathname;
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { Store } from ${JSON.stringify(store)};
    let fail = false, callbacks = 0;
    Bun.spawn = args => {
      if (fail && args[0] === '/bin/ps') throw new Error('synthetic ps error');
      return { stdout: new Blob(['']).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const store = new Store(':memory:');
    const monitor = new Monitor([], async snapshot => { callbacks++; store.record(snapshot); });
    await monitor.scan(); const at = monitor.snapshot.scannedAt;
    fail = true; await monitor.scan(); const preserved = monitor.snapshot.scannedAt === at;
    fail = false; await monitor.scan();
    console.log(JSON.stringify({ callbacks, preserved, kinds: store.history(undefined).events.map(e => e.kind).sort() }));
    await monitor.stop(); store.close();
  `;
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' });
  const output = await child.stdout.text(), error = await child.stderr.text();
  expect(await child.exited, error).toBe(0);
  expect(JSON.parse(output)).toEqual({ callbacks: 3, preserved: true, kinds: ['monitor_error', 'monitor_recovered'] });
});
