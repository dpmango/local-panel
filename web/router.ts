import { createSignal, onCleanup } from 'solid-js'

import type { Period, Route, RouteOptions, View } from './types.ts'
import { AI_USAGE_PERIODS } from './types.ts'

const views: readonly View[] = [
  'dashboard',
  'projects',
  'ai',
  'ports',
  'history',
  'software',
  'settings',
]
const periods: readonly Period[] = [1, 6, 24, 168, 720]
export const routeDefaults: Route = {
  view: 'dashboard',
  projectId: '',
  serviceId: '',
  sourceId: '',
  projectFilter: 'active',
  hours: 1,
  historyActions: false,
  workerHours: 1,
  scope: 'all',
  filter: 'all',
  query: '',
  logLevel: 'all',
  portCategory: 'all',
  portQuery: '',
  usagePeriod: 'month',
}
const parameters = {
  projectId: 'project',
  serviceId: 'service',
  sourceId: 'source',
  projectFilter: 'projects',
  hours: 'hours',
  historyActions: 'actions',
  workerHours: 'worker-hours',
  scope: 'scope',
  filter: 'filter',
  query: 'q',
  logLevel: 'level',
  portCategory: 'category',
  portQuery: 'search',
  usagePeriod: 'usage',
}

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?')
  const route: Route = {
    ...routeDefaults,
    view: views.find((view) => view === path) ?? 'dashboard',
  }
  const params = new URLSearchParams(query)
  route.historyActions = params.get('actions') === '1'
  for (const key of ['projectId', 'serviceId', 'sourceId', 'scope', 'query', 'portQuery'] as const)
    route[key] = params.get(parameters[key]) ?? routeDefaults[key]
  for (const key of ['hours', 'workerHours'] as const)
    route[key] = periods.find((period) => period === Number(params.get(parameters[key]) ?? 1)) ?? 1
  route.projectFilter = pick(
    params.get('projects'),
    ['active', 'all', 'archive'],
    routeDefaults.projectFilter,
  )
  route.logLevel = pick(params.get('level'), ['all', 'error', 'warning'], 'all')
  route.portCategory = pick(
    params.get('category'),
    ['all', 'project', 'infrastructure', 'system'],
    'all',
  )
  route.filter = pick(
    params.get('filter'),
    ['all', 'active-risk', 'lock-risk', 'risk', 'update', 'unknown'],
    'all',
  )
  route.usagePeriod = AI_USAGE_PERIODS.find((period) => period === params.get('usage')) ?? 'month'
  return route
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams()
  const keys: (keyof typeof parameters)[] =
    route.view === 'projects'
      ? ['projectId', 'serviceId', 'sourceId', 'projectFilter', 'hours', 'workerHours', 'logLevel']
      : route.view === 'history'
        ? ['projectId', 'hours', 'historyActions']
        : route.view === 'software'
          ? ['scope', 'filter', 'query']
          : route.view === 'ports'
            ? ['portCategory', 'portQuery']
            : route.view === 'ai'
              ? ['usagePeriod']
              : []
  for (const key of keys)
    if (route[key] !== routeDefaults[key] && route[key] !== '')
      params.set(parameters[key], key === 'historyActions' ? '1' : String(route[key]))
  return `#/${views.includes(route.view) ? route.view : 'dashboard'}${params.size ? `?${params}` : ''}`
}

export function createRouter(preferences: Partial<Route> = {}) {
  const hasRoute = Boolean(location.hash)
  const saved = { ...preferences }
  function read(): Route {
    const parsed = parseRoute(location.hash)
    if (parsed.view !== 'projects')
      parsed.projectFilter = saved.projectFilter || routeDefaults.projectFilter
    if (!['projects', 'history'].includes(parsed.view)) parsed.projectId = saved.projectId || ''
    return parsed
  }
  const initial = hasRoute ? read() : { ...routeDefaults, ...preferences }
  const [route, setRoute] = createSignal<Route>(initial)
  const restore = () => {
    const next = read()
    remember(next)
    setRoute(next)
  }
  window.addEventListener('popstate', restore)
  window.addEventListener('hashchange', restore)
  onCleanup(() => {
    window.removeEventListener('popstate', restore)
    window.removeEventListener('hashchange', restore)
  })
  function update(patch: Partial<Route>, options: RouteOptions = {}) {
    const next = { ...route(), ...patch }
    const hash = formatRoute(next)
    if (location.hash !== hash)
      window.history[options.replace ? 'replaceState' : 'pushState'](null, '', hash)
    remember(next)
    setRoute(next)
  }
  function remember(next: Route) {
    saved.projectFilter = next.projectFilter
    if (next.projectId) saved.projectId = next.projectId
  }
  remember(initial)
  if (!hasRoute) window.history.replaceState(null, '', formatRoute(initial))
  return { route, setRoute: update }
}

function pick<T extends string>(value: string | null, choices: readonly T[], fallback: T): T {
  return choices.find((choice) => choice === value) ?? fallback
}
