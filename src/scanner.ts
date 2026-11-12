import { cpus, homedir, totalmem } from 'node:os';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Endpoint, Port, Probe, Project, ProjectConfig, Service, Snapshot } from './types.ts';
import { latestProjectFile, type LogFile } from './logs.ts';
import { runCommand as command, stopCommands } from './system.ts';
import { isTaskPath } from './config.ts';

const INTERVAL_MS = 5000;
const PROJECTS_ROOT = resolve(homedir(), 'projects');
const OWN_ROOT = resolve(import.meta.dir, '..');
type Proc = { pid: number; parent: number; cpu: number; memory: number; uptime: string; executable: string };
type Listener = { pid: number; name: string; address: string; port: number };
type Files = { cwd: string; logs: string[] };

export function parseProcesses(text: string): Map<number, Proc> {
  const result = new Map<number, Proc>();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    result.set(pid, { pid, parent: Number(m[2]), cpu: Number(m[3]!.replace(',', '.')), memory: Number(m[4]) * 1024, uptime: m[5]!, executable: m[6]! });
  }
  return result;
}

export function parseListeners(text: string): Listener[] {
  const listeners: Listener[] = [];
  let pid = 0, name = '';
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'c') name = line.slice(1);
    else if (line[0] === 'n') {
      const match = line.slice(1).match(/^(.*):(\d+)$/);
      if (!match || !pid) continue;
      const key = `${pid}:${match[1]}:${match[2]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      listeners.push({ pid, name, address: match[1]!, port: Number(match[2]) });
    }
  }
  return listeners;
}

function parseFiles(text: string): Map<number, Files> {
  const result = new Map<number, Files>();
  let current: Files | undefined, fd = '', type = '';
  for (const line of text.split('\n')) {
    if (line[0] === 'p') { current = { cwd: '', logs: [] }; result.set(Number(line.slice(1)), current); }
    else if (line[0] === 'f') { fd = line.slice(1); type = ''; }
    else if (line[0] === 't') type = line.slice(1);
    else if (line[0] === 'n' && current) {
      if (fd === 'cwd') current.cwd = line.slice(1);
      else if (type === 'REG' && /^(1|2)(\D|$)/.test(fd)) current.logs.push(line.slice(1));
    }
  }
  return result;
}

export function descendants(pid: number, processes: Map<number, Proc>): number[] {
  if (!processes.has(pid)) return [];
  const ids = new Set([pid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of processes.values()) if (ids.has(p.parent) && !ids.has(p.pid)) { ids.add(p.pid); changed = true; }
  }
  return [...ids];
}

function runtime(name: string): string {
  if (/python/i.test(name)) return 'Python';
  if (/^bun(?:$|\s)/i.test(name)) return 'Bun';
  if (/node/i.test(name)) return 'Node.js';
  if (/postgres/i.test(name)) return 'PostgreSQL';
  if (/redis/i.test(name)) return 'Redis';
  if (/mongod/i.test(name)) return 'MongoDB';
  return name;
}
function backgroundProcess(proc: Proc, args: string): boolean {
  const name = basename(proc.executable);
  if (proc.pid === process.pid || proc.executable.includes('.app/') || /^(?:-?(?:zsh|bash|sh|fish)|ps|lsof|launchctl|git|rg|fd|ssh|sudo|sleep|caffeinate|codex|claude|node_repl)$/.test(name)) return false;
  if (/^\/(?:usr\/)?s?bin\//.test(proc.executable) && !/^(?:node|bun|deno|python[\d.]*|ruby|perl|php[\d.]*|java|dotnet)$/.test(name)) return false;
  return !/(?:\bmcp\b|[\w-]+-mcp\b|\bnode_repl\b|\b(?:codex|claude|tsserver|typescript-language-server)\b|\bbun\s+test\b)/i.test(args);
}
function backgroundId(cwd: string, executable: string): string {
  return `background-${createHash('sha256').update(JSON.stringify([cwd, executable])).digest('hex').slice(0, 12)}`;
}
function scope(addresses: string[]): Endpoint['scope'] {
  return addresses.every(a => a === 'localhost' || a === '[::1]' || a === '::1' || /^127\./.test(a)) ? 'local' : 'network';
}
function endpointsFor(listeners: Listener[]): Endpoint[] {
  const result = new Map<number, Set<string>>();
  for (const l of listeners) {
    if (!result.has(l.port)) result.set(l.port, new Set());
    result.get(l.port)!.add(l.address);
  }
  return [...result].map(([port, addresses]) => ({ port, addresses: [...addresses].sort(), scope: scope([...addresses]) }));
}
function metrics(pids: number[], processes: Map<number, Proc>) {
  const entries = pids.map(pid => processes.get(pid)).filter((p): p is Proc => !!p);
  return { cpuPercent: Math.round(entries.reduce((a, p) => a + p.cpu, 0) * 10) / 10, memoryBytes: entries.reduce((a, p) => a + p.memory, 0), uptime: entries[0]?.uptime ?? null };
}
function summarize(project: Project, processes: Map<number, Proc>) {
  const active = project.services.filter(s => !['stopped', 'unknown'].includes(s.status));
  project.status = project.services.length > 0 && project.services.every(s => s.status === 'unknown') ? 'unknown' : !active.length ? 'stopped' : project.services.some(s => ['stopped', 'unavailable', 'unknown'].includes(s.status)) ? 'partial' : 'running';
  const totals = metrics([...new Set(project.services.flatMap(s => s.pids))], processes);
  project.cpuPercent = totals.cpuPercent;
  project.memoryBytes = totals.memoryBytes;
}

async function probe(url: string): Promise<Probe> {
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:') return { code: null, latencyMs: null, error: 'Проверка допускается только на 127.0.0.1' };
  const start = performance.now();
  try {
    // Локальные пробы не должны уходить через HTTP_PROXY.
    const response = await fetch(url, { redirect: 'manual', proxy: false, signal: AbortSignal.timeout(1500) });
    await response.body?.cancel();
    return { code: response.status, latencyMs: Math.round(performance.now() - start), error: response.status < 400 || [401, 403].includes(response.status) ? null : `HTTP ${response.status}` };
  } catch { return { code: null, latencyMs: null, error: 'Нет HTTP-ответа за 1,5 секунды' }; }
}

const roots = new Map<string, string>();
async function projectRoot(cwd: string) {
  if (!cwd.startsWith(PROJECTS_ROOT + sep) || isTaskPath(cwd, PROJECTS_ROOT)) return null;
  if (roots.has(cwd)) return roots.get(cwd)!;
  let candidate = cwd;
  let manifest: string | null = null;
  while (candidate !== PROJECTS_ROOT && candidate.startsWith(PROJECTS_ROOT + sep)) {
    const has = async (name: string) => { try { await stat(resolve(candidate, name)); return true; } catch { return false; } };
    if (await has('.git')) { roots.set(cwd, candidate); return candidate; }
    if (!manifest && ((await has('package.json')) || (await has('pyproject.toml')) || (await has('Cargo.toml')))) manifest = candidate;
    const parent = dirname(candidate);
    if (parent === PROJECTS_ROOT) break;
    candidate = parent;
  }
  const root = manifest ?? candidate;
  roots.set(cwd, root);
  return root;
}

export class Monitor {
  snapshot: Snapshot = { scannedAt: null, intervalMs: INTERVAL_MS, scanning: false, error: null, projects: [], ports: [], host: { cpuCount: cpus().length, memoryBytes: totalmem() } };
  logFiles = new Map<string, LogFile>();
  subscribers = new Set<(state: Snapshot) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private inFlight: Promise<void> | null = null;
  constructor(public config: ProjectConfig[], private onSnapshot?: (snapshot: Snapshot, config: ProjectConfig[]) => Promise<void>) {}

  start() { void this.scan(); this.timer = setInterval(() => void this.scan(), INTERVAL_MS); }
  stop() { clearInterval(this.timer); stopCommands(); return this.inFlight ?? Promise.resolve(); }

  scan(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.collect().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  private async collect() {
    if (this.snapshot.scanning) return;
    this.snapshot.scanning = true;
    const configUsed = this.config;
    try {
      const labels = [...new Set(configUsed.flatMap(p => p.services.map(s => s.launchd).filter((s): s is string => !!s)))];
      const [socketText, psText, argsText, launchd] = await Promise.all([
        command(['/usr/sbin/lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], [0, 1]),
        command(['/bin/ps', '-axo', 'pid=,ppid=,pcpu=,rss=,etime=,comm=']),
        command(['/bin/ps', '-axo', 'pid=,args=']),
        Promise.all(labels.map(async label => {
          const text = await command(['/bin/launchctl', 'print', `gui/${process.getuid!()}/${label}`], [0, 113]);
          return [label, Number(text.match(/^\s*pid = (\d+)/m)?.[1]) || 0] as const;
        })),
      ]);
      const listeners = parseListeners(socketText);
      const processes = parseProcesses(psText);
      const args = new Map(argsText.split('\n').flatMap(line => {
        const match = line.trim().match(/^(\d+)\s+(.+)$/);
        return match ? [[Number(match[1]), match[2]!] as const] : [];
      }));
      const backgroundPids = new Set([...processes.values()].filter(p => backgroundProcess(p, args.get(p.pid) ?? '')).map(p => p.pid));
      const launchPids = new Map(launchd);
      const ids = [...new Set([...listeners.map(l => l.pid), ...backgroundPids, ...[...launchPids.values()].flatMap(pid => descendants(pid, processes))])].filter(Boolean);
      const files = ids.length ? parseFiles(await command(['/usr/sbin/lsof', '-a', '-u', String(process.getuid!()), '-p', ids.join(','), '-d', 'cwd,1,2', '-Fpfnt'], [0, 1])) : new Map<number, Files>();
      const projects: Project[] = [];
      const assignments = new Map<number, { project: Project; service: Service }>();
      const logFiles = new Map<string, LogFile>();
      const register = (project: Project, service: Service, path: string, identity = path) => {
        const file = resolve(project.path, path);
        if (!file.startsWith(project.path + sep) || basename(file).startsWith('.env')) return;
        if ([...logFiles.values()].some(l => l.path === file && service.logs.some(s => s.id === l.id))) return;
        const id = `${project.id}:${service.id}:${createHash('sha256').update(resolve(project.path, identity)).digest('hex').slice(0, 12)}`;
        const label = relative(project.path, file);
        logFiles.set(id, { id, label, path: file, root: project.path });
        service.logs.push({ id, label });
      };
      for (const config of configUsed) {
        if (config.source === 'discovered' && isTaskPath(config.path, PROJECTS_ROOT)) continue;
        const project: Project = { id: config.id, name: config.name, path: resolve(config.path), stack: config.stack, source: config.source ?? 'configured', temporary: config.path.startsWith(resolve(PROJECTS_ROOT, 'work') + sep), status: 'unknown', cpuPercent: 0, memoryBytes: 0, services: [] };
        const services = [...config.services].sort((a, b) => Number(a.kind === 'discovered' && !a.launchd) - Number(b.kind === 'discovered' && !b.launchd));
        const databases = services.filter(c => c.kind === 'database' && !c.launchd && c.port === undefined);
        const ownedPids = databases.length ? [...new Set(services.flatMap(c => descendants(launchPids.get(c.launchd ?? '') ?? 0, processes)))] : [];
        const databasePids = new Map(databases.map(c => [c.id, ownedPids.filter(pid => {
          const cwd = files.get(pid)?.cwd;
          return (cwd === project.path || cwd?.startsWith(project.path + sep)) && runtime(basename(processes.get(pid)!.executable)) === c.runtime;
        })] as const));
        const separatedPids = new Set([...databasePids.values()].flat());
        for (const c of services) {
          const pids = new Set(databasePids.get(c.id) ?? descendants(launchPids.get(c.launchd ?? '') ?? 0, processes));
          for (const l of listeners) if (l.port === c.port && (files.get(l.pid)?.cwd === project.path || files.get(l.pid)?.cwd.startsWith(project.path + sep))) pids.add(l.pid);
          if (c.id.startsWith('background-')) for (const pid of backgroundPids) {
            const cwd = files.get(pid)?.cwd;
            if (!cwd || (cwd !== project.path && !cwd.startsWith(project.path + sep)) || backgroundId(cwd, processes.get(pid)!.executable) !== c.id) continue;
            for (const child of descendants(pid, processes)) {
              const childCwd = files.get(child)?.cwd;
              if (childCwd === project.path || childCwd?.startsWith(project.path + sep)) pids.add(child);
            }
          }
          const automatic = c.kind === 'discovered' && !c.launchd;
          const matched = [...pids].filter(pid => processes.has(pid));
          const list = matched.filter(pid => (!automatic || !assignments.has(pid)) && (databasePids.has(c.id) || !separatedPids.has(pid)));
          if (automatic && matched.length && !list.length) continue;
          const endpoints = endpointsFor(listeners.filter(l => list.includes(l.pid)));
          const result = list.length && c.probe ? await probe(c.probe) : null;
          const service: Service = {
            id: `${project.id}:${c.id}`, name: c.name, kind: c.kind, runtime: c.runtime,
            status: !list.length ? 'stopped' : result ? result.error ? 'unavailable' : 'responding' : endpoints.length ? 'listening' : 'running',
            pids: list, endpoints, ...metrics(list, processes), url: c.url ?? null, probe: result, logs: [],
          };
          for (const path of c.logs ?? []) {
            try {
              const file = await latestProjectFile(project.path, path, Date.now());
              if (file) register(project, service, file, path);
            } catch {}
          }
          project.services.push(service);
          for (const pid of list) assignments.set(pid, { project, service });
        }
        summarize(project, processes);
        projects.push(project);
      }
      for (const listener of listeners) {
        if (assignments.has(listener.pid) || listener.pid === process.pid) continue;
        const cwd = files.get(listener.pid)?.cwd;
        if (!cwd) continue;
        const root = await projectRoot(cwd);
        if (!root || root === OWN_ROOT) continue;
        let project = projects.find(p => p.path === root || cwd === p.path || cwd.startsWith(p.path + sep));
        if (!project) {
          const id = `auto-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`;
          project = { id, name: basename(root), path: root, stack: [], source: 'discovered', temporary: root.startsWith(resolve(PROJECTS_ROOT, 'work') + sep), status: 'unknown', cpuPercent: 0, memoryBytes: 0, services: [] };
          projects.push(project);
        }
        const rt = runtime(listener.name);
        // Родитель reloader и дочерний сервер могут держать один унаследованный сокет.
        const sockets = listeners.filter(l => l.pid === listener.pid);
        const matches = project.services.filter(s => s.kind === 'discovered' && s.endpoints.some(e => sockets.some(l => e.port === l.port && e.addresses.includes(l.address))));
        let service = matches[0];
        if (!service) {
          service = { id: `${project.id}:pid-${listener.pid}`, name: rt, kind: 'discovered', runtime: rt, status: 'listening', pids: [], endpoints: endpointsFor(sockets), cpuPercent: 0, memoryBytes: 0, uptime: null, url: null, probe: null, logs: [] };
          project.services.push(service);
        }
        for (const other of matches.slice(1)) {
          service.pids.push(...other.pids);
          project.services = project.services.filter(s => s !== other);
          for (const pid of other.pids) assignments.set(pid, { project, service });
        }
        service.pids.push(listener.pid);
        service.endpoints = endpointsFor(listeners.filter(l => service.pids.includes(l.pid)));
        assignments.set(listener.pid, { project, service });
        if (!project.stack.includes(rt)) project.stack.push(rt);
      }
      for (const [pid, owner] of assignments) {
        if (owner.service.kind !== 'discovered') continue;
        for (const child of descendants(pid, processes)) {
          const cwd = files.get(child)?.cwd;
          if (assignments.has(child) || !cwd || (cwd !== owner.project.path && !cwd.startsWith(owner.project.path + sep))) continue;
          owner.service.pids.push(child);
          assignments.set(child, owner);
        }
      }
      for (const pid of backgroundPids) {
        if (assignments.has(pid)) continue;
        const cwd = files.get(pid)?.cwd;
        if (!cwd) continue;
        const root = await projectRoot(cwd);
        if (!root || root === OWN_ROOT) continue;
        let project = projects.find(p => p.path === root || cwd === p.path || cwd.startsWith(p.path + sep));
        if (!project) {
          const id = `auto-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`;
          project = { id, name: basename(root), path: root, stack: [], source: 'discovered', temporary: root.startsWith(resolve(PROJECTS_ROOT, 'work') + sep), status: 'unknown', cpuPercent: 0, memoryBytes: 0, services: [] };
          projects.push(project);
        }
        let leader = processes.get(pid)!;
        while (backgroundPids.has(leader.parent) && !assignments.has(leader.parent)) {
          const parentCwd = files.get(leader.parent)?.cwd;
          if (!parentCwd || (parentCwd !== project.path && !parentCwd.startsWith(project.path + sep))) break;
          leader = processes.get(leader.parent)!;
        }
        const leaderCwd = files.get(leader.pid)!.cwd;
        const id = `${project.id}:${backgroundId(leaderCwd, leader.executable)}`;
        const rt = runtime(basename(leader.executable));
        let service = project.services.find(s => s.id === id);
        if (!service) {
          service = { id, name: `${rt} (фоновый)`, kind: 'discovered', runtime: rt, status: 'running', pids: [], endpoints: [], cpuPercent: 0, memoryBytes: 0, uptime: null, url: null, probe: null, logs: [] };
          project.services.push(service);
        }
        for (const child of descendants(leader.pid, processes)) {
          const childCwd = files.get(child)?.cwd;
          if (assignments.has(child) || !childCwd || (childCwd !== project.path && !childCwd.startsWith(project.path + sep))) continue;
          service.pids.push(child);
          assignments.set(child, { project, service });
        }
        service.status = 'running';
        if (!project.stack.includes(rt)) project.stack.push(rt);
      }
      for (const project of projects) {
        for (const service of project.services.filter(s => s.kind === 'discovered')) {
          service.pids = [...new Set(service.pids)];
          const owned = new Set(service.pids);
          service.endpoints = endpointsFor(listeners.filter(l => owned.has(l.pid)));
          if (service.pids.length && service.endpoints.length) service.status = 'listening';
          Object.assign(service, metrics(service.pids, processes));
          for (const pid of service.pids) for (const path of files.get(pid)?.logs ?? []) {
            if (/\.(log|out|err)(\.\d+)?$/i.test(path)) register(project, service, path);
          }
        }
        summarize(project, processes);
      }
      const portGroups = new Map<string, Port>();
      for (const l of listeners) {
        const owner = assignments.get(l.pid);
        const key = `${owner?.service.id ?? `pid-${l.pid}`}:${l.port}`;
        let port = portGroups.get(key);
        if (!port) {
          port = { id: key, port: l.port, addresses: [], scope: 'local', pids: [], process: l.name, projectId: owner?.project.id ?? null, projectName: owner?.project.name ?? null, serviceId: owner?.service.id ?? null, category: owner ? 'project' : /postgres|redis|mongod|mysql|docker/i.test(l.name) || l.pid === process.pid ? 'infrastructure' : 'system', temporary: owner?.project.temporary ?? false };
          portGroups.set(key, port);
        }
        if (!port.pids.includes(l.pid)) port.pids.push(l.pid);
        if (!port.addresses.includes(l.address)) port.addresses.push(l.address);
        port.scope = scope(port.addresses);
      }
      this.logFiles = logFiles;
      this.snapshot = { scannedAt: new Date().toISOString(), intervalMs: INTERVAL_MS, scanning: false, error: null, projects, ports: [...portGroups.values()].sort((a, b) => a.port - b.port), host: this.snapshot.host };
      if (this.onSnapshot) await this.onSnapshot(this.snapshot, configUsed);
    } catch (error) {
      this.snapshot = { ...this.snapshot, scanning: false, error: error instanceof Error ? error.message : 'Ошибка сбора состояния' };
      if (this.onSnapshot) { try { await this.onSnapshot(this.snapshot, configUsed); } catch {} }
    }
    for (const publish of this.subscribers) publish(this.snapshot);
  }
}
