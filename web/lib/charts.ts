import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js'
import type { Accessor } from 'solid-js'

import { localeTag, t } from '../i18n.ts'
import type { History, HistoryPoint, Panel, Period, ResourcePeaks } from '../types.ts'
import { errorMessage } from '../types.ts'

export const resourcePeriods: readonly (readonly [Period, string])[] = [
  [1, '1 час'],
  [6, '6 часов'],
  [24, '24 часа'],
  [168, '7 дней'],
  [720, '30 дней'],
]

export type ResourceMetric = 'cpuPercent' | 'memoryBytes'
export type ResourceMaximum = 'maxCpuPercent' | 'maxMemoryBytes'
export type ResourceReading = Pick<HistoryPoint, ResourceMetric> & {
  observedAt: string
  groups?: {
    main: Pick<HistoryPoint, ResourceMetric>
    background: Pick<HistoryPoint, ResourceMetric>
  }
}
export const resourceGroupLabels = {
  get main() {
    return t('Основные')
  },
  get background() {
    return t('Фоновые')
  },
} as const
export type ObservedPeaks = Partial<Pick<ResourcePeaks, ResourceMetric>>
export type RetainedPeaks = { projectId: string; peaks: ObservedPeaks }
type Peak = ResourcePeaks['cpuPercent']
type ChartTick = { x: number; label: string; anchor: 'start' | 'end' | 'middle' }

export function createHistoryData(
  panel: Accessor<Panel>,
  params: Accessor<Record<string, string>>,
  enabled: Accessor<boolean>,
) {
  const [data, setData] = createSignal<History | null>(null)
  const [error, setError] = createSignal('')
  const [loading, setLoading] = createSignal(false)
  const [revision, setRevision] = createSignal(0)
  const query = createMemo(() => new URLSearchParams(params()).toString())
  const active = createMemo(enabled)
  let previousQuery = ''

  createEffect(() => {
    const currentQuery = query(),
      isActive = active()
    revision()
    if (currentQuery !== previousQuery) {
      setData(null)
      setError('')
      previousQuery = currentQuery
    }
    if (!isActive) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    let running = false
    const load = async () => {
      if (running || controller.signal.aborted || !panel().visible()) return
      running = true
      setLoading(true)
      setError('')
      try {
        const result = await panel().api(`/api/history?${currentQuery}`, {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setData(result)
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(errorMessage(cause, t('Не удалось загрузить историю.')))
      } finally {
        running = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    const timer = setInterval(load, 30000)
    onCleanup(() => {
      controller.abort()
      clearInterval(timer)
    })
  })

  return { data, error, loading, refresh: () => setRevision((value) => value + 1) }
}

export function retainResourcePeaks(
  previous: RetainedPeaks | null,
  projectId: string,
  current: ResourceReading | null | undefined,
): RetainedPeaks {
  const sameProject = previous?.projectId === projectId
  const peaks = sameProject ? previous.peaks : {}
  let next = peaks
  for (const metric of ['cpuPercent', 'memoryBytes'] as const) {
    const peak = peaks[metric]
    if (current && Number.isFinite(current[metric]) && (!peak || current[metric] > peak.value))
      next = { ...next, [metric]: { value: current[metric], at: current.observedAt } }
  }
  return sameProject && next === peaks ? previous : { projectId, peaks: next }
}

export function buildResourceChart(
  data: History | null | undefined,
  projectId: string,
  serviceId: string | undefined,
  metric: ResourceMetric,
  maximum: ResourceMaximum,
  current: ResourceReading | null | undefined,
  width: number,
  compact = false,
  observedPeaks: ObservedPeaks | null | undefined = null,
) {
  const series = data?.series?.find(
    (item) => item.projectId === projectId && (!serviceId || item.serviceId === serviceId),
  )
  const bucketMs = data?.bucketMs || 60000
  const values = (series?.points || [])
    .filter(
      (point) =>
        point.status !== 'unknown' &&
        Number.isFinite(new Date(point.at).getTime()) &&
        Number.isFinite(point[metric]),
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const savedPeak = values.reduce<Peak | null>(
    (best, point) =>
      !best || (point[maximum] ?? point[metric]) > best.value
        ? { value: point[maximum] ?? point[metric], at: point.at }
        : best,
    null,
  )
  let peak = series?.peaks?.[metric] || savedPeak
  const observedPeak = observedPeaks?.[metric]
  if (observedPeak && (!peak || observedPeak.value > peak.value)) peak = observedPeak
  if (current && Number.isFinite(current[metric]) && (!peak || current[metric] > peak.value))
    peak = { value: current[metric], at: current.observedAt }
  const height = compact ? 104 : 190,
    left = 53,
    top = compact ? 12 : 27,
    right = 12,
    bottom = compact ? 23 : 29
  const start = Date.parse(data?.from ?? ''),
    end = Date.parse(data?.to ?? '')
  const duration = Math.max(1, end - start)
  const visible = values.filter(
    (point) =>
      new Date(point.at).getTime() >= start - bucketMs && new Date(point.at).getTime() <= end,
  )
  const visiblePeak =
    peak && new Date(peak.at).getTime() >= start && new Date(peak.at).getTime() <= end ? peak : null
  const maximumValue =
    Math.max(
      metric === 'cpuPercent' ? 1 : 1024 * 1024,
      visiblePeak?.value || 0,
      ...visible.map((point) => point[maximum] ?? point[metric]),
    ) * 1.18
  const x = (at: string) =>
    left +
    Math.max(0, Math.min(1, (new Date(at).getTime() - start) / duration)) * (width - left - right)
  const y = (value: number) => height - bottom - (value / maximumValue) * (height - top - bottom)
  const buildSegments = (values: HistoryPoint[]) => {
    const segments: HistoryPoint[][] = []
    for (const point of values) {
      const previous = segments.at(-1)
      if (
        !previous ||
        Date.parse(point.at) - Date.parse(previous[previous.length - 1].at) > bucketMs * 1.5
      )
        segments.push([point])
      else previous.push(point)
    }
    return segments.map((points) => ({
      points,
      upper: points
        .map(
          (point) => `${x(point.at).toFixed(2)},${y(point[maximum] ?? point[metric]).toFixed(2)}`,
        )
        .join(' '),
      line: points
        .map((point) => `${x(point.at).toFixed(2)},${y(point[metric]).toFixed(2)}`)
        .join(' '),
    }))
  }
  const groups = serviceId
    ? []
    : (['main', 'background'] as const).map((id) => ({
        id,
        label: resourceGroupLabels[id],
        value: current?.groups?.[id]?.[metric] ?? values.at(-1)?.groups?.[id]?.[metric],
        segments: buildSegments(
          visible.flatMap((point) =>
            point.groups ? [{ at: point.at, status: point.status, ...point.groups[id] }] : [],
          ),
        ),
      }))
  const ticks = width < 350 ? 3 : 5
  return {
    series,
    bucketMs,
    values,
    peak,
    visiblePeak,
    visible,
    width,
    height,
    left,
    top,
    right,
    bottom,
    maximumValue,
    x,
    y,
    groups,
    split: groups.some((group) => group.segments.length || group.value !== undefined),
    segments: buildSegments(visible),
    ticks:
      Number.isFinite(start) && Number.isFinite(end)
        ? Array.from({ length: ticks }, (_, index): ChartTick => {
            const at = start + (duration * index) / (ticks - 1)
            const label =
              duration > 24 * 60 * 60 * 1000
                ? new Date(at).toLocaleDateString(localeTag(), {
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    day: '2-digit',
                    month: '2-digit',
                  })
                : new Date(at).toLocaleTimeString(localeTag(), {
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    hour: '2-digit',
                    minute: '2-digit',
                  })
            return {
              x: left + ((width - left - right) * index) / (ticks - 1),
              label,
              anchor: index === 0 ? 'start' : index === ticks - 1 ? 'end' : 'middle',
            }
          })
        : [],
  }
}
