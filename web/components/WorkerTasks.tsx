import { createMemo, createSignal, For, Show } from 'solid-js'
import type { Accessor, JSX } from 'solid-js'

import { localeTag, t } from '../i18n.ts'
import { formatMoment, isFreshSnapshot } from '../lib/format.ts'
import type { PanelProps, Service, WorkerTasks as WorkerMetrics, WorkerTask } from '../types.ts'

const jobNames: Record<string, string> = {
  get 'source.collect'() {
    return t('Сбор сообщений и комментариев')
  },
  get 'source.survey'() {
    return t('Обзор источника')
  },
  get 'source.resolve'() {
    return t('Подготовка источника')
  },
  get 'source.discover'() {
    return t('Поиск источников')
  },
  get 'source.preview'() {
    return t('Предпросмотр источника')
  },
  get 'intent.classify'() {
    return t('Анализ сообщения')
  },
  get 'intent.classify_batch'() {
    return t('Анализ сообщений')
  },
  get 'inbox.receive'() {
    return t('Получение входящих сообщений')
  },
  get 'inbox.dialogs.sync'() {
    return t('Синхронизация списка диалогов')
  },
  get 'inbox.history.sync'() {
    return t('Синхронизация истории диалога')
  },
  get 'account.check'() {
    return t('Проверка аккаунта')
  },
  get 'account.updates.connect'() {
    return t('Подключение обновлений аккаунта')
  },
}
const reasons: Record<string, string> = {
  get scheduled() {
    return t('Запланировано на более позднее время')
  },
  get app_paused() {
    return t('Пауза приложения')
  },
  get account_busy() {
    return t('Аккаунт занят другой задачей')
  },
  get source_pause() {
    return t('Межисточниковая пауза')
  },
  get work_window() {
    return t('Ожидание рабочего окна')
  },
  get retry_backoff() {
    return t('Пауза перед повторной попыткой')
  },
  get telegram_limit() {
    return t('Ограничение Telegram')
  },
  get recovery_wait() {
    return t('Ожидание восстановления соединения')
  },
  get onboarding_priority() {
    return t('Приоритет подготовки аккаунта')
  },
  get model_capacity() {
    return t('Ожидание свободного слота модели')
  },
  get comment_page() {
    return t('Пауза между страницами комментариев')
  },
  get network_retry() {
    return t('Пауза перед повторным сетевым запросом')
  },
  get planned_wait() {
    return t('Плановое ожидание')
  },
}
const reasonHints: Record<string, string> = {
  get scheduled() {
    return t('Время запуска ещё не наступило')
  },
  get app_paused() {
    return t('Работа приостановлена в Outreach')
  },
  get account_busy() {
    return t('Продолжит, когда освободится аккаунт')
  },
  get source_pause() {
    return t('Интервал между обращениями к источникам')
  },
  get work_window() {
    return t('Запуск разрешён в рабочие часы аккаунта')
  },
  get retry_backoff() {
    return t('Выдерживает интервал после неудачной попытки')
  },
  get telegram_limit() {
    return t('Ждёт окончания ограничения Telegram')
  },
  get recovery_wait() {
    return t('Ждёт восстановления связи')
  },
  get onboarding_priority() {
    return t('Сначала завершится подготовка аккаунта')
  },
  get model_capacity() {
    return t('Все доступные слоты модели заняты')
  },
  get comment_page() {
    return t('Выдерживает интервал между страницами')
  },
  get network_retry() {
    return t('Повторит запрос после сетевой ошибки')
  },
  get planned_wait() {
    return t('Продолжит после предусмотренной паузы')
  },
}
const progressNames = {
  get started() {
    return t('Пока подтверждено только начало попытки')
  },
  get rpc_complete() {
    return t('Получен ответ Telegram')
  },
  get finished() {
    return t('Завершена попытка задания')
  },
}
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
]

function duration(seconds: number | null | undefined) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—'
  const value = Math.floor(seconds),
    hours = Math.floor(value / 3600),
    minutes = Math.floor(value / 60) % 60,
    remainder = value % 60
  return hours
    ? t('{0} ч {1} мин {2} с', {
        '0': hours,
        '1': String(minutes).padStart(2, '0'),
        '2': String(remainder).padStart(2, '0'),
      })
    : minutes
      ? t('{0} мин {1} с', { '0': minutes, '1': String(remainder).padStart(2, '0') })
      : t('{0} с', { '0': remainder })
}
const age = (seconds: number | null | undefined) =>
  typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
    ? t('{0} назад', { '0': duration(seconds) })
    : t('нет данных')
const count = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value.toLocaleString(localeTag())
    : '—'
const reason = (code: string) =>
  Object.hasOwn(reasons, code) ? reasons[code] : t('Ожидание: {0}', { '0': code })
const jobLabel = (kind: string) => (Object.hasOwn(jobNames, kind) ? jobNames[kind] : kind)
const elapsed = (
  now: number,
  at: string | null | undefined,
  fallback: number | null | undefined,
) => (at ? Math.max(0, (now - new Date(at).getTime()) / 1000) : fallback)

function TaskIdentity(props: { job: Pick<WorkerTask, 'id' | 'kind'> }) {
  return (
    <>
      <span class="worker-task-kind" title={props.job.kind}>
        {jobLabel(props.job.kind)}
      </span>
      <code
        class="worker-task-id"
        title={props.job.id}
        aria-label={t('ID задания {0}', { '0': props.job.id })}
      >
        ID {props.job.id.slice(0, 8)}
      </code>
    </>
  )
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
  )
}

function TaskRow(props: PanelProps & { job: WorkerTask; longest?: boolean }) {
  return (
    <li class={`worker-task${props.longest ? 'worker-task-longest' : ''}`}>
      <div class="worker-task-heading">
        <div class="worker-task-identity">
          <TaskIdentity job={props.job} />
          <span class="worker-task-attempt">
            {t('Попытка ')}
            {props.job.attempt}
          </span>
          <Show when={props.longest}>
            <span class="worker-task-longest-label">{t('Самая долгая')}</span>
          </Show>
        </div>
        <span class="worker-task-duration">
          {t('В работе')}{' '}
          {duration(elapsed(props.panel.now(), props.job.startedAt, props.job.durationSeconds))}
        </span>
      </div>
      <div
        class="worker-task-progress"
        title={
          props.job.lastProgressAt
            ? t('Последний шаг: {0}', { '0': formatMoment(props.job.lastProgressAt) })
            : undefined
        }
      >
        <span>
          {t('Последний прогресс:')}{' '}
          {age(elapsed(props.panel.now(), props.job.lastProgressAt, props.job.progressAgeSeconds))}
        </span>
        <span class="worker-task-progress-kind">
          {props.job.progressKind
            ? progressNames[props.job.progressKind] || props.job.progressKind
            : t('Подтверждённый шаг пока не опубликован')}
        </span>
      </div>
      <Show when={props.job.pause}>
        {(pause) => (
          <div class="worker-task-pause">
            <span class="worker-task-pause-label">
              {t('Плановая пауза: ')}
              {reason(pause().reason)}
            </span>
            <span class="worker-task-pause-time">
              {t('До ')}
              {formatMoment(pause().until)}
              {new Date(pause().until).getTime() > props.panel.now()
                ? t(', осталось {0}', {
                    '0': duration((new Date(pause().until).getTime() - props.panel.now()) / 1000),
                  })
                : t(' — срок уже наступил')}
            </span>
          </div>
        )}
      </Show>
    </li>
  )
}

function Guide() {
  const [expanded, setExpanded] = createSignal(false)
  return (
    <details
      class="worker-task-guide"
      open={expanded()}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary data-focus-key="worker-tasks:guide">{t('Как читать показатели')}</summary>
      <div class="worker-task-guide-body">
        <p class="worker-task-guide-lead">
          {t('Сначала проверьте свежесть снимков, затем очередь и прогресс активных попыток.')}
        </p>
        <dl class="worker-task-definitions">
          <For each={definitions}>
            {(definition) => <Fact label={t(definition[0])} value={t(definition[1])} />}
          </For>
        </dl>
        <p class="worker-task-guide-tip">
          {t(
            'Нет активных и готовых задач, но есть ожидающие — смотрите причины и сроки. Готовая очередь растёт или прогресс долго не меняется без объясняющей паузы — откройте логи Worker выше и проверьте ошибки.',
          )}
        </p>
      </div>
    </details>
  )
}

function Queue(props: PanelProps & { queue: WorkerMetrics['queue'] | undefined }) {
  const available = () => props.queue?.state === 'available'
  return (
    <div class="worker-task-queue">
      <Show
        when={available()}
        fallback={
          <p class="worker-task-queue-state">
            {props.queue
              ? t('Снимок очереди устарел: {0} ({1}). Текущие значения неизвестны.', {
                  '0': formatMoment(props.queue.sampledAt),
                  '1': age(
                    elapsed(props.panel.now(), props.queue.sampledAt, props.queue.sampleAgeSeconds),
                  ),
                })
              : t('Свежий снимок очереди ещё не получен.')}
          </p>
        }
      >
        <Show when={props.queue?.oldestReady}>
          {(oldest) => (
            <>
              <h4 class="worker-task-subheading">{t('Дольше всех в готовой очереди')}</h4>
              <div class="worker-task-oldest">
                <TaskIdentity job={oldest()} />
                <span class="worker-task-wait">≈ {duration(oldest().waitSeconds)}</span>
              </div>
              <p class="worker-task-help">
                {t('Готова с ')}
                {formatMoment(oldest().readySince)}
                {t('. Ожидание на момент снимка, оценка с шагом 20 с.')}
              </p>
            </>
          )}
        </Show>
        <div class="worker-task-planned">
          <h4 class="worker-task-subheading">{t('Почему задачи ждут')}</h4>
          <Show
            when={props.queue?.planned.length}
            fallback={
              <p class="worker-task-empty">
                {props.queue?.plannedCount === 0
                  ? t('Ожидающих задач с плановой паузой нет.')
                  : t('Причины ожидания пока не опубликованы.')}
              </p>
            }
          >
            <div class="worker-task-planned-columns" aria-hidden="true">
              <span>{t('Причина')}</span>
              <span>{t('Задач')}</span>
              <span>{t('Ближайший срок')}</span>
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
                    <span
                      class="worker-task-count"
                      aria-label={t('Задач: {0}', { '0': count(item.count) })}
                    >
                      {count(item.count)}
                    </span>
                    <span class="worker-task-until">
                      {item.until
                        ? t('До {0}', { '0': formatMoment(item.until) })
                        : t('Срок не определён')}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export function WorkerTasks(
  props: PanelProps & { service: Accessor<Service | null | undefined>; children?: JSX.Element },
) {
  const metrics = () => props.service()?.workerTasks
  const available = () =>
    metrics()?.state === 'available' && isFreshSnapshot(props.panel.snapshot(), props.panel.now())
  const [activeExpanded, setActiveExpanded] = createSignal(false)
  const jobs = createMemo(() => {
    const all = metrics()?.activeJobs.slice(0, 8) || [],
      longest = all.find((job) => job.id === metrics()?.longestJobId)
    return longest ? [longest, ...all.filter((job) => job.id !== longest.id)] : all
  })
  const visibleJobs = () => (jobs().length > 2 ? jobs().slice(0, 1) : jobs())
  const activeCount = () => metrics()?.activeJobs.length || 0
  const queueAvailable = () => metrics()?.queue?.state === 'available'
  const status = () =>
    activeCount()
      ? t('Выполняет задачи')
      : !queueAvailable()
        ? t('Очередь неизвестна')
        : (metrics()?.queue?.readyCount ?? 0) > 0
          ? t('Есть готовые задачи')
          : (metrics()?.queue?.plannedCount ?? 0) > 0
            ? t('Задачи ждут условий')
            : t('Нет задач')
  const tone = () =>
    activeCount()
      ? 'active'
      : !queueAvailable() || (metrics()?.queue?.readyCount ?? 0) > 0
        ? 'waiting'
        : 'idle'
  return (
    <section class="worker-tasks" aria-label={t('Задачи воркера Outreach')}>
      <div class="worker-tasks-heading">
        <h3>{t('Задачи воркера')}</h3>
        <span class="worker-tasks-caption">Outreach</span>
      </div>
      {props.children}
      <Show
        when={available()}
        fallback={
          <>
            <p class="worker-tasks-state">
              {metrics()?.state === 'stale' || metrics()?.state === 'available'
                ? t('Метрики задач устарели')
                : metrics()?.state === 'unavailable'
                  ? t('Метрики задач недоступны')
                  : t('Метрики задач ещё не опубликованы')}
            </p>
            <Show when={metrics()?.sampledAt}>
              <p class="worker-task-sample">
                {t('Снимок задач: ')}
                {formatMoment(metrics()?.sampledAt)} (
                {age(elapsed(props.panel.now(), metrics()?.sampledAt, metrics()?.sampleAgeSeconds))}
                )
              </p>
            </Show>
            <Show when={t(metrics()?.error)}>
              <p class="worker-task-help">{t(metrics()?.error)}</p>
            </Show>
          </>
        }
      >
        <Show when={t(metrics()?.error)}>
          <p class="worker-task-info">{t(metrics()?.error)}</p>
        </Show>
        <div class="worker-task-status">
          <span class={`worker-task-status-label worker-task-status-${tone()}`}>{status()}</span>
          <p class="worker-task-status-detail">
            {activeCount()
              ? t('Ниже — текущие попытки и их последний подтверждённый шаг.')
              : !queueAvailable()
                ? t('Состояние очереди станет понятно после свежего снимка.')
                : (metrics()?.queue?.readyCount ?? 0) > 0
                  ? t('Следите за ожиданием в очереди: растёт ли оно на новых снимках.')
                  : (metrics()?.queue?.plannedCount ?? 0) > 0
                    ? t('Сейчас ничего не выполняется. Причины ожидания и сроки — ниже.')
                    : t('Сейчас ничего не выполняется, очередь пуста.')}
          </p>
        </div>
        <dl class="worker-task-summary">
          <Fact
            label={t('В работе')}
            value={count(activeCount())}
            detail={t('Текущие попытки выполнения')}
          />
          <Fact
            label={t('Готовы к запуску')}
            value={queueAvailable() ? count(metrics()?.queue?.readyCount) : '—'}
            detail={t('Без известных ограничений')}
          />
          <Fact
            label={t('Ждут условий')}
            value={queueAvailable() ? count(metrics()?.queue?.plannedCount) : '—'}
            detail={t('Расписание, паузы и ограничения')}
          />
        </dl>
        <Show when={jobs().length}>
          <div class="worker-task-active">
            <h4 class="worker-task-subheading">{t('Выполняются сейчас')}</h4>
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
                  {t('Остальные активные попытки: ')}
                  {jobs().length - visibleJobs().length}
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
            ? t('Последний прогресс воркера: {0}', {
                '0': age(
                  elapsed(
                    props.panel.now(),
                    metrics()?.lastProgressAt,
                    metrics()?.lastProgressAgeSeconds,
                  ),
                ),
              })
            : t('Прогресс воркера пока не зафиксирован')}
        </p>
        <div class="worker-task-samples">
          <span>
            {t('Снимок задач: ')}
            {formatMoment(metrics()?.sampledAt)} (
            {age(elapsed(props.panel.now(), metrics()?.sampledAt, metrics()?.sampleAgeSeconds))})
          </span>
          <Show when={metrics()?.queue}>
            <span>
              {t('Очередь: ')}
              {formatMoment(metrics()?.queue?.sampledAt)} (
              {age(
                elapsed(
                  props.panel.now(),
                  metrics()?.queue?.sampledAt,
                  metrics()?.queue?.sampleAgeSeconds,
                ),
              )}
              )
            </span>
          </Show>
        </div>
      </Show>
      <Guide />
    </section>
  )
}
