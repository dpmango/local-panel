import { hasHostResourceData, projectHasWorkloads } from '../../src/resources.ts'
import { localeTag } from '../i18n.ts'
import type { Snapshot } from '../types.ts'
import { filterProjects, isFreshSnapshot } from './format.ts'
import { securityStatus, selectCatalog } from './software.ts'
import type { CatalogItem } from './software.ts'

export function summarizeResources(snapshot: Snapshot | null) {
  const projects = filterProjects(snapshot?.projects || [])
  const known = projects.filter(hasHostResourceData)
  const rank = (metric: 'cpuPercent' | 'memoryBytes') =>
    [...projects].sort(
      (a, b) =>
        Number(hasHostResourceData(b)) - Number(hasHostResourceData(a)) ||
        b[metric] - a[metric] ||
        a.name.localeCompare(b.name, localeTag()),
    )
  const ids = new Set(projects.map((project) => project.id))
  const workers = projects.flatMap((project) =>
    project.services.flatMap((service) =>
      service.workerTasks ? [{ project, service, tasks: service.workerTasks }] : [],
    ),
  )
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
    running: projects.filter(
      (project) => project.status !== 'unknown' && projectHasWorkloads(project),
    ).length,
    processes: new Set(
      known.flatMap((project) => project.services.flatMap((service) => service.pids)),
    ).size,
    issues: (snapshot?.issues || []).filter((issue) => ids.has(issue.projectId)),
  }
}

export function summarizeSecurity(catalog: CatalogItem[] | null) {
  if (!catalog) return null
  const activeRisk: CatalogItem[] = [],
    otherRisk: CatalogItem[] = [],
    lockRisk: CatalogItem[] = []
  let incomplete = 0,
    updates = 0
  for (const item of catalog) {
    const status = securityStatus(item)
    if (status.incomplete) incomplete += 1
    if (!item.project && item.check?.update === 'available') updates += 1
    if (status.kind !== 'risk') continue
    if (item.project) lockRisk.push(item)
    else if (item.used) activeRisk.push(item)
    else otherRisk.push(item)
  }
  return {
    activeRisk: selectCatalog(activeRisk).selected,
    otherRisk,
    lockRisk,
    checked: catalog.length - incomplete,
    total: catalog.length,
    incomplete,
    updates,
  }
}
