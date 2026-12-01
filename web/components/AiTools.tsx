import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js'

import { localeTag, t } from '../i18n.ts'
import {
  formatBytes,
  formatCpu,
  formatTime,
  formatTokens,
  formatUsd,
  isFreshSnapshot,
} from '../lib/format.ts'
import {
  AI_TOOLS,
  AI_USAGE_PERIOD_DAYS,
  AI_USAGE_PERIODS,
  type AiToolUsage,
  type AiUsageDay,
  type AiUsagePeriod,
  type AiUsagePeriodKey,
  type PanelProps,
} from '../types.ts'
import { aiToolColor, AiToolIcon } from './AiToolIcon.tsx'
import { createResourceHighlight, InfoTip, PageHeading, ResourceSegment } from './ui.tsx'

const groupLabels = {
  browser: 'Браузер',
  mcp: 'MCP',
  repl: 'REPL',
  core: 'Приложение и CLI',
} as const
type Metric = 'cpuPercent' | 'memoryBytes'
type ToolId = AiToolUsage['id']
const metrics: Metric[] = ['cpuPercent', 'memoryBytes']
const metricLabel = (metric: Metric) => (metric === 'cpuPercent' ? 'CPU' : 'RAM (RSS)')
const totalFor = (tool: AiToolUsage, metric: Metric) =>
  tool.groups.reduce((total, group) => total + group[metric], 0)
const share = (value: number, total: number) => (total > 0 ? (100 * value) / total : 0)
const formatMetric = (metric: Metric, value: number | null) =>
  metric === 'cpuPercent' ? formatCpu(value) : formatBytes(value)
const periodLabel = (period: AiUsagePeriodKey) =>
  new Intl.NumberFormat(localeTag(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(
    AI_USAGE_PERIOD_DAYS[period],
  )
const localKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function ResourceShare(props: {
  tools: AiToolUsage[]
  metric: Metric
  capacity: number | undefined
  active: ToolId | null
  onHover(id: ToolId | null): void
  onFocus(id: ToolId | null): void
  onOpen(id: ToolId): void
}) {
  const total = createMemo(() => {
    const metric = props.metric
    return props.tools.reduce((sum, tool) => sum + totalFor(tool, metric), 0)
  })
  const isCpu = () => props.metric === 'cpuPercent'
  const capacityShare = () => formatCpu(share(total(), props.capacity ?? 0))
  return (
    <section class="ai-share">
      <div class="ai-share-heading">
        <h2>{metricLabel(props.metric)}</h2>
        <strong>{formatMetric(props.metric, total())}</strong>
      </div>
      <div
        class="resource-distribution ai-share-track"
        role="group"
        aria-label={metricLabel(props.metric)}
        classList={{
          'is-highlighted': props.tools.some(
            (tool) => tool.id === props.active && totalFor(tool, props.metric) > 0,
          ),
        }}
      >
        <For each={props.tools}>
          {(tool) => {
            const value = () => totalFor(tool, props.metric)
            const percent = () => share(value(), total())
            const label = () =>
              `${AI_TOOLS[tool.id]} · ${metricLabel(props.metric)} ${formatMetric(props.metric, value())} · ${formatCpu(percent())}`
            return (
              <Show when={value() > 0}>
                <ResourceSegment
                  percent={percent()}
                  color={aiToolColor(tool.id)}
                  active={props.active === tool.id}
                  label={label()}
                  controls={`ai-tool-${tool.id}`}
                  onHover={(over) => props.onHover(over ? tool.id : null)}
                  onFocus={(focused) => props.onFocus(focused ? tool.id : null)}
                  onOpen={() => props.onOpen(tool.id)}
                />
              </Show>
            )
          }}
        </For>
      </div>
      <Show when={(props.capacity ?? 0) > 0}>
        <p>
          {isCpu()
            ? t('{0} от CPU Mac', { '0': capacityShare() })
            : t('{0} от RAM Mac', { '0': capacityShare() })}
        </p>
      </Show>
    </section>
  )
}

function GroupReading(props: { metric: Metric; value: number | null; total: number }) {
  return (
    <td class="ai-group-reading" classList={{ 'ai-group-memory': props.metric === 'memoryBytes' }}>
      <span>{formatMetric(props.metric, props.value)}</span>
      <Show when={props.value !== null}>
        <span class="ai-group-track" aria-hidden="true">
          <span style={{ width: `${share(props.value ?? 0, props.total)}%` }} />
        </span>
      </Show>
    </td>
  )
}

function ToolResources(props: { tool: AiToolUsage; fresh: boolean; active: boolean }) {
  const read = (value: number) => (props.fresh ? value : null)
  const count = (value: number) => read(value)?.toLocaleString(localeTag()) ?? '—'
  const groups = () =>
    props.tool.id === 'chatgpt'
      ? props.tool.groups
      : props.tool.groups.filter((group) => group.processCount)
  const cpu = createMemo(() => totalFor(props.tool, 'cpuPercent'))
  const memory = createMemo(() => totalFor(props.tool, 'memoryBytes'))
  const processes = createMemo(() => groups().reduce((sum, group) => sum + group.processCount, 0))
  const name = () => AI_TOOLS[props.tool.id]
  return (
    <details
      class="ai-tool"
      id={`ai-tool-${props.tool.id}`}
      classList={{ 'is-active': props.active }}
    >
      <summary class="ai-resource-row">
        <span class="ai-tool-name">
          <AiToolIcon id={props.tool.id} />
          <span>{name()}</span>
        </span>
        <span>
          <span class="sr-only">{t('Процессы')} </span>
          {count(processes())}
        </span>
        <span>
          <span class="sr-only">CPU </span>
          {formatCpu(read(cpu()))}
        </span>
        <span>
          <span class="sr-only">RAM (RSS) </span>
          {formatBytes(read(memory()))}
        </span>
        <svg
          class="ai-tool-chevron"
          viewBox="0 0 16 16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m6 4 4 4-4 4" />
        </svg>
      </summary>
      <table class="ai-tool-table" aria-label={`${name()} · ${t('Группы процессов')}`}>
        <thead>
          <tr>
            <th scope="col">{t('Группа')}</th>
            <th scope="col">{t('Процессы')}</th>
            <th scope="col">CPU</th>
            <th scope="col">RAM (RSS)</th>
          </tr>
        </thead>
        <tbody>
          <For each={groups()}>
            {(group) => (
              <tr>
                <th scope="row">
                  {group.id === 'core' && props.tool.id === 'chatgpt'
                    ? 'Codex'
                    : t(groupLabels[group.id])}
                </th>
                <td>{count(group.processCount)}</td>
                <GroupReading metric="cpuPercent" value={read(group.cpuPercent)} total={cpu()} />
                <GroupReading
                  metric="memoryBytes"
                  value={read(group.memoryBytes)}
                  total={memory()}
                />
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </details>
  )
}

function UsageLoading() {
  return <p class="ai-usage-empty ai-usage-loading">{t('Считаем расход…')}</p>
}

function UsageCard(props: {
  title: string
  period: AiUsagePeriod | null
  loading: boolean
  previous?: number | null
}) {
  const empty = () =>
    !props.period ||
    (!props.period.tokens.total &&
      !props.period.costUSD &&
      !props.period.calls &&
      props.previous == null)
  const comparison = (current: number, previous: number) =>
    previous === 0 && current > 0
      ? t('Ранее 0 токенов')
      : t('{0} к прошлому периоду', {
          '0': new Intl.NumberFormat(localeTag(), {
            style: 'percent',
            signDisplay: 'exceptZero',
            maximumFractionDigits: 1,
          }).format(previous > 0 ? (current - previous) / previous : 0),
        })
  return (
    <article class="ai-usage-card">
      <h3>{props.title}</h3>
      <Show
        when={!empty() ? props.period : null}
        fallback={
          <Show
            when={props.loading && !props.period}
            fallback={<p class="ai-usage-empty">{t('Нет данных за период.')}</p>}
          >
            <UsageLoading />
          </Show>
        }
      >
        {(period) => (
          <>
            <div class="ai-usage-totals">
              <div class="ai-usage-value">
                <strong title={period().tokens.total.toLocaleString(localeTag())}>
                  {formatTokens(period().tokens.total)}
                </strong>
                <span>{t('Токены')}</span>
              </div>
              <div class="ai-usage-cost">
                <strong>{formatUsd(period().costUSD)}</strong>
                <span>{t('API-эквивалент')}</span>
              </div>
            </div>
            <p class="ai-usage-breakdown">
              {t('Вход {0} · выход {1} · кэш {2}', {
                '0': formatTokens(period().tokens.input),
                '1': formatTokens(period().tokens.output),
                '2': formatTokens(period().tokens.cacheRead),
              })}
            </p>
            <p class="ai-usage-meta">
              {t('Вызовов: {0}', { '0': period().calls.toLocaleString(localeTag()) })}
              <Show when={period().savingsUSD > 0}>
                {' · '}
                {t('Экономия: {0}', { '0': formatUsd(period().savingsUSD) })}
              </Show>
            </p>
            <Show when={props.previous !== null && props.previous !== undefined}>
              <p
                class="ai-usage-comparison"
                title={t('Предыдущий период: {0} токенов', {
                  '0': props.previous!.toLocaleString(localeTag()),
                })}
              >
                {comparison(period().tokens.total, props.previous!)}
              </p>
            </Show>
          </>
        )}
      </Show>
    </article>
  )
}

function UsagePeriods(props: { value: AiUsagePeriodKey; onChange(value: AiUsagePeriodKey): void }) {
  return (
    <div
      class="resource-ranges segmented-control"
      role="group"
      aria-label={t('Период расхода токенов')}
    >
      <For each={AI_USAGE_PERIODS}>
        {(period) => (
          <button
            type="button"
            class="resource-range"
            aria-pressed={props.value === period}
            onClick={() => props.onChange(period)}
          >
            {periodLabel(period)}
          </button>
        )}
      </For>
    </div>
  )
}

function TopModels(props: { period: AiUsagePeriod | null; loading: boolean }) {
  const models = () => props.period?.models ?? []
  const total = () => props.period?.tokens.total ?? 0
  return (
    <Show when={models().length > 0 || props.loading}>
      <section class="ai-usage-models" aria-label={t('Топ-3 модели по токенам')}>
        <div class="ai-usage-models-heading">
          <h3>{t('Топ-3 модели')}</h3>
          <Show when={!props.loading}>
            <span>{t('Доля токенов')}</span>
          </Show>
        </div>
        <Show when={!props.loading} fallback={<UsageLoading />}>
          <ul class="ai-usage-model-list">
            <For each={models()}>
              {(model) => {
                const percent = () => share(model.tokens, total())
                return (
                  <li style={{ '--ai-tool-color': aiToolColor(model.id) }}>
                    <AiToolIcon id={model.id} />
                    <div class="ai-usage-model-line">
                      <span class="ai-usage-model-name" title={model.name}>
                        {model.name}
                      </span>
                      <span
                        class="ai-usage-model-value"
                        title={model.tokens.toLocaleString(localeTag())}
                      >
                        {formatTokens(model.tokens)} · {formatCpu(percent())}
                      </span>
                    </div>
                    <span class="ai-usage-model-track" aria-hidden="true">
                      <span style={{ width: `${percent()}%` }} />
                    </span>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>
      </section>
    </Show>
  )
}

function DailyTokens(props: { days: AiUsageDay[]; today: string }) {
  const [picked, setPicked] = createSignal<string | null>(null)
  const [tooltip, setTooltip] = createSignal<{ date: string; x: number; top: number } | null>(null)
  let daily!: HTMLElement
  const grid = createMemo(() => {
    const end = new Date(`${props.today}T00:00:00`)
    const start = new Date(
      end.getFullYear(),
      end.getMonth(),
      end.getDate() - AI_USAGE_PERIOD_DAYS.year + 1,
    )
    const gridStart = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() - start.getDay(),
    )
    const weeks = Math.ceil(
      (Math.round((end.getTime() - gridStart.getTime()) / 86_400_000) + 1) / 7,
    )
    return {
      start: localKey(start),
      weeks: Array.from({ length: weeks }, (_, week) => {
        const first = new Date(
          gridStart.getFullYear(),
          gridStart.getMonth(),
          gridStart.getDate() + week * 7,
        )
        const previous = new Date(first.getFullYear(), first.getMonth(), first.getDate() - 7)
        return {
          month: week === 0 || first.getMonth() !== previous.getMonth() ? first : null,
          days: Array.from({ length: 7 }, (_, index) => {
            const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + index)
            return date >= start && date <= end ? localKey(date) : null
          }),
        }
      }),
    }
  })
  const selected = () => {
    const date = picked()
    return date && date >= grid().start ? date : props.today
  }
  const values = createMemo(() => new Map(props.days.map((day) => [day.date, day.tokens])))
  const thresholds = createMemo(() => {
    const positive = props.days
      .map((day) => day.tokens)
      .filter((value) => value > 0)
      .sort((a, b) => a - b)
    return [0.25, 0.5, 0.75].map(
      (quantile) => positive[Math.floor(quantile * positive.length)] ?? 0,
    )
  })
  const cellLevel = (date: string) => {
    const tokens = values().get(date)
    if (tokens === undefined) return 'is-unknown'
    if (tokens === 0) return 'level-0'
    return `level-${1 + thresholds().filter((threshold) => tokens > threshold).length}`
  }
  const label = (date: string) =>
    new Date(`${date}T00:00:00`).toLocaleDateString(localeTag(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  const count = (date: string, compact = false) => {
    const tokens = values().get(date)
    return tokens === undefined
      ? t('Нет данных')
      : `${t('Токены')}: ${compact ? formatTokens(tokens) : tokens.toLocaleString(localeTag())}`
  }
  function showTooltip(event: PointerEvent & { currentTarget: HTMLButtonElement }, date: string) {
    if (event.pointerType === 'touch') return
    const cell = event.currentTarget.getBoundingClientRect()
    const panel = daily.getBoundingClientRect()
    setTooltip({ date, x: cell.left + cell.width / 2 - panel.left, top: cell.top - panel.top })
  }
  function moveSelection(event: KeyboardEvent, date: string) {
    const offset = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (offset === undefined) return
    event.preventDefault()
    const next = new Date(`${date}T00:00:00`)
    next.setDate(next.getDate() + offset)
    const key = localKey(next)
    if (key < grid().start || key > props.today) return
    setPicked(key)
    document.getElementById(`ai-day-${key}`)?.focus()
  }
  function startAtRecentWeeks(chart: HTMLDivElement) {
    let wasScrollable = false
    const resize = new ResizeObserver(() => {
      if (chart.clientWidth === 0) return
      const scrollable = chart.scrollWidth > chart.clientWidth
      if (scrollable && !wasScrollable) chart.scrollLeft = chart.scrollWidth
      wasScrollable = scrollable
    })
    resize.observe(chart)
    onCleanup(() => resize.disconnect())
  }
  return (
    <Show when={props.days.length > 0}>
      <section class="ai-usage-daily" ref={daily} aria-labelledby="ai-usage-daily-title">
        <div class="ai-usage-daily-heading">
          <h3 id="ai-usage-daily-title">{t('Токены по дням')}</h3>
          <span class="ai-usage-daily-legend">
            {t('Меньше')}
            <For each={[0, 1, 2, 3, 4]}>
              {(level) => <span class={`ai-usage-day level-${level}`} />}
            </For>
            {t('Больше')}
            <span class="ai-usage-day is-unknown" />
            {t('нет данных')}
          </span>
        </div>
        <div
          class="ai-usage-heatmap"
          ref={startAtRecentWeeks}
          role="group"
          aria-label={t('Токены по дням за последний год')}
          onScroll={() => setTooltip(null)}
        >
          <div class="heatmap-weekdays" aria-hidden="true">
            <For each={[0, 1, 2, 3, 4, 5, 6]}>
              {(index) => (
                <span>
                  {index === 1 || index === 3 || index === 5
                    ? new Intl.DateTimeFormat(localeTag(), { weekday: 'short' }).format(
                        new Date(2024, 0, 7 + index),
                      )
                    : ''}
                </span>
              )}
            </For>
          </div>
          <div class="heatmap-weeks">
            <div class="heatmap-months" aria-hidden="true">
              <For each={grid().weeks}>
                {(week) => (
                  <span>{week.month?.toLocaleDateString(localeTag(), { month: 'short' })}</span>
                )}
              </For>
            </div>
            <div class="heatmap-columns">
              <For each={grid().weeks}>
                {(week) => (
                  <div class="heatmap-week">
                    <For each={week.days}>
                      {(date) =>
                        date ? (
                          <button
                            type="button"
                            class={`ai-usage-day ${cellLevel(date)}`}
                            id={`ai-day-${date}`}
                            aria-label={`${label(date)} · ${count(date)}`}
                            aria-pressed={selected() === date}
                            tabindex={selected() === date ? 0 : -1}
                            onPointerEnter={(event) => showTooltip(event, date)}
                            onPointerLeave={() => setTooltip(null)}
                            onClick={() => setPicked(date)}
                            onKeyDown={(event) => moveSelection(event, date)}
                          />
                        ) : (
                          <span aria-hidden="true" />
                        )
                      }
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
        </div>
        <Show when={tooltip()}>
          {(entry) => (
            <div
              class="resource-tooltip ai-usage-day-tooltip"
              aria-hidden="true"
              style={{ '--ai-day-tooltip-x': `${entry().x}px`, top: `${entry().top}px` }}
            >
              <time datetime={entry().date}>{label(entry().date)}</time>
              <strong>{count(entry().date, true)}</strong>
            </div>
          )}
        </Show>
        <p class="ai-usage-day-reading" aria-live="polite">
          <time datetime={selected()}>{label(selected())}</time>
          <span title={values().get(selected())?.toLocaleString(localeTag())}>
            {count(selected(), true)}
          </span>
        </p>
      </section>
    </Show>
  )
}

function UsageSection(props: PanelProps) {
  const report = () => props.panel.aiUsage()
  const usagePeriod = () => props.panel.route().usagePeriod
  const selected = () => (report()?.period === usagePeriod() ? report() : null)
  const usage = () => selected()?.usage ?? null
  const days = () => report()?.daily ?? []
  const transportError = () => props.panel.aiUsageError()
  const unavailable = () => report()?.errorCode === 'unavailable'
  const canLoad = () => !transportError() && !unavailable()
  const loading = () => canLoad() && (!report() || !!report()?.refreshing)
  const periodLoading = () =>
    canLoad() && !usage() && (!selected() || selected()?.status === 'loading' || loading())
  const today = createMemo(() => localKey(new Date(props.panel.now())))
  const refreshed = () => selected()?.refreshedAt
  return (
    <section class="ai-usage" aria-labelledby="ai-usage-title">
      <div class="ai-usage-heading">
        <div class="ai-usage-title">
          <div class="heading-title">
            <h2 id="ai-usage-title">{t('Расход токенов')}</h2>
            <InfoTip topic={t('Расход токенов')}>
              <p>{t('Стоимость по тарифам API')}</p>
            </InfoTip>
          </div>
          <span
            class="ai-usage-source"
            aria-live="polite"
            title={report()?.version ? `codeburn ${report()?.version}` : undefined}
          >
            codeburn
            <Show
              when={periodLoading() || loading()}
              fallback={
                <Show when={refreshed()}>
                  {(at) => (
                    <>
                      {' '}
                      ·{' '}
                      <time
                        datetime={at()}
                        aria-label={t('Обновлено в {0}', { '0': formatTime(at()) })}
                      >
                        {formatTime(at(), false)}
                      </time>
                    </>
                  )}
                </Show>
              }
            >
              {' · '}
              {t('Обновляем…')}
            </Show>
          </span>
        </div>
        <UsagePeriods
          value={usagePeriod()}
          onChange={(period) => props.panel.setRoute({ usagePeriod: period })}
        />
      </div>
      <Show when={unavailable()}>
        <div class="ai-usage-warning">
          <p role="status">
            {t('codeburn не найден. Установите его, чтобы видеть расход токенов и стоимость API.')}
          </p>
          <div class="ai-usage-install">
            <code>brew install codeburn</code>
            <code>npm install -g codeburn</code>
            <a
              href="https://github.com/getagentseal/codeburn#sixty-seconds"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Инструкция по установке')}
            </a>
          </div>
        </div>
      </Show>
      <Show when={report()?.errorCode === 'failed' || transportError()}>
        <p class="ai-usage-warning" role="status">
          {t('Не удалось получить статистику codeburn. Повторим автоматически.')}
        </p>
      </Show>
      <Show when={report()?.errorCode === 'timeout'}>
        <p class="ai-usage-warning" role="status">
          {t('codeburn не ответил вовремя. Повторим автоматически.')}
        </p>
      </Show>
      <Show when={report()?.outdated}>
        <p class="ai-usage-warning" role="status">
          {t('Обновите codeburn до 0.9.28: версия {0} не читает сессии DeepSeek Harness v4.', {
            '0': report()?.version ?? '—',
          })}
        </p>
      </Show>
      <Show when={!unavailable() || report()?.today || usage()}>
        <div class="ai-usage-overview">
          <div class="ai-usage-periods">
            <UsageCard title={t('Сегодня')} period={report()?.today ?? null} loading={loading()} />
            <UsageCard
              title={periodLabel(usagePeriod())}
              period={usage()}
              loading={periodLoading()}
              previous={selected()?.previousTokens}
            />
          </div>
          <TopModels period={usage()} loading={periodLoading()} />
        </div>
      </Show>
      <Show when={days().length || loading() || periodLoading() || usage()?.tools.length}>
        <div class="ai-usage-details">
          <Show
            when={days().length}
            fallback={
              <Show when={loading()}>
                <section class="ai-usage-daily">
                  <h3>{t('Токены по дням')}</h3>
                  <UsageLoading />
                </section>
              </Show>
            }
          >
            <DailyTokens days={days()} today={today()} />
          </Show>
          <Show when={usage()?.tools.length || periodLoading()}>
            <section class="ai-usage-by-tool" aria-labelledby="ai-usage-by-tool">
              <h3 id="ai-usage-by-tool">{t('По инструментам')}</h3>
              <Show when={usage()?.tools} fallback={<UsageLoading />}>
                {(tools) => (
                  <table class="ai-usage-table" aria-labelledby="ai-usage-by-tool">
                    <thead>
                      <tr>
                        <th scope="col">{t('Инструмент')}</th>
                        <th scope="col">{t('Токены')}</th>
                        <th scope="col">{t('Вызовы')}</th>
                        <th scope="col">{t('API-эквивалент')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={tools()}>
                        {(tool) => (
                          <tr>
                            <th scope="row">
                              <span class="ai-tool-name">
                                <AiToolIcon id={tool.id} />
                                <span>{tool.name}</span>
                              </span>
                            </th>
                            <td title={tool.tokens.toLocaleString(localeTag())}>
                              {formatTokens(tool.tokens)}
                            </td>
                            <td>{tool.calls.toLocaleString(localeTag())}</td>
                            <td>{formatUsd(tool.costUSD)}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                )}
              </Show>
            </section>
          </Show>
        </div>
      </Show>
    </section>
  )
}

export function AiTools(props: PanelProps) {
  const tools = () => props.panel.snapshot()?.aiTools
  const host = () => props.panel.snapshot()?.host
  const fresh = () => isFreshSnapshot(props.panel.snapshot(), props.panel.now())
  const highlight = createResourceHighlight<ToolId>()
  const active = () => (fresh() ? highlight.active() : null)
  function openTool(id: ToolId) {
    const row = document.getElementById(`ai-tool-${id}`)
    if (!(row instanceof HTMLDetailsElement)) return
    row.open = true
    row.querySelector('summary')?.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  }
  return (
    <section
      class="page-view ai-view"
      aria-labelledby="ai-view-title"
      hidden={props.panel.route().view !== 'ai'}
    >
      <PageHeading
        id="ai-view-title"
        title={t('Нагрузка ИИ')}
        context={
          <InfoTip topic={t('Нагрузка ИИ')}>
            <p>
              {t('Ресурсы локальных приложений и CLI. Веб-чаты видны в диспетчере задач браузера.')}
            </p>
            <p>{t('Сегменты показывают долю в нагрузке ИИ. Нажмите для деталей.')}</p>
            <p>
              {t(
                'CPU 100% — одно ядро. RSS — резидентная память, общие страницы могут учитываться повторно.',
              )}
            </p>
            <p>{t('Распознаются: {0}', { '0': Object.values(AI_TOOLS).join(', ') })}</p>
          </InfoTip>
        }
      />
      <Show when={!fresh() || !tools()}>
        <p class="dashboard-snapshot-note">{t('Нет свежих данных')}</p>
      </Show>
      <Show
        when={tools()?.length}
        fallback={
          <Show when={fresh() && tools()}>
            <p class="ai-empty">{t('Нет запущенных AI-инструментов.')}</p>
          </Show>
        }
      >
        <div class="ai-live" classList={{ 'ai-live-stale': !fresh() }}>
          <Show when={fresh()}>
            <div class="ai-resource-overview">
              <div class="ai-summary">
                <For each={metrics}>
                  {(metric) => (
                    <ResourceShare
                      tools={tools()!}
                      metric={metric}
                      capacity={
                        metric === 'cpuPercent'
                          ? (host()?.cpuCount ?? 0) * 100
                          : host()?.memoryBytes
                      }
                      active={active()}
                      onHover={highlight.hover}
                      onFocus={highlight.focus}
                      onOpen={openTool}
                    />
                  )}
                </For>
              </div>
            </div>
          </Show>
          <div class="ai-tool-list">
            <div class="ai-resource-row ai-resource-labels" aria-hidden="true">
              <span>{t('Инструмент')}</span>
              <span>{t('Процессы')}</span>
              <span>CPU</span>
              <span>RAM (RSS)</span>
            </div>
            <For each={tools()}>
              {(tool) => (
                <ToolResources tool={tool} fresh={fresh()} active={active() === tool.id} />
              )}
            </For>
          </div>
        </div>
      </Show>
      <UsageSection panel={props.panel} />
    </section>
  )
}
