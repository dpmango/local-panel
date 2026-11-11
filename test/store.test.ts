import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { HealthTracker } from '../src/activity.ts';
import type { ProjectConfig, Snapshot, ControlResult, ControlOutcome } from '../src/types.ts';
import { PanelError } from '../src/errors.ts';

const folders: string[] = [], stores: Store[] = [];
afterEach(async () => { for (const store of stores.splice(0)) store.close(); await Promise.all(folders.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture(file = false) {
  const root = await mkdtemp(join(tmpdir(), 'panel-store-')); folders.push(root);
  const path = join(root, 'app'); await mkdir(path);
  const project: ProjectConfig = { id: 'app', name: 'Application', path, stack: ['Bun'], services: [{ id: 'web', name: 'Web', kind: 'web', runtime: 'Bun', port: 8481, logs: ['server.log'], expected: 'manual' }] };
  const dbPath = file ? join(root, 'panel.sqlite') : ':memory:';
  const store = new Store(dbPath, [project], { projectsRoot: root }); stores.push(store);
  return { root, project, store, dbPath };
}
function snapshot(project: ProjectConfig, at: number, cpu = 1, pid: number | null = 10): Snapshot {
  return { scannedAt: new Date(at).toISOString(), scanning: false, intervalMs: 5000, error: null, ports: [], projects: [{ ...project, source: project.source ?? 'configured', temporary: false, status: pid ? 'running' : 'stopped', cpuPercent: cpu, memoryBytes: cpu * 1000, services: [{ id: `${project.id}:web`, name: 'Web', kind: 'web', runtime: 'Bun', status: pid ? 'responding' : 'stopped', pids: pid ? [pid] : [], endpoints: pid ? [{ port: 8481, addresses: ['127.0.0.1'], scope: 'local' }] : [], cpuPercent: cpu, memoryBytes: cpu * 1000, uptime: null, url: null, probe: null, logs: [] }] }] };
}

test('seed runs once and registry edits survive reopening, including an empty registry', async () => {
  const { root, project, store, dbPath } = await fixture(true);
  const registry = await store.saveProject({ ...project, name: 'Renamed', favorite: true, group: 'Work' }, store.getRegistry().revision);
  expect(registry.projects[0]!.name).toBe('Renamed');
  store.close();
  const reopened = new Store(dbPath, [{ ...project, name: 'Seed again' }], { projectsRoot: root }); stores.push(reopened);
  expect(reopened.getConfigs()[0]!.favorite).toBe(true);
  reopened.deleteProject(project.id, reopened.getRegistry().revision);
  reopened.close();
  const empty = new Store(dbPath, [project], { projectsRoot: root }); stores.push(empty);
  expect(empty.getConfigs()).toEqual([]);
});

test('concurrent edits cannot overwrite each other and labels stay unique', async () => {
  const { root, project, store } = await fixture();
  const revision = store.getRegistry().revision;
  const edits = await Promise.allSettled([store.saveProject({ ...project, name: 'A' }, revision), store.saveProject({ ...project, name: 'B' }, revision)]);
  expect(edits.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(edits.filter(result => result.status === 'rejected')).toHaveLength(1);
  const next = structuredClone(store.getConfigs()[0]!); next.services[0]!.launchd = 'local.fixture';
  await store.saveProject(next, store.getRegistry().revision);
  const path = join(root, 'second'); await mkdir(path);
  await expect(store.saveProject({ ...next, id: 'second', path }, store.getRegistry().revision)).rejects.toThrow('LaunchAgent');
});

test('a guard rechecks a control that started during validation and prevents the commit', async () => {
  const { project, store } = await fixture();
  const before = store.getRegistry();
  let busy = false;
  const pending = store.saveProject({ ...project, name: 'Changed' }, before.revision, () => {
    if (busy) throw new PanelError('Операция со службой уже выполняется', 409);
  });
  busy = true;
  await expect(pending).rejects.toThrow('Операция со службой');
  expect(store.getRegistry()).toEqual(before);
  expect(store.history(undefined).events).toEqual([]);
});

test('records only real samples, buckets by minute, prunes 24h and avoids descendant-PID noise', async () => {
  const { project, store } = await fixture();
  expect(store.history(project.id).series[0]!.points).toEqual([]);
  const at = Math.floor(Date.now() / 60000) * 60000 - 120000 + 1000;
  store.record(snapshot(project, at, 1), at);
  const second = snapshot(project, at + 10000, 9); second.projects[0]!.services[0]!.pids.push(11);
  store.record(second, at + 10000);
  store.record(snapshot(project, at + 40000, 3), at + 40000);
  const history = store.history(project.id);
  expect(history.series[0]!.points).toHaveLength(1);
  expect(history.series[0]!.points[0]!.cpuPercent).toBe(2);
  expect(history.events).toEqual([]);
  store.record(snapshot(project, at + 45000, 3, 12), at + 45000);
  store.record(snapshot(project, at + 46000, 3, 12), at + 46000);
  expect(store.history(project.id).events.filter(e => e.kind === 'process_replaced')).toHaveLength(1);
  const future = Date.now() + 25 * 60 * 60 * 1000;
  store.record(snapshot(project, future), future);
  expect(store.history(project.id).series[0]!.points).toEqual([]);
  expect(store.history(project.id).events).toEqual([]);
});

test('preserves discovered projects and user preferences after the listener stops', async () => {
  const { project, store } = await fixture();
  store.deleteProject(project.id, store.getRegistry().revision);
  const at = Date.now() - 1000;
  const auto = { ...project, source: 'discovered' as const };
  store.record(snapshot(auto, at), at);
  const config = store.getConfigs()[0]!;
  expect(config.services[0]!.port).toBe(8481);
  expect(config.services[0]!.control).toBe(false);
  const edited = await store.saveProject({ ...config, name: 'Saved auto', favorite: true, quiet: true }, store.getRegistry().revision);
  store.record(snapshot(auto, at + 100), at + 100);
  store.record({ ...snapshot(auto, at + 200), projects: [] }, at + 200);
  expect(store.getConfigs()[0]!.name).toBe('Saved auto');
  expect(store.getConfigs()[0]!.favorite).toBe(true);
  expect(store.getRegistry().revision).toBe(edited.revision);
  expect(store.getLastSeen(project.id)).not.toBeNull();
});

test('stores explicit expectations, deduplicates completed operations and resume events', async () => {
  const { project, store } = await fixture();
  store.setExpected(project.id, 'app:web', 'stopped');
  expect(store.getConfigs()[0]!.services[0]!.expected).toBe('stopped');
  const result: ControlResult = { operationId: crypto.randomUUID(), action: 'stop', status: 'done', message: 'Stopped', projectId: project.id, serviceId: 'app:web', expected: 'stopped' };
  store.putOperation(result); store.putOperation({ ...result, message: 'Changed' });
  expect(store.getOperation(result.operationId)).toEqual(result);
  const at = Date.now() - 1000;
  store.record(snapshot(project, at), at);
  const resumed = { ...snapshot(project, at + 100, 0, null), resumedAt: new Date(at + 100).toISOString() };
  store.record(resumed, at + 100); store.record(resumed, at + 200);
  const events = store.history(undefined).events;
  expect(events.filter(e => e.kind === 'monitor_resumed')).toHaveLength(1);
  expect(events.filter(e => e.kind === 'status_changed')).toHaveLength(0);
});

test('a pending claim survives reopening and can become an immutable failed outcome', async () => {
  const { root, project, store, dbPath } = await fixture(true);
  const identity = { operationId: crypto.randomUUID(), action: 'restart' as const, projectId: project.id, serviceId: 'app:web' };
  const pending: ControlOutcome = { ...identity, status: 'pending', message: 'Выполняется', statusCode: 409 };
  store.putOperation(pending); store.close();
  const reopened = new Store(dbPath, [], { projectsRoot: root }); stores.push(reopened);
  expect(reopened.getOperation(identity.operationId)).toEqual(pending);
  const failed: ControlOutcome = { ...identity, status: 'failed', message: 'Проверка результата не прошла', statusCode: 502 };
  reopened.putOperation(failed);
  reopened.putOperation({ ...identity, status: 'done', message: 'Changed', expected: 'running' });
  reopened.putOperation(pending);
  expect(reopened.getOperation(identity.operationId)).toEqual(failed);
  reopened.close();
  const final = new Store(dbPath, [], { projectsRoot: root }); stores.push(final);
  expect(final.getOperation(identity.operationId)).toEqual(failed);
});

test('issue history records opening and recovery once rather than on every poll', async () => {
  const { project, store } = await fixture();
  const at = Date.now() - 1000;
  store.record(snapshot(project, at), at);
  const problem = snapshot(project, at + 100);
  problem.projects[0]!.services[0]!.issues = [{ id: 'app:web:heartbeat', projectId: 'app', serviceId: 'app:web', level: 'warning', message: 'Heartbeat устарел', since: new Date(at + 100).toISOString() }];
  store.record(problem, at + 100); store.record(problem, at + 200);
  store.record(snapshot(project, at + 300), at + 300);
  store.record(snapshot(project, at + 400), at + 400);
  const events = store.history(project.id).events;
  expect(events.filter(e => e.kind === 'issue_opened')).toHaveLength(1);
  expect(events.filter(e => e.kind === 'issue_resolved')).toHaveLength(1);
});

test('an HTTP outage keeps its original issue across panel restart and startup grace', async () => {
  const { root, project, store, dbPath } = await fixture(true);
  const tracker = new HealthTracker(), at = Date.now() - 60000;
  const healthy = snapshot(project, at);
  await tracker.enrich(healthy, [project], at); store.record(healthy, at);
  const unavailable = (time: number) => {
    const value = snapshot(project, time);
    Object.assign(value.projects[0]!.services[0]!, { status: 'unavailable', probe: { code: null, latencyMs: null, error: 'HTTP timeout' } });
    return value;
  };
  for (const offset of [5000, 10000, 15000, 20000]) {
    const value = unavailable(at + offset);
    await tracker.enrich(value, [project], at + offset); store.record(value, at + offset);
  }
  const original = store.getOpenIssues()[0]!;
  expect(original.id).toBe('app:web:http');
  store.close();
  const reopened = new Store(dbPath, [], { projectsRoot: root }); stores.push(reopened);
  const resumed = unavailable(at + 25000);
  await new HealthTracker(reopened.getOpenIssues()).enrich(resumed, [project], at + 25000);
  reopened.record(resumed, at + 25000);
  expect(resumed.issues).toEqual([original]);
  expect(reopened.getOpenIssues()[0]!.since).toBe(original.since);
  expect(reopened.history(project.id).events.filter(e => e.kind === 'issue_resolved')).toHaveLength(0);
});
