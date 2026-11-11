import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redact, tailLog, MAX_LOG_BYTES, parseLogLine, projectLogs } from '../src/logs.ts';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(p => rm(p, { recursive: true, force: true }))); });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'local-panel-test-'));
  folders.push(root);
  return { id: 'test:source', label: 'server.log', root, path: join(root, 'server.log') };
}

test('masks credentials while preserving useful log text', () => {
  const input = 'GET /api?access_token=secret123&ok=1\n{"password":"two words","api_key":"private","message":"ready"}\nAuthorization: Bearer secret.abc\nCookie: session=private; csrf=private\n2026-11-11T10:00:00Z INFO Cookie: preference=en; sid=SYNTHETIC_SESSION_SECRET\n{"headers":{"set-cookie":["sid=SYNTHETIC_ARRAY_SECRET","csrf=SYNTHETIC_ARRAY_SECRET"]}}\npostgres://user:password@localhost/db';
  const result = redact(input);
  for (const secret of ['secret123', 'two words', 'private', 'secret.abc', 'user:password', 'SYNTHETIC_SESSION_SECRET', 'SYNTHETIC_ARRAY_SECRET']) expect(result).not.toContain(secret);
  expect(result).toContain('ready');
  expect(result).toContain('ok=1');
});

test('bounds reads and handles replacement on log rotation', async () => {
  const source = await fixture();
  await writeFile(source.path, 'x'.repeat(MAX_LOG_BYTES + 100) + '\none\ntwo\n');
  const tail = await tailLog(source, 2);
  expect(tail.lines).toEqual(['one', 'two']);
  expect(tail.truncated).toBe(true);
  await rm(source.path);
  await writeFile(source.path, 'fresh\n');
  expect((await tailLog(source)).lines).toEqual(['fresh']);
});

test('rejects a source redirected outside its project and .env files', async () => {
  const source = await fixture();
  const other = await fixture();
  await writeFile(other.path, 'private');
  await symlink(other.path, source.path);
  await expect(tailLog(source)).rejects.toThrow('за пределами проекта');
  await expect(tailLog({ ...source, path: join(source.root, '.env') })).rejects.toThrow('не является логом');
  await expect(tailLog(source, 501)).rejects.toThrow('1 до 500');
  await rm(source.path);
  await writeFile(join(source.root, '.env'), 'UNLABELLED_CREDENTIAL=private');
  await symlink(join(source.root, '.env'), source.path);
  await expect(tailLog(source)).rejects.toThrow('не является логом');
  await rm(source.path);
  await writeFile(join(source.root, '.ENV.production'), 'UNLABELLED_CREDENTIAL=private');
  await symlink(join(source.root, '.ENV.production'), source.path);
  await expect(tailLog(source)).rejects.toThrow('не является логом');
});

test('a missing source is distinguished from an empty existing log', async () => {
  const source = await fixture();
  expect((await tailLog(source)).missing).toBe(true);
  await writeFile(source.path, '');
  expect((await tailLog(source)).missing).toBe(false);
});

test('unified log keeps stack traces together and does not invent timestamps', async () => {
  const source = await fixture();
  await writeFile(source.path, '2026-11-11T10:00:00Z ERROR request failed\n  at handler (app.ts:1)\n  at main (app.ts:2)\nplain event without time\n');
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] };
  const result = await projectLogs({ id: 'p', services: [service] } as any, new Map([[source.id, source]]));
  expect(result.entries).toHaveLength(2);
  expect(result.entries[0]!.text).toContain('at main');
  expect(result.entries[0]!.level).toBe('error');
  expect(result.entries[1]!.at).toBeNull();
  expect(parseLogLine('{"occurred_at":"2026-11-11T10:00:00Z","level":"error","title":"failure","stack":"trace"}').text).toBe('failure\ntrace');
});

test('unified and individual logs report clipping even for short files', async () => {
  const source = await fixture();
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] };
  await writeFile(source.path, Array.from({ length: 550 }, (_, i) => `line ${i}`).join('\n'));
  const result = await projectLogs({ id: 'p', services: [service] } as any, new Map([[source.id, source]]), 500);
  expect(result.entries).toHaveLength(500);
  expect(result.truncated).toBe(true);
  await writeFile(source.path, 'x'.repeat(20000));
  expect((await tailLog(source)).truncated).toBe(true);
});

test('multiline header arrays are masked before individual or unified log splitting', async () => {
  const source = await fixture();
  await writeFile(source.path, "INFO headers: {\n  'set-cookie': [\n    'sid=SYNTHETIC_MULTILINE_SECRET',\n    'custom=SYNTHETIC_OTHER_SECRET; Path=/'\n  ]\n}\nready\n");
  const tail = await tailLog(source);
  const service: any = { id: 'p:web', name: 'Web', logs: [{ id: source.id, label: source.label }] };
  const combined = await projectLogs({ id: 'p', services: [service] } as any, new Map([[source.id, source]]));
  for (const output of [tail.lines.join('\n'), combined.entries.map(e => e.text).join('\n')]) {
    expect(output).not.toContain('SYNTHETIC_MULTILINE_SECRET');
    expect(output).not.toContain('SYNTHETIC_OTHER_SECRET');
    expect(output).toContain('[скрыто]');
    expect(output).toContain('ready');
  }
});

test('unified source limit is reported instead of implying completeness', async () => {
  const source = await fixture(); await writeFile(source.path, 'ready\n');
  const files = new Map(Array.from({ length: 26 }, (_, i) => ['source-' + i, { ...source, id: 'source-' + i }]));
  const service: any = { id: 'p:web', name: 'Web', logs: [...files.values()].map(s => ({ id: s.id, label: s.label })) };
  const result = await projectLogs({ id: 'p', services: [service] } as any, files);
  expect(result.entries).toHaveLength(24);
  expect(result.truncated).toBe(true);
});
