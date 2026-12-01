import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'

import { parseComposeContainers } from '../src/docker.ts'
import { startServer } from '../src/server.ts'
import type { Snapshot } from '../src/types.ts'

const workingDirectory = '/Users/example/projects/Example Project'
const row = (
  name: string,
  state: string,
  status: string,
  ports = '',
  oneoff = 'False',
  cwd = workingDirectory,
) =>
  [
    createHash('sha256').update(name).digest('hex'),
    name,
    state,
    status,
    ports,
    'example',
    name,
    cwd,
    oneoff,
  ]
    .map((value) => JSON.stringify(value))
    .join('\t')

test('reads stable Compose metadata, health and published TCP bindings from Docker discovery', () => {
  const containers = parseComposeContainers(
    [
      row(
        'api',
        'running',
        'Up 5 minutes (healthy)',
        '127.0.0.1:8080->80/tcp, [::]:8000-8002->9000-9002/tcp, 3306/tcp, 0.0.0.0:5353->53/udp',
      ),
      row('worker', 'running', 'Up 10 seconds (health: starting)'),
      row('database', 'exited', 'Exited (0) 1 minute ago'),
      row('manual-task', 'running', 'Up 1 minute', '', 'True'),
      row('missing-directory', 'running', 'Up 1 minute', '', 'False', ''),
    ].join('\n'),
  )
  expect(
    containers.map(({ service, state, health, publishedTcp }) => ({
      service,
      state,
      health,
      publishedTcp,
    })),
  ).toEqual([
    {
      service: 'api',
      state: 'running',
      health: 'healthy',
      publishedTcp: ['127.0.0.1:8080->80/tcp', '[::]:8000-8002->9000-9002/tcp'],
    },
    { service: 'worker', state: 'running', health: 'starting', publishedTcp: [] },
    { service: 'database', state: 'stopped', health: null, publishedTcp: [] },
  ])
  expect(containers.every((value) => value.workingDirectory === workingDirectory)).toBe(true)
})

test('exposes a Compose-only project without inventing host metrics', async () => {
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'panel-compose-')))
  const projectsRoot = join(temporary, 'projects'),
    project = join(projectsRoot, 'compose-demo')
  const cliPath = join(temporary, 'docker'),
    socketPath = join(temporary, 'docker.sock')
  const docker = createServer()
  const env = { PATH: process.env.PATH, DOCKER_HOST: process.env.DOCKER_HOST }
  const spawn = Bun.spawn
  let app: Awaited<ReturnType<typeof startServer>> | undefined
  try {
    await mkdir(project, { recursive: true })
    await mkdir(join(project, '.git'))
    await symlink(temporary, join(projectsRoot, 'outside'))
    await new Promise<void>((ready, reject) => {
      docker.once('error', reject)
      docker.listen(socketPath, ready)
    })
    await writeFile(
      cliPath,
      `#!/bin/sh
[ "$1 $2 $3 $4 $5 $6" = "--config /var/empty --host unix://${socketPath} container ls" ] || exit 42
/bin/cat <<'CONTAINERS'
${row('app', 'running', 'Up 10 seconds (healthy)', '127.0.0.1:8080->80/tcp', 'False', project)}
${row('worker', 'running', 'Up 10 seconds (healthy)', '', 'False', project)}
${row('outside', 'running', 'Up 10 seconds', '', 'False', join(projectsRoot, 'outside'))}
CONTAINERS
`,
      { mode: 0o700 },
    )
    process.env.PATH = `${temporary}:${env.PATH ?? ''}`
    process.env.DOCKER_HOST = `unix://${socketPath}`
    Bun.spawn = new Proxy(spawn, {
      apply(target, receiver, args) {
        const command: unknown = args[0]
        if (
          Array.isArray(command) &&
          command[0] === '/bin/ps' &&
          command.includes('pid=,ppid=,pcpu=,rss=,etime=,comm=')
        ) {
          const proxy =
            '2000000 1 0 1024 01:00 /Applications/Docker.app/Contents/MacOS/com.docker.backend'
          return Reflect.apply(target, receiver, [
            ['/usr/bin/printf', '%s', proxy],
            ...args.slice(1),
          ])
        }
        if (
          Array.isArray(command) &&
          command[0] === '/usr/sbin/lsof' &&
          command.includes('-sTCP:LISTEN')
        ) {
          const listeners = 'p2000000\nccom.docker.backend\nn127.0.0.1:8080\nn127.0.0.2:8080\n'
          return Reflect.apply(target, receiver, [
            ['/usr/bin/printf', '%s', listeners],
            ...args.slice(1),
          ])
        }
        return Reflect.apply(target, receiver, args)
      },
    })
    app = await startServer(0, {
      projectsRoot,
      dbPath: join(temporary, 'panel.sqlite'),
      seed: [],
      softwareNetwork: false,
    })
    await app.monitor.scan(false)
    const url = `http://127.0.0.1:${app.server.port}`
    const snapshot = (await (await fetch(url + '/api/snapshot')).json()) as Snapshot
    expect(snapshot.projects).toHaveLength(1)
    const [observed] = snapshot.projects
    expect(observed).toMatchObject({ name: 'compose-demo', status: 'running', services: [] })
    expect(observed?.containers).toMatchObject([
      {
        service: 'app',
        state: 'running',
        health: 'healthy',
        publishedTcp: ['127.0.0.1:8080->80/tcp'],
      },
      { service: 'worker', state: 'running', health: 'healthy', publishedTcp: [] },
    ])
    expect(snapshot.ports.filter((port) => port.port === 8080)).toMatchObject([
      {
        addresses: ['127.0.0.1'],
        category: 'project',
        projectId: observed?.id,
        process: 'com.docker.backend',
        serviceId: null,
      },
      { addresses: ['127.0.0.2'], category: 'infrastructure', projectId: null },
    ])
    const history = app.store.history(observed!.id, 24)
    expect(history.series[0]?.peaks).toBeNull()
    expect(history.series[0]?.points.map((point) => point.status)).toEqual(['unknown'])
    await new Promise<void>((done, reject) =>
      docker.close((error) => (error ? reject(error) : done())),
    )
    await app.monitor.scan()
    expect(app.monitor.snapshot.projects[0]).toMatchObject({
      status: 'unknown',
      containers: [
        { service: 'app', state: 'unknown', publishedTcp: [] },
        { service: 'worker', state: 'unknown' },
      ],
    })
  } finally {
    await app?.stop()
    Bun.spawn = spawn
    if (docker.listening) await new Promise<void>((done) => docker.close(() => done()))
    for (const key of Object.keys(env) as (keyof typeof env)[]) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
    await rm(temporary, { recursive: true, force: true })
  }
})
