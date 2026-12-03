import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import type { Accessor } from 'solid-js'

import { hasHostResourceData, resourceGroups } from '../../src/resources.ts'
import { localeTag, t } from '../i18n.ts'
import type {
  ObservedPeaks,
  ResourceMaximum,
  ResourceMetric,
  ResourceReading,
  RetainedPeaks,
} from '../lib/charts.ts'
import {
  buildResourceChart,
  createHistoryData,
  resourcePeriods,
  retainResourcePeaks,
} from '../lib/charts.ts'
import { formatBytes, formatCpu, formatMoment, isFreshSnapshot } from '../lib/format.ts'
import type { History, PanelProps, Period, Project, Service } from '../types.ts'
import { InfoTip } from './ui.tsx'

type MetricDefinition = readonly [
  ResourceMetric,
  ResourceMaximum,
  string,
  string,
  (value: number | null | undefined) => string,
]
type ResourceChartsProps = {
  data: Accessor<History | null>
  projectId: Accessor<string>
  serviceId?: Accessor<string>
  current?: Accessor<ResourceReading | null>
  peaks?: Accessor<ObservedPeaks | null>
  compact?: boolean
  class?: string
}
const metrics: readonly MetricDefinition[] = [
  ['cpuPercent', 'maxCpuPercent', 'CPU', 'cpu', formatCpu],
  ['memoryBytes', 'maxMemoryBytes', 'Память RAM', 'memory', formatBytes],
]

function MetricChart(
  props: ResourceChartsProps & { metric: MetricDefinition; width: Accessor<number> },
) {
  const metric = () => props.metric[0]
  const format = (value: number | null | undefined) => props.metric[4](value)
  const chart = createMemo(() =>
    buildResourceChart(
      props.data(),
      props.projectId(),
      props.serviceId?.(),
      metric(),
      props.metric[1],
      props.current?.(),
      props.width(),
      props.compact,
      props.peaks?.(),
    ),
  )
  const [selected, setSelected] = createSignal<number | null>(null)
  const [cursorVisible, setCursorVisible] = createSignal(false)
  const selectedPoint = createMemo(
    () =>
      chart().visible[
        Math.min(selected() ?? chart().visible.length - 1, chart().visible.length - 1)
      ],
  )
  const cursor = createMemo(() => cursorVisible() && selectedPoint())
  let canvas!: HTMLDivElement, svg!: SVGSVGElement
  const show = (index: number) => {
    setSelected(index)
    setCursorVisible(true)
  }
  const hide = () => setCursorVisible(false)
  const pointerMove = (event: PointerEvent) => {
    const current = chart(),
      bounds = svg.getBoundingClientRect(),
      px = ((event.clientX - bounds.left) / bounds.width) * current.width
    let nearest = 0
    for (let index = 1; index < current.visible.length; index++)
      if (
        Math.abs(current.x(current.visible[index].at) - px) <
        Math.abs(current.x(current.visible[nearest].at) - px)
      )
        nearest = index
    show(nearest)
  }
  const keyDown = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const last = chart().visible.length - 1
    show(
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : Math.max(
              0,
              Math.min(last, (selected() ?? last) + (event.key === 'ArrowLeft' ? -1 : 1)),
            ),
    )
  }
  return (
    <section
      class={`resource-chart resource-${props.metric[3]}`}
      classList={{ 'resource-split': chart().split, 'resource-project': !props.serviceId }}
    >
      <div class="resource-heading">
        <Show when={props.compact} fallback={<h3>{t(props.metric[2])}</h3>}>
          <h5>{t(props.metric[2])}</h5>
        </Show>
        <span class="resource-sample-label">
          {props.current?.() ? t('Сейчас') : t('Последний замер')}
        </span>
      </div>
      <div class="resource-reading">
        <strong class="resource-current">
          {format(props.current?.()?.[metric()] ?? chart().values.at(-1)?.[metric()])}
        </strong>
        <span class="resource-unit-note">
          {metric() === 'cpuPercent' ? t('100% = одно ядро') : t('память процессов')}
        </span>
      </div>
      <Show when={!props.serviceId}>
        <div class="resource-legend" aria-label={t('Группы процессов')}>
          <span class="resource-total">{t('Всего')}</span>
          <For each={chart().groups}>
            {(group) => (
              <span class={`resource-group-${group.id}`}>
                {group.label} <strong>{format(group.value)}</strong>
              </span>
            )}
          </For>
        </div>
      </Show>
      <div class="chart-canvas resource-canvas" ref={canvas}>
        <Show
          when={chart().values.length && props.data()}
          fallback={
            <p class="chart-empty">
              {props.projectId()
                ? t('За этот период замеров пока нет.')
                : t('Выберите проект, чтобы посмотреть ресурсы.')}
            </p>
          }
        >
          <svg
            ref={svg}
            viewBox={`0 0 ${chart().width} ${chart().height}`}
            role="img"
            tabindex="0"
            data-focus-key={`chart:${props.serviceId?.() || props.projectId()}:${metric()}`}
            aria-label={t(
              '{0}{1}. {2}Стрелки влево и вправо — замеры. Линия — среднее за {3}, полоса — сохранённые пики. Пробелы наблюдения не соединяются.',
              {
                '0': props.compact ? t('Воркер: ') : '',
                '1': t(props.metric[2]),
                '2': !props.serviceId
                  ? t('Основные процессы — голубая линия, фоновые — оранжевая, всего — серая. ')
                  : '',
                '3': chart().bucketMs === 3600000 ? t('час') : t('минуту'),
              },
            )}
            onPointerMove={pointerMove}
            onPointerLeave={() => {
              if (document.activeElement !== svg) hide()
            }}
            onFocus={() => show(selected() ?? chart().visible.length - 1)}
            onBlur={hide}
            onKeyDown={keyDown}
          >
            <For each={[0, 0.5, 1]}>
              {(part) => (
                <>
                  <line
                    x1={chart().left}
                    y1={chart().y(chart().maximumValue * part)}
                    x2={chart().width - chart().right}
                    y2={chart().y(chart().maximumValue * part)}
                    class="chart-grid"
                  />
                  <text
                    x={chart().left - 8}
                    y={chart().y(chart().maximumValue * part) + 3}
                    text-anchor="end"
                    class="chart-label"
                  >
                    {format(chart().maximumValue * part)}
                  </text>
                </>
              )}
            </For>
            <For each={chart().ticks}>
              {(tick) => (
                <text
                  x={tick.x}
                  y={chart().height - 6}
                  text-anchor={tick.anchor}
                  class="chart-label"
                >
                  {tick.label}
                </text>
              )}
            </For>
            <g class="resource-total">
              <For each={chart().segments}>
                {(segment) => (
                  <Show
                    when={segment.points.length > 1}
                    fallback={
                      <circle
                        cx={chart().x(segment.points[0].at)}
                        cy={chart().y(segment.points[0][metric()])}
                        r="3"
                        class="resource-dot"
                      />
                    }
                  >
                    <polygon
                      points={`${chart().x(segment.points[0].at)},${chart().y(0)} ${segment.upper} ${chart().x(segment.points[segment.points.length - 1].at)},${chart().y(0)}`}
                      class="resource-area"
                    />
                    <polyline points={segment.upper} fill="none" class="resource-envelope" />
                    <polyline points={segment.line} fill="none" class="resource-line" />
                  </Show>
                )}
              </For>
              <Show when={chart().visiblePeak}>
                {(peak) => (
                  <>
                    <line
                      x1={chart().x(peak().at)}
                      x2={chart().x(peak().at)}
                      y1={chart().y(peak().value) + 5}
                      y2={chart().y(0)}
                      class="resource-peak-guide"
                    />
                    <path
                      d={`M${chart().x(peak().at)} ${chart().y(peak().value) - 4}l4 4-4 4-4-4z`}
                      class="resource-peak"
                    >
                      <title>
                        {t('Рекорд: ')}
                        {format(peak().value)} · {formatMoment(peak().at)}
                      </title>
                    </path>
                    <text
                      x={
                        chart().x(peak().at) +
                        (chart().x(peak().at) > (chart().width + chart().left) / 2 ? -7 : 7)
                      }
                      y={chart().y(peak().value) - 8}
                      text-anchor={
                        chart().x(peak().at) > (chart().width + chart().left) / 2 ? 'end' : 'start'
                      }
                      class="resource-peak-label"
                    >
                      {t('Пик ')}
                      {format(peak().value)}
                    </text>
                  </>
                )}
              </Show>
            </g>
            <For each={chart().groups}>
              {(group) => (
                <g class={`resource-group-${group.id}`}>
                  <For each={group.segments}>
                    {(segment) => (
                      <Show
                        when={segment.points.length > 1}
                        fallback={
                          <circle
                            cx={chart().x(segment.points[0].at)}
                            cy={chart().y(segment.points[0][metric()])}
                            r="3"
                            class="resource-dot"
                          />
                        }
                      >
                        <polygon
                          points={`${chart().x(segment.points[0].at)},${chart().y(0)} ${segment.upper} ${chart().x(segment.points[segment.points.length - 1].at)},${chart().y(0)}`}
                          class="resource-area"
                        />
                        <polyline points={segment.upper} fill="none" class="resource-envelope" />
                        <polyline points={segment.line} fill="none" class="resource-line" />
                      </Show>
                    )}
                  </For>
                </g>
              )}
            </For>
            <Show when={cursor()}>
              {(point) => (
                <>
                  <line
                    x1={chart().x(point().at)}
                    x2={chart().x(point().at)}
                    y1={chart().top}
                    y2={chart().y(0)}
                    class="resource-cursor"
                  />
                  <circle
                    cx={chart().x(point().at)}
                    cy={chart().y(point()[metric()])}
                    r="3.5"
                    class="resource-dot resource-total"
                  />
                  <For each={chart().groups}>
                    {(group) => (
                      <Show when={point().groups}>
                        {(groups) => (
                          <circle
                            cx={chart().x(point().at)}
                            cy={chart().y(groups()[group.id][metric()])}
                            r="3.5"
                            class={`resource-dot resource-group-${group.id}`}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                </>
              )}
            </Show>
          </svg>
          <Show when={cursor()}>
            {(point) => (
              <div
                class="resource-tooltip"
                role="status"
                style={{
                  left: `${Math.max(0, Math.min((canvas?.clientWidth || 230) - 220, (chart().x(point().at) / chart().width) * (canvas?.clientWidth || 230) - 110))}px`,
                }}
              >
                {formatMoment(point().at)} · {props.serviceId ? '' : t('всего ')}
                {format(point()[metric()])} {t(' · пик')}{' '}
                {format(point()[props.metric[1]] ?? point()[metric()])}
                <For each={chart().groups}>
                  {(group) => (
                    <div class={`resource-group-${group.id}`}>
                      {group.label}: {format(point().groups?.[group.id][metric()])} {t(' · пик')}{' '}
                      {format(point().groups?.[group.id][props.metric[1]])}
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>
        </Show>
      </div>
      <div class="resource-record">
        <div>
          <span class="resource-record-label">
            {!props.serviceId ? t('Всего · ') : ''}
            {props.compact
              ? t('Пик за период')
              : chart().series?.peaks
                ? t('Максимум за всё время')
                : t('Максимум в доступной истории')}
          </span>
          <time
            class="resource-record-time"
            dateTime={chart().peak?.at}
            title={
              chart().peak
                ? new Date(chart().peak?.at || '').toLocaleString(localeTag(), {
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  })
                : undefined
            }
          >
            {chart().peak ? formatMoment(chart().peak?.at) : t('Появится после первого замера')}
          </time>
        </div>
        <strong class="resource-record-value">{format(chart().peak?.value)}</strong>
      </div>
    </section>
  )
}

export function ResourceCharts(props: ResourceChartsProps) {
  let container!: HTMLDivElement
  const [containerWidth, setContainerWidth] = createSignal(658)
  onMount(() => {
    const observer = new ResizeObserver((entries) => {
      const width = Math.floor(entries[0].contentRect.width)
      if (width) setContainerWidth(width)
    })
    observer.observe(container)
    onCleanup(() => observer.disconnect())
  })
  const width = createMemo(() => {
    const columns = containerWidth() >= (props.compact ? 500 : 658) ? 2 : 1
    return Math.max(
      230,
      (containerWidth() - (columns - 1) * (props.compact ? 12 : 18)) / columns -
        (props.compact ? 24 : 32),
    )
  })
  return (
    <div ref={container} class={props.class || 'resource-charts'}>
      <For each={metrics}>
        {(metric) => <MetricChart {...props} metric={metric} width={width} />}
      </For>
    </div>
  )
}

function PeriodButtons(props: PanelProps & { hours: Accessor<Period>; worker?: boolean }) {
  return (
    <div
      class="resource-ranges segmented-control"
      role="group"
      aria-label={props.worker ? t('Период графиков воркера') : t('Период графика ресурсов')}
    >
      <For each={resourcePeriods}>
        {(period) => (
          <button
            type="button"
            class="resource-range"
            data-hours={period[0]}
            data-focus-key={`${props.worker ? 'worker-range' : 'resource-range'}:${period[0]}`}
            aria-pressed={props.hours() === period[0]}
            onClick={() =>
              props.panel.setRoute({ [props.worker ? 'workerHours' : 'hours']: period[0] })
            }
          >
            {t(period[1])}
          </button>
        )}
      </For>
    </div>
  )
}

export function ProjectResources(props: PanelProps & { project: Accessor<Project | null> }) {
  const hours = () => props.panel.route().hours
  const history = createHistoryData(
    () => props.panel,
    () => ({ project: props.project()?.id || '', hours: String(hours()) }),
    () =>
      props.panel.visible() && props.panel.route().view === 'projects' && Boolean(props.project()),
  )
  const fresh = createMemo(() => isFreshSnapshot(props.panel.snapshot(), props.panel.now()))
  const current = createMemo(() => {
    const snapshot = props.panel.snapshot(),
      project = props.project()
    return project && hasHostResourceData(project) && fresh() && snapshot?.scannedAt
      ? { ...project, groups: resourceGroups(project), observedAt: snapshot.scannedAt }
      : null
  })
  const [observed, setObserved] = createSignal<RetainedPeaks | null>(null)
  createEffect(() => {
    const projectId = props.project()?.id || '',
      value = current()
    setObserved((previous) => retainResourcePeaks(previous, projectId, value))
  })
  const peaks = () => {
    const value = observed()
    return value?.projectId === props.project()?.id ? value?.peaks || null : null
  }
  const series = () => history.data()?.series.find((item) => item.projectId === props.project()?.id)
  return (
    <section
      id="project-resources"
      class="project-resources"
      aria-label={t('Потребление ресурсов проекта')}
      hidden={!props.project()}
    >
      <div class="resource-section-heading">
        <div class="heading-title">
          <h2>
            {t('Потребление')}
            {props.project()?.externalServers?.length ? ' · Mac' : ''}
          </h2>
          <InfoTip topic={t('Потребление')}>
            <p>
              {series()?.peaks
                ? t('Рекорды с {0}. ', { '0': formatMoment(series()?.peaks?.since) })
                : ''}
              {t('Линия — среднее за ')}
              {hours() > 24 ? t('час') : t('минуту')}
              {t(', полоса — сохранённые пики. История нагрузки — 30 дней. Время московское.')}
            </p>
            <p>
              {t(
                'Основные — службы проекта; фоновые — автоматически обнаруженные команды, тесты и сборки. Разделение доступно только для новых замеров; серый график и рекорд — общая нагрузка.',
              )}
            </p>
          </InfoTip>
        </div>
        <PeriodButtons panel={props.panel} hours={hours} />
      </div>
      <ResourceCharts
        data={history.data}
        projectId={() => props.project()?.id || ''}
        current={current}
        peaks={peaks}
      />
      <p class="resource-error" role="status" hidden={!history.error()}>
        {t(history.error())}
      </p>
    </section>
  )
}

export function WorkerResources(
  props: PanelProps & {
    projectId: Accessor<string | undefined>
    service: Accessor<Service | null | undefined>
  },
) {
  const hours = () => props.panel.route().workerHours
  const history = createHistoryData(
    () => props.panel,
    () => ({
      project: props.projectId() || '',
      service: props.service()?.id || '',
      hours: String(hours()),
    }),
    () =>
      props.panel.visible() && props.panel.route().view === 'projects' && Boolean(props.service()),
  )
  const fresh = createMemo(() => isFreshSnapshot(props.panel.snapshot(), props.panel.now()))
  const current = createMemo(() => {
    const service = props.service(),
      snapshot = props.panel.snapshot()
    return fresh() &&
      service &&
      service.status !== 'unknown' &&
      service.pids.length &&
      snapshot?.scannedAt
      ? { ...service, observedAt: snapshot.scannedAt }
      : null
  })
  const first = () => history.data()?.series[0]?.points[0]
  return (
    <section class="worker-resources" aria-label={t('Потребление ресурсов воркера')}>
      <div class="worker-resources-heading">
        <h4>{t('Потребление воркера')}</h4>
        <PeriodButtons panel={props.panel} hours={hours} worker />
      </div>
      <ResourceCharts
        class="resource-charts worker-resource-charts"
        data={history.data}
        projectId={() => props.projectId() || ''}
        serviceId={() => props.service()?.id || ''}
        current={current}
        compact
      />
      <p class="resource-caption">
        {first()
          ? t('Замеры с {0}. ', { '0': formatMoment(first()?.at) })
          : t('В выбранном периоде замеров воркера пока нет. ')}
        {t('Только процессы воркера. Среднее и пики за ')}
        {hours() > 24 ? t('час') : t('минуту')}
        {t('; время МСК.')}
        {!fresh()
          ? t(' Текущий снимок процессов недоступен или устарел.')
          : !props.service()?.pids.length
            ? t(' Процесс воркера остановлен.')
            : ''}
      </p>
      <p class="resource-error" role="status" hidden={!history.error()}>
        {t(history.error())}
      </p>
    </section>
  )
}
