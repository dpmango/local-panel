import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import { logTimestamp, parseLogLine, readProjectFile } from './logs.ts';
import type { Activity, ActivityConfig, Issue, ProjectConfig, Snapshot } from './types.ts';

const FILE_CACHE_MS = 15000;
const FAILURE_SAMPLES = 3;
const RESUME_GRACE_MS = 15000;
const latest = new Map<string, { checked: number; path: string | null }>();

async function latestFile(root: string, pattern: string, now: number): Promise<string | null> {
  const path = resolve(root, pattern);
  if (!basename(path).includes('*')) return path;
  const cached = latest.get(path);
  if (cached && now - cached.checked < FILE_CACHE_MS) return cached.path;
  const directory = await realpath(dirname(path));
  const actualRoot = await realpath(root);
  if (directory !== actualRoot && !directory.startsWith(actualRoot + sep)) throw new Error('Источник находится за пределами проекта');
  const [prefix, suffix] = basename(path).split('*');
  const names = (await readdir(directory)).filter(n => n.startsWith(prefix!) && n.endsWith(suffix!) && !n.startsWith('.env')).slice(0, 2000);
  const candidates = await Promise.all(names.map(async name => {
    const filename = resolve(directory, name);
    const info = await stat(filename).catch(() => null);
    return { filename, mtime: info?.isFile() ? info.mtimeMs : 0 };
  }));
  candidates.sort((a, b) => b.mtime - a.mtime);
  const selected = candidates[0]?.mtime ? candidates[0]!.filename : null;
  latest.set(path, { checked: now, path: selected });
  return selected;
}

export async function readActivity(root: string, config: ActivityConfig | undefined, now = Date.now()): Promise<Activity> {
  if (!config?.heartbeat && !config?.successLog) return { state: 'not-configured', heartbeatAt: null, lastSuccessAt: null, detail: 'Источник активности не настроен' };
  let heartbeatAt: string | null = null, lastSuccessAt: string | null = null;
  let state: Activity['state'] = 'unknown', detail = 'Нет данных об активности';
  if (config.heartbeat) {
    try {
      const path = await latestFile(root, config.heartbeat, now);
      if (path) {
        const data = await readProjectFile({ root, path }, 64 * 1024, false);
        if (!data.missing) {
          const record = JSON.parse(data.text);
          const value = (config.heartbeatField ?? 'updated_at').split('.').reduce((v, key) => v?.[key], record);
          heartbeatAt = logTimestamp(value);
          if (record.stopped) detail = 'Последний экземпляр завершён';
          else if (heartbeatAt) {
            const age = now - Date.parse(heartbeatAt);
            state = age < -60000 ? 'unknown' : age <= (config.maxAgeSeconds ?? 120) * 1000 ? 'ok' : 'stale';
            detail = state === 'ok' ? 'Свежий heartbeat' : state === 'stale' ? 'Heartbeat давно не обновлялся' : 'Время heartbeat находится в будущем';
          } else detail = 'В heartbeat нет достоверного времени';
        } else detail = 'Файл heartbeat ещё не создан';
      } else detail = 'Файл heartbeat не найден';
    } catch { detail = 'Источник heartbeat недоступен или имеет неверный формат'; }
  }
  if (config.successLog && config.successContains) {
    try {
      const path = await latestFile(root, config.successLog, now);
      if (path) {
        const data = await readProjectFile({ root, path }, 256 * 1024);
        for (const line of data.text.split(/\r?\n/)) {
          const parsed = parseLogLine(line);
          if ((parsed.code ? parsed.code === config.successContains : line.includes(config.successContains)) && parsed.at && Date.parse(parsed.at) <= now + 60000) lastSuccessAt = parsed.at;
        }
      }
    } catch {}
  }
  return { state, heartbeatAt, lastSuccessAt, detail };
}

export class HealthTracker {
  private lastScan = 0;
  private graceUntil = 0;
  private failures = new Map<string, number>();
  private active = new Map<string, Issue>();
  private successes = new Map<string, string>();
  constructor(issues: Issue[] = []) { for (const issue of issues) this.active.set(issue.id, issue); }

  async enrich(snapshot: Snapshot, config: ProjectConfig[], now = Date.now()) {
    if (!this.lastScan) this.graceUntil = now + RESUME_GRACE_MS;
    const resumed = this.lastScan > 0 && now - this.lastScan > snapshot.intervalMs * 3;
    if (resumed) { this.graceUntil = now + RESUME_GRACE_MS; this.failures.clear(); }
    this.lastScan = now;
    snapshot.resumedAt = resumed ? new Date(now).toISOString() : null;
    const activeKeys = new Set<string>();
    for (const project of snapshot.projects) {
      const pc = config.find(p => p.id === project.id);
      Object.assign(project, { favorite: pc?.favorite ?? false, hidden: pc?.hidden ?? false, group: pc?.group ?? '', quiet: pc?.quiet ?? false });
      project.issues = [];
      for (const service of project.services) {
        const sc = pc?.services.find(s => `${pc.id}:${s.id}` === service.id);
        service.expected = sc?.expected ?? 'manual';
        service.activity = await readActivity(project.path, sc?.activity, now);
        if (service.activity.lastSuccessAt) this.successes.set(service.id, service.activity.lastSuccessAt);
        else service.activity.lastSuccessAt = this.successes.get(service.id) ?? null;
        service.issues = [];
        service.control = { available: Boolean(sc?.control && sc.launchd), label: sc?.launchd ?? null, reason: sc?.control && sc.launchd ? null : 'Управление не разрешено в настройках компонента' };
        const conditions: [string, boolean, Issue['level'], string][] = [
          ['stopped', service.expected === 'running' && service.status === 'stopped', 'error', `${service.name}: ожидается работа, но процесс не найден`],
          ['http', service.pids.length > 0 && service.status === 'unavailable', 'error', `${service.name}: ${service.probe?.error ?? 'HTTP недоступен'}`],
          ['heartbeat', service.pids.length > 0 && (service.activity.state === 'stale' || service.activity.state === 'unknown' && this.active.has(`${service.id}:heartbeat`)), 'warning', `${service.name}: heartbeat давно не обновлялся`],
          ['activity-unavailable', service.pids.length > 0 && Boolean(sc?.activity?.heartbeat) && service.activity.state === 'unknown', 'warning', `${service.name}: источник heartbeat недоступен`],
          ['unexpected-running', service.expected === 'stopped' && service.pids.length > 0, 'warning', `${service.name}: работает, хотя ожидается остановка`],
        ];
        for (const [kind, failed, level, message] of conditions) {
          const id = `${service.id}:${kind}`;
          activeKeys.add(id);
          if (!failed) { this.failures.delete(id); this.active.delete(id); continue; }
          const count = (this.failures.get(id) ?? 0) + 1;
          this.failures.set(id, count);
          if (now >= this.graceUntil && count >= FAILURE_SAMPLES && !this.active.has(id)) this.active.set(id, { id, projectId: project.id, serviceId: service.id, level, message, since: new Date(now).toISOString() });
          const issue = this.active.get(id);
          if (issue) { service.issues.push(issue); project.issues.push(issue); }
        }
      }
      const active = project.services.some(s => s.pids.length > 0);
      const unexpected = project.services.some(s => s.status === 'unknown' || s.status === 'unavailable' || s.status === 'stopped' && s.expected === 'running' || (s.issues?.length ?? 0) > 0);
      project.status = !active ? 'stopped' : unexpected ? 'partial' : 'running';
    }
    for (const key of this.active.keys()) if (!activeKeys.has(key)) { this.active.delete(key); this.failures.delete(key); }
    snapshot.issues = snapshot.projects.filter(p => !p.hidden).flatMap(p => p.issues ?? []);
  }
}
