import { createMemo, For, Show } from 'solid-js';
import { localeTag, t } from '../i18n.ts';
import { formatBytes, formatCpu, formatTime, formatTokens, formatUsd, isFreshSnapshot } from '../lib/format.ts';
import {
  AI_TOOLS,
  AI_USAGE_PERIODS,
  type AiToolUsage,
  type AiUsageDay,
  type AiUsagePeriod,
  type AiUsagePeriodKey,
  type PanelProps,
} from '../types.ts';

const groupLabels = { browser: 'Браузер', mcp: 'MCP', repl: 'REPL', core: 'Приложение и CLI' } as const;
const toolColors: Record<AiToolUsage['id'], string> = {
  chatgpt: '#9ebce7', deepseek: '#8ca2f5', claude: '#e0ad92', gemini: '#c4adeb', grok: '#b7c2ce',
  opencode: '#9cc6a0', ollama: '#86c7c9', lmstudio: '#d4bb86', llama: '#e29eaa',
  aider: '#a9b5ed', vllm: '#b7c991',
};
type Metric = 'cpuPercent' | 'memoryBytes';
const totalFor = (tool: AiToolUsage, metric: Metric) =>
  tool.groups.reduce((total, group) => total + group[metric], 0);
const share = (value: number, total: number) => total > 0 ? (100 * value) / total : 0;
const formatMetric = (metric: Metric, value: number | null) =>
  metric === 'cpuPercent' ? formatCpu(value) : formatBytes(value);
const usagePeriodLabels: Record<AiUsagePeriodKey, string> = {
  week: 'Неделя', month: 'Месяц', quarter: 'Квартал', year: 'Год',
};
const localKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function ResourceShare(props: { tools: AiToolUsage[]; metric: Metric; capacity: number | undefined }) {
  const total = createMemo(() => props.tools.reduce((sum, tool) => sum + totalFor(tool, props.metric), 0));
  const isCpu = () => props.metric === 'cpuPercent';
  const capacityShare = () => formatCpu(share(total(), props.capacity ?? 0));
  return (
    <section class="ai-share" classList={{ 'ai-share-memory': !isCpu() }}>
      <div class="ai-share-heading">
        <div>
          <h2>{isCpu() ? 'CPU' : 'RAM (RSS)'}</h2>
          <Show when={(props.capacity ?? 0) > 0}>
            <p>{isCpu()
              ? t('{0} от общей шкалы CPU Mac', { '0': capacityShare() })
              : t('{0} от RAM Mac по RSS', { '0': capacityShare() })}</p>
          </Show>
        </div>
        <strong>{formatMetric(props.metric, total())}</strong>
      </div>
      <div class="ai-share-track" aria-hidden="true">
        <For each={props.tools}>
          {(tool) => {
            const value = () => totalFor(tool, props.metric);
            return (
              <span
                style={{ width: `${share(value(), total())}%`, background: toolColors[tool.id] }}
                title={`${AI_TOOLS[tool.id]} · ${formatMetric(props.metric, value())}`}
              />
            );
          }}
        </For>
      </div>
      <ul class="ai-share-legend">
        <For each={props.tools}>
          {(tool) => (
            <li>
              <span class="ai-tool-dot" style={{ background: toolColors[tool.id] }} aria-hidden="true" />
              <span>{AI_TOOLS[tool.id]}</span>
              <strong>{formatMetric(props.metric, totalFor(tool, props.metric))}</strong>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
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
  );
}

function ToolResources(props: { tool: AiToolUsage; fresh: boolean }) {
  const read = (value: number) => props.fresh ? value : null;
  const count = (value: number) => read(value)?.toLocaleString(localeTag()) ?? '—';
  const groups = () => props.tool.id === 'chatgpt' ? props.tool.groups
    : props.tool.groups.filter(group => group.processCount);
  const cpu = createMemo(() => totalFor(props.tool, 'cpuPercent'));
  const memory = createMemo(() => totalFor(props.tool, 'memoryBytes'));
  return (
    <section class="ai-tool" aria-labelledby={`ai-${props.tool.id}-title`}>
      <h2 id={`ai-${props.tool.id}-title`}>
        <span class="ai-tool-dot" style={{ background: toolColors[props.tool.id] }} aria-hidden="true" />
        {AI_TOOLS[props.tool.id]}
      </h2>
      <table class="ai-tool-table" aria-labelledby={`ai-${props.tool.id}-title`}>
        <thead>
          <tr><th scope="col">{t('Группа')}</th><th scope="col">{t('Процессы')}</th><th scope="col">CPU</th><th scope="col">RAM (RSS)</th></tr>
        </thead>
        <tbody>
          <For each={groups()}>
            {(group) => (
              <tr>
                <th scope="row">{group.id === 'core' && props.tool.id === 'chatgpt' ? 'Codex' : t(groupLabels[group.id])}</th>
                <td>{count(group.processCount)}</td>
                <GroupReading metric="cpuPercent" value={read(group.cpuPercent)} total={cpu()} />
                <GroupReading metric="memoryBytes" value={read(group.memoryBytes)} total={memory()} />
              </tr>
            )}
          </For>
        </tbody>
        <Show when={groups().length > 1}>
          <tfoot>
            <tr>
              <th scope="row">{t('Всего')}</th>
              <td>{count(groups().reduce((sum, group) => sum + group.processCount, 0))}</td>
              <td>{formatCpu(read(cpu()))}</td>
              <td>{formatBytes(read(memory()))}</td>
            </tr>
          </tfoot>
        </Show>
      </table>
    </section>
  );
}

function UsageCard(props: { title: string; period: AiUsagePeriod | null; loading: boolean }) {
  const empty = () => !props.period ||
    (props.period.tokens.total === 0 && props.period.costUSD === 0 && props.period.calls === 0);
  return (
    <article class="ai-usage-card">
      <h3>{t(props.title)}</h3>
      <Show
        when={!empty() ? props.period : null}
        fallback={<p class="ai-usage-empty">{props.loading ? t('Считаем расход…') : t('Нет данных за период.')}</p>}
      >
        {(period) => (
          <>
            <div class="ai-usage-value">
              <strong title={period().tokens.total.toLocaleString(localeTag())}>{formatTokens(period().tokens.total)}</strong>
              <span>{t('Токены')}</span>
            </div>
            <div class="ai-usage-cost">
              <span>{t('API-эквивалент')}</span>
              <strong>{formatUsd(period().costUSD)}</strong>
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
                {' · '}{t('Экономия: {0}', { '0': formatUsd(period().savingsUSD) })}
              </Show>
            </p>
          </>
        )}
      </Show>
    </article>
  );
}

function UsagePeriods(props: { value: AiUsagePeriodKey; onChange(value: AiUsagePeriodKey): void }) {
  return (
    <div class="resource-ranges" role="group" aria-label={t('Период расхода токенов')}>
      <For each={AI_USAGE_PERIODS}>
        {(period) => (
          <button
            type="button"
            class="resource-range"
            aria-pressed={props.value === period}
            onClick={() => props.onChange(period)}
          >
            {t(usagePeriodLabels[period])}
          </button>
        )}
      </For>
    </div>
  );
}

function TopModels(props: { period: AiUsagePeriod | null }) {
  const models = () => props.period?.models ?? [];
  const total = () => props.period?.tokens.total ?? 0;
  return (
    <Show when={models().length > 0}>
      <section class="ai-usage-models" aria-label={t('Топ-3 модели по токенам')}>
        <div class="ai-usage-models-heading">
          <h3>{t('Топ-3 модели')}</h3>
          <span>{t('Доля от всех токенов за период')}</span>
        </div>
        <ul class="ai-usage-model-list">
          <For each={models()}>
            {(model) => {
              const percent = () => share(model.tokens, total());
              return (
                <li>
                  <div class="ai-usage-model-line">
                    <span class="ai-usage-model-name" title={model.name}>{model.name}</span>
                    <span class="ai-usage-model-value" title={model.tokens.toLocaleString(localeTag())}>
                      {formatTokens(model.tokens)} · {formatCpu(percent())}
                    </span>
                  </div>
                  <span class="ai-usage-model-track" aria-hidden="true">
                    <span style={{ width: `${percent()}%` }} />
                  </span>
                </li>
              );
            }}
          </For>
        </ul>
      </section>
    </Show>
  );
}

function DailyTokens(props: { days: AiUsageDay[] }) {
  const grid = createMemo(() => {
    const today = new Date();
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364);
    const gridStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - start.getDay());
    const values = new Map(props.days.map((day) => [day.date, day.tokens]));
    const positive = props.days.map((day) => day.tokens).filter((value) => value > 0).sort((a, b) => a - b);
    const bucket = (quantile: number) => positive[Math.floor(quantile * positive.length)] ?? 0;
    const thresholds = [bucket(0.25), bucket(0.5), bucket(0.75)];
    const level = (tokens: number) =>
      tokens <= 0 ? 0
        : tokens <= thresholds[0]! ? 1
          : tokens <= thresholds[1]! ? 2
            : tokens <= thresholds[2]! ? 3
              : 4;
    const weeks = Math.ceil((Math.round((end.getTime() - gridStart.getTime()) / 86_400_000) + 1) / 7);
    const columns: ({ date: string; tokens: number | null; level: number } | null)[][] = [];
    const months: (string | null)[] = [];
    let lastMonth = -1;
    for (let week = 0; week < weeks; week += 1) {
      const weekStart = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + week * 7);
      months.push(weekStart.getMonth() !== lastMonth ? weekStart.toLocaleDateString(localeTag(), { month: 'short' }) : null);
      lastMonth = weekStart.getMonth();
      const column: (typeof columns)[number] = [];
      for (let index = 0; index < 7; index += 1) {
        const date = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + index);
        if (date < start || date > end) {
          column.push(null);
          continue;
        }
        const key = localKey(date);
        const tokens = values.get(key) ?? null;
        column.push({ date: key, tokens, level: level(tokens ?? 0) });
      }
      columns.push(column);
    }
    return { columns, months };
  });
  const label = (date: string) =>
    new Date(`${date}T00:00:00`).toLocaleDateString(localeTag(), { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <Show when={props.days.length > 0}>
      <section class="ai-usage-daily" aria-label={t('Токены по дням за последний год')}>
        <div class="ai-usage-daily-heading">
          <h3>{t('Токены по дням за последний год')}</h3>
          <span class="ai-usage-daily-legend">
            {t('Меньше')}
            <For each={[0, 1, 2, 3, 4]}>{(level) => <span class={`ai-usage-day level-${level}`} />}</For>
            {t('Больше')}
            <span class="ai-usage-day is-unknown" />
            {t('нет данных')}
          </span>
        </div>
        <div class="ai-usage-heatmap" aria-hidden="true">
          <div class="heatmap-weekdays">
            {[0, 1, 2, 3, 4, 5, 6].map((index) => (
              <span>
                {index === 1 || index === 3 || index === 5
                  ? new Intl.DateTimeFormat(localeTag(), { weekday: 'short' }).format(new Date(2024, 0, 7 + index))
                  : ''}
              </span>
            ))}
          </div>
          <div class="heatmap-weeks">
            <div class="heatmap-months">
              {grid().months.map((month) => <span class="heatmap-month">{month ?? ''}</span>)}
            </div>
            <div class="heatmap-columns">
              {grid().columns.map((column) => (
                <div class="heatmap-week">
                  {column.map((cell) => cell
                    ? (
                      <span
                        class={`ai-usage-day ${cell.tokens === null ? 'is-unknown' : `level-${cell.level}`}`}
                        title={`${label(cell.date)} · ${cell.tokens === null ? t('нет данных') : `${t('Токены')}: ${formatTokens(cell.tokens)}`}`}
                      />
                    )
                    : <span class="ai-usage-day is-empty" />)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </Show>
  );
}

function UsageSection(props: PanelProps) {
  const report = () => props.panel.aiUsage();
  const usagePeriod = () => props.panel.route().usagePeriod;
  const usage = () => report()?.period === usagePeriod() ? report()?.usage ?? null : null;
  const transportError = () => props.panel.aiUsageError();
  const loading = () => (!report() || report()?.status === 'loading') && !transportError();
  const periodLoading = () => loading() || (report()?.period !== usagePeriod() && !transportError());
  return (
    <section class="ai-usage" aria-labelledby="ai-usage-title">
      <div class="ai-usage-heading">
        <div>
          <h2 id="ai-usage-title">{t('Расход токенов')}</h2>
          <p>{t('По данным codeburn. API-эквивалент — стоимость по тарифам API, а не фактический счёт.')}</p>
        </div>
        <div class="ai-usage-side">
          <UsagePeriods
            value={usagePeriod()}
            onChange={(period) => props.panel.setRoute({ usagePeriod: period })}
          />
          <span class="ai-usage-source">
            <Show when={report()?.refreshing} fallback="codeburn">
              {t('Обновляем…')}
            </Show>
            <Show when={report()?.version}>{(version) => ` ${version()}`}</Show>
            <Show when={report()?.refreshedAt}>
              {(at) => ` · ${t('Обновлено в {0}', { '0': formatTime(at()) })}`}
            </Show>
          </span>
        </div>
      </div>
      <Show when={report()?.errorCode === 'unavailable'}>
        <p class="ai-usage-warning" role="status">{t('codeburn не найден. Установите его, чтобы видеть расход токенов и стоимость API.')}</p>
      </Show>
      <Show when={report()?.errorCode === 'failed' || transportError()}>
        <p class="ai-usage-warning" role="status">{t('Не удалось получить статистику codeburn. Повторим автоматически.')}</p>
      </Show>
      <Show when={report()?.errorCode === 'timeout'}>
        <p class="ai-usage-warning" role="status">{t('codeburn не ответил вовремя. Повторим автоматически.')}</p>
      </Show>
      <Show when={report()?.outdated}>
        <p class="ai-usage-warning" role="status">
          {t('Обновите codeburn до 0.9.28: версия {0} не читает сессии DeepSeek Harness v4.', { '0': report()?.version ?? '—' })}
        </p>
      </Show>
      <div class="ai-usage-periods">
        <UsageCard title="Сегодня" period={report()?.today ?? null} loading={loading() || !!report()?.refreshing} />
        <UsageCard title={usagePeriodLabels[usagePeriod()]} period={usage()} loading={periodLoading()} />
      </div>
      <DailyTokens days={report()?.daily ?? []} />
      <TopModels period={usage()} />
      <Show when={(usage()?.tools.length ?? 0) > 0}>
        <table class="ai-usage-table" aria-label={t('Расход токенов по инструментам')}>
          <thead>
            <tr>
              <th scope="col">{t('Инструмент')}</th>
              <th scope="col">{t('Токены')}</th>
              <th scope="col">{t('Вызовы')}</th>
              <th scope="col">{t('API-эквивалент')}</th>
            </tr>
          </thead>
          <tbody>
            <For each={usage()!.tools}>
              {(tool) => (
                <tr>
                  <th scope="row">{tool.name}</th>
                  <td title={tool.tokens.toLocaleString(localeTag())}>{formatTokens(tool.tokens)}</td>
                  <td>{tool.calls.toLocaleString(localeTag())}</td>
                  <td>{formatUsd(tool.costUSD)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </section>
  );
}

export function AiTools(props: PanelProps) {
  const tools = () => props.panel.snapshot()?.aiTools;
  const host = () => props.panel.snapshot()?.host;
  const fresh = () => isFreshSnapshot(props.panel.snapshot(), props.panel.now());
  return (
    <section class="ai-view" aria-labelledby="ai-view-title" hidden={props.panel.route().view !== 'ai'}>
      <h1 id="ai-view-title">{t('Нагрузка ИИ')}</h1>
      <p class="page-description">{t('Ресурсы локальных приложений и CLI. Веб-чаты видны в диспетчере задач браузера.')}</p>
      <UsageSection panel={props.panel} />
      <Show when={!fresh() || !tools()}>
        <p class="dashboard-snapshot-note">{t('Нет свежих данных')}</p>
      </Show>
      <Show when={tools()?.length} fallback={
        <Show when={fresh() && tools()}>
          <p class="ai-empty">{t('Нет запущенных AI-инструментов.')}</p>
        </Show>
      }>
        <Show when={fresh()}>
          <div class="ai-summary">
            <ResourceShare tools={tools()!} metric="cpuPercent" capacity={(host()?.cpuCount ?? 0) * 100} />
            <ResourceShare tools={tools()!} metric="memoryBytes" capacity={host()?.memoryBytes} />
          </div>
          <p class="dashboard-resource-note">{t('Цветные полосы сравнивают вклад инструментов в общую нагрузку AI.')}</p>
        </Show>
        <div class="ai-tool-list">
          <For each={tools()}>{(tool) => <ToolResources tool={tool} fresh={fresh()} />}</For>
        </div>
        <p class="dashboard-resource-note">{t('CPU 100% — одно ядро. RSS — резидентная память, общие страницы могут учитываться повторно.')}</p>
      </Show>
      <p class="dashboard-resource-note">{t('Распознаются: {0}', { '0': Object.values(AI_TOOLS).join(', ') })}</p>
    </section>
  );
}
