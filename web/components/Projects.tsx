import { For, Show, createMemo, createSignal, onCleanup } from 'solid-js';
import type { Accessor } from 'solid-js';
import { filterProjects, formatMoment, localUrl } from '../lib/format.ts';
import { Icon, ResourceIndicator, Status } from './ui.tsx';
import { ProjectResources, WorkerResources } from './ResourceCharts.tsx';
import { WorkerTasks } from './WorkerTasks.tsx';
import { ProjectSoftware } from './Software.tsx';
import { Logs } from './Logs.tsx';
import type { ControlResult, PanelProps, Project, Service } from '../types.ts';
import { ApiError, errorMessage } from '../types.ts';

type ControlAction = ControlResult['action'];
type PendingControl = { serviceId: string; operationId: string };
type DropTarget = { id: string; after: boolean };
type ProjectPointer = {
  id: string;
  revision: number;
  order: string[];
  row: HTMLButtonElement;
  pointerId: number;
  x: number;
  y: number;
};
type ServiceRowProps = PanelProps & {
  service: Accessor<Service>;
  background?: boolean;
  pending: Accessor<PendingControl | null>;
  onControl(serviceId: string, action: ControlAction): Promise<void>;
};
const controlActions = [
  ['start', 'Запустить'],
  ['stop', 'Остановить'],
  ['restart', 'Перезапустить'],
] as const;

const projectStates = {
  running: ['Работает', 'good'],
  partial: ['Требует внимания', 'warning'],
  stopped: ['Остановлен', 'error'],
  unknown: ['Нет данных', 'muted'],
};
const serviceTones = {
  responding: 'good',
  listening: 'quiet',
  running: 'good',
  stopped: 'muted',
  unavailable: 'warning',
  unknown: 'muted',
};
const expectedStates = {
  running: 'Должен работать',
  stopped: 'Должен быть выключен',
  manual: 'Ручной режим',
};
const projectPorts = (project: Project | null) =>
  [
    ...new Set(
      (project?.services || []).flatMap((service) =>
        service.endpoints.map((endpoint) => endpoint.port)
      )
    ),
  ].sort((a, b) => a - b);
const backgroundService = (service: Service) =>
  service.kind === 'discovered' &&
  service.expected === 'manual' &&
  !service.control?.label &&
  !service.control?.available &&
  !service.issues?.length &&
  !service.workerTasks;

function ProjectSidebar(props: PanelProps) {
  const panel = props.panel;
  const [query, setQuery] = createSignal('');
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  const [dragging, setDragging] = createSignal('');
  const [drop, setDrop] = createSignal<DropTarget | null>(null);
  let searchInput!: HTMLInputElement;
  let searchButton!: HTMLButtonElement;
  let list!: HTMLDivElement;
  let pointer: ProjectPointer | null = null;
  let suppressClick = false;
  const ordered = createMemo(() => {
    const snapshot = panel.snapshot();
    const order = snapshot?.projectOrder?.length
      ? snapshot.projectOrder
      : panel.registry()?.projectOrder || [];
    const positions = new Map(order.map((id, index) => [id, index]));
    return [...(panel.snapshot()?.projects || [])].sort(
      (a, b) =>
        (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) ||
        Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
        Number(Boolean(a.temporary)) - Number(Boolean(b.temporary)) ||
        (a.group || '').localeCompare(b.group || '', 'ru') ||
        a.name.localeCompare(b.name, 'ru')
    );
  });
  const items = createMemo(() =>
    filterProjects(ordered(), panel.route().projectFilter).filter((project) =>
      `${project.name} ${project.path} ${project.stack.join(' ')} ${project.group || ''}`
        .toLocaleLowerCase('ru-RU')
        .includes(query().trim().toLocaleLowerCase('ru-RU'))
    )
  );
  const group = (project: Project) =>
    project.favorite
      ? 'Избранное'
      : project.temporary
        ? 'Временные проекты'
        : project.group || 'Проекты';
  const canReorder = (id: string) =>
    !pending() &&
    panel.sessionReady() &&
    Boolean(panel.registry()?.projects.some((project) => project.id === id));

  function toggleSearch() {
    const open = !searchOpen();
    setSearchOpen(open);
    if (!open) setQuery('');
    queueMicrotask(() => (open ? searchInput : searchButton)?.focus());
  }

  async function moveProject(
    id: string,
    targetId: string,
    after: boolean,
    revision = panel.registry()?.revision,
    initial = ordered().map((project) => project.id)
  ) {
    const registry = panel.registry();
    if (pending() || !registry || id === targetId) return;
    const known = new Set(registry.projects.map((project) => project.id));
    const previous = [...new Set([...initial, ...known])].filter((projectId) =>
      known.has(projectId)
    );
    if (!previous.includes(id) || !previous.includes(targetId)) return;
    const projectOrder = previous.filter((projectId) => projectId !== id);
    projectOrder.splice(projectOrder.indexOf(targetId) + Number(after), 0, id);
    if (projectOrder.every((projectId, index) => projectId === previous[index])) return;
    setPending(true);
    panel.notify('Сохраняем порядок проектов…');
    try {
      const registry = await panel.api('/api/projects/order', {
        method: 'PUT',
        body: { revision, projectOrder },
      });
      panel.acceptRegistry(registry);
      await panel.refreshSnapshot();
      panel.notify('Порядок проектов сохранён.');
    } catch (error) {
      await panel.refreshRegistry();
      await panel.refreshSnapshot();
      panel.notify(
        error instanceof ApiError && error.status === 409
          ? 'Каталог изменился. Список обновлён; повторите перемещение.'
          : errorMessage(error, 'Не удалось сохранить порядок проектов.'),
        true
      );
    } finally {
      setPending(false);
    }
  }

  function finishDrag() {
    pointer = null;
    setDragging('');
    setDrop(null);
  }
  function pointerDown(event: PointerEvent) {
    const target = event.target;
    const row =
      target instanceof Element ? target.closest<HTMLButtonElement>('[data-project-id]') : null;
    const id = row?.dataset.projectId,
      registry = panel.registry();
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
      return;
    pointer = {
      id,
      revision: registry.revision,
      order: ordered().map((project) => project.id),
      row,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    row.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    if (!dragging() && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 6) return;
    event.preventDefault();
    setDragging(pointer.id);
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLButtonElement>('[data-project-id]');
    const id = row?.dataset.projectId;
    if (!row || !id || !list.contains(row) || row === pointer.row) {
      setDrop(null);
      return;
    }
    const bounds = row.getBoundingClientRect();
    setDrop({ id, after: event.clientY >= bounds.top + bounds.height / 2 });
  }
  function pointerUp(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    if (dragging()) {
      event.preventDefault();
      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 0);
      const target = drop();
      if (target)
        void moveProject(pointer.id, target.id, target.after, pointer.revision, pointer.order);
    }
    finishDrag();
  }
  function keyDown(event: KeyboardEvent) {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-project-id]')
        : null;
    const id = row?.dataset.projectId;
    if (
      !row ||
      !id ||
      !canReorder(id) ||
      !event.altKey ||
      !['ArrowUp', 'ArrowDown'].includes(event.key)
    )
      return;
    event.preventDefault();
    const rows = [...list.querySelectorAll<HTMLButtonElement>('[data-project-id]')];
    const target = rows[rows.indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1)];
    const targetId = target?.dataset.projectId;
    if (targetId) void moveProject(id, targetId, event.key === 'ArrowDown');
  }
  onCleanup(finishDrag);

  return (
    <aside class="project-sidebar" aria-label="Выбор проекта">
      <div class="sidebar-heading">
        <h1>Проекты</h1>
        <span class="sidebar-count" id="sidebar-count">
          {items().length}
        </span>
        <div
          id="project-filter"
          class="project-filter"
          role="radiogroup"
          aria-label="Какие проекты показывать"
        >
          <label class="project-filter-option" title="Активные">
            <input
              type="radio"
              name="project-filter"
              value="active"
              aria-label="Активные"
              checked={panel.route().projectFilter === 'active'}
              onChange={() => panel.setRoute({ projectFilter: 'active' })}
            />
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="7" />
              <path d="m8 6 6 4-6 4z" />
            </svg>
          </label>
          <label class="project-filter-option" title="Все">
            <input
              type="radio"
              name="project-filter"
              value="all"
              aria-label="Все"
              checked={panel.route().projectFilter === 'all'}
              onChange={() => panel.setRoute({ projectFilter: 'all' })}
            />
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 3h5v5H3zm9 0h5v5h-5zM3 12h5v5H3zm9 0h5v5h-5z" />
            </svg>
          </label>
          <label class="project-filter-option project-filter-archive" title="Архив">
            <input
              type="radio"
              name="project-filter"
              value="archive"
              aria-label="Архив"
              checked={panel.route().projectFilter === 'archive'}
              onChange={() => panel.setRoute({ projectFilter: 'archive' })}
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
          aria-label={searchOpen() ? 'Закрыть поиск проектов' : 'Открыть поиск проектов'}
          title={searchOpen() ? 'Закрыть поиск проектов' : 'Открыть поиск проектов'}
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
          placeholder="Найти проект"
          aria-label="Найти проект"
          autocomplete="off"
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              toggleSearch();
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
              {!panel.snapshot()
                ? 'Собираем список процессов…'
                : query()
                  ? 'Проектов по этому запросу нет.'
                  : panel.route().projectFilter === 'active'
                    ? 'Активных проектов нет. Выберите «Все», чтобы увидеть остановленные.'
                    : panel.route().projectFilter === 'archive'
                      ? 'В архиве пока нет проектов.'
                      : 'Нет видимых проектов. Архив доступен в фильтре «Архив», скрытые — в настройках.'}
            </p>
          }
        >
          {(project, index) => (
            <>
              <Show
                when={
                  !panel.snapshot()?.projectOrder?.length &&
                  (index() === 0
                    ? group(project) !== 'Проекты'
                    : group(project) !== group(items()[index() - 1]))
                }
              >
                <div class="project-group-label">{group(project)}</div>
              </Show>
              <button
                type="button"
                class="project-button"
                classList={{
                  'is-selected': project.id === panel.route().projectId,
                  'project-dragging': dragging() === project.id,
                  'project-drop-before': drop()?.id === project.id && !drop()?.after,
                  'project-drop-after': drop()?.id === project.id && drop()?.after,
                }}
                data-project-id={project.id}
                data-focus-key={`project:${project.id}`}
                data-reorder-enabled={canReorder(project.id)}
                aria-pressed={project.id === panel.route().projectId}
                aria-label={`${project.name}: ${(projectStates[project.status] || projectStates.unknown)[0]}${project.archived ? ', в архиве' : ''}`}
                title="Перетащите для изменения порядка. С клавиатуры: Alt + ↑ / ↓."
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                onClick={(event) => {
                  if (suppressClick) {
                    event.preventDefault();
                    return;
                  }
                  panel.selectProject(project.id);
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
                      title={project.stack.join(' / ') || 'Локальный процесс'}
                    >
                      {project.stack.join(' / ') || 'Локальный процесс'}
                    </span>
                    <Show when={project.archived}>
                      <span class="project-archive-label">В архиве</span>
                    </Show>
                    <div class="project-ports">
                      <For
                        each={projectPorts(project)}
                        fallback={
                          <span class="project-port">
                            {project.services.some((service) => service.pids.length)
                              ? 'Фоновый процесс'
                              : 'Нет открытых портов'}
                          </span>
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
                    <ResourceIndicator value={project} snapshot={panel.snapshot()} now={panel.now()} />
                  </Show>
                </span>
                <Show when={project.issues?.length}>
                  <div class="project-issue-count tone-warning">
                    Требует внимания: {project.issues?.length}
                  </div>
                </Show>
              </button>
            </>
          )}
        </For>
      </div>
      <div class="sidebar-footer">
        <span class="read-only-mark" aria-hidden="true" />
        Локальные службы этого Mac
      </div>
    </aside>
  );
}

function ServiceRow(props: ServiceRowProps) {
  const panel = props.panel;
  const component = props.service;
  const activityLabel = () =>
    component().activity?.state === 'ok'
      ? 'Активность подтверждена'
      : component().activity?.state === 'stale'
        ? 'Активность просрочена'
        : component().activity?.state === 'not-configured'
          ? 'Активность не настроена'
          : 'Активность: нет данных';
  const http = () => {
    const service = component(),
      probe = service.probe;
    const project = panel.registry()?.projects.find((project) => service.id.startsWith(`${project.id}:`));
    const configuredProbe = project?.services.find((config) => `${project.id}:${config.id}` === service.id)?.probe;
    return probe
      ? probe.code
        ? `HTTP ${probe.code}${probe.latencyMs != null ? ` / ${Math.round(probe.latencyMs)} мс` : ''}`
        : 'HTTP не ответил'
      : configuredProbe
        ? service.status === 'stopped'
          ? 'HTTP не проверяется: процесс остановлен'
          : service.status === 'unknown'
            ? 'HTTP: нет данных'
            : 'HTTP ещё не проверялся'
        : service.endpoints.length
          ? 'Порт открыт / HTTP не проверялся'
          : 'HTTP-проверка не настроена';
  };
  return (
    <article
      class="service-row service-row-rich"
      classList={{
        'is-selected': component().id === panel.route().serviceId,
        'background-inactive': props.background && !component().pids.length,
      }}
    >
      <div class="service-main">
        <button
          class="service-name-button"
          type="button"
          data-service-id={component().id}
          data-focus-key={`service:${component().id}`}
          aria-pressed={component().id === panel.route().serviceId}
          aria-label={`Показать логи: ${component().name}`}
          onClick={() =>
            panel.setRoute({ serviceId: component().id, sourceId: component().logs[0]?.id || '' })
          }
        >
          {component().name}
          <Show when={component().logs.length}>
            <Icon name="logs" />
          </Show>
        </button>
        <div class="service-runtime">
          {component().runtime || component().kind || 'Процесс'}
          {component().pids.length ? ` / PID ${component().pids.join(', ')}` : ''}
        </div>
        <div class="service-expected">{expectedStates[component().expected || 'running']}</div>
      </div>
      <div class="service-facts">
        <div
          class={`service-fact tone-${component().status === 'unknown' ? 'muted' : component().pids.length ? 'good' : 'muted'}`}
        >
          {component().status === 'unknown'
            ? 'Процесс: нет данных'
            : component().pids.length
              ? 'Процесс найден'
              : 'Процесс не найден'}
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
        <Show when={component().probe?.error}>
          <div class="service-note">{component().probe?.error}</div>
        </Show>
      </div>
      <div class="service-activity">
        <div
          class={`service-fact tone-${component().activity?.state === 'ok' ? 'good' : component().activity?.state === 'stale' ? 'warning' : 'muted'}`}
        >
          {activityLabel()}
        </div>
        <Show when={component().activity?.state !== 'not-configured'}>
          <Show when={component().activity?.detail}>
            <div class="service-note">{component().activity?.detail}</div>
          </Show>
          <div class="service-note">
            Heartbeat: {formatMoment(component().activity?.heartbeatAt)}
          </div>
          <div class="service-note">
            Последний успех: {formatMoment(component().activity?.lastSuccessAt)}
          </div>
        </Show>
      </div>
      <div class="service-numbers">
        <ResourceIndicator value={component()} snapshot={panel.snapshot()} now={panel.now()} />
        <Show when={component().uptime}>
          <div class="service-note">Работает {component().uptime}</div>
        </Show>
      </div>
      <div class="service-controls">
        <Show
          when={component().control?.available}
          fallback={
            <span class="service-note">
              {component().control?.reason || 'Управление не подключено'}
            </span>
          }
        >
          <For each={controlActions}>
            {([action, label]) => (
              <button
                class={`button button-quiet${action === 'stop' ? ' control-stop' : ''}`}
                type="button"
                data-control-action={action}
                data-service-id={component().id}
                data-focus-key={`control:${component().id}:${action}`}
                disabled={
                  Boolean(props.pending()) ||
                  !panel.sessionReady() ||
                  (action === 'start' ? component().pids.length > 0 : !component().pids.length)
                }
                title={
                  !panel.sessionReady() ? panel.sessionError() || 'Загружаем сессию управления' : ''
                }
                onClick={() => props.onControl(component().id, action)}
              >
                {label}
              </button>
            )}
          </For>
          <Show when={props.pending()?.serviceId === component().id}>
            <span class="service-note">Операция выполняется…</span>
          </Show>
        </Show>
      </div>
      <Show when={component().workerTasks}>
        <WorkerTasks panel={panel} service={component}>
          <WorkerResources
            panel={panel}
            projectId={() => panel.project()?.id}
            service={component}
          />
        </WorkerTasks>
      </Show>
      <Show when={component().issues?.length}>
        <ul class="service-issues">
          <For each={component().issues}>
            {(issue) => (
              <li class={`tone-${issue.level === 'error' ? 'error' : 'warning'}`}>
                {issue.message}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </article>
  );
}

export function Projects(props: PanelProps) {
  const panel = props.panel;
  const project = panel.project;
  const [expanded, setExpanded] = createSignal(new Set<string>());
  const [pending, setPending] = createSignal<PendingControl | null>(null);
  const [controlResult, setControlResult] = createSignal('');
  const [controlError, setControlError] = createSignal(false);
  const mainServices = createMemo(() =>
    (project()?.services || []).filter((service) => !backgroundService(service))
  );
  const backgroundServices = createMemo(() =>
    (project()?.services || [])
      .filter(backgroundService)
      .sort((a, b) => Number(Boolean(b.pids.length)) - Number(Boolean(a.pids.length)))
  );
  const projectUrl = () =>
    project()
      ?.services.map((service) => localUrl(service.url))
      .find((url): url is string => Boolean(url));

  async function controlService(serviceId: string, action: ControlAction) {
    const item = project(),
      component = item?.services.find((service) => service.id === serviceId);
    if (!item || !component?.control?.available || pending()) return;
    if (!panel.sessionReady()) {
      panel.notify(
        panel.sessionError() ||
          'Сессия ещё не готова. Обновите страницу перед управлением службами.',
        true
      );
      return;
    }
    const verbs = { start: 'Запустить', stop: 'Остановить', restart: 'Перезапустить' };
    const expectedLabel = component.control.label;
    if (
      !(await panel.confirm({
        title: `${verbs[action]} «${item.name} / ${component.name}»?`,
        description: `Служба: ${expectedLabel || component.id}.\nЭто изменит состояние локального процесса.`,
        danger: action === 'stop',
      }))
    )
      return;
    if (pending()) return;
    const operationId = crypto.randomUUID();
    setPending({ serviceId, operationId });
    setControlError(false);
    setControlResult(`${verbs[action]}: операция выполняется…`);
    try {
      const result = await panel.api('/api/control', {
        method: 'POST',
        body: { projectId: item.id, serviceId, action, operationId, expectedLabel },
      });
      setControlResult(
        `${item.name} / ${component.name}: ${result.message || 'Операция завершена. Обновляем состояние.'}`
      );
      await panel.refreshSnapshot();
    } catch (error) {
      setControlError(true);
      setControlResult(
        `${item.name} / ${component.name}: ${error instanceof ApiError && error.unknown ? 'результат операции неизвестен: подтверждение не получено. Проверьте состояние компонента и события в истории. Автоматического повтора не будет.' : errorMessage(error)}`
      );
      if (error instanceof ApiError && error.unknown) void panel.refreshSnapshot();
    } finally {
      setPending(null);
    }
  }

  return (
    <section
      id="projects-view"
      class="projects-layout"
      aria-label="Локальные проекты"
      hidden={panel.route().view !== 'projects'}
    >
      <ProjectSidebar panel={panel} />
      <div class="project-workspace">
        <section id="project-overview" class="project-overview" aria-label="Выбранный проект">
          <Show
            when={project()}
            fallback={
              <div class="initial-state">
                <span class="initial-symbol" aria-hidden="true">
                  ⌁
                </span>
                <h2>Проект не выбран</h2>
                <p>Выберите проект слева, посмотрите порты или добавьте настройку проекта.</p>
                <button class="button button-link" type="button" onClick={() => panel.openEditor()}>
                  Добавить проект
                </button>
              </div>
            }
          >
            {(selected) => (
              <>
                <div class="project-title-row">
                  <h1 class="project-title">{selected().name}</h1>
                  <div class="project-title-actions">
                    <button
                      class="button button-quiet icon-button"
                      type="button"
                      data-focus-key="edit-project"
                      aria-label={`Настроить ${selected().name}`}
                      title="Настроить проект"
                      onClick={() => panel.openEditor(selected().id)}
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
                        aria-label={`Открыть ${selected().name}`}
                      >
                        Открыть проект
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
                    <span class="discovered-label">Обнаружен автоматически</span>
                  </Show>
                  <Show when={selected().archived}>
                    <span class="discovered-label">В архиве</span>
                  </Show>
                  <Show when={selected().group}>
                    <span class="discovered-label">{selected().group}</span>
                  </Show>
                </div>
                <div class="project-totals">
                  <span>
                    Портов: <strong>{projectPorts(selected()).length}</strong>
                  </span>
                </div>
                <Show when={selected().issues?.length}>
                  <ul class="project-issues">
                    <For each={selected().issues}>
                      {(issue) => (
                        <li class={`tone-${issue.level === 'error' ? 'error' : 'warning'}`}>
                          {issue.message}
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
              <ProjectResources panel={panel} project={selected} />
              <section
                id="project-software"
                class="project-software"
                aria-label="Версии среды проекта"
              >
                <ProjectSoftware panel={panel} projectId={() => selected().id} />
              </section>
              <section
                id="services-section"
                class="services-section"
                aria-label="Компоненты проекта"
              >
                <div class="section-heading">
                  <h2>Компоненты</h2>
                  <span id="services-count" class="section-context">
                    {backgroundServices().length
                      ? `${mainServices().length} основных · ${backgroundServices().length} обнаруженных`
                      : `${selected().services.length} в проекте`}
                  </span>
                </div>
                <div id="service-list" class="service-list">
                  <For each={mainServices()}>
                    {(service) => (
                      <ServiceRow
                        panel={panel}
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
                        const id = selected()?.id;
                        if (!id) return;
                        const open = event.currentTarget.open;
                        setExpanded((previous) => {
                          const next = new Set(previous);
                          if (open) next.add(id);
                          else next.delete(id);
                          return next;
                        });
                      }}
                    >
                      <summary
                        class="background-summary"
                        data-focus-key={`background:${selected().id}`}
                      >
                        <span>Автоматически обнаруженные процессы</span>
                        <span class="section-context">
                          Всего: {backgroundServices().length} · активных:{' '}
                          {backgroundServices().filter((service) => service.pids.length).length}
                        </span>
                      </summary>
                      <p class="background-description">
                        Найдены автоматически: вспомогательные команды, проверки и другие процессы
                        проекта. Записи сохраняются после завершения; активные показаны первыми.
                      </p>
                      <div class="service-list background-service-list">
                        <For each={backgroundServices()}>
                          {(service) => (
                            <ServiceRow
                              panel={panel}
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
                  {controlResult()}
                </div>
              </section>
            </>
          )}
        </Show>
        <Logs panel={panel} />
      </div>
    </section>
  );
}
