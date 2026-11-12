import type { JSX } from 'solid-js';
import {
  errorMessage,
  type PanelProps,
  type Panel,
  type View,
  type Route,
  type Project,
  type History as HistoryData,
} from '../types.ts';
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { summarizeResources, summarizeSecurity } from '../lib/dashboard.ts';
import { formatBytes, formatCpu, formatMoment, isFreshSnapshot } from '../lib/format.ts';
import { securityStatus, SEVERITY } from '../lib/software.ts';

const colors = [
  '#99c4ed',
  '#c4adeb',
  '#9ac8a5',
  '#d4bb86',
  '#e1a19e',
  '#86c7c9',
  '#d5a8c9',
  '#b2bbce',
];
const rankingLimit = 5;

function Stat(props: {
  value: number | string;
  label: string;
  class?: string;
  children?: JSX.Element;
}) {
  return (
    <div class={`dashboard-stat ${props.class || ''}`}>
      <strong>{props.value}</strong>
      <span>{props.label}</span>
      {props.children}
    </div>
  );
}

function Action(props: {
  panel: Panel;
  view: View;
  options?: Partial<Route>;
  children?: JSX.Element;
}) {
  return (
    <button
      type="button"
      class="dashboard-link"
      data-dashboard-view={props.view}
      onClick={() =>
        props.panel.navigate(
          props.view,
          props.options || (props.view === 'history' ? { projectId: '' } : {})
        )
      }
    >
      {props.children}
    </button>
  );
}

function ProjectLink(props: { panel: Panel; project: Project; serviceId?: string }) {
  return (
    <button
      type="button"
      class="dashboard-project-link"
      data-dashboard-project={props.project.id}
      aria-label={`Открыть проект ${props.project.name}`}
      onClick={() => props.panel.selectProject(props.project.id, props.serviceId || '')}
    >
      {props.project.name}
    </button>
  );
}

function Widget(props: {
  panel: Panel;
  title: string;
  view: View;
  link?: string;
  class?: string;
  children?: JSX.Element;
}) {
  return (
    <section class={`dashboard-widget ${props.class || ''}`}>
      <div class="dashboard-widget-heading">
        <h2>{props.title}</h2>
        <Action panel={props.panel} view={props.view}>
          {props.link || 'Подробнее'}
        </Action>
      </div>
      {props.children}
    </section>
  );
}

function Ranking(props: {
  panel: Panel;
  kind: 'cpu' | 'memory';
  summary: ReturnType<typeof summarizeResources>;
  palette: Map<string, string>;
  fresh: boolean;
}) {
  const [expanded, setExpanded] = createSignal(false);
  const metric = () => (props.kind === 'cpu' ? 'cpuPercent' : 'memoryBytes');
  const ranked = () => props.summary[props.kind];
  const total = () => props.summary[metric()];
  const format = (value: number | null) =>
    props.kind === 'cpu' ? formatCpu(value) : formatBytes(value);
  const share = (project: Project) => {
    const sum = total();
    return project.status !== 'unknown' && sum !== null && sum > 0
      ? (project[metric()] / sum) * 100
      : 0;
  };
  return (
    <section class={`dashboard-ranking dashboard-ranking-${props.kind}`}>
      <div class="dashboard-ranking-heading">
        <div>
          <h2>{props.kind === 'cpu' ? 'Загрузка CPU' : 'Память RAM'}</h2>
          <p>{props.fresh ? 'Сейчас у проектов' : 'Последний снимок проектов'}</p>
        </div>
        <strong class="dashboard-resource-total">{format(total())}</strong>
      </div>
      <div class="dashboard-distribution" aria-hidden="true">
        <For
          each={ranked().filter((project) => project.status !== 'unknown' && project[metric()] > 0)}
        >
          {(project) => (
            <span
              style={{
                width: `${share(project)}%`,
                'background-color': props.palette.get(project.id),
              }}
            />
          )}
        </For>
      </div>
      <Show
        when={ranked().length}
        fallback={
          <p class="dashboard-empty">Добавьте проект в настройках или дождитесь первого сбора.</p>
        }
      >
        <ol id={`dashboard-rank-${props.kind}`} class="dashboard-rank-list">
          <For each={expanded() ? ranked() : ranked().slice(0, rankingLimit)}>
            {(project) => (
              <li
                class="dashboard-rank"
                classList={{ 'dashboard-rank-unknown': project.status === 'unknown' }}
                style={{ '--project-color': props.palette.get(project.id) }}
              >
                <ProjectLink panel={props.panel} project={project} />
                <div class="dashboard-rank-values">
                  <strong>{format(project.status === 'unknown' ? null : project[metric()])}</strong>
                  <span>
                    {project.status === 'unknown'
                      ? 'Нет данных'
                      : `${share(project).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% от суммы`}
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
            {expanded() ? 'Свернуть' : `Показать остальные (${ranked().length - rankingLimit})`}
          </button>
        </Show>
      </Show>
      <p class="dashboard-card-note">
        {props.kind === 'cpu'
          ? '100% CPU = одно ядро. Полосы показывают долю среди проектов.'
          : 'RSS процессов. Полосы показывают долю среди проектов, не от памяти Mac.'}
      </p>
    </section>
  );
}

export function Dashboard(props: PanelProps) {
  const panel = props.panel;
  const summary = createMemo(() => summarizeResources(panel.snapshot()));
  const fresh = () => isFreshSnapshot(panel.snapshot(), panel.now());
  const security = createMemo(() => summarizeSecurity(panel.software(), panel.snapshot(), panel.now()));
  const palette = createMemo(
    () =>
      new Map(
        [...summary().projects]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((project, index) => [project.id, colors[index % colors.length]])
      )
  );
  const [history, setHistory] = createSignal<HistoryData | null>(null),
    [historyError, setHistoryError] = createSignal('');
  const currentWorkers = createMemo(() =>
    fresh()
      ? summary().workers.filter(
          (worker) => worker.service.pids.length && worker.tasks.state === 'available'
        )
      : []
  );
  const queues = createMemo(() =>
    currentWorkers().filter((worker) => worker.tasks.queue?.state === 'available')
  );
  const planned = createMemo(() =>
    queues()
      .flatMap((worker) => worker.tasks.queue!.planned)
      .filter((plan) => plan.until)
      .sort((a, b) => Date.parse(a.until!) - Date.parse(b.until!))
  );
  const recent = createMemo(() => {
    const hidden = new Set(
      (panel.snapshot()?.projects || [])
        .filter((project) => project.hidden || project.archived)
        .map((project) => project.id)
    );
    return (history()?.events || [])
      .filter((event) => !hidden.has(event.projectId || ''))
      .slice(0, 5);
  });
  const queueTotal = (key: 'readyCount' | 'plannedCount') =>
    queues().length && queues().every((worker) => worker.tasks.queue![key] !== null)
      ? queues().reduce((sum, worker) => sum + worker.tasks.queue![key]!, 0)
      : '—';
  createEffect(() => {
    if (!panel.visible() || panel.route().view !== 'dashboard') return;
    let controller: AbortController | null = null;
    const load = async () => {
      if (controller) return;
      const request = new AbortController();
      controller = request;
      try {
        const data = await panel.api('/api/history?hours=1', { signal: request.signal });
        if (!request.signal.aborted) {
          setHistory(data);
          setHistoryError('');
        }
      } catch (error) {
        if (!request.signal.aborted) setHistoryError(errorMessage(error));
      } finally {
        if (controller === request) controller = null;
      }
    };
    void load();
    const timer = setInterval(load, 30000);
    onCleanup(() => {
      clearInterval(timer);
      controller?.abort();
    });
  });
  return (
    <section
      id="dashboard-view"
      class="dashboard-view"
      aria-label="Общий обзор проектов"
      hidden={panel.route().view !== 'dashboard'}
    >
      <div class="dashboard-heading">
        <div>
          <h1>Обзор проектов</h1>
          <p class="page-description">Кто потребляет ресурсы и что требует внимания на этом Mac.</p>
        </div>
        <div class="dashboard-context">
          <Stat
            label="проектов работают"
            value={
              summary().known.length ? `${summary().running} / ${summary().projects.length}` : '—'
            }
          />
          <Stat
            label="процессов проектов"
            value={summary().known.length ? summary().processes : '—'}
          />
        </div>
      </div>
      <Show when={!fresh()}>
        <p class="dashboard-snapshot-note">
          {panel.snapshot()?.scannedAt
            ? `Показан последний снимок от ${formatMoment(panel.snapshot()!.scannedAt)}. Текущее состояние не подтверждено.`
            : 'Собираем первый снимок процессов…'}
        </p>
      </Show>
      <div class="dashboard-resources" classList={{ 'dashboard-data-stale': !fresh() }}>
        <Ranking panel={panel} summary={summary()} palette={palette()} fresh={fresh()} kind="cpu" />
        <Ranking
          panel={panel}
          summary={summary()}
          palette={palette()}
          fresh={fresh()}
          kind="memory"
        />
      </div>
      <p class="dashboard-resource-note">
        Видимые проекты с данными: {summary().known.length} из {summary().projects.length}. Скрытые
        и архивные проекты не входят в суммы. Общие страницы памяти разных процессов могут
        учитываться повторно.
      </p>
      <div class="dashboard-primary-widgets">
        <Widget panel={panel} title="Требует внимания" view="projects" link="Все проекты">
          <strong
            class="dashboard-issue-count"
            classList={{ 'dashboard-stat-warning': summary().issues.length > 0 }}
          >
            {fresh() ? summary().issues.length : '—'}
          </strong>
          <Show when={!fresh()}>
            <p class="dashboard-empty">Нужен свежий снимок для оценки состояния проектов.</p>
          </Show>
          <Show when={fresh() && !summary().issues.length}>
            <p class="dashboard-empty">Нет подтверждённых проблем у видимых проектов.</p>
          </Show>
          <For each={summary().issues.slice(0, 4)}>
            {(issue) => (
              <div class="dashboard-issue-row">
                <ProjectLink
                  panel={panel}
                  project={summary().projects.find((project) => project.id === issue.projectId)!}
                  serviceId={issue.serviceId}
                />
                <p>{issue.message}</p>
              </div>
            )}
          </For>
        </Widget>
        <Widget
          panel={panel}
          title="Версии и CVE"
          view="software"
          link="Открыть каталог"
          class="dashboard-security"
        >
          <Show when={panel.softwareError() || panel.software()?.error}>
            <p class="dashboard-warning">{panel.softwareError() || panel.software()?.error}</p>
          </Show>
          <Show
            when={security()}
            fallback={<p class="dashboard-empty">Загружаем сохранённые результаты проверок…</p>}
          >
            {(stats) => (
              <>
                <div class="dashboard-security-stats">
                  <Stat
                    label="используемых версий с CVE"
                    value={fresh() ? stats().activeRisk.length : '—'}
                    class={stats().activeRisk.length ? 'dashboard-stat-risk' : ''}
                  >
                    <Action
                      panel={panel}
                      view="software"
                      options={{ filter: 'active-risk', scope: 'local' }}
                    >
                      Используемые версии
                    </Action>
                  </Stat>
                  <Stat
                    label="версий с CVE в lock-файлах"
                    value={stats().lockRisk.length}
                    class={stats().lockRisk.length ? 'dashboard-stat-warning' : ''}
                  >
                    <Action
                      panel={panel}
                      view="software"
                      options={{ filter: 'risk', scope: 'all' }}
                    >
                      Все совпадения
                    </Action>
                  </Stat>
                </div>
                <Show when={!fresh()}>
                  <p class="dashboard-warning">
                    Нет свежей привязки версий к работающим процессам.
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
                          {item.check!.advisories.length} совпад. CVE ·{' '}
                          {SEVERITY[securityStatus(item).severity]?.[0] || 'Серьёзность не указана'}
                          {securityStatus(item).incomplete ? ' · проверка неполная' : ''}
                        </span>
                      </div>
                    )}
                  </For>
                </div>
                <div class="dashboard-security-coverage">
                  <span>
                    Полная проверка CVE: {stats().checked} из {stats().total} версий
                  </span>
                  <Action
                    panel={panel}
                    view="software"
                    options={{ scope: 'all', filter: 'unknown' }}
                  >
                    Неполные: {stats().incomplete}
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
                    panel={panel}
                    view="software"
                    options={{ filter: 'risk', scope: 'local' }}
                  >
                    Другие установки с CVE: {stats().otherRisk.length}
                  </Action>
                  <Action
                    panel={panel}
                    view="software"
                    options={{ filter: 'update', scope: 'local' }}
                  >
                    Обновления: {stats().updates}
                  </Action>
                </div>
                <p class="dashboard-card-note">
                  {panel.software()?.checking ? 'Проверка выполняется. ' : ''}Проверено:{' '}
                  {formatMoment(panel.software()?.checkedAt)}. Сетевые проверки{' '}
                  {panel.software()?.networkEnabled ? 'включены' : 'выключены'}. Lock-файл не
                  подтверждает установку; совпадение CVE требует оценки условий эксплуатации.
                </p>
              </>
            )}
          </Show>
        </Widget>
      </div>
      <div class="dashboard-secondary-widgets">
        <Widget panel={panel} title="Задачи воркеров" view="projects" link="К проектам">
          <div class="dashboard-worker-stats">
            <Stat
              label="выполняется"
              value={
                currentWorkers().length
                  ? currentWorkers().reduce(
                      (sum, worker) => sum + worker.tasks.activeJobs.length,
                      0
                    )
                  : '—'
              }
            />
            <Stat label="готово к запуску" value={queueTotal('readyCount')} />
            <Stat label="запланировано" value={queueTotal('plannedCount')} />
          </div>
          <For each={summary().workers}>
            {(worker) => (
              <div class="dashboard-worker-row">
                <ProjectLink panel={panel} project={worker.project} serviceId={worker.service.id} />
                <span>{worker.service.name}</span>
                <Show when={!currentWorkers().includes(worker)}>
                  <span class="dashboard-warning">Нет свежих данных</span>
                </Show>
              </div>
            )}
          </For>
          <p class="dashboard-card-note">
            {summary().workers.length
              ? `Данные задач: ${currentWorkers().length}/${summary().workers.length} воркеров, очередей: ${queues().length}/${summary().workers.length}.${planned().length ? ` Ближайшее время в плане: ${formatMoment(planned()[0].until)}.` : ''}`
              : 'У проектов нет подключённой сводки задач.'}
          </p>
        </Widget>
        <Widget panel={panel} title="TCP-порты Mac" view="ports" link="Все порты">
          <div class="dashboard-port-stats">
            <Stat
              label="слушающих портов"
              value={panel.snapshot()?.scannedAt ? panel.snapshot()!.ports.length : '—'}
            />
            <Stat
              label="с сетевым адресом"
              value={
                panel.snapshot()?.scannedAt
                  ? panel.snapshot()!.ports.filter((port) => port.scope === 'network').length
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
                  <span>{entry[1]}</span>
                  <strong>
                    {panel.snapshot()?.scannedAt
                      ? panel.snapshot()!.ports.filter((port) => port.category === entry[0]).length
                      : '—'}
                  </strong>
                </div>
              )}
            </For>
          </div>
          <p class="dashboard-card-note">
            Все слушающие TCP-порты, включая инфраструктуру и системные процессы.
          </p>
        </Widget>
        <Widget panel={panel} title="Последние события" view="history" link="Вся история">
          <Show when={historyError()}>
            <p class="dashboard-warning">{historyError()}</p>
          </Show>
          <For each={recent()}>
            {(event) => (
              <article class="dashboard-event-row">
                <time dateTime={event.at}>{formatMoment(event.at)}</time>
                <p>{event.message}</p>
                <Show when={summary().projects.find((project) => project.id === event.projectId)}>
                  {(project) => (
                    <ProjectLink
                      panel={panel}
                      project={project()}
                      serviceId={event.serviceId || ''}
                    />
                  )}
                </Show>
              </article>
            )}
          </For>
          <Show when={!recent().length}>
            <p class="dashboard-empty">
              {history()
                ? 'За последний час событий нет.'
                : historyError()
                  ? 'Историю загрузить не удалось.'
                  : 'Загружаем события…'}
            </p>
          </Show>
        </Widget>
      </div>
    </section>
  );
}
