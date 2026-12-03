import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js'
import type { Accessor } from 'solid-js'

import { backgroundService } from '../../src/resources.ts'
import type { ComposeContainer, Port } from '../../src/types.ts'
import { locale, localeTag, t, tService } from '../i18n.ts'
import { filterProjects, formatBytes, formatCpu, formatMoment, localUrl } from '../lib/format.ts'
import type { ControlResult, PanelProps, Project, Service } from '../types.ts'
import { ApiError, errorMessage } from '../types.ts'
import { Logs } from './Logs.tsx'
import { ProjectResources, WorkerResources } from './ResourceCharts.tsx'
import { ProjectSoftware } from './Software.tsx'
import { Icon, InfoTip, PageHeading, ResourceIndicator, Status } from './ui.tsx'
import { WorkerTasks } from './WorkerTasks.tsx'

type ControlAction = ControlResult['action']
type PendingControl = { serviceId: string; operationId: string }
type DropTarget = { id: string; after: boolean }
type ProjectPointer = {
  id: string
  revision: number
  order: string[]
  row: HTMLButtonElement
  pointerId: number
  x: number
  y: number
}
type ServiceRowProps = PanelProps & {
  service: Accessor<Service>
  background?: boolean
  pending: Accessor<PendingControl | null>
  onControl(serviceId: string, action: ControlAction): Promise<void>
}
const controlActions = [
  ['start', 'Запустить'],
  ['stop', 'Остановить'],
  ['restart', 'Перезапустить'],
] as const

const externalServerStates = {
  checking: ['Проверяем…', 'muted'],
  reachable: ['SSH доступен', 'good'],
  unavailable: ['Нет данных по SSH', 'warning'],
} as const

const externalUnitStates = {
  active: ['Работает', 'good'],
  inactive: ['Выключен', 'muted'],
  failed: ['Ошибка службы', 'error'],
  transitioning: ['Состояние меняется', 'warning'],
  missing: ['Служба не найдена', 'warning'],
  unknown: ['Нет данных', 'muted'],
} as const

function ExternalStatus(props: { state: readonly [string, string] }) {
  return (
    <span class={`project-status tone-${props.state[1]}`}>
      <span class="status-dot" />
      {t(props.state[0])}
    </span>
  )
}

function ExternalServers(props: { project: Project }) {
  return (
    <Show when={props.project.externalServers?.length}>
      <section class="services-section" aria-label="External">
        <div class="section-heading">
          <h2>External</h2>
        </div>
        <For each={props.project.externalServers}>
          {(server) => (
            <article class="external-server">
              <div class="external-server-heading">
                <h3>{server.name}</h3>
                <Show when={localUrl(server.dashboardUrl)}>
                  {(url) => (
                    <a
                      class="button button-link"
                      href={url()}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Grafana
                      <Icon name="external" />
                    </a>
                  )}
                </Show>
                <ExternalStatus state={externalServerStates[server.status]} />
                <Show when={server.checkedAt}>
                  {(checkedAt) => (
                    <time class="section-context" datetime={checkedAt()}>
                      {t('Обновлено в {0}', { '0': formatMoment(checkedAt()) })}
                    </time>
                  )}
                </Show>
              </div>
              <Show when={server.hostMetrics}>
                {(metrics) => (
                  <div class="external-host-metrics section-context">
                    Prometheus · {t('CPU за 5 мин')}
                    {metrics().cpuCount ? ` (${metrics().cpuCount} vCPU)` : ''}{' '}
                    {formatCpu(metrics().cpuPercent)} · RAM {formatBytes(metrics().usedMemoryBytes)}{' '}
                    / {formatBytes(metrics().totalMemoryBytes)}
                  </div>
                )}
              </Show>
              <ul class="service-list external-units">
                <For each={server.units}>
                  {(unit) => (
                    <li class="external-unit">
                      <div>
                        <strong>{unit.name}</strong>
                        <Show when={unit.id !== unit.name}>
                          <div class="section-context">{unit.id}</div>
                        </Show>
                      </div>
                      <ExternalStatus state={externalUnitStates[unit.status]} />
                      <div class="section-context external-unit-metrics">
                        <Show when={unit.pid}>{(pid) => <span>PID {pid()}</span>}</Show>
                        <Show when={unit.cpuPercent !== undefined}>
                          <span>CPU {formatCpu(unit.cpuPercent)}</span>
                        </Show>
                        <Show
                          when={unit.workingSetBytes !== undefined || unit.memoryBytes !== null}
                        >
                          <span>
                            {formatBytes(unit.workingSetBytes ?? unit.memoryBytes)}{' '}
                            {unit.workingSetBytes !== undefined
                              ? t('Рабочая память')
                              : 'cgroup RAM'}
                          </span>
                        </Show>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </article>
          )}
        </For>
      </section>
    </Show>
  )
}

const containerStates = {
  running: ['Работает', 'good'],
  stopped: ['Остановлен', 'muted'],
  paused: ['На паузе', 'warning'],
  restarting: ['Перезапускается', 'warning'],
  unknown: ['Нет данных', 'muted'],
} as const
const containerHealth = {
  healthy: ['Проверка пройдена', 'good'],
  unhealthy: ['Проверка не пройдена', 'error'],
  starting: ['Проверка выполняется…', 'muted'],
} as const

function ContainerRow(props: { container: ComposeContainer }) {
  const status = () => containerStates[props.container.state]
  return (
    <article class="service-row service-row-rich">
      <div class="service-main">
        <strong>{props.container.service}</strong>
        <div class="service-runtime">{props.container.name}</div>
      </div>
      <div class="service-facts">
        <div class={`service-fact tone-${status()[1]}`}>{t(status()[0])}</div>
        <Show when={props.container.health}>
          {(health) => (
            <div class={`service-fact tone-${containerHealth[health()][1]}`}>
              {t(containerHealth[health()][0])}
            </div>
          )}
        </Show>
      </div>
      <div class="service-facts">
        <For each={props.container.publishedTcp}>
          {(binding) => <div class="service-fact">{binding}</div>}
        </For>
      </div>
    </article>
  )
}

const projectStates = {
  running: ['Работает', 'good'],
  partial: ['Требует внимания', 'warning'],
  stopped: ['Остановлен', 'error'],
  unknown: ['Нет данных', 'muted'],
}
const serviceTones = {
  responding: 'good',
  listening: 'quiet',
  running: 'good',
  stopped: 'muted',
  unavailable: 'warning',
  unknown: 'muted',
}
const expectedStates = {
  get running() {
    return t('Должен работать')
  },
  get stopped() {
    return t('Должен быть выключен')
  },
  get manual() {
    return t('Ручной режим')
  },
}
function projectPorts(project: Project, observedPorts: Port[] = []) {
  const native = project.services.flatMap((service) =>
    service.endpoints.map((endpoint) => endpoint.port),
  )
  const forwarded = observedPorts
    .filter((port) => port.projectId === project.id && !port.serviceId)
    .map((port) => port.port)
  return [...new Set([...native, ...forwarded])].sort((a, b) => a - b)
}

function ProjectSidebar(props: PanelProps) {
  const [query, setQuery] = createSignal('')
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [pending, setPending] = createSignal(false)
  const [dragging, setDragging] = createSignal('')
  const [drop, setDrop] = createSignal<DropTarget | null>(null)
  let searchInput!: HTMLInputElement
  let searchButton!: HTMLButtonElement
  let list!: HTMLDivElement
  let pointer: ProjectPointer | null = null
  let suppressClick = false
  const ordered = createMemo(() => {
    const snapshot = props.panel.snapshot()
    const order = snapshot?.projectOrder?.length
      ? snapshot.projectOrder
      : props.panel.registry()?.projectOrder || []
    const positions = new Map(order.map((id, index) => [id, index]))
    return [...(props.panel.snapshot()?.projects || [])].sort(
      (a, b) =>
        (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) ||
        Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
        Number(Boolean(a.temporary)) - Number(Boolean(b.temporary)) ||
        (a.group || '').localeCompare(b.group || '', localeTag()) ||
        a.name.localeCompare(b.name, localeTag()),
    )
  })
  const items = createMemo(() =>
    filterProjects(ordered(), props.panel.route().projectFilter).filter((project) =>
      `${project.name} ${project.path} ${project.stack.join(' ')} ${project.group || ''}`
        .toLocaleLowerCase(localeTag())
        .includes(query().trim().toLocaleLowerCase(localeTag())),
    ),
  )
  const group = (project: Project) =>
    project.favorite
      ? t('Избранное')
      : project.temporary
        ? t('Временные проекты')
        : project.group || t('Проекты')
  const canReorder = (id: string) =>
    !pending() &&
    props.panel.sessionReady() &&
    Boolean(props.panel.registry()?.projects.some((project) => project.id === id))

  function toggleSearch() {
    const open = !searchOpen()
    setSearchOpen(open)
    if (!open) setQuery('')
    queueMicrotask(() => (open ? searchInput : searchButton)?.focus())
  }

  async function moveProject(
    id: string,
    targetId: string,
    after: boolean,
    revision = props.panel.registry()?.revision,
    initial = ordered().map((project) => project.id),
  ) {
    const registry = props.panel.registry()
    if (pending() || !registry || id === targetId) return
    const known = new Set(registry.projects.map((project) => project.id))
    const previous = [...new Set([...initial, ...known])].filter((projectId) =>
      known.has(projectId),
    )
    if (!previous.includes(id) || !previous.includes(targetId)) return
    const projectOrder = previous.filter((projectId) => projectId !== id)
    projectOrder.splice(projectOrder.indexOf(targetId) + Number(after), 0, id)
    if (projectOrder.every((projectId, index) => projectId === previous[index])) return
    setPending(true)
    props.panel.notify(t('Сохраняем порядок проектов…'))
    try {
      const registry = await props.panel.api('/api/projects/order', {
        method: 'PUT',
        body: { revision, projectOrder },
      })
      props.panel.acceptRegistry(registry)
      await props.panel.refreshSnapshot()
      props.panel.notify(t('Порядок проектов сохранён.'))
    } catch (error) {
      await props.panel.refreshRegistry()
      await props.panel.refreshSnapshot()
      props.panel.notify(
        error instanceof ApiError && error.status === 409
          ? t('Каталог изменился. Список обновлён; повторите перемещение.')
          : errorMessage(error, t('Не удалось сохранить порядок проектов.')),
        true,
      )
    } finally {
      setPending(false)
    }
  }

  function finishDrag() {
    pointer = null
    setDragging('')
    setDrop(null)
  }
  function pointerDown(event: PointerEvent) {
    const target = event.target
    const row =
      target instanceof Element ? target.closest<HTMLButtonElement>('[data-project-id]') : null
    const id = row?.dataset.projectId,
      registry = props.panel.registry()
    if (
      !row ||
      !id ||
      !registry ||
      !canReorder(id) ||
      event.button !== 0 ||
      !event.isPrimary ||
      (event.pointerType !== 'mouse' &&
        !(target instanceof Element && target.closest('.project-drag-handle')))
    )
      return
    pointer = {
      id,
      revision: registry.revision,
      order: ordered().map((project) => project.id),
      row,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
    row.setPointerCapture(event.pointerId)
  }
  function pointerMove(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return
    if (!dragging() && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6) return
    event.preventDefault()
    setDragging(pointer.id)
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLButtonElement>('[data-project-id]')
    const id = row?.dataset.projectId
    if (!row || !id || !list.contains(row) || row === pointer.row) {
      setDrop(null)
      return
    }
    const bounds = row.getBoundingClientRect()
    setDrop({ id, after: event.clientY >= bounds.top + bounds.height / 2 })
  }
  function pointerUp(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return
    if (dragging()) {
      event.preventDefault()
      suppressClick = true
      setTimeout(() => {
        suppressClick = false
      }, 0)
      const target = drop()
      if (target)
        void moveProject(pointer.id, target.id, target.after, pointer.revision, pointer.order)
    }
    finishDrag()
  }
  function keyDown(event: KeyboardEvent) {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-project-id]')
        : null
    const id = row?.dataset.projectId
    if (
      !row ||
      !id ||
      !canReorder(id) ||
      !event.altKey ||
      !['ArrowUp', 'ArrowDown'].includes(event.key)
    )
      return
    event.preventDefault()
    const rows = [...list.querySelectorAll<HTMLButtonElement>('[data-project-id]')]
    const target = rows[rows.indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1)]
    const targetId = target?.dataset.projectId
    if (targetId) void moveProject(id, targetId, event.key === 'ArrowDown')
  }
  onCleanup(finishDrag)

  const heading = (
    <PageHeading
      id="projects-heading"
      title={t('Проекты')}
      context={
        <span class="sidebar-count" id="sidebar-count">
          <span class="sr-only">{t('Проекты')} </span>
          {items().length}
        </span>
      }
    />
  )
  const sidebar = (
    <aside class="project-sidebar" aria-label={t('Выбор проекта')}>
      <div class="project-list-controls">
        <div
          id="project-filter"
          class="project-filter segmented-control"
          role="radiogroup"
          aria-label={t('Какие проекты показывать')}
        >
          <label class="project-filter-option" title={t('Активные')}>
            <input
              type="radio"
              name="project-filter"
              value="active"
              aria-label={t('Активные')}
              checked={props.panel.route().projectFilter === 'active'}
              onChange={() => props.panel.setRoute({ projectFilter: 'active' })}
            />
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="7" />
              <path d="m8 6 6 4-6 4z" />
            </svg>
          </label>
          <label class="project-filter-option" title={t('Все')}>
            <input
              type="radio"
              name="project-filter"
              value="all"
              aria-label={t('Все')}
              checked={props.panel.route().projectFilter === 'all'}
              onChange={() => props.panel.setRoute({ projectFilter: 'all' })}
            />
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 3h5v5H3zm9 0h5v5h-5zM3 12h5v5H3zm9 0h5v5h-5z" />
            </svg>
          </label>
          <label class="project-filter-option" title={t('Архив')}>
            <input
              type="radio"
              name="project-filter"
              value="archive"
              aria-label={t('Архив')}
              checked={props.panel.route().projectFilter === 'archive'}
              onChange={() => props.panel.setRoute({ projectFilter: 'archive' })}
            />
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 3h14v4H3zm1 4v10h12V7M8 11h4" />
            </svg>
          </label>
        </div>
        <button
          ref={searchButton}
          id="project-search-toggle"
          type="button"
          class="button button-quiet icon-button"
          aria-label={searchOpen() ? t('Закрыть поиск проектов') : t('Открыть поиск проектов')}
          title={searchOpen() ? t('Закрыть поиск проектов') : t('Открыть поиск проектов')}
          aria-expanded={searchOpen()}
          aria-controls="project-search-field"
          onClick={toggleSearch}
        >
          <Icon name="search" />
        </button>
      </div>
      <label id="project-search-field" class="search-field" hidden={!searchOpen()}>
        <Icon name="search" />
        <input
          ref={searchInput}
          type="search"
          id="project-search"
          placeholder={t('Найти проект')}
          aria-label={t('Найти проект')}
          autocomplete="off"
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              toggleSearch()
            }
          }}
        />
      </label>
      <div
        ref={list}
        id="project-list"
        class="project-list"
        aria-busy={pending()}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={finishDrag}
        onLostPointerCapture={() => pointer && finishDrag()}
        onKeyDown={keyDown}
      >
        <For
          each={items()}
          fallback={
            <p class="sidebar-empty">
              {!props.panel.snapshot()
                ? t('Собираем список процессов…')
                : query()
                  ? t('Проектов по этому запросу нет.')
                  : props.panel.route().projectFilter === 'active'
                    ? t('Активных проектов нет. Выберите «Все», чтобы увидеть остановленные.')
                    : props.panel.route().projectFilter === 'archive'
                      ? t('В архиве пока нет проектов.')
                      : t(
                          'Нет видимых проектов. Архив доступен в фильтре «Архив», скрытые — в настройках.',
                        )}
            </p>
          }
        >
          {(project, index) => (
            <>
              <Show
                when={
                  !props.panel.snapshot()?.projectOrder?.length &&
                  (index() === 0
                    ? group(project) !== t('Проекты')
                    : group(project) !== group(items()[index() - 1]))
                }
              >
                <div class="project-group-label">{group(project)}</div>
              </Show>
              <button
                type="button"
                class="project-button"
                classList={{
                  'is-selected': project.id === props.panel.route().projectId,
                  'project-dragging': dragging() === project.id,
                  'project-drop-before': drop()?.id === project.id && !drop()?.after,
                  'project-drop-after': drop()?.id === project.id && drop()?.after,
                }}
                data-project-id={project.id}
                data-focus-key={`project:${project.id}`}
                data-reorder-enabled={canReorder(project.id)}
                aria-pressed={project.id === props.panel.route().projectId}
                aria-label={`${project.name}: ${t((projectStates[project.status] || projectStates.unknown)[0])}${project.archived ? t(', в архиве') : ''}`}
                title={t('Перетащите для изменения порядка. С клавиатуры: Alt + ↑ / ↓.')}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                onClick={(event) => {
                  if (suppressClick) {
                    event.preventDefault()
                    return
                  }
                  props.panel.selectProject(project.id)
                }}
              >
                <span class="project-line">
                  <span class="project-drag-handle" aria-hidden="true">
                    ⠿
                  </span>
                  <span class="project-name">
                    {project.favorite ? '★ ' : ''}
                    {project.name}
                  </span>
                  <span
                    class={`status-dot tone-${(projectStates[project.status] || projectStates.unknown)[1]}`}
                    aria-hidden="true"
                  />
                </span>
                <span class="project-details">
                  <span class="project-description">
                    <span
                      class="project-runtime"
                      title={project.stack.join(' / ') || t('Локальный процесс')}
                    >
                      {project.stack.join(' / ') || t('Локальный процесс')}
                    </span>
                    <Show when={project.archived}>
                      <span class="project-archive-label">{t('В архиве')}</span>
                    </Show>
                    <Show when={project.externalServers?.length}>
                      <span class="project-archive-label">External</span>
                    </Show>
                    <div class="project-ports">
                      <For
                        each={projectPorts(project, props.panel.snapshot()?.ports)}
                        fallback={
                          <Show when={!project.containers?.length}>
                            <span class="project-port">
                              {project.services.some((service) => service.pids.length)
                                ? t('Фоновый процесс')
                                : t('Нет открытых портов')}
                            </span>
                          </Show>
                        }
                      >
                        {(port) => <span class="project-port">:{port}</span>}
                      </For>
                    </div>
                  </span>
                  <Show
                    when={
                      project.services.some((service) => service.pids.length) ||
                      project.status === 'unknown'
                    }
                  >
                    <ResourceIndicator
                      value={project}
                      snapshot={props.panel.snapshot()}
                      now={props.panel.now()}
                    />
                  </Show>
                </span>
                <Show when={project.issues?.length}>
                  <div class="project-issue-count tone-warning">
                    {t('Требует внимания: ')}
                    {project.issues?.length}
                  </div>
                </Show>
              </button>
            </>
          )}
        </For>
      </div>
      <div class="sidebar-footer">
        <span class="read-only-mark" aria-hidden="true" />
        {t('Локальные службы этого Mac')}
      </div>
    </aside>
  )
  return (
    <>
      {heading}
      {sidebar}
    </>
  )
}

function ServiceRow(props: ServiceRowProps) {
  const component = () => props.service()
  const activityLabel = () =>
    component().activity?.state === 'ok'
      ? t('Активность подтверждена')
      : component().activity?.state === 'stale'
        ? t('Активность просрочена')
        : component().activity?.state === 'not-configured'
          ? t('Активность не настроена')
          : t('Активность: нет данных')
  const http = () => {
    const service = component(),
      probe = service.probe
    const project = props.panel
      .registry()
      ?.projects.find((project) => service.id.startsWith(`${project.id}:`))
    const configuredProbe = project?.services.find(
      (config) => `${project.id}:${config.id}` === service.id,
    )?.probe
    return probe
      ? probe.code
        ? `HTTP ${probe.code}${probe.latencyMs != null ? t(' / {0} мс', { '0': Math.round(probe.latencyMs) }) : ''}`
        : t('HTTP не ответил')
      : configuredProbe
        ? service.status === 'stopped'
          ? t('HTTP не проверяется: процесс остановлен')
          : service.status === 'unknown'
            ? t('HTTP: нет данных')
            : t('HTTP ещё не проверялся')
        : service.endpoints.length
          ? t('Порт открыт / HTTP не проверялся')
          : t('HTTP-проверка не настроена')
  }
  return (
    <article
      class="service-row service-row-rich"
      classList={{
        'is-selected': component().id === props.panel.route().serviceId,
        'background-inactive': props.background && !component().pids.length,
      }}
    >
      <div class="service-main">
        <button
          class="service-name-button"
          type="button"
          data-service-id={component().id}
          data-focus-key={`service:${component().id}`}
          aria-pressed={component().id === props.panel.route().serviceId}
          aria-label={t('Показать логи: {0}', { '0': tService(component()) })}
          onClick={() =>
            props.panel.setRoute({
              serviceId: component().id,
              sourceId: component().logs[0]?.id || '',
            })
          }
        >
          {tService(component())}
          <Show when={component().logs.length}>
            <Icon name="logs" />
          </Show>
        </button>
        <div class="service-runtime">
          {component().runtime || component().kind || t('Процесс')}
          {component().pids.length ? ` / PID ${component().pids.join(', ')}` : ''}
        </div>
        <div class="service-expected">{expectedStates[component().expected || 'running']}</div>
      </div>
      <div class="service-facts">
        <div
          class={`service-fact tone-${component().status === 'unknown' ? 'muted' : component().pids.length ? 'good' : 'muted'}`}
        >
          {component().status === 'unknown'
            ? t('Процесс: нет данных')
            : component().pids.length
              ? t('Процесс найден')
              : t('Процесс не найден')}
        </div>
        <div
          class={`service-fact tone-${component().probe ? serviceTones[component().status] || 'muted' : 'muted'}`}
        >
          {http()}
        </div>
        <Show when={component().endpoints.length}>
          <div class="service-endpoints">
            {component()
              .endpoints.map((endpoint) => `:${endpoint.port}`)
              .join('  ')}
          </div>
        </Show>
        <Show when={t(component().probe?.error)}>
          <div class="service-note">{t(component().probe?.error)}</div>
        </Show>
      </div>
      <div class="service-activity">
        <div
          class={`service-fact tone-${component().activity?.state === 'ok' ? 'good' : component().activity?.state === 'stale' ? 'warning' : 'muted'}`}
        >
          {activityLabel()}
        </div>
        <Show when={component().activity?.state !== 'not-configured'}>
          <Show when={t(component().activity?.detail)}>
            <div class="service-note">{t(component().activity?.detail)}</div>
          </Show>
          <div class="service-note">
            Heartbeat: {formatMoment(component().activity?.heartbeatAt)}
          </div>
          <div class="service-note">
            {t('Последний успех: ')}
            {formatMoment(component().activity?.lastSuccessAt)}
          </div>
        </Show>
      </div>
      <div class="service-numbers">
        <ResourceIndicator
          value={component()}
          snapshot={props.panel.snapshot()}
          now={props.panel.now()}
        />
        <Show when={component().uptime}>
          <div class="service-note">
            {t('Работает ')}
            {component().uptime}
          </div>
        </Show>
      </div>
      <div class="service-controls">
        <Show
          when={component().control?.available}
          fallback={
            <span class="service-note">
              {t(component().control?.reason || 'Управление не подключено')}
            </span>
          }
        >
          <For each={controlActions}>
            {([action, label]) => (
              <button
                class={`button button-outline${action === 'stop' ? 'control-stop' : ''}`}
                type="button"
                data-control-action={action}
                data-service-id={component().id}
                data-focus-key={`control:${component().id}:${action}`}
                disabled={
                  Boolean(props.pending()) ||
                  !props.panel.sessionReady() ||
                  (action === 'start' ? component().pids.length > 0 : !component().pids.length)
                }
                title={
                  !props.panel.sessionReady()
                    ? t(props.panel.sessionError() || 'Загружаем сессию управления')
                    : ''
                }
                onClick={() => props.onControl(component().id, action)}
              >
                {t(label)}
              </button>
            )}
          </For>
          <Show when={props.pending()?.serviceId === component().id}>
            <span class="service-note">{t('Операция выполняется…')}</span>
          </Show>
        </Show>
      </div>
      <Show when={component().workerTasks}>
        <WorkerTasks panel={props.panel} service={component}>
          <WorkerResources
            panel={props.panel}
            projectId={() => props.panel.project()?.id}
            service={component}
          />
        </WorkerTasks>
      </Show>
      <Show when={component().issues?.length}>
        <ul class="service-issues">
          <For each={component().issues}>
            {(issue) => (
              <li class={`tone-${issue.level === 'error' ? 'error' : 'warning'}`}>
                {t(issue.message)}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </article>
  )
}

export function Projects(props: PanelProps) {
  const project = () => props.panel.project()
  const [expanded, setExpanded] = createSignal(new Set<string>())
  const [pending, setPending] = createSignal<PendingControl | null>(null)
  const [controlResult, setControlResult] = createSignal('')
  const [controlError, setControlError] = createSignal(false)
  createEffect(on(locale, () => setControlResult(''), { defer: true }))
  const mainServices = createMemo(() =>
    (project()?.services || []).filter((service) => !backgroundService(service)),
  )
  const backgroundServices = createMemo(() =>
    (project()?.services || [])
      .filter(backgroundService)
      .sort((a, b) => Number(Boolean(b.pids.length)) - Number(Boolean(a.pids.length))),
  )
  const projectUrl = () =>
    project()
      ?.services.map((service) => localUrl(service.url))
      .find((url): url is string => Boolean(url))

  async function controlService(serviceId: string, action: ControlAction) {
    const item = project(),
      component = item?.services.find((service) => service.id === serviceId)
    if (!item || !component?.control?.available || pending()) return
    if (!props.panel.sessionReady()) {
      props.panel.notify(
        props.panel.sessionError() ||
          t('Сессия ещё не готова. Обновите страницу перед управлением службами.'),
        true,
      )
      return
    }
    const verbs = {
      get start() {
        return t('Запустить')
      },
      get stop() {
        return t('Остановить')
      },
      get restart() {
        return t('Перезапустить')
      },
    }
    const expectedLabel = component.control.label
    if (
      !(await props.panel.confirm({
        title: `${verbs[action]} «${item.name} / ${component.name}»?`,
        description: t('Служба: {0}.\nЭто изменит состояние локального процесса.', {
          '0': expectedLabel || component.id,
        }),
        danger: action === 'stop',
      }))
    )
      return
    if (pending()) return
    const operationId = crypto.randomUUID()
    setPending({ serviceId, operationId })
    setControlError(false)
    setControlResult(t('{0}: операция выполняется…', { '0': verbs[action] }))
    try {
      const result = await props.panel.api('/api/control', {
        method: 'POST',
        body: { projectId: item.id, serviceId, action, operationId, expectedLabel },
      })
      setControlResult(
        `${item.name} / ${component.name}: ${t(result.message || 'Операция завершена. Обновляем состояние.')}`,
      )
      await props.panel.refreshSnapshot()
    } catch (error) {
      setControlError(true)
      setControlResult(
        `${item.name} / ${component.name}: ${error instanceof ApiError && error.unknown ? t('результат операции неизвестен: подтверждение не получено. Проверьте состояние компонента и события в истории. Автоматического повтора не будет.') : t(errorMessage(error))}`,
      )
      if (error instanceof ApiError && error.unknown) void props.panel.refreshSnapshot()
    } finally {
      setPending(null)
    }
  }

  return (
    <section
      id="projects-view"
      class="page-view projects-layout"
      aria-labelledby="projects-heading"
      hidden={props.panel.route().view !== 'projects'}
    >
      <ProjectSidebar panel={props.panel} />
      <div class="project-workspace">
        <section id="project-overview" class="project-overview" aria-label={t('Выбранный проект')}>
          <Show
            when={project()}
            fallback={
              <div class="initial-state">
                <span class="initial-symbol" aria-hidden="true">
                  ⌁
                </span>
                <h2>{t('Проект не выбран')}</h2>
                <p>
                  {t('Выберите проект слева, посмотрите порты или добавьте настройку проекта.')}
                </p>
                <button
                  class="button button-link"
                  type="button"
                  onClick={() => props.panel.openEditor()}
                >
                  {t('Добавить проект')}
                </button>
              </div>
            }
          >
            {(selected) => (
              <>
                <div class="project-title-row">
                  <h2 class="project-title">{selected().name}</h2>
                  <div class="project-title-actions">
                    <button
                      class="button button-quiet icon-button"
                      type="button"
                      data-focus-key="edit-project"
                      aria-label={t('Настроить {0}', { '0': selected().name })}
                      title={t('Настроить проект')}
                      onClick={() => props.panel.openEditor(selected().id)}
                    >
                      <Icon name="settings" />
                    </button>
                    <Show when={projectUrl()}>
                      <a
                        class="button button-link"
                        href={projectUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-focus-key="open-project"
                        aria-label={t('Открыть {0}', { '0': selected().name })}
                        title={t('Открыть проект')}
                      >
                        <span class="project-open-label">{t('Открыть проект')}</span>
                        <Icon name="external" />
                      </a>
                    </Show>
                  </div>
                </div>
                <p class="project-path">{selected().path}</p>
                <div class="project-badges">
                  <Status status={selected().status} />
                  <For each={selected().stack}>
                    {(stack) => <span class="stack-label">{stack}</span>}
                  </For>
                  <Show when={selected().source === 'discovered'}>
                    <span class="discovered-label">{t('Обнаружен автоматически')}</span>
                  </Show>
                  <Show when={selected().archived}>
                    <span class="discovered-label">{t('В архиве')}</span>
                  </Show>
                  <Show when={selected().group}>
                    <span class="discovered-label">{selected().group}</span>
                  </Show>
                </div>
                <Show
                  when={
                    projectPorts(selected(), props.panel.snapshot()?.ports).length ||
                    !selected().containers?.length
                  }
                >
                  <div class="project-totals">
                    <span>
                      {t('Портов: ')}
                      <strong>
                        {projectPorts(selected(), props.panel.snapshot()?.ports).length}
                      </strong>
                    </span>
                  </div>
                </Show>
                <Show when={selected().issues?.length}>
                  <ul class="project-issues">
                    <For each={selected().issues}>
                      {(issue) => (
                        <li class={`tone-${issue.level === 'error' ? 'error' : 'warning'}`}>
                          {t(issue.message)}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </>
            )}
          </Show>
        </section>
        <Show when={project()}>
          {(selected) => (
            <>
              <ExternalServers project={selected()} />
              <ProjectResources panel={props.panel} project={selected} />
              <section
                id="project-software"
                class="project-software"
                aria-label={t('Версии среды проекта')}
              >
                <ProjectSoftware panel={props.panel} projectId={() => selected().id} />
              </section>
              <section
                id="services-section"
                class="services-section"
                aria-label={t('Компоненты проекта')}
              >
                <div class="section-heading">
                  <div class="heading-title">
                    <h2>{t('Компоненты')}</h2>
                    <Show when={backgroundServices().length}>
                      <InfoTip topic={t('Автоматически обнаруженные процессы')}>
                        <p>
                          {t(
                            'Найдены автоматически: вспомогательные команды, проверки и другие процессы проекта. Записи сохраняются после завершения; активные показаны первыми.',
                          )}
                        </p>
                      </InfoTip>
                    </Show>
                  </div>
                  <span id="services-count" class="section-context">
                    {backgroundServices().length
                      ? t('{0} основных · {1} обнаруженных', {
                          '0': mainServices().length,
                          '1': backgroundServices().length,
                        })
                      : t('{0} в проекте', { '0': selected().services.length })}
                  </span>
                </div>
                <div id="service-list" class="service-list">
                  <For each={mainServices()}>
                    {(service) => (
                      <ServiceRow
                        panel={props.panel}
                        service={() => service}
                        pending={pending}
                        onControl={controlService}
                      />
                    )}
                  </For>
                  <Show when={backgroundServices().length}>
                    <details
                      class="background-services"
                      open={expanded().has(selected().id)}
                      onToggle={(event) => {
                        const id = selected()?.id
                        if (!id) return
                        const open = event.currentTarget.open
                        setExpanded((previous) => {
                          const next = new Set(previous)
                          if (open) next.add(id)
                          else next.delete(id)
                          return next
                        })
                      }}
                    >
                      <summary
                        class="background-summary"
                        data-focus-key={`background:${selected().id}`}
                      >
                        <span>{t('Автоматически обнаруженные процессы')}</span>
                        <span class="section-context">
                          {t('Всего: ')}
                          {backgroundServices().length} {t(' · активных:')}{' '}
                          {backgroundServices().filter((service) => service.pids.length).length}
                        </span>
                      </summary>
                      <div class="service-list background-service-list">
                        <For each={backgroundServices()}>
                          {(service) => (
                            <ServiceRow
                              panel={props.panel}
                              service={() => service}
                              background
                              pending={pending}
                              onControl={controlService}
                            />
                          )}
                        </For>
                      </div>
                    </details>
                  </Show>
                </div>
                <div
                  id="control-result"
                  class="notice control-result"
                  classList={{ 'notice-error': controlError() }}
                  role="status"
                  aria-live="polite"
                  hidden={!controlResult()}
                >
                  {t(controlResult())}
                </div>
              </section>
              <Show when={selected().containers?.length}>
                <section class="services-section" aria-label="Docker Compose">
                  <div class="section-heading">
                    <h2>Docker Compose</h2>
                  </div>
                  <div class="service-list">
                    <For each={selected().containers}>
                      {(container) => <ContainerRow container={container} />}
                    </For>
                  </div>
                </section>
              </Show>
            </>
          )}
        </Show>
        <Logs panel={props.panel} />
      </div>
    </section>
  )
}
