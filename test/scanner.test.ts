import { expect, test } from 'bun:test'

import {
  descendants,
  parseListeners,
  parseProcesses,
  processTask,
  summarizeAiTools,
} from '../src/scanner.ts'

test('attributes AI process trees once, including a Gemini CLI launched from Codex', () => {
  const bundle = '/Applications/ChatGPT.app/Contents'
  const node = bundle + '/Resources/cua_node/bin/node'
  const processes = parseProcesses(
    [
      '103 101 30 4096 00:10 /tmp/node',
      '109 108 4 256 00:10 /usr/bin/python',
      `100 1 2 1024 00:10 ${bundle}/MacOS/ChatGPT`,
      `101 100 5 1024 00:10 ${bundle}/Resources/cua_node/bin/node_repl`,
      `102 100 45 2048 00:10 ${bundle}/Frameworks/Codex (Aperitif Renderer)`,
      `104 1 1 512 00:10 ${bundle}/Frameworks/chrome_crashpad_handler`,
      `105 100 7 1024 00:10 ${bundle}/Resources/CodexCLI.app/Contents/MacOS/codex`,
      '106 105 60 2048 00:10 /tmp/python3.15',
      `107 105 40 4096 00:10 ${node}`,
      '108 105 18 1024 00:10 /usr/bin/mcp-server',
      '110 1 90 8192 00:10 /tmp/bun',
      '111 1 90 8192 00:10 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '112 1 90 8192 00:10 /usr/local/bin/codex',
      '113 112 1 256 00:10 /usr/local/bin/node',
      '114 113 2 512 00:10 /usr/local/bin/node',
      '115 1 3 1024 00:10 /Applications/Claude.app/Contents/MacOS/Claude',
      '116 1 4 1024 00:10 /opt/homebrew/bin/ollama',
      '117 1 4 1024 00:10 /usr/local/bin/grok',
    ].join('\n'),
  )
  const args = new Map([
    [106, 'python3.15 -m app.agent.mcp'],
    [107, node + ' ./server.mjs'],
    [113, 'node /opt/node_modules/@google/gemini-cli/dist/index.js'],
  ])
  const tools = summarizeAiTools(processes, args)
  expect(tools.map((tool) => tool.id)).toEqual(['chatgpt', 'claude', 'gemini', 'grok', 'ollama'])
  expect(tools[0]?.groups).toEqual([
    { id: 'browser', processCount: 2, cpuPercent: 46, memoryBytes: 2560 * 1024 },
    { id: 'mcp', processCount: 4, cpuPercent: 122, memoryBytes: 7424 * 1024 },
    { id: 'repl', processCount: 2, cpuPercent: 35, memoryBytes: 5120 * 1024 },
    { id: 'core', processCount: 3, cpuPercent: 99, memoryBytes: 10240 * 1024 },
  ])
  expect(
    tools.find((tool) => tool.id === 'gemini')?.groups.find((group) => group.id === 'core'),
  ).toEqual({ id: 'core', processCount: 2, cpuPercent: 3, memoryBytes: 768 * 1024 })
  expect(summarizeAiTools(new Map(), args)).toEqual([])
})

test('recognizes DeepSeek Harness app helpers and the dsh CLI as one tool', () => {
  const bundle = '/Applications/DeepSeek Harness.app/Contents'
  const processes = parseProcesses(
    [
      `120 1 5 4096 00:10 ${bundle}/MacOS/DeepSeek Harness`,
      `121 120 2 2048 00:10 ${bundle}/Frameworks/DeepSeek Harness Helper (Renderer).app/Contents/MacOS/DeepSeek Harness Helper (Renderer)`,
      `122 1 1 512 00:10 ${bundle}/Resources/runtime/cli/bin/dsh`,
      '123 122 3 1024 00:10 /usr/local/bin/node',
    ].join('\n'),
  )
  const tools = summarizeAiTools(processes, new Map())
  expect(tools.map((tool) => tool.id)).toEqual(['deepseek'])
  expect(tools[0]?.groups).toEqual([
    { id: 'browser', processCount: 0, cpuPercent: 0, memoryBytes: 0 },
    { id: 'mcp', processCount: 0, cpuPercent: 0, memoryBytes: 0 },
    { id: 'repl', processCount: 0, cpuPercent: 0, memoryBytes: 0 },
    { id: 'core', processCount: 4, cpuPercent: 11, memoryBytes: 7680 * 1024 },
  ])
})

test('recognizes task commands without matching paths, arguments or inline code', () => {
  for (const [command, kind, tool] of [
    ['bun test --watch', 'test', 'Bun'],
    ['node --test test/api.test.js', 'test', 'Node.js'],
    ['npx --yes eslint .', 'lint', 'ESLint'],
    ['/opt/homebrew/bin/bun --watch run test:unit', 'test', 'Bun'],
    ['npm run lint:fix', 'lint', 'npm'],
    ['pnpm --filter web run typecheck', 'typecheck', 'pnpm'],
    ['yarn build', 'build', 'Yarn'],
    ['node /project/node_modules/vitest/vitest.mjs run', 'test', 'Vitest'],
    ['node /project/node_modules/eslint/bin/eslint.js .', 'lint', 'ESLint'],
    ['node /project/node_modules/typescript/bin/tsc --noEmit', 'typecheck', 'TypeScript'],
    ['tsc --build', 'build', 'TypeScript'],
    ['node /project/node_modules/vite/bin/vite.js build', 'build', 'Vite'],
    ['python3 -m pytest -q', 'test', 'pytest'],
    ['python /project/.venv/bin/ruff check .', 'lint', 'Ruff'],
    ['python -m mypy src', 'typecheck', 'mypy'],
    ['biome lint .', 'lint', 'Biome'],
    ['go test ./...', 'test', 'Go'],
    ['cargo build --release', 'build', 'Cargo'],
  ])
    expect(processTask(command!)).toEqual({ kind, tool })
  for (const command of [
    'node /projects/build/test/server.js',
    'python worker.py --task lint',
    'bun run server.ts --test',
    'bun run start -- build',
    'vite --host 127.0.0.1',
    'python -c "import pytest"',
    'bun --eval "test lint build"',
    'node -e "require(\'vitest\')"',
    'ruff format .',
    'bun run contest',
    'node --title vitest server.js',
  ])
    expect(processTask(command)).toBeNull()
})

test('separates task trees from servers and saved background services across restart and completion', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const storePath = new URL('../src/store.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { Store } from ${JSON.stringify(storePath)};
    import { homedir } from 'node:os';
    const root = homedir() + '/projects/panel-task-fixture';
    const store = new Store(':memory:', [{ id: 'p', name: 'Project', path: root, stack: [], services: [
      { id: 'api', name: 'API', kind: 'api', runtime: 'Bun', port: 8481, launchd: 'fixture.api' }
    ] }]);
    let phase = -1;
    Bun.spawn = args => {
      const offset = phase === 1 ? 1000 : 0;
      const rows = [
        [100, 1, 'bun', 'bun server.ts'], [200, 1, 'bun', 'bun worker.ts'],
        ...(phase >= 0 && phase < 2 ? [
          [300 + offset, 100, 'bun', 'bun test'],
          [301 + offset, 300 + offset, 'sh', 'sh worker.sh'],
          [302 + offset, 301 + offset, 'node', 'node worker.js'],
          [400 + offset, 1, 'node', 'node node_modules/eslint/bin/eslint.js .'],
          [500 + offset, 1, 'bun', 'bun run build'],
          [501 + offset, 500 + offset, 'sh', 'sh -c vite build'],
          [502 + offset, 501 + offset, 'node', 'node node_modules/vite/bin/vite.js build'],
          [600 + offset, 500 + offset, 'node', 'node node_modules/typescript/bin/tsc --noEmit'],
          [700 + offset, 1, 'python', 'python -m pytest'],
          [701 + offset, 700 + offset, 'python', 'python -m pytest worker'],
        ] : []),
      ];
      const ps = rows.map(([pid, parent, exe]) => pid + ' ' + parent + ' 1.0 1000 01:00 /opt/bin/' + exe).join('\\n');
      const commands = rows.map(([pid, , , cmd]) => pid + ' ' + cmd).join('\\n');
      const files = rows.map(([pid]) => 'p' + pid + '\\nfcwd\\ntDIR\\nn' + root + '\\n').join('');
      const sockets = 'p100\\ncbun\\nn127.0.0.1:8481\\n' + (phase >= 0 && phase < 2 ? 'p' + (700 + offset) + '\\ncpython\\nn127.0.0.1:8482\\n' : '');
      const output = args[0] === '/bin/launchctl' ? 'pid = 100' : args[0] === '/bin/ps' ? args.includes('pid=,args=') ? commands : ps : args.includes('cwd,1,2') ? files : sockets;
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const scan = async () => {
      const monitor = new Monitor(store.getConfigs(), async snapshot => store.record(snapshot));
      await monitor.scan(); await monitor.stop();
      if (monitor.snapshot.error) throw Error(monitor.snapshot.error);
      return monitor.snapshot.projects[0];
    };
    await scan();
    const results = [];
    for (phase = 0; phase < 3; phase++) {
      const project = await scan();
      const pids = project.services.flatMap(s => s.pids);
      results.push({ cpu: project.cpuPercent, duplicates: pids.length - new Set(pids).size,
        services: project.services.filter(s => s.pids.length || s.id.includes(':task-')).map(s => ({
          id: s.id, name: s.name, pids: s.pids, status: s.status, ports: s.endpoints.map(e => e.port)
        })).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    console.log(JSON.stringify(results));
    store.close();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  const [first, restarted, stopped] = JSON.parse(output)
  expect(first.duplicates).toBe(0)
  expect(first.cpu).toBe(12)
  expect(first.services.map(({ name, pids, ports }: any) => ({ name, pids, ports }))).toEqual(
    [
      { name: 'API', pids: [100], ports: [8481] },
      { name: 'Bun (фоновый)', pids: [200], ports: [] },
      { name: 'Lint · ESLint', pids: [400], ports: [] },
      { name: 'Проверка типов · TypeScript', pids: [600], ports: [] },
      { name: 'Сборка · Bun', pids: [500, 501, 502], ports: [] },
      { name: 'Тесты · Bun', pids: [300, 301, 302], ports: [] },
      { name: 'Тесты · pytest', pids: [700, 701], ports: [8482] },
    ].sort((a, b) => a.name.localeCompare(b.name)),
  )
  expect(restarted.duplicates).toBe(0)
  expect(restarted.services.map((s: any) => s.id)).toEqual(first.services.map((s: any) => s.id))
  expect(restarted.services.find((s: any) => s.name === 'Тесты · Bun').pids).toEqual([
    1300, 1301, 1302,
  ])
  expect(stopped.cpu).toBe(2)
  expect(
    stopped.services
      .filter((s: any) => s.id.includes(':task-'))
      .every((s: any) => s.status === 'stopped' && !s.pids.length),
  ).toBe(true)
})

test('inherited socket preserves both PIDs but removes duplicate lsof records', () => {
  const sockets = parseListeners(
    'p100\ncpython\nn127.0.0.1:8048\nn127.0.0.1:8048\np101\ncpython\nn127.0.0.1:8048\n',
  )
  expect(sockets.map((s) => s.pid)).toEqual([100, 101])
  const ps = parseProcesses(
    '100 1 0.0 1000 01:00 /bin/python\n101 100 2.0 2000 00:30 /bin/python\n102 1 0.0 500 00:20 /bin/bun',
  )
  expect(descendants(100, ps)).toEqual([100, 101])
  expect(descendants(999, ps)).toEqual([])
})

test('configured log patterns follow the latest instance without changing source identity', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { mkdtemp, writeFile, realpath, rm, utimes } from 'node:fs/promises';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const root = await realpath(await mkdtemp(join(tmpdir(), 'panel-glob-')));
    let now = Date.now(); Date.now = () => now;
    Bun.spawn = () => ({ stdout: new Blob(['']).stream(), exited: Promise.resolve(0), kill() {} });
    const monitor = new Monitor([{ id: 'p', name: 'Project', path: root, stack: [], services: [{ id: 'worker', name: 'Worker', kind: 'worker', runtime: 'Python', logs: ['worker-*.jsonl'] }] }]);
    try {
      await writeFile(join(root, 'worker-old.jsonl'), 'old'); await utimes(join(root, 'worker-old.jsonl'), 1, 1);
      await monitor.scan(); const first = monitor.snapshot.projects[0].services[0].logs[0];
      await writeFile(join(root, 'worker-new.jsonl'), 'new'); now += 20000;
      await monitor.scan(); const next = monitor.snapshot.projects[0].services[0].logs[0];
      console.log(JSON.stringify({ sameId: first.id === next.id, labels: [first.label, next.label], current: monitor.logFiles.get(next.id).path }));
    } finally { await monitor.stop(); await rm(root, { recursive: true, force: true }); }
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  const result = JSON.parse(output)
  expect(result.sameId).toBe(true)
  expect(result.labels).toEqual(['worker-old.jsonl', 'worker-new.jsonl'])
  expect(result.current.endsWith('/worker-new.jsonl')).toBe(true)
})

test('autodiscovery groups inherited sockets across a multi-port process tree', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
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
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text()
  const error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    error: null,
    services: [{ pids: [100, 101, 102], ports: [8048, 9048, 10048] }],
    ports: [8048, 9048, 10048],
  })
})

test('HTTP probes share the selected cadence across projects without delaying resource scans', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    const root = '/tmp/panel-probe-fixture';
    const url = 'http://127.0.0.1:8481/health';
    const service = { id: 'web', name: 'Web', kind: 'web', runtime: 'Bun', port: 8481, probe: url };
    const otherUrl = 'http://127.0.0.1:8482/health';
    const monitor = new Monitor([
      { id: 'fixture', name: 'Fixture', path: root, stack: [], services: [service] },
      { id: 'other', name: 'Other', path: root + '-other', stack: [], services: [{ ...service, port: 8482, probe: otherUrl }] },
    ]);
    let now = 100000, rss = 1024;
    Date.now = () => now;
    Bun.spawn = args => {
      const value = args[0] === '/bin/ps' && args[2].startsWith('pid=,ppid=')
        ? '100 1 1.0 ' + rss + ' 01:00 /bin/bun\\n200 1 1.0 1024 01:00 /bin/bun'
        : args[0] !== '/usr/sbin/lsof' ? ''
        : args.includes('cwd,1,2') ? 'p100\\nfcwd\\ntDIR\\nn' + root + '\\np200\\nfcwd\\ntDIR\\nn' + root + '-other'
        : 'p100\\ncbun\\nn127.0.0.1:8481\\np200\\ncbun\\nn127.0.0.1:8482';
      return { stdout: new Blob([value]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const requests = [];
    let otherRequests = 0;
    globalThis.fetch = target => {
      if (target === otherUrl) { otherRequests++; return Promise.resolve(new Response(null, { status: 204 })); }
      return new Promise(resolve => requests.push({ target, resolve }));
    };
    const states = [];
    const scan = async () => {
      await monitor.scan(false);
      if (monitor.snapshot.error) throw new Error(monitor.snapshot.error);
      const service = monitor.snapshot.projects[0].services[0];
      states.push([requests.length, otherRequests, service.memoryBytes / 1024, service.probe?.code ?? null]);
    };
    const respond = async (index, status) => {
      requests[index].resolve(new Response(null, { status }));
      await new Promise(resolve => setImmediate(resolve));
    };
    await scan();
    rss += 128; now += 1000;
    await scan();
    await respond(0, 200);
    now += 13000;
    monitor.setHttpProbeIntervalMs(15000);
    await scan();
    now += 1000;
    await scan();
    service.probe = url + 'z';
    await scan();
    await respond(2, 204);
    await respond(1, 503);
    await scan();
    console.log(JSON.stringify({ states, urls: requests.map(request => request.target) }));
    await monitor.stop();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    states: [
      [1, 1, 1024, null],
      [1, 1, 1152, null],
      [1, 1, 1152, 200],
      [2, 2, 1152, 200],
      [3, 2, 1152, null],
      [3, 2, 1152, 204],
    ],
    urls: [
      'http://127.0.0.1:8481/health',
      'http://127.0.0.1:8481/health',
      'http://127.0.0.1:8481/healthz',
    ],
  })
})

test('PostgreSQL resident memory replaces RSS in its row and project total without refreshing every scan', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    const project = { id: 'p', name: 'Project', path: '/tmp/panel-probe-fixture', stack: [], services: [
      { id: 'db', name: 'PostgreSQL', kind: 'database', runtime: 'PostgreSQL', launchd: 'fixture.db' },
      { id: 'api', name: 'API', kind: 'api', runtime: 'Bun', launchd: 'fixture.api' },
    ] };
    const monitor = new Monitor([project]);
    let now = 100000, fail = false, pid = 100;
    const requests = [];
    Date.now = () => now;
    Bun.spawn = args => {
      const { 0: command } = args;
      const rows = [[pid, 1, '/opt/bin/postgres'], [pid + 1, pid, 'postgres: worker'], [200, 1, '/bin/bun']];
      let output = '';
      if (command === '/bin/ps' && args[2].startsWith('pid=,ppid=')) {
        output = rows.map(([p, parent, executable]) => p + ' ' + parent + ' 1.0 1024 01:00 ' + executable).join('\\n');
      } else if (command === '/bin/launchctl') {
        output = 'pid = ' + (args.at(-1).endsWith('.db') ? pid : 200);
      } else if (command === '/usr/bin/footprint') {
        requests.push(args.slice(4));
        output = 'postgres [' + pid + ']: 64-bit    Footprint: 800000 B\\n 800000 B 200000 B 0 B 0 B 3 TOTAL\\n';
        if (!fail) output += 'postgres [' + (pid + 1) + ']: 64-bit    Footprint: 900000 B\\nSummary Footprint: 1100000 B\\n 1100000 B 200000 B 0 B 0 B 4 TOTAL\\n';
      }
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const results = [];
    const scan = async () => {
      await monitor.scan();
      if (monitor.snapshot.error) throw new Error(monitor.snapshot.error);
      const p = monitor.snapshot.projects[0];
      results.push([requests.length, p.cpuPercent, p.services[0].memoryBytes, p.services[1].memoryBytes, p.memoryBytes]);
    };
    await scan();
    now += 1000;
    await scan();
    now += 19000; fail = true;
    await scan();
    now += 1000;
    await scan();
    pid = 110; fail = false;
    await scan();
    await monitor.stop();
    console.log(JSON.stringify({ requests, results }));
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    requests: [
      ['-p', '100', '-p', '101'],
      ['-p', '100', '-p', '101'],
      ['-p', '110', '-p', '111'],
    ],
    results: [1, 1, 2, 2, 3].map((requestCount) => [requestCount, 3, 900000, 1048576, 1948576]),
  })
})

test('collector publishes enriched samples and records failures and recovery', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const store = new URL('../src/store.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { Store } from ${JSON.stringify(store)};
    let fail = false, callbacks = 0;
    Bun.spawn = args => {
      if (fail && args[0] === '/bin/ps') throw new Error('synthetic ps error');
      return { stdout: new Blob(['']).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const store = new Store(':memory:');
    let publishedEarly = false;
    const monitor = new Monitor([], async snapshot => {
      callbacks++;
      if (!snapshot.error) {
        await Promise.resolve();
        publishedEarly ||= monitor.snapshot === snapshot;
        monitor.setHttpProbeIntervalMs(30000);
      }
      store.record(snapshot);
    });
    await monitor.scan(); const at = monitor.snapshot.scannedAt;
    fail = true; await monitor.scan(); const preserved = monitor.snapshot.scannedAt === at;
    fail = false; await monitor.scan();
    console.log(JSON.stringify({ callbacks, preserved, publishedEarly, interval: monitor.snapshot.httpProbeIntervalMs, kinds: store.history(undefined).events.map(e => e.kind).sort() }));
    await monitor.stop(); store.close();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    callbacks: 3,
    preserved: true,
    publishedEarly: false,
    interval: 30000,
    kinds: ['monitor_error', 'monitor_recovered'],
  })
})

test('excludes work/tasks listeners, portless workers and saved discoveries without excluding sibling paths', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { homedir } from 'node:os';
    const root = homedir() + '/projects/';
    const paths = ['work/tasks/run/copy', 'work/tasks/run', 'work/tasks', 'work/tasks-other', 'panel-outside-fixture'];
    const ps = paths.map((_, i) => (100 + i) + ' 1 1.0 1000 01:00 /bin/python').join('\\n');
    const commands = paths.map((_, i) => (100 + i) + ' python worker.py').join('\\n');
    const files = paths.map((path, i) => 'p' + (100 + i) + '\\nfcwd\\ntDIR\\nn' + root + path + '\\n').join('');
    Bun.spawn = args => ({
      stdout: new Blob([args[0] === '/bin/ps' ? args.includes('pid=,args=') ? commands : ps : args.includes('cwd,1,2') ? files : 'p100\\ncpython\\nn127.0.0.1:8481\\n']).stream(),
      exited: Promise.resolve(0), kill() {}
    });
    const monitor = new Monitor([{ id: 'old', name: 'Old discovery', path: root + paths[0], source: 'discovered', stack: [], services: [] }]);
    await monitor.scan();
    console.log(JSON.stringify({ error: monitor.snapshot.error, paths: monitor.snapshot.projects.map(project => project.path).sort(), taskPortProject: monitor.snapshot.ports.find(port => port.port === 8481)?.projectId ?? null }));
    await monitor.stop();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  const root = (await import('node:os')).homedir() + '/projects/'
  expect(JSON.parse(output)).toEqual({
    error: null,
    paths: [root + 'panel-outside-fixture', root + 'work'].sort(),
    taskPortProject: null,
  })
})

test('discovers portless workers, preserves identity on restart and excludes tools and owned children', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const store = new URL('../src/store.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { Store } from ${JSON.stringify(store)};
    import { homedir } from 'node:os';
    const root = homedir() + '/projects/';
    const configured = { id: 'known', name: 'Known', path: root + 'panel-known-fixture', stack: [], services: [], source: 'configured' };
    const owned = { id: 'owned', name: 'Owned', path: root + 'panel-owned-fixture', stack: [], services: [{ id: 'worker', name: 'Worker', kind: 'worker', runtime: 'Python', launchd: 'fixture.worker' }] };
    const store = new Store(':memory:', [configured, owned]);
    let phase = 0;
    Bun.spawn = args => {
      const pid = phase ? 110 : 100;
      const rows = [
        ...(phase < 2 ? [[pid, 1, '/usr/local/bin/node', 'node worker.js', 'panel-worker-fixture'], [pid + 1, pid, '/bin/python', 'python child.py', 'panel-worker-fixture']] : []),
        [200, 1, '/bin/zsh', 'zsh', 'panel-tools-fixture'],
        [201, 1, '/Applications/Codex.app/node', 'node helper.js', 'panel-tools-fixture'],
        [202, 1, '/usr/local/bin/node', 'node /tools/mcp/server.js', 'panel-tools-fixture'],
        [203, 1, '/usr/local/bin/node', 'node outside.js', null],
        [204, 1, '/usr/bin/curl', 'curl http://127.0.0.1', 'panel-tools-fixture'],
        [300, 1, '/bin/python', 'python owned.py', 'panel-owned-fixture'],
        [301, 300, '/bin/python', 'python child.py', 'panel-owned-fixture'],
        [400, 1, '/usr/local/bin/node', 'node server.js', 'panel-listener-fixture'],
        [401, 400, '/bin/python', 'python helper.py', 'panel-listener-fixture'],
        [500, 1, '/bin/python', 'python worker.py', 'panel-known-fixture']
      ];
      const ps = rows.map(([id, parent, exe]) => id + ' ' + parent + ' 1.0 1000 01:00 ' + exe).join('\\n');
      const commands = rows.map(([id, , , cmd]) => id + ' ' + cmd).join('\\n');
      const files = rows.map(([id, , , , dir]) => 'p' + id + '\\nfcwd\\ntDIR\\nn' + (dir ? root + dir : '/tmp/outside') + '\\nf1w\\ntREG\\nn' + root + (dir || 'unused') + '/worker.log\\n').join('');
      const sockets = 'p400\\ncnode\\nn127.0.0.1:8481\\n' + (phase === 1 ? 'p110\\ncnode\\nn127.0.0.1:8482\\n' : '');
      const output = args[0] === '/bin/launchctl' ? 'pid = 300' : args[0] === '/bin/ps' ? args.includes('pid=,args=') ? commands : ps : args.includes('cwd,1,2') ? files : sockets;
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const scan = async () => {
      const monitor = new Monitor(store.getConfigs(), async state => store.record(state));
      await monitor.scan(); await monitor.stop();
      if (monitor.snapshot.error) throw new Error(monitor.snapshot.error);
      return monitor.snapshot.projects;
    };
    const first = await scan();
    const worker = first.find(p => p.name === 'panel-worker-fixture');
    const identity = worker.services[0].id;
    phase = 1; const restarted = (await scan()).find(p => p.id === worker.id);
    phase = 2; const stopped = (await scan()).find(p => p.id === worker.id);
    console.log(JSON.stringify({
      names: first.map(p => p.name).sort(),
      first: { status: worker.status, pids: worker.services[0].pids, ports: worker.services[0].endpoints, logs: worker.services[0].logs.map(l => l.label) },
      restarted: { sameId: restarted.services[0].id === identity, count: restarted.services.length, status: restarted.status, pids: restarted.services[0].pids, ports: restarted.services[0].endpoints.map(e => e.port) },
      stopped: { count: stopped.services.length, status: stopped.status, pids: stopped.services[0].pids },
      listener: first.find(p => p.name === 'panel-listener-fixture').services.map(s => s.pids),
      owned: first.find(p => p.id === 'owned').services.map(s => s.pids),
      known: store.getConfigs().find(p => p.id === 'known').services.length
    }));
    store.close();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    names: ['Known', 'Owned', 'panel-listener-fixture', 'panel-worker-fixture'],
    first: { status: 'running', pids: [100, 101], ports: [], logs: ['worker.log'] },
    restarted: { sameId: true, count: 1, status: 'running', pids: [110, 111], ports: [8482] },
    stopped: { count: 1, status: 'stopped', pids: [] },
    listener: [[400, 401]],
    owned: [[300, 301]],
    known: 1,
  })
})

test('saved discoveries yield to main services without losing an independent process of the same runtime', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const store = new URL('../src/store.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { Store } from ${JSON.stringify(store)};
    import { homedir } from 'node:os';
    const root = homedir() + '/projects/panel-dedup-fixture';
    const project = { id: 'known', name: 'Known', path: root, stack: [], services: [] };
    const store = new Store(':memory:', [project]);
    let listening = false;
    const rows = [[100, 1, 'python'], [101, 100, 'python'], [200, 1, 'python'], [300, 1, 'bun'], [301, 300, 'bun']];
    Bun.spawn = args => {
      const ps = rows.map(([pid, parent, exe]) => pid + ' ' + parent + ' 1.0 1000 01:00 /bin/' + exe).join('\\n');
      const commands = rows.map(([pid, , exe]) => pid + ' ' + exe + ' server.js').join('\\n');
      const files = rows.map(([pid]) => 'p' + pid + '\\nfcwd\\ntDIR\\nn' + root + '\\n').join('');
      const sockets = listening ? 'p100\\ncpython\\nn127.0.0.1:8048\\np101\\ncpython\\nn127.0.0.1:8048\\np300\\ncbun\\nn127.0.0.1:3048\\n' : '';
      const output = args[0] === '/bin/launchctl' ? 'pid = ' + (args.at(-1).endsWith('fixture.api') ? 100 : 300) : args[0] === '/bin/ps' ? args.includes('pid=,args=') ? commands : ps : args.includes('cwd,1,2') ? files : sockets;
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const initial = new Monitor([project], async snapshot => store.record(snapshot));
    await initial.scan(); await initial.stop();
    const discovered = store.getConfigs()[0].services;
    const services = [...discovered,
      { id: 'pid-100', name: 'Python', kind: 'discovered', runtime: 'Python', port: 8048 },
      { id: 'web', name: 'Frontend', kind: 'web', runtime: 'Bun', port: 3048, launchd: 'fixture.web' },
      { id: 'api', name: 'API', kind: 'api', runtime: 'Python', port: 8048, launchd: 'fixture.api' }
    ];
    listening = true;
    const results = [];
    for (const ordered of [services, [...services].reverse()]) {
      const monitor = new Monitor([{ ...project, services: ordered }]);
      await monitor.scan(); await monitor.stop();
      if (monitor.snapshot.error) throw new Error(monitor.snapshot.error);
      const current = monitor.snapshot.projects[0];
      const pids = current.services.flatMap(s => s.pids);
      results.push({
        api: current.services.find(s => s.id === 'known:api').pids,
        web: current.services.find(s => s.id === 'known:web').pids,
        extra: current.services.filter(s => s.kind === 'discovered').map(s => ({ pids: s.pids, cpu: s.cpuPercent, memory: s.memoryBytes, ports: s.endpoints })),
        duplicatePids: pids.length - new Set(pids).size,
        cpu: current.cpuPercent, memory: current.memoryBytes,
        ports: monitor.snapshot.ports.map(p => [p.port, p.serviceId])
      });
    }
    console.log(JSON.stringify({ discovered: discovered.length, results }));
    store.close();
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  const expected = {
    api: [100, 101],
    web: [300, 301],
    extra: [{ pids: [200], cpu: 1, memory: 1024000, ports: [] }],
    duplicatePids: 0,
    cpu: 5,
    memory: 5120000,
    ports: [
      [3048, 'known:web'],
      [8048, 'known:api'],
    ],
  }
  expect(JSON.parse(output)).toEqual({ discovered: 2, results: [expected, expected] })
})

test('owned database children get separate metrics across PID and port changes without claiming an independent database', async () => {
  const scanner = new URL('../src/scanner.ts', import.meta.url).pathname
  const fixture = `
    import { Monitor } from ${JSON.stringify(scanner)};
    import { homedir } from 'node:os';
    const root = homedir() + '/projects/panel-database-fixture';
    let phase = 0;
    Bun.spawn = args => {
      const rows = [[100, 1, 'node', 1000], [101, 100, 'node', 1000], [300, 1, 'mongod', 2000], ...(phase < 2 ? [[200 + phase, 100, 'mongod', 4096]] : [])];
      const ps = rows.map(([pid, parent, exe, rss]) => pid + ' ' + parent + ' 1.0 ' + rss + ' 01:00 /opt/local/' + exe).join('\\n');
      const commands = rows.map(([pid, , exe]) => pid + ' ' + exe).join('\\n');
      const files = rows.map(([pid]) => 'p' + pid + '\\nfcwd\\ntDIR\\nn' + root + '\\n').join('');
      const sockets = phase < 2 ? 'p' + (200 + phase) + '\\ncmongod\\nn127.0.0.1:' + (55000 + phase) + '\\n' : '';
      const output = args[0] === '/bin/launchctl' ? 'pid = 100' : args[0] === '/bin/ps' ? args.includes('pid=,args=') ? commands : ps : args.includes('cwd,1,2') ? files : sockets;
      return { stdout: new Blob([output]).stream(), exited: Promise.resolve(0), kill() {} };
    };
    const services = [
      { id: 'api', name: 'API', kind: 'api', runtime: 'Node.js', launchd: 'fixture.api' },
      { id: 'mongo', name: 'MongoDB', kind: 'database', runtime: 'MongoDB' }
    ];
    const results = [];
    for (phase = 0; phase < 3; phase++) for (const ordered of [services, [...services].reverse()]) {
      const monitor = new Monitor([{ id: 'p', name: 'Project', path: root, stack: [], services: ordered }]);
      await monitor.scan(); await monitor.stop();
      if (monitor.snapshot.error) throw new Error(monitor.snapshot.error);
      const project = monitor.snapshot.projects[0], api = project.services.find(s => s.id === 'p:api'), mongo = project.services.find(s => s.id === 'p:mongo');
      const pids = project.services.flatMap(s => s.pids);
      results.push({ api: api.pids, apiMemory: api.memoryBytes, mongo: mongo.pids, mongoMemory: mongo.memoryBytes, mongoStatus: mongo.status,
        ports: mongo.endpoints.map(e => e.port), independent: project.services.find(s => s.pids.includes(300)).pids,
        duplicatePids: pids.length - new Set(pids).size, totalMemory: project.memoryBytes });
    }
    console.log(JSON.stringify(results));
  `
  const child = Bun.spawn([process.execPath, '--eval', fixture], { stdout: 'pipe', stderr: 'pipe' })
  const output = await child.stdout.text(),
    error = await child.stderr.text()
  expect(await child.exited, error).toBe(0)
  expect(JSON.parse(output)).toEqual(
    [0, 1, 2].flatMap((phase) =>
      Array(2).fill({
        api: [100, 101],
        apiMemory: 2048000,
        mongo: phase < 2 ? [200 + phase] : [],
        mongoMemory: phase < 2 ? 4194304 : 0,
        mongoStatus: phase < 2 ? 'listening' : 'stopped',
        ports: phase < 2 ? [55000 + phase] : [],
        independent: [300],
        duplicatePids: 0,
        totalMemory: phase < 2 ? 8290304 : 4096000,
      }),
    ),
  )
})
