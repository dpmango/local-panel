import { Database } from 'bun:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { PanelError } from './errors.ts';
import { isSafeRelativePath, validateProject } from './config.ts';
import type { ControlOutcome, Expected, History, Issue, PanelEvent, ProjectConfig, Registry, Snapshot } from './types.ts';

const DAY = 24 * 60 * 60 * 1000;
const SAMPLE_INTERVAL = 30_000;
const OWN_ROOT = resolve(import.meta.dir, '..');
type EventInput = { projectId?: string | null; serviceId?: string | null; kind: string; level: 'info' | 'warning' | 'error'; message: string };
type Baseline = { services: Record<string, { projectId: string; name: string; status: string; pid: number | null; ports: string }>; issues: Record<string, { projectId: string; serviceId: string; level: 'warning' | 'error'; message: string; since?: string }>; resumedAt: string | null };
const STATUS: Record<string, string> = { responding: 'HTTP отвечает', listening: 'порт открыт', running: 'процесс работает', stopped: 'остановлен', unavailable: 'нет HTTP-ответа', unknown: 'нет данных' };

export class Store {
  private db: Database;
  private projectsRoot: string;
  private lastSample = new Map<string, number>();
  private lastSeen = new Map<string, number>();
  private baseline: Baseline | null;
  private collectorError: string | null;

  constructor(dbPath: string, seed: ProjectConfig[] = [], options: { projectsRoot?: string } = {}) {
    this.projectsRoot = options.projectsRoot ?? resolve(homedir(), 'projects');
    if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true, mode: 0o700 });
    this.db = new Database(dbPath, { create: true, strict: true });
    if (dbPath !== ':memory:') { chmodSync(dbPath, 0o600); this.db.run('PRAGMA journal_mode=WAL'); }
    this.db.run('PRAGMA busy_timeout=2000');
    this.db.run(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, config TEXT NOT NULL, last_seen INTEGER);
      CREATE TABLE IF NOT EXISTS samples (project_id TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, cpu REAL NOT NULL, memory INTEGER NOT NULL, status TEXT NOT NULL, PRIMARY KEY(project_id,at));
      CREATE INDEX IF NOT EXISTS samples_at ON samples(at);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, project_id TEXT, service_id TEXT, kind TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_at ON events(at);
      CREATE INDEX IF NOT EXISTS events_project_at ON events(project_id,at);
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, at INTEGER NOT NULL, result TEXT NOT NULL);
    `);
    this.db.transaction(() => {
      if (this.meta('seeded')) return;
      for (const project of seed) this.db.query('INSERT INTO projects(id,config) VALUES(?,?)').run(project.id, JSON.stringify({ ...project, source: project.source ?? 'configured' }));
      this.setMeta('revision', '1'); this.setMeta('seeded', '1');
    })();
    this.baseline = this.meta('baseline') ? JSON.parse(this.meta('baseline')!) : null;
    this.collectorError = this.meta('collector_error');
    for (const row of this.db.query('SELECT project_id, MAX(at) AS at FROM samples GROUP BY project_id').all() as any[]) this.lastSample.set(row.project_id, row.at);
    for (const row of this.db.query('SELECT id,last_seen FROM projects WHERE last_seen IS NOT NULL').all() as any[]) this.lastSeen.set(row.id, row.last_seen);
  }

  private meta(key: string): string | null { return (this.db.query('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | null)?.value ?? null; }
  private setMeta(key: string, value: string) { this.db.query('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  private bump() { this.setMeta('revision', String(Number(this.meta('revision') ?? 0) + 1)); }
  private checkRevision(revision: number) {
    if (!Number.isSafeInteger(revision) || revision !== Number(this.meta('revision'))) throw new PanelError('Настройки уже изменились. Обнови список проектов и повтори изменение.', 409);
  }
  get historySince(): string | null { return this.meta('history_since'); }
  getOpenIssues(): Issue[] { return Object.entries(this.baseline?.issues ?? {}).map(([id, issue]) => ({ ...issue, id, since: issue.since ?? this.historySince ?? new Date().toISOString() })); }
  getLastSeen(projectId: string): string | null { const at = this.lastSeen.get(projectId); return at === undefined ? null : new Date(at).toISOString(); }
  getConfigs(): ProjectConfig[] { return (this.db.query('SELECT config FROM projects ORDER BY rowid').all() as { config: string }[]).map(row => JSON.parse(row.config)); }
  getRegistry(): Registry { return { revision: Number(this.meta('revision')), projects: this.getConfigs() }; }

  async saveProject(input: unknown, revision: number, beforeCommit?: () => void): Promise<Registry> {
    const project = await validateProject(input, this.projectsRoot);
    this.db.transaction(() => {
      beforeCommit?.();
      this.checkRevision(revision);
      for (const other of this.getConfigs().filter(p => p.id !== project.id)) {
        if (other.path === project.path) throw new PanelError('Эта папка уже добавлена в панель', 409);
        const labels = new Set(other.services.map(s => s.launchd).filter(Boolean));
        if (project.services.some(s => s.launchd && labels.has(s.launchd))) throw new PanelError('Этот LaunchAgent уже связан с другим проектом', 409);
      }
      const existed = !!this.db.query('SELECT id FROM projects WHERE id=?').get(project.id);
      this.db.query('INSERT INTO projects(id,config) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config').run(project.id, JSON.stringify(project));
      this.bump();
      this.addEvent({ projectId: project.id, kind: 'project_configured', level: 'info', message: existed ? 'Настройки проекта обновлены' : 'Проект добавлен в панель' });
    })();
    return this.getRegistry();
  }

  deleteProject(id: string, revision: number): Registry {
    this.db.transaction(() => {
      this.checkRevision(revision);
      if (!this.db.query('SELECT id FROM projects WHERE id=?').get(id)) throw new PanelError('Проект не найден', 404);
      this.db.query('DELETE FROM projects WHERE id=?').run(id);
      this.bump();
      this.addEvent({ projectId: id, kind: 'project_removed', level: 'info', message: 'Настройка проекта удалена из панели' });
    })();
    this.lastSeen.delete(id);
    return this.getRegistry();
  }

  setExpected(projectId: string, qualifiedServiceId: string, expected: Expected): Registry {
    if (!['running', 'stopped', 'manual'].includes(expected)) throw new PanelError('Неизвестное ожидаемое состояние');
    this.db.transaction(() => {
      const project = this.getConfigs().find(p => p.id === projectId);
      const service = project?.services.find(s => `${projectId}:${s.id}` === qualifiedServiceId);
      if (!project || !service) throw new PanelError('Компонент не найден', 404);
      if (service.expected === expected) return;
      service.expected = expected;
      this.db.query('UPDATE projects SET config=? WHERE id=?').run(JSON.stringify(project), projectId);
      this.bump();
    })();
    return this.getRegistry();
  }

  addEvent(event: EventInput, now = Date.now()): PanelEvent {
    const row = this.db.query('INSERT INTO events(at,project_id,service_id,kind,level,message) VALUES(?,?,?,?,?,?) RETURNING id').get(now, event.projectId ?? null, event.serviceId ?? null, event.kind, event.level, event.message.slice(0, 1000)) as { id: number };
    return { ...event, id: row.id, at: new Date(now).toISOString(), projectId: event.projectId ?? null, serviceId: event.serviceId ?? null };
  }

  private discoveries(snapshot: Snapshot, now: number) {
    let changed = false;
    const existing = this.getConfigs();
    for (const project of snapshot.projects) {
      if (project.source !== 'discovered' || resolve(project.path) === OWN_ROOT) continue;
      let config = existing.find(p => p.id === project.id || p.path === project.path);
      if (config && config.source !== 'discovered') continue;
      const fresh = !config;
      if (!config) config = { id: project.id, name: project.name, path: project.path, stack: [...project.stack], services: [], source: 'discovered', favorite: false, hidden: false, quiet: false, group: '' };
      let projectChanged = fresh;
      for (const service of project.services) {
        const port = service.endpoints[0]?.port;
        const id = service.id.startsWith(project.id + ':') ? service.id.slice(project.id.length + 1) : '';
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || config.services.some(s => s.id === id || (port !== undefined && s.port === port)) || config.services.length >= 32) continue;
        const available = 24 - config.services.reduce((n, s) => n + (s.logs?.length ?? 0), 0);
        config.services.push({ id, name: service.name, kind: 'discovered', runtime: service.runtime, ...(port ? { port } : {}), logs: service.logs.map(l => l.label).filter(isSafeRelativePath).slice(0, Math.max(0, available)), expected: 'manual', control: false });
        projectChanged = true;
      }
      if (projectChanged) {
        this.db.query('INSERT INTO projects(id,config,last_seen) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config').run(config.id, JSON.stringify(config), now);
        if (fresh) { existing.push(config); this.addEvent({ projectId: config.id, kind: 'project_discovered', level: 'info', message: 'Новый локальный проект обнаружен' }, now); }
        changed = true;
      }
    }
    if (changed) this.bump();
  }

  record(snapshot: Snapshot, now = Date.now()): void {
    this.db.transaction(() => {
      if (snapshot.error) {
        if (snapshot.error !== this.collectorError) this.addEvent({ kind: 'monitor_error', level: 'error', message: snapshot.error }, now);
        this.collectorError = snapshot.error; this.setMeta('collector_error', snapshot.error);
        this.prune(now); return;
      }
      if (!snapshot.scannedAt) return;
      if (this.collectorError) this.addEvent({ kind: 'monitor_recovered', level: 'info', message: 'Сбор состояния восстановлен' }, now);
      this.collectorError = null;
      this.db.query('DELETE FROM meta WHERE key=?').run('collector_error');
      if (!this.historySince) this.setMeta('history_since', new Date(now).toISOString());
      this.discoveries(snapshot, now);
      const next: Baseline = { services: {}, issues: {}, resumedAt: snapshot.resumedAt ?? null };
      for (const project of snapshot.projects) {
        if (project.services.some(s => s.pids.length)) this.lastSeen.set(project.id, now);
        for (const service of project.services) {
          next.services[service.id] = { projectId: project.id, name: service.name, status: service.status, pid: service.pids[0] ?? null, ports: JSON.stringify(service.endpoints.map(e => [e.port, [...e.addresses].sort()]).sort((a, b) => Number(a[0]) - Number(b[0]))) };
          for (const issue of service.issues ?? []) next.issues[issue.id] = { projectId: project.id, serviceId: service.id, level: issue.level, message: issue.message, since: issue.since };
        }
        const previous = this.lastSample.get(project.id);
        if (previous === undefined || now < previous || now - previous >= SAMPLE_INTERVAL) {
          this.db.query('INSERT OR IGNORE INTO samples(project_id,name,at,cpu,memory,status) VALUES(?,?,?,?,?,?)').run(project.id, project.name, now, project.cpuPercent, project.memoryBytes, project.status);
          this.lastSample.set(project.id, now);
          this.db.query('UPDATE projects SET last_seen=? WHERE id=?').run(this.lastSeen.get(project.id) ?? null, project.id);
        }
      }
      const resumed = !!next.resumedAt && next.resumedAt !== this.baseline?.resumedAt;
      if (resumed) this.addEvent({ kind: 'monitor_resumed', level: 'info', message: 'Наблюдение возобновлено после перерыва' }, now);
      if (this.baseline && !resumed) {
        for (const [id, state] of Object.entries(next.services)) {
          const old = this.baseline.services[id];
          if (!old) continue;
          if (state.status !== old.status) this.addEvent({ projectId: state.projectId, serviceId: id, kind: 'status_changed', level: state.status === 'unavailable' ? 'warning' : 'info', message: `${state.name}: ${STATUS[old.status] ?? old.status} → ${STATUS[state.status] ?? state.status}` }, now);
          if (state.pid !== null && old.pid !== null && state.pid !== old.pid) this.addEvent({ projectId: state.projectId, serviceId: id, kind: 'process_replaced', level: 'info', message: `${state.name}: изменился основной процесс` }, now);
          if (state.ports !== old.ports) this.addEvent({ projectId: state.projectId, serviceId: id, kind: 'ports_changed', level: 'info', message: `${state.name}: изменились слушающие порты` }, now);
        }
        for (const [id, issue] of Object.entries(next.issues)) if (!this.baseline.issues[id]) this.addEvent({ ...issue, kind: 'issue_opened' }, now);
        for (const [id, issue] of Object.entries(this.baseline.issues)) if (!next.issues[id]) this.addEvent({ projectId: issue.projectId, serviceId: issue.serviceId, kind: 'issue_resolved', level: 'info', message: 'Проблема больше не наблюдается: ' + issue.message }, now);
      }
      const encoded = JSON.stringify(next);
      if (encoded !== JSON.stringify(this.baseline)) this.setMeta('baseline', encoded);
      this.baseline = next;
      this.prune(now);
    })();
  }

  private prune(now: number) {
    this.db.query('DELETE FROM samples WHERE at<?').run(now - DAY);
    this.db.query('DELETE FROM events WHERE at<?').run(now - DAY);
    this.db.query('DELETE FROM operations WHERE at<? OR id IN (SELECT id FROM operations ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 1000)').run(now - DAY);
  }

  history(projectId: string | undefined, hours = 24): History {
    if (![1, 6, 24].includes(hours)) throw new PanelError('История доступна за 1, 6 или 24 часа');
    const to = Date.now(), from = to - hours * 60 * 60 * 1000;
    const series: History['series'] = [];
    if (projectId) {
      const rows = this.db.query(`SELECT (s.at / 60000) * 60000 AS at, AVG(s.cpu) AS cpu, AVG(s.memory) AS memory, MAX(s.name) AS name,
        (SELECT latest.status FROM samples latest WHERE latest.project_id=s.project_id AND latest.at/60000=s.at/60000 AND latest.at<=? ORDER BY latest.at DESC LIMIT 1) AS status
        FROM samples s WHERE s.project_id=? AND s.at>=? AND s.at<=? GROUP BY s.at / 60000 ORDER BY at`).all(to, projectId, from, to) as any[];
      const name = this.getConfigs().find(p => p.id === projectId)?.name ?? rows.at(-1)?.name ?? projectId;
      series.push({ projectId, name, points: rows.map(r => ({ at: new Date(r.at).toISOString(), cpuPercent: Math.round(r.cpu * 10) / 10, memoryBytes: Math.round(r.memory), status: r.status })) });
    }
    const rows = (projectId
      ? this.db.query('SELECT * FROM events WHERE project_id=? AND at>=? AND at<=? ORDER BY at DESC,id DESC LIMIT 200').all(projectId, from, to)
      : this.db.query('SELECT * FROM events WHERE at>=? AND at<=? ORDER BY at DESC,id DESC LIMIT 200').all(from, to)) as any[];
    return { since: this.historySince, from: new Date(from).toISOString(), to: new Date(to).toISOString(), series, events: rows.map(r => ({ id: r.id, at: new Date(r.at).toISOString(), projectId: r.project_id, serviceId: r.service_id, kind: r.kind, level: r.level, message: r.message })) };
  }

  getOperation(operationId: string): ControlOutcome | null {
    const row = this.db.query('SELECT result FROM operations WHERE id=? AND at>=?').get(operationId, Date.now() - DAY) as { result: string } | null;
    return row ? JSON.parse(row.result) : null;
  }
  putOperation(result: ControlOutcome): void {
    this.db.transaction(() => {
      const previous = this.getOperation(result.operationId);
      if (previous && (previous.status !== 'pending' || result.status === 'pending')) return;
      this.db.query('INSERT INTO operations(id,at,result) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,result=excluded.result').run(result.operationId, Date.now(), JSON.stringify(result));
      this.prune(Date.now());
    })();
  }
  close(): void { this.db.close(); }
}
