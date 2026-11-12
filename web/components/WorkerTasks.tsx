import { createMemo, createSignal, For, Show } from 'solid-js';
import type { Accessor, JSX } from 'solid-js';
import type { PanelProps, Service, WorkerTask, WorkerTasks as WorkerMetrics } from '../types.ts';
import { formatMoment, isFreshSnapshot } from '../lib/format.ts';

const jobNames: Record<string, string> = {
  'source.collect': 'Сбор сообщений и комментариев',
  'source.survey': 'Обзор источника',
  'source.resolve': 'Подготовка источника',
  'source.discover': 'Поиск источников',
  'source.preview': 'Предпросмотр источника',
  'intent.classify': 'Анализ сообщения',
  'intent.classify_batch': 'Анализ сообщений',
  'inbox.receive': 'Получение входящих сообщений',
  'inbox.dialogs.sync': 'Синхронизация списка диалогов',
  'inbox.history.sync': 'Синхронизация истории диалога',
  'account.check': 'Проверка аккаунта',
  'account.updates.connect': 'Подключение обновлений аккаунта',
};
const reasons: Record<string, string> = {
  scheduled: 'Запланировано на более позднее время',
  app_paused: 'Пауза приложения',
  account_busy: 'Аккаунт занят другой задачей',
  source_pause: 'Межисточниковая пауза',
  work_window: 'Ожидание рабочего окна',
  retry_backoff: 'Пауза перед повторной попыткой',
  telegram_limit: 'Ограничение Telegram',
  recovery_wait: 'Ожидание восстановления соединения',
  onboarding_priority: 'Приоритет подготовки аккаунта',
  model_capacity: 'Ожидание свободного слота модели',
  comment_page: 'Пауза между страницами комментариев',
  network_retry: 'Пауза перед повторным сетевым запросом',
  planned_wait: 'Плановое ожидание',
};
const reasonHints: Record<string, string> = {
  scheduled: 'Время запуска ещё не наступило',
  app_paused: 'Работа приостановлена в Outreach',
  account_busy: 'Продолжит, когда освободится аккаунт',
  source_pause: 'Интервал между обращениями к источникам',
  work_window: 'Запуск разрешён в рабочие часы аккаунта',
  retry_backoff: 'Выдерживает интервал после неудачной попытки',
  telegram_limit: 'Ждёт окончания ограничения Telegram',
  recovery_wait: 'Ждёт восстановления связи',
  onboarding_priority: 'Сначала завершится подготовка аккаунта',
  model_capacity: 'Все доступные слоты модели заняты',
  comment_page: 'Выдерживает интервал между страницами',
  network_retry: 'Повторит запрос после сетевой ошибки',
  planned_wait: 'Продолжит после предусмотренной паузы',
};
const progressNames = {
  started: 'Пока подтверждено только начало попытки',
  rpc_complete: 'Получен ответ Telegram',
  finished: 'Завершена попытка задания',
};
const definitions = [
  [
    'В работе',
    'Сколько попыток выполняется сейчас, включая паузу внутри попытки. Это не число процессов.',
  ],
  [
    'Готовы к запуску',
    'Задачи, которым уже не мешают известные ограничения. Если их ожидание растёт на новых снимках, проверьте прогресс и логи Worker.',
  ],
  [
    'Ждут условий',
    'Отложенные задачи. Причина объясняет ожидание, число — размер группы, «До» — ближайший опубликованный срок в группе, без гарантии одновременного запуска.',
  ],
  [
    'В работе · время',
    'Возраст конкретной попытки. Большое время само по себе не означает зависание: смотрите последний прогресс и плановую паузу.',
  ],
  [
    'Последний прогресс',
    'Когда подтверждён шаг обработчика. Heartbeat подтверждает, что процесс жив, но не выполнение полезной работы. «Только начало» означает, что следующих шагов пока нет.',
  ],
  [
    'Тип, ID и попытка',
    'Тип описывает работу. Полный ID виден при наведении и помогает найти задание в логах; номер попытки показывает повторные запуски.',
  ],
  [
    'Ожидание в очереди',
    'Оценка с первого наблюдения готовности, на момент снимка очереди. Шаг — 20 с; известная блокировка сбрасывает отсчёт, короткая пауза между снимками может быть не замечена.',
  ],
  [
    'Снимки',
    'Задачи и очередь обновляются отдельно. Устаревшие данные скрывают значения знаком «—»: это неизвестная нагрузка, а не ноль.',
  ],
];

function duration(seconds: number | null | undefined) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const value = Math.floor(seconds),
    hours = Math.floor(value / 3600),
    minutes = Math.floor(value / 60) % 60,
    remainder = value % 60;
  return hours
    ? `${hours} ч ${String(minutes).padStart(2, '0')} мин ${String(remainder).padStart(2, '0')} с`
    : minutes
      ? `${minutes} мин ${String(remainder).padStart(2, '0')} с`
      : `${remainder} с`;
}
const age = (seconds: number | null | undefined) =>
  typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
    ? `${duration(seconds)} назад`
    : 'нет данных';
const count = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value.toLocaleString('ru-RU')
    : '—';
const reason = (code: string) =>
  Object.hasOwn(reasons, code) ? reasons[code] : `Ожидание: ${code}`;
const jobLabel = (kind: string) => (Object.hasOwn(jobNames, kind) ? jobNames[kind] : kind);
const elapsed = (
  now: number,
  at: string | null | undefined,
  fallback: number | null | undefined
) => (at ? Math.max(0, (now - new Date(at).getTime()) / 1000) : fallback);

function TaskIdentity(props: { job: Pick<WorkerTask, 'id' | 'kind'> }) {
  return (
    <>
      <span class="worker-task-kind" title={props.job.kind}>
        {jobLabel(props.job.kind)}
      </span>
      <code class="worker-task-id" title={props.job.id} aria-label={`ID задания ${props.job.id}`}>
        ID {props.job.id.slice(0, 8)}
      </code>
    </>
  );
}

function Fact(props: { label: string; value: JSX.Element; detail?: string }) {
  return (
    <div class="worker-task-fact">
      <dt>{props.label}</dt>
      <dd>
        {props.value}
        <Show when={props.detail}>
          <span class="worker-task-fact-detail">{props.detail}</span>
        </Show>
      </dd>
    </div>
  );
}

function TaskRow(props: PanelProps & { job: WorkerTask; longest?: boolean }) {
  return (
    <li class={`worker-task${props.longest ? ' worker-task-longest' : ''}`}>
      <div class="worker-task-heading">
        <div class="worker-task-identity">
          <TaskIdentity job={props.job} />
          <span class="worker-task-attempt">Попытка {props.job.attempt}</span>
          <Show when={props.longest}>
            <span class="worker-task-longest-label">Самая долгая</span>
          </Show>
        </div>
        <span class="worker-task-duration">
          В работе{' '}
          {duration(elapsed(props.panel.now(), props.job.startedAt, props.job.durationSeconds))}
        </span>
      </div>
      <div
        class="worker-task-progress"
        title={
          props.job.lastProgressAt
            ? `Последний шаг: ${formatMoment(props.job.lastProgressAt)}`
            : undefined
        }
      >
        <span>
          Последний прогресс:{' '}
          {age(elapsed(props.panel.now(), props.job.lastProgressAt, props.job.progressAgeSeconds))}
        </span>
        <span class="worker-task-progress-kind">
          {props.job.progressKind
            ? progressNames[props.job.progressKind] || props.job.progressKind
            : 'Подтверждённый шаг пока не опубликован'}
        </span>
      </div>
      <Show when={props.job.pause}>
        {(pause) => (
          <div class="worker-task-pause">
            <span class="worker-task-pause-label">Плановая пауза: {reason(pause().reason)}</span>
            <span class="worker-task-pause-time">
              До {formatMoment(pause().until)}
              {new Date(pause().until).getTime() > props.panel.now()
                ? `, осталось ${duration((new Date(pause().until).getTime() - props.panel.now()) / 1000)}`
                : ' — срок уже наступил'}
            </span>
          </div>
        )}
      </Show>
    </li>
  );
}

function Guide() {
  const [expanded, setExpanded] = createSignal(false);
  return (
    <details
      class="worker-task-guide"
      open={expanded()}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary data-focus-key="worker-tasks:guide">Как читать показатели</summary>
      <div class="worker-task-guide-body">
        <p class="worker-task-guide-lead">
          Сначала проверьте свежесть снимков, затем очередь и прогресс активных попыток.
        </p>
        <dl class="worker-task-definitions">
          <For each={definitions}>
            {(definition) => <Fact label={definition[0]} value={definition[1]} />}
          </For>
        </dl>
        <p class="worker-task-guide-tip">
          Нет активных и готовых задач, но есть ожидающие — смотрите причины и сроки. Готовая
          очередь растёт или прогресс долго не меняется без объясняющей паузы — откройте логи Worker
          выше и проверьте ошибки.
        </p>
      </div>
    </details>
  );
}

function Queue(props: PanelProps & { queue: WorkerMetrics['queue'] | undefined }) {
  const available = () => props.queue?.state === 'available';
  return (
    <div class="worker-task-queue">
      <Show
        when={available()}
        fallback={
          <p class="worker-task-queue-state">
            {props.queue
              ? `Снимок очереди устарел: ${formatMoment(props.queue.sampledAt)} (${age(elapsed(props.panel.now(), props.queue.sampledAt, props.queue.sampleAgeSeconds))}). Текущие значения неизвестны.`
              : 'Свежий снимок очереди ещё не получен.'}
          </p>
        }
      >
        <Show when={props.queue?.oldestReady}>
          {(oldest) => (
            <>
              <h4 class="worker-task-subheading">Дольше всех в готовой очереди</h4>
              <div class="worker-task-oldest">
                <TaskIdentity job={oldest()} />
                <span class="worker-task-wait">≈ {duration(oldest().waitSeconds)}</span>
              </div>
              <p class="worker-task-help">
                Готова с {formatMoment(oldest().readySince)}. Ожидание на момент снимка, оценка с
                шагом 20 с.
              </p>
            </>
          )}
        </Show>
        <div class="worker-task-planned">
          <h4 class="worker-task-subheading">Почему задачи ждут</h4>
          <Show
            when={props.queue?.planned.length}
            fallback={
              <p class="worker-task-empty">
                {props.queue?.plannedCount === 0
                  ? 'Ожидающих задач с плановой паузой нет.'
                  : 'Причины ожидания пока не опубликованы.'}
              </p>
            }
          >
            <div class="worker-task-planned-columns" aria-hidden="true">
              <span>Причина</span>
              <span>Задач</span>
              <span>Ближайший срок</span>
            </div>
            <ul class="worker-task-planned-list">
              <For each={props.queue?.planned}>
                {(item) => (
                  <li class="worker-task-planned-row">
                    <div class="worker-task-reason">
                      <span>{reason(item.reason)}</span>
                      <Show when={Object.hasOwn(reasonHints, item.reason)}>
                        <span class="worker-task-reason-hint">{reasonHints[item.reason]}</span>
                      </Show>
                    </div>
                    <span class="worker-task-count" aria-label={`Задач: ${count(item.count)}`}>
                      {count(item.count)}
                    </span>
                    <span class="worker-task-until">
                      {item.until ? `До ${formatMoment(item.until)}` : 'Срок не определён'}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>
    </div>
  );
}

export function WorkerTasks(
  props: PanelProps & { service: Accessor<Service | null | undefined>; children?: JSX.Element }
) {
  const metrics = () => props.service()?.workerTasks;
  const available = () =>
    metrics()?.state === 'available' && isFreshSnapshot(props.panel.snapshot(), props.panel.now());
  const [activeExpanded, setActiveExpanded] = createSignal(false);
  const jobs = createMemo(() => {
    const all = metrics()?.activeJobs.slice(0, 8) || [],
      longest = all.find((job) => job.id === metrics()?.longestJobId);
    return longest ? [longest, ...all.filter((job) => job.id !== longest.id)] : all;
  });
  const visibleJobs = () => (jobs().length > 2 ? jobs().slice(0, 1) : jobs());
  const activeCount = () => metrics()?.activeJobs.length || 0;
  const queueAvailable = () => metrics()?.queue?.state === 'available';
  const status = () =>
    activeCount()
      ? 'Выполняет задачи'
      : !queueAvailable()
        ? 'Очередь неизвестна'
        : (metrics()?.queue?.readyCount ?? 0) > 0
          ? 'Есть готовые задачи'
          : (metrics()?.queue?.plannedCount ?? 0) > 0
            ? 'Задачи ждут условий'
            : 'Нет задач';
  const tone = () =>
    activeCount()
      ? 'active'
      : !queueAvailable() || (metrics()?.queue?.readyCount ?? 0) > 0
        ? 'waiting'
        : 'idle';
  return (
    <section class="worker-tasks" aria-label="Задачи воркера Outreach">
      <div class="worker-tasks-heading">
        <h3>Задачи воркера</h3>
        <span class="worker-tasks-caption">Outreach</span>
      </div>
      {props.children}
      <Show
        when={available()}
        fallback={
          <>
            <p class="worker-tasks-state">
              {metrics()?.state === 'stale' || metrics()?.state === 'available'
                ? 'Метрики задач устарели'
                : metrics()?.state === 'unavailable'
                  ? 'Метрики задач недоступны'
                  : 'Метрики задач ещё не опубликованы'}
            </p>
            <Show when={metrics()?.sampledAt}>
              <p class="worker-task-sample">
                Снимок задач: {formatMoment(metrics()?.sampledAt)} (
                {age(elapsed(props.panel.now(), metrics()?.sampledAt, metrics()?.sampleAgeSeconds))}
                )
              </p>
            </Show>
            <Show when={metrics()?.error}>
              <p class="worker-task-help">{metrics()?.error}</p>
            </Show>
          </>
        }
      >
        <Show when={metrics()?.error}>
          <p class="worker-task-info">{metrics()?.error}</p>
        </Show>
        <div class="worker-task-status">
          <span class={`worker-task-status-label worker-task-status-${tone()}`}>{status()}</span>
          <p class="worker-task-status-detail">
            {activeCount()
              ? 'Ниже — текущие попытки и их последний подтверждённый шаг.'
              : !queueAvailable()
                ? 'Состояние очереди станет понятно после свежего снимка.'
                : (metrics()?.queue?.readyCount ?? 0) > 0
                  ? 'Следите за ожиданием в очереди: растёт ли оно на новых снимках.'
                  : (metrics()?.queue?.plannedCount ?? 0) > 0
                    ? 'Сейчас ничего не выполняется. Причины ожидания и сроки — ниже.'
                    : 'Сейчас ничего не выполняется, очередь пуста.'}
          </p>
        </div>
        <dl class="worker-task-summary">
          <Fact label="В работе" value={count(activeCount())} detail="Текущие попытки выполнения" />
          <Fact
            label="Готовы к запуску"
            value={queueAvailable() ? count(metrics()?.queue?.readyCount) : '—'}
            detail="Без известных ограничений"
          />
          <Fact
            label="Ждут условий"
            value={queueAvailable() ? count(metrics()?.queue?.plannedCount) : '—'}
            detail="Расписание, паузы и ограничения"
          />
        </dl>
        <Show when={jobs().length}>
          <div class="worker-task-active">
            <h4 class="worker-task-subheading">Выполняются сейчас</h4>
            <ul class="worker-task-list">
              <For each={visibleJobs()}>
                {(job) => (
                  <TaskRow
                    panel={props.panel}
                    job={job}
                    longest={job.id === metrics()?.longestJobId}
                  />
                )}
              </For>
            </ul>
            <Show when={jobs().length > visibleJobs().length}>
              <details
                class="worker-task-more"
                open={activeExpanded()}
                onToggle={(event) => setActiveExpanded(event.currentTarget.open)}
              >
                <summary data-focus-key="worker-tasks:more">
                  Остальные активные попытки: {jobs().length - visibleJobs().length}
                </summary>
                <ul class="worker-task-list">
                  <For each={jobs().slice(visibleJobs().length)}>
                    {(job) => <TaskRow panel={props.panel} job={job} />}
                  </For>
                </ul>
              </details>
            </Show>
          </div>
        </Show>
        <Queue panel={props.panel} queue={metrics()?.queue} />
        <p
          class="worker-task-last-progress"
          title={metrics()?.lastProgressAt ? formatMoment(metrics()?.lastProgressAt) : undefined}
        >
          {metrics()?.lastProgressAt
            ? `Последний прогресс воркера: ${age(elapsed(props.panel.now(), metrics()?.lastProgressAt, metrics()?.lastProgressAgeSeconds))}`
            : 'Прогресс воркера пока не зафиксирован'}
        </p>
        <div class="worker-task-samples">
          <span>
            Снимок задач: {formatMoment(metrics()?.sampledAt)} (
            {age(elapsed(props.panel.now(), metrics()?.sampledAt, metrics()?.sampleAgeSeconds))})
          </span>
          <Show when={metrics()?.queue}>
            <span>
              Очередь: {formatMoment(metrics()?.queue?.sampledAt)} (
              {age(
                elapsed(
                  props.panel.now(),
                  metrics()?.queue?.sampledAt,
                  metrics()?.queue?.sampleAgeSeconds
                )
              )}
              )
            </span>
          </Show>
        </div>
      </Show>
      <Guide />
    </section>
  );
}
