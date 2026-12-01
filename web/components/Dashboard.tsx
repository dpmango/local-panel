import type { JSX } from 'solid-js'
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'

import { hasHostResourceData } from '../../src/resources.ts'
import { localeTag, t, tEvent, tService } from '../i18n.ts'
import { summarizeResources } from '../lib/dashboard.ts'
import { formatBytes, formatCpu, formatMoment, isFreshSnapshot } from '../lib/format.ts'
import { securityStatus, SEVERITY } from '../lib/software.ts'
import {
  errorMessage,
  type History as HistoryData,
  type Panel,
  type PanelProps,
  type Project,
  type Route,
  type View,
} from '../types.ts'
import { createResourceHighlight, InfoTip, PageHeading, ResourceSegment } from './ui.tsx'

const colors = [
  '#99c4ed',
  '#c4adeb',
  '#9ac8a5',
  '#d4bb86',
  '#e1a19e',
  '#86c7c9',
  '#d5a8c9',
  '#b2bbce',
]
const rankingLimit = 5

function Stat(props: {
  value: number | string
  label: string
  class?: string
  children?: JSX.Element
}) {
  return (
    <div class={`dashboard-stat ${props.class || ''}`}>
      <strong>{props.value}</strong>
      <span>{props.label}</span>
      {props.children}
    </div>
  )
}

const destinations: Partial<Record<View, Partial<Route>>> = {
  projects: { projectFilter: 'all' },
  ports: { portCategory: 'all', portQuery: '' },
  history: { projectId: '', historyActions: false },
  software: { scope: 'all', filter: 'all', query: '' },
}

function Action(props: {
  panel: Panel
  view: View
  options?: Partial<Route>
  children?: JSX.Element
}) {
  return (
    <button
      type="button"
      class="dashboard-link"
      data-dashboard-view={props.view}
      onClick={() =>
        props.panel.navigate(props.view, { ...destinations[props.view], ...props.options })
      }
    >
      {props.children}
    </button>
  )
}

function ProjectLink(props: { panel: Panel; project: Project; serviceId?: string }) {
  return (
    <button
      type="button"
      class="dashboard-project-link"
      data-dashboard-project={props.project.id}
      aria-label={t('Открыть проект {0}', { '0': props.project.name })}
      onClick={() => props.panel.selectProject(props.project.id, props.serviceId || '')}
    >
      {props.project.name}
    </button>
  )
}

function Widget(props: {
  panel: Panel
  title: string
  view: View
  link?: string
  class?: string
  help?: JSX.Element
  children?: JSX.Element
}) {
  return (
    <section class={`dashboard-widget ${props.class || ''}`}>
      <div class="dashboard-widget-heading">
        <div class="heading-title">
          <h2>{props.title}</h2>
          <Show when={props.help}>
            <InfoTip topic={props.title}>{props.help}</InfoTip>
          </Show>
        </div>
        <Action panel={props.panel} view={props.view}>
          {props.link || t('Подробнее')}
        </Action>
      </div>
      {props.children}
    </section>
  )
}

function Ranking(props: {
  panel: Panel
  kind: 'cpu' | 'memory'
  summary: ReturnType<typeof summarizeResources>
  palette: Map<string, string>
  fresh: boolean
  highlight: ReturnType<typeof createResourceHighlight<string>>
}) {
  const [expanded, setExpanded] = createSignal(false)
  const metric = () => (props.kind === 'cpu' ? 'cpuPercent' : 'memoryBytes')
  const heading = () => (props.kind === 'cpu' ? t('Загрузка CPU') : t('Память RAM'))
  const ranked = () => props.summary[props.kind]
  const active = createMemo(() =>
    ranked().find((project) => project.id === props.highlight.active()),
  )
  const visible = createMemo(() => {
    const projects = ranked()
    if (expanded()) return projects
    const highlighted = active()
    return highlighted && projects.indexOf(highlighted) >= rankingLimit
      ? [...projects.slice(0, rankingLimit - 1), highlighted]
      : projects.slice(0, rankingLimit)
  })
  const total = () => props.summary[metric()]
  const format = (value: number | null) =>
    props.kind === 'cpu' ? formatCpu(value) : formatBytes(value)
  const share = (project: Project) => {
    const sum = total()
    return hasHostResourceData(project) && sum !== null && sum > 0
      ? (project[metric()] / sum) * 100
      : 0
  }
  const activeSegment = () => {
    const project = active()
    return project !== undefined && share(project) > 0
  }
  return (
    <section
      class={`dashboard-ranking dashboard-ranking-${props.kind}`}
      classList={{ 'dashboard-data-stale': !props.fresh }}
    >
      <div class="dashboard-ranking-heading">
        <div>
          <div class="heading-title">
            <h2>{heading()}</h2>
            <InfoTip topic={heading()}>
              <p>
                {props.kind === 'cpu'
                  ? t('100% CPU = одно ядро. Полосы показывают долю среди проектов.')
                  : t('Память процессов. Полосы показывают долю среди проектов, не от памяти Mac.')}
              </p>
              <p>
                {t('Видимые проекты с данными: ')}
                {props.summary.known.length} {t(' из ')}
                {props.summary.projects.length}
                {t(
                  '. Скрытые и архивные проекты не входят в суммы. Общие страницы памяти разных процессов могут учитываться повторно.',
                )}
              </p>
            </InfoTip>
          </div>
          <p>{props.fresh ? t('Сейчас у проектов') : t('Последний снимок проектов')}</p>
        </div>
        <strong class="dashboard-resource-total">{format(total())}</strong>
      </div>
      <div
        class="resource-distribution dashboard-distribution"
        role="group"
        aria-label={heading()}
        classList={{ 'is-highlighted': activeSegment() }}
      >
        <For each={ranked().filter((project) => share(project) > 0)}>
          {(project) => (
            <ResourceSegment
              percent={share(project)}
              color={props.palette.get(project.id)}
              active={active()?.id === project.id}
              label={`${t('Открыть проект {0}', { '0': project.name })} · ${heading()} ${format(project[metric()])} · ${formatCpu(share(project))}`}
              onHover={(over) => props.highlight.hover(over ? project.id : null)}
              onFocus={(focused) => props.highlight.focus(focused ? project.id : null)}
              onOpen={() => props.panel.selectProject(project.id)}
            />
          )}
        </For>
      </div>
      <Show
        when={ranked().length}
        fallback={
          <p class="dashboard-empty">
            {t('Добавьте проект в настройках или дождитесь первого сбора.')}
          </p>
        }
      >
        <ol id={`dashboard-rank-${props.kind}`} class="dashboard-rank-list">
          <For each={visible()}>
            {(project) => (
              <li
                class="dashboard-rank"
                classList={{
                  'dashboard-rank-unknown': !hasHostResourceData(project),
                  'is-active': active()?.id === project.id,
                }}
                style={{ '--project-color': props.palette.get(project.id) }}
              >
                <ProjectLink panel={props.panel} project={project} />
                <div class="dashboard-rank-values">
                  <strong>{format(hasHostResourceData(project) ? project[metric()] : null)}</strong>
                  <span>
                    {!hasHostResourceData(project)
                      ? t('Нет данных')
                      : t('{0}% от суммы', {
                          '0': share(project).toLocaleString(localeTag(), {
                            maximumFractionDigits: 1,
                          }),
                        })}
                  </span>
                </div>
                <div class="dashboard-rank-track" aria-hidden="true">
                  <span style={{ width: `${share(project)}%` }} />
                </div>
              </li>
            )}
          </For>
        </ol>
        <Show when={ranked().length > rankingLimit}>
          <button
            type="button"
            class="button button-quiet dashboard-ranking-toggle"
            aria-expanded={expanded()}
            aria-controls={`dashboard-rank-${props.kind}`}
            onClick={() => setExpanded((value) => !value)}
          >
            <span aria-hidden="true">{expanded() ? '▴' : '▾'}</span>
            {expanded()
              ? t('Свернуть')
              : t('Показать остальные ({0})', { '0': ranked().length - rankingLimit })}
          </button>
        </Show>
      </Show>
    </section>
  )
}

export function Dashboard(props: PanelProps) {
  const summary = createMemo(() => summarizeResources(props.panel.snapshot()))
  const highlight = createResourceHighlight<string>()
  createEffect(() => {
    if (props.panel.route().view === 'dashboard') return
    highlight.hover(null)
    highlight.focus(null)
  })
  const fresh = () => isFreshSnapshot(props.panel.snapshot(), props.panel.now())
  const security = () => props.panel.security()
  const palette = createMemo(
    () =>
      new Map(
        [...summary().projects]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((project, index) => [project.id, colors[index % colors.length]]),
      ),
  )
  const [history, setHistory] = createSignal<HistoryData | null>(null),
    [historyError, setHistoryError] = createSignal('')
  const currentWorkers = createMemo(() =>
    fresh()
      ? summary().workers.filter(
          (worker) => worker.service.pids.length && worker.tasks.state === 'available',
        )
      : [],
  )
  const queues = createMemo(() =>
    currentWorkers().filter((worker) => worker.tasks.queue?.state === 'available'),
  )
  const planned = createMemo(() =>
    queues()
      .flatMap((worker) => worker.tasks.queue!.planned)
      .filter((plan) => plan.until)
      .sort((a, b) => Date.parse(a.until!) - Date.parse(b.until!)),
  )
  const recent = createMemo(() => {
    const hidden = new Set(
      (props.panel.snapshot()?.projects || [])
        .filter((project) => project.hidden || project.archived)
        .map((project) => project.id),
    )
    return (history()?.events || [])
      .filter((event) => !hidden.has(event.projectId || ''))
      .slice(0, 5)
  })
  const queueTotal = (key: 'readyCount' | 'plannedCount') =>
    queues().length && queues().every((worker) => worker.tasks.queue![key] !== null)
      ? queues().reduce((sum, worker) => sum + worker.tasks.queue![key]!, 0)
      : '—'
  createEffect(() => {
    if (!props.panel.visible() || props.panel.route().view !== 'dashboard') return
    let controller: AbortController | null = null
    const load = async () => {
      if (controller) return
      const request = new AbortController()
      controller = request
      try {
        const data = await props.panel.api('/api/history?hours=1', { signal: request.signal })
        if (!request.signal.aborted) {
          setHistory(data)
          setHistoryError('')
        }
      } catch (error) {
        if (!request.signal.aborted) setHistoryError(errorMessage(error))
      } finally {
        if (controller === request) controller = null
      }
    }
    void load()
    const timer = setInterval(load, 30000)
    onCleanup(() => {
      clearInterval(timer)
      controller?.abort()
    })
  })
  return (
    <section
      id="dashboard-view"
      class="page-view"
      aria-labelledby="dashboard-heading"
      hidden={props.panel.route().view !== 'dashboard'}
    >
      <PageHeading id="dashboard-heading" title={t('Обзор проектов')}>
        <div class="dashboard-context">
          <Stat
            label={t('проектов работают')}
            value={
              summary().projects.some((project) => project.status !== 'unknown')
                ? `${summary().running} / ${summary().projects.length}`
                : '—'
            }
          />
          <Stat
            label={t('процессов проектов')}
            value={summary().known.length ? summary().processes : '—'}
          />
        </div>
      </PageHeading>
      <Show when={!fresh()}>
        <p class="dashboard-snapshot-note">
          {props.panel.snapshot()?.scannedAt
            ? t('Показан последний снимок от {0}. Текущее состояние не подтверждено.', {
                '0': formatMoment(props.panel.snapshot()!.scannedAt),
              })
            : t('Собираем первый снимок процессов…')}
        </p>
      </Show>
      <div class="dashboard-grid">
        <Ranking
          panel={props.panel}
          summary={summary()}
          palette={palette()}
          fresh={fresh()}
          kind="cpu"
          highlight={highlight}
        />
        <Ranking
          panel={props.panel}
          summary={summary()}
          palette={palette()}
          fresh={fresh()}
          kind="memory"
          highlight={highlight}
        />
        <Widget
          panel={props.panel}
          title={t('Версии и CVE')}
          help={
            <>
              <p>{t('Версия из lock-файла; установка не подтверждена')}</p>
              <p>
                {t(
                  'Совпадение по версии требует проверки условий эксплуатации. Отсутствие совпадений не доказывает безопасность.',
                )}
              </p>
            </>
          }
          view="software"
          link={t('Открыть каталог')}
          class="dashboard-security"
        >
          <Show when={t(props.panel.softwareError() || props.panel.software()?.error)}>
            <p class="dashboard-warning">
              {t(props.panel.softwareError() || props.panel.software()?.error)}
            </p>
          </Show>
          <Show
            when={security()}
            fallback={
              <p class="dashboard-empty">{t('Загружаем сохранённые результаты проверок…')}</p>
            }
          >
            {(stats) => (
              <>
                <div class="dashboard-security-stats">
                  <Stat
                    label={t('используемых версий с CVE')}
                    value={fresh() ? stats().activeRisk.length : '—'}
                    class={stats().activeRisk.length ? 'dashboard-stat-risk' : ''}
                  >
                    <Action
                      panel={props.panel}
                      view="software"
                      options={{ filter: 'active-risk', scope: 'local' }}
                    >
                      {t('Используемые версии')}
                    </Action>
                  </Stat>
                  <Stat
                    label={t('версий с CVE в lock-файлах')}
                    value={stats().lockRisk.length}
                    class={stats().lockRisk.length ? 'dashboard-stat-warning' : ''}
                  >
                    <Action
                      panel={props.panel}
                      view="software"
                      options={{ filter: 'risk', scope: 'all' }}
                    >
                      {t('Все совпадения')}
                    </Action>
                  </Stat>
                </div>
                <Show when={!fresh()}>
                  <p class="dashboard-warning">
                    {t('Нет свежей привязки версий к работающим процессам.')}
                  </p>
                </Show>
                <div class="dashboard-risk-list">
                  <For each={stats().activeRisk.slice(0, 3)}>
                    {(item) => (
                      <div class="dashboard-risk-row">
                        <strong>
                          {item.name} {item.version}
                        </strong>
                        <span>
                          {item.check!.advisories.length} {t(' совпад. CVE ·')}{' '}
                          {t(
                            SEVERITY[securityStatus(item).severity]?.[0] ||
                              'Серьёзность не указана',
                          )}
                          {securityStatus(item).incomplete ? t(' · проверка неполная') : ''}
                        </span>
                      </div>
                    )}
                  </For>
                </div>
                <div class="dashboard-security-coverage">
                  <span>
                    {t('Полная проверка CVE: ')}
                    {stats().checked} {t(' из ')}
                    {stats().total} {t(' версий')}
                  </span>
                  <Action
                    panel={props.panel}
                    view="software"
                    options={{ scope: 'all', filter: 'unknown' }}
                  >
                    {t('Неполные: ')}
                    {stats().incomplete}
                  </Action>
                  <div class="dashboard-coverage-track" aria-hidden="true">
                    <span
                      style={{
                        width: `${stats().total ? (stats().checked / stats().total) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
                <div class="dashboard-inline-links">
                  <Action
                    panel={props.panel}
                    view="software"
                    options={{ filter: 'risk', scope: 'local' }}
                  >
                    {t('Другие установки с CVE: ')}
                    {stats().otherRisk.length}
                  </Action>
                  <Action
                    panel={props.panel}
                    view="software"
                    options={{ filter: 'update', scope: 'local' }}
                  >
                    {t('Обновления: ')}
                    {stats().updates}
                  </Action>
                </div>
                <p class="dashboard-card-note">
                  {props.panel.software()?.checking ? t('Проверка выполняется. ') : ''}
                  {t('Проверено:')} {formatMoment(props.panel.software()?.checkedAt)}
                  {t('. Сетевые проверки')}{' '}
                  {props.panel.software()?.networkEnabled ? t('включены') : t('выключены')}
                </p>
              </>
            )}
          </Show>
        </Widget>
        <Widget
          panel={props.panel}
          title={t('Задачи воркеров')}
          view="projects"
          link={t('К проектам')}
        >
          <div class="dashboard-worker-stats">
            <Stat
              label={t('выполняется')}
              value={
                currentWorkers().length
                  ? currentWorkers().reduce(
                      (sum, worker) => sum + worker.tasks.activeJobs.length,
                      0,
                    )
                  : '—'
              }
            />
            <Stat label={t('готово к запуску')} value={queueTotal('readyCount')} />
            <Stat label={t('запланировано')} value={queueTotal('plannedCount')} />
          </div>
          <For each={summary().workers}>
            {(worker) => (
              <div class="dashboard-worker-row">
                <ProjectLink
                  panel={props.panel}
                  project={worker.project}
                  serviceId={worker.service.id}
                />
                <span>{tService(worker.service)}</span>
                <Show when={!currentWorkers().includes(worker)}>
                  <span class="dashboard-warning">{t('Нет свежих данных')}</span>
                </Show>
              </div>
            )}
          </For>
          <p class="dashboard-card-note">
            {summary().workers.length
              ? t('Данные задач: {0}/{1} воркеров, очередей: {2}/{3}.{4}', {
                  '0': currentWorkers().length,
                  '1': summary().workers.length,
                  '2': queues().length,
                  '3': summary().workers.length,
                  '4': planned().length
                    ? t(' Ближайшее время в плане: {0}.', { '0': formatMoment(planned()[0].until) })
                    : '',
                })
              : t('У проектов нет подключённой сводки задач.')}
          </p>
        </Widget>
        <Widget panel={props.panel} title={t('TCP-порты Mac')} view="ports" link={t('Все порты')}>
          <div class="dashboard-port-stats">
            <Stat
              label={t('слушающих портов')}
              value={props.panel.snapshot()?.scannedAt ? props.panel.snapshot()!.ports.length : '—'}
            />
            <Stat
              label={t('с сетевым адресом')}
              value={
                props.panel.snapshot()?.scannedAt
                  ? props.panel.snapshot()!.ports.filter((port) => port.scope === 'network').length
                  : '—'
              }
            />
          </div>
          <div class="dashboard-port-categories">
            <For
              each={[
                ['project', 'Проекты'],
                ['infrastructure', 'Инфраструктура'],
                ['system', 'Система'],
              ]}
            >
              {(entry) => (
                <div>
                  <span>{t(entry[1])}</span>
                  <strong>
                    {props.panel.snapshot()?.scannedAt
                      ? props.panel.snapshot()!.ports.filter((port) => port.category === entry[0])
                          .length
                      : '—'}
                  </strong>
                </div>
              )}
            </For>
          </div>
        </Widget>
        <Widget
          panel={props.panel}
          title={t('Последние события')}
          view="history"
          link={t('Вся история')}
        >
          <details class="dashboard-issues">
            <summary>
              {t('Требует внимания')}
              <strong
                classList={{ 'dashboard-stat-warning': fresh() && summary().issues.length > 0 }}
              >
                {fresh() ? summary().issues.length : '—'}
              </strong>
            </summary>
            <Show when={!fresh()}>
              <p class="dashboard-empty">
                {t('Нужен свежий снимок для оценки состояния проектов.')}
              </p>
            </Show>
            <Show when={fresh() && !summary().issues.length}>
              <p class="dashboard-empty">{t('Нет подтверждённых проблем у видимых проектов.')}</p>
            </Show>
            <For each={summary().issues}>
              {(issue) => (
                <div class="dashboard-issue-row">
                  <ProjectLink
                    panel={props.panel}
                    project={summary().projects.find((project) => project.id === issue.projectId)!}
                    serviceId={issue.serviceId}
                  />
                  <p>{t(issue.message)}</p>
                </div>
              )}
            </For>
            <Action panel={props.panel} view="projects">
              {t('Все проекты')}
            </Action>
          </details>
          <Show when={t(historyError())}>
            <p class="dashboard-warning">{t(historyError())}</p>
          </Show>
          <ol class="dashboard-event-list">
            <For each={recent()}>
              {(event) => (
                <li class="dashboard-event-row">
                  <time dateTime={event.at}>{formatMoment(event.at)}</time>
                  <div>
                    <p>{tEvent(event)}</p>
                    <Show
                      when={summary().projects.find((project) => project.id === event.projectId)}
                    >
                      {(project) => (
                        <ProjectLink
                          panel={props.panel}
                          project={project()}
                          serviceId={event.serviceId || ''}
                        />
                      )}
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ol>
          <Show when={!recent().length}>
            <p class="dashboard-empty">
              {history()
                ? t('За последний час событий нет.')
                : historyError()
                  ? t('Историю загрузить не удалось.')
                  : t('Загружаем события…')}
            </p>
          </Show>
        </Widget>
      </div>
    </section>
  )
}
