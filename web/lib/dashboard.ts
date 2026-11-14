import { localeTag } from "../i18n.ts";
import type { Snapshot, SoftwareReport } from '../types.ts';
import { isFreshSnapshot, filterProjects } from './format.ts';
import { buildCatalog, selectCatalog, securityStatus } from './software.ts';

export function summarizeResources(snapshot: Snapshot | null) {
  const projects = filterProjects(snapshot?.projects || []);
  const known = projects.filter((project) => project.status !== 'unknown');
  const rank = (metric: 'cpuPercent' | 'memoryBytes') =>
    [...projects].sort(
      (a, b) =>
        Number(a.status === 'unknown') - Number(b.status === 'unknown') ||
        b[metric] - a[metric] ||
        a.name.localeCompare(b.name, localeTag())
    );
  const ids = new Set(projects.map((project) => project.id));
  const workers = projects.flatMap((project) =>
    project.services.flatMap((service) =>
      service.workerTasks ? [{ project, service, tasks: service.workerTasks }] : []
    )
  );
  return {
    projects,
    known,
    fresh: isFreshSnapshot(snapshot),
    cpuPercent: known.length
      ? Math.round(known.reduce((sum, project) => sum + project.cpuPercent, 0) * 10) / 10
      : null,
    memoryBytes: known.length ? known.reduce((sum, project) => sum + project.memoryBytes, 0) : null,
    cpu: rank('cpuPercent'),
    memory: rank('memoryBytes'),
    workers,
    running: known.filter((project) => project.services.some((service) => service.pids.length))
      .length,
    processes: new Set(
      known.flatMap((project) => project.services.flatMap((service) => service.pids))
    ).size,
    issues: (snapshot?.issues || []).filter((issue) => ids.has(issue.projectId)),
  };
}

export function summarizeSecurity(report: SoftwareReport | null, snapshot: Snapshot | null, now = Date.now()) {
  if (!report) return null;
  const catalog = buildCatalog(
    report,
    snapshot ?? {
      projects: [],
      ports: [],
      scannedAt: null,
      intervalMs: 5000,
      scanning: false,
      error: null,
    },
    now
  );
  const local = selectCatalog(catalog, 'local');
  const all = selectCatalog(catalog, 'all');
  return {
    activeRisk: selectCatalog(catalog, 'local', '', 'active-risk').selected,
    otherRisk: local.base.filter((item) => !item.used && securityStatus(item).kind === 'risk'),
    lockRisk: all.base.filter((item) => item.project && securityStatus(item).kind === 'risk'),
    checked: all.counts.total - all.counts.unknown,
    total: all.counts.total,
    incomplete: all.counts.unknown,
    updates: local.counts.update,
  };
}
