import { mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import {
  latestProjectFile,
  logTimestamp,
  MAX_LOG_BYTES,
  parseLogLine,
  projectLogs,
  redact,
  tailLog,
} from '../src/logs.ts'

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((p) => rm(p, { recursive: true, force: true })))
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'local-panel-test-'))
  folders.push(root)
  return { id: 'test:source', label: 'server.log', root, path: join(root, 'server.log') }
}

test('masks credentials while preserving useful log text', () => {
  const input =
    'GET /api?access_token=secret123&ok=1\n{"password":"two words","api_key":"private","message":"ready"}\nAuthorization: Bearer secret.abc\nCookie: session=private; csrf=private\n2026-11-11T10:00:00Z INFO Cookie: preference=en; sid=SYNTHETIC_SESSION_SECRET\n{"headers":{"set-cookie":["sid=SYNTHETIC_ARRAY_SECRET","csrf=SYNTHETIC_ARRAY_SECRET"]}}\npostgres://user:password@localhost/db'
  const result = redact(input)
  for (const secret of [
    'secret123',
    'two words',
    'private',
    'secret.abc',
    'user:password',
    'SYNTHETIC_SESSION_SECRET',
    'SYNTHETIC_ARRAY_SECRET',
  ])
    expect(result).not.toContain(secret)
  expect(result).toContain('ready')
  expect(result).toContain('ok=1')
})

test('bounds reads and handles replacement on log rotation', async () => {
  const source = await fixture()
  await writeFile(source.path, 'x'.repeat(MAX_LOG_BYTES + 100) + '\none\ntwo\n')
  const tail = await tailLog(source, 2)
  expect(tail.lines).toEqual(['one', 'two'])
  expect(tail.truncated).toBe(true)
  await rm(source.path)
  await writeFile(source.path, 'fresh\n')
  expect((await tailLog(source)).lines).toEqual(['fresh'])
})

test('rejects a source redirected outside its project and .env files', async () => {
  const source = await fixture()
  const other = await fixture()
  await writeFile(other.path, 'private')
  await symlink(other.path, source.path)
  await expect(tailLog(source)).rejects.toThrow('за пределами проекта')
  await expect(tailLog({ ...source, path: join(source.root, '.env') })).rejects.toThrow(
    'не является логом',
  )
  await expect(tailLog(source, 501)).rejects.toThrow('1 до 500')
  await rm(source.path)
  await writeFile(join(source.root, '.env'), 'UNLABELLED_CREDENTIAL=private')
  await symlink(join(source.root, '.env'), source.path)
  await expect(tailLog(source)).rejects.toThrow('не является логом')
  await rm(source.path)
  await writeFile(join(source.root, '.ENV.production'), 'UNLABELLED_CREDENTIAL=private')
  await symlink(join(source.root, '.ENV.production'), source.path)
  await expect(tailLog(source)).rejects.toThrow('не является логом')
})

test('a missing source is distinguished from an empty existing log', async () => {
  const source = await fixture()
  expect((await tailLog(source)).missing).toBe(true)
  await writeFile(source.path, '')
  expect((await tailLog(source)).missing).toBe(false)
})

test('unified log keeps stack traces together and does not invent timestamps', async () => {
  const source = await fixture()
  await writeFile(
    source.path,
    '2026-11-11T10:00:00Z ERROR request failed\n  at handler (app.ts:1)\n  at main (app.ts:2)\nplain event without time\n',
  )
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] }
  const result = await projectLogs(
    { id: 'p', services: [service] } as any,
    new Map([[source.id, source]]),
  )
  expect(result.entries).toHaveLength(2)
  expect(result.entries[0]!.text).toContain('at main')
  expect(result.entries[0]!.level).toBe('error')
  expect(result.entries[1]!.at).toBeNull()
  expect(
    parseLogLine(
      '{"occurred_at":"2026-11-11T10:00:00Z","level":"error","title":"failure","stack":"trace"}',
    ).text,
  ).toBe('failure\ntrace')
})

test('unified and individual logs report clipping even for short files', async () => {
  const source = await fixture()
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] }
  await writeFile(source.path, Array.from({ length: 550 }, (_, i) => `line ${i}`).join('\n'))
  const result = await projectLogs(
    { id: 'p', services: [service] } as any,
    new Map([[source.id, source]]),
    500,
  )
  expect(result.entries).toHaveLength(500)
  expect(result.truncated).toBe(true)
  await writeFile(source.path, 'x'.repeat(20000))
  expect((await tailLog(source)).truncated).toBe(true)
})

test('multiline header arrays are masked before individual or unified log splitting', async () => {
  const source = await fixture()
  await writeFile(
    source.path,
    "INFO headers: {\n  'set-cookie': [\n    'sid=SYNTHETIC_MULTILINE_SECRET',\n    'custom=SYNTHETIC_OTHER_SECRET; Path=/'\n  ]\n}\nready\n",
  )
  const tail = await tailLog(source)
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] }
  const combined = await projectLogs(
    { id: 'p', services: [service] } as any,
    new Map([[source.id, source]]),
  )
  for (const output of [tail.lines.join('\n'), combined.entries.map((e) => e.text).join('\n')]) {
    expect(output).not.toContain('SYNTHETIC_MULTILINE_SECRET')
    expect(output).not.toContain('SYNTHETIC_OTHER_SECRET')
    expect(output).toContain('[скрыто]')
    expect(output).toContain('ready')
  }
})

test('unified source limit is reported instead of implying completeness', async () => {
  const source = await fixture()
  await writeFile(source.path, 'ready\n')
  const files = new Map(
    Array.from({ length: 26 }, (_, i) => ['source-' + i, { ...source, id: 'source-' + i }]),
  )
  const service: any = {
    id: 'p:web',
    name: 'Web',
    logs: [...files.values()].map((s) => ({ id: s.id, label: s.label })),
  }
  const result = await projectLogs({ id: 'p', services: [service] } as any, files)
  expect(result.entries).toHaveLength(24)
  expect(result.truncated).toBe(true)
})

test('PostgreSQL timestamps and explicit severity are preserved without guessing a timezone', () => {
  expect(logTimestamp('2026-11-12 16:44:50.443 MSK [12] ERROR: failed')).toBe(
    '2026-11-12T13:44:50.443Z',
  )
  expect(logTimestamp('2026-11-12 16:44:50.443 UTC [12] LOG: checkpoint')).toBe(
    '2026-11-12T16:44:50.443Z',
  )
  expect(logTimestamp('2026-11-12 16:44:50.443 +0300 [12] LOG: checkpoint')).toBe(
    '2026-11-12T13:44:50.443Z',
  )
  expect(
    logTimestamp("2026-11-12 16:44:50.443 MSK [12] STATEMENT: SELECT '2020-01-01T00:00:00Z'"),
  ).toBe('2026-11-12T13:44:50.443Z')
  expect(logTimestamp('2026-11-12 16:44:50.443')).toBeNull()
  expect(parseLogLine('2026-11-12 16:44:50.443 MSK [12] LOG: failure counter reset').level).toBe(
    'info',
  )
  expect(
    parseLogLine('2026-11-12 16:44:50.443 MSK [12] db= app= PANIC: synthetic database interruption')
      .level,
  ).toBe('error')
  expect(
    parseLogLine(
      '2026-11-12 16:44:50.443 MSK [12] db=example_db app= WARNING: collation version mismatch',
    ).level,
  ).toBe('warn')
})

test('PostgreSQL details stay with their matching PID in unified and selected source logs', async () => {
  const source = await fixture()
  await writeFile(
    source.path,
    [
      '2026-11-12 16:44:50.443 MSK [12] ERROR: draft revisions are immutable',
      '2026-11-12 16:44:50.443 MSK [13] db=example_db app= WARNING: collation version mismatch',
      "2026-11-12 16:44:50.443 MSK [12] STATEMENT: UPDATE draft_revisions SET text='synthetic'",
      "\t'2000-01-01T00:00:00Z' AS payload",
      '2026-11-12 16:44:50.443 MSK [13] db=example_db app= HINT: refresh version',
      "\tSELECT 'error' AS diagnostic_example",
      '2026-11-12 16:44:50.444 MSK [12] db=example_db app=worker DETAIL: error_type is diagnostic data',
    ].join('\n'),
  )
  const service: any = {
    id: 'p:postgres',
    name: 'PostgreSQL',
    logs: [{ id: source.id, label: source.label }],
  }
  const result = await projectLogs(
    { id: 'p', services: [service] } as any,
    new Map([[source.id, source]]),
  )
  const tail = await tailLog(source)
  for (const entries of [result.entries, tail.entries]) {
    expect(entries).toHaveLength(3)
    expect(entries[0]!.at).toBe('2026-11-12T13:44:50.443Z')
    expect(entries[0]!.level).toBe('error')
    expect(entries[0]!.text).toContain('UPDATE draft_revisions')
    expect(entries[0]!.text).toContain('2000-01-01T00:00:00Z')
    expect(entries[0]!.text).not.toContain('refresh version')
    expect(entries[1]!.level).toBe('warn')
    expect(entries[1]!.text).toContain('refresh version')
    expect(entries[2]!.level).toBe('unknown')
  }
})

test('latest configured log follows new worker instances and keeps file confinement checks', async () => {
  const source = await fixture(),
    other = await fixture()
  const old = join(source.root, 'worker-old.important.jsonl'),
    fresh = join(source.root, 'worker-new.important.jsonl')
  await writeFile(old, 'old')
  await utimes(old, 1, 1)
  await writeFile(fresh, '{"level":"error","title":"current"}\n')
  expect(await latestProjectFile(source.root, 'worker-*.important.jsonl', 100000)).toBe(
    await realpath(fresh),
  )
  await writeFile(other.path, 'outside')
  const redirected = join(source.root, 'worker-redirected.important.jsonl')
  await symlink(other.path, redirected)
  await utimes(other.path, 2000000000, 2000000000)
  const selected = await latestProjectFile(source.root, 'worker-*.important.jsonl', 120000)
  expect(selected).toBe(join(await realpath(source.root), 'worker-redirected.important.jsonl'))
  await expect(tailLog({ ...source, path: selected! })).rejects.toThrow('за пределами проекта')
})
