import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redact, tailLog, MAX_LOG_BYTES } from '../src/logs.ts';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(p => rm(p, { recursive: true, force: true }))); });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'local-panel-test-'));
  folders.push(root);
  return { id: 'test:source', label: 'server.log', root, path: join(root, 'server.log') };
}

test('masks credentials while preserving useful log text', () => {
  const input = 'GET /api?access_token=secret123&ok=1\n{"password":"two words","api_key":"private","message":"ready"}\nAuthorization: Bearer secret.abc\nCookie: session=private; csrf=private\npostgres://user:password@localhost/db';
  const result = redact(input);
  for (const secret of ['secret123', 'two words', 'private', 'secret.abc', 'user:password']) expect(result).not.toContain(secret);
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
});

test('a missing source is distinguished from an empty existing log', async () => {
  const source = await fixture();
  expect((await tailLog(source)).missing).toBe(true);
  await writeFile(source.path, '');
  expect((await tailLog(source)).missing).toBe(false);
});
