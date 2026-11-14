import { t, tService, localeTag } from "../i18n.ts";
import {
  For,
  Show,
  batch,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
} from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { formatMoment } from '../lib/format.ts';
import { Icon } from './ui.tsx';
import type { LogEntry, LogReport, PanelProps, Route, SourceLog } from '../types.ts';
import { errorMessage } from '../types.ts';

const errorPattern = /\b(error|err|fatal|critical|traceback|exception)\b|ошибк|критич/i;
const warningPattern = /\b(warn(?:ing)?|wrn)\b|предупрежд/i;
const entryKey = (entry: LogEntry) => JSON.stringify([entry.source, entry.at, entry.text]);

function normalizeLegacy(
  data: SourceLog,
  sourceId: string,
  source: { serviceId?: string; serviceName?: string }
): LogReport {
  if (data.entries) return {
    entries: data.entries.map(entry => ({ ...entry, serviceId: source?.serviceId || '', serviceName: source?.serviceName || t("Лог") })),
    truncated: data.truncated,
    updatedAt: data.updatedAt,
    missing: data.missing,
    errors: [],
    legacy: true,
  };
  const entries: LogEntry[] = [];
  let block: string[] = [];
  function flush() {
    if (!block.length) return;
    const text = block.join('\n');
    entries.push({
      id: `${sourceId}:${entries.length}`,
      source: data.source,
      label: data.label,
      serviceId: source?.serviceId || '',
      serviceName: source?.serviceName || t("Лог"),
      at: null,
      fileUpdatedAt: data.updatedAt,
      level: errorPattern.test(text) ? 'error' : warningPattern.test(text) ? 'warn' : 'unknown',
      text,
    });
    block = [];
  }
  for (const line of data.lines) {
    if (
      block.length &&
      /^(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\[?\d{2}:\d{2}:\d{2}|\[(?:INFO|WARN|ERROR|DEBUG)\])/.test(
        line
      )
    )
      flush();
    block.push(String(line));
  }
  flush();
  return {
    entries,
    truncated: data.truncated,
    updatedAt: data.updatedAt,
    missing: data.missing,
    errors: [],
    legacy: true,
  };
}

export function Logs(props: PanelProps) {
  const panel = props.panel;
  const [state, setState] = createStore<{ report: LogReport | null }>({ report: null });
  const [query, setQuery] = createSignal('');
  const [error, setError] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [paused, setPaused] = createSignal(false);
  const [autoscroll, setAutoscroll] = createSignal(true);
  const [unread, setUnread] = createSignal(0);
  const sources = createMemo(() =>
    (panel.project()?.services || []).flatMap((service) => service.logs)
  );
  const sourceService = (sourceId: string) =>
    panel
      .project()
      ?.services.find((service) => service.logs.some((source) => source.id === sourceId));
  const entryServiceName = (entry: LogEntry) => {
    const service = sourceService(entry.source);
    return service ? tService(service) : entry.serviceName;
  };
  const active = createMemo(
    () => panel.visible() && panel.route().view === 'projects' && Boolean(panel.project())
  );
  const filterEntries = (entries: LogEntry[]) => {
    const search = query().toLocaleLowerCase(localeTag()),
      level = panel.route().logLevel;
    return entries.filter(
      (entry) =>
        (!search ||
          `${entry.text} ${entryServiceName(entry)} ${entry.label || ''}`
            .toLocaleLowerCase(localeTag())
            .includes(search)) &&
        (level === 'all' ||
          (level === 'error' && entry.level === 'error') ||
          (level === 'warning' && entry.level === 'warn'))
    );
  };
  const filtered = createMemo(() => filterEntries(state.report?.entries || []));
  const errors = createMemo(() =>
    [t(error()), ...(state.report?.errors || []).map((item) => `${item.source}: ${t(item.error)}`)]
      .filter(Boolean)
      .join('\n')
  );
  const empty = createMemo(() =>
    !panel.project()
      ? t("Выберите проект.")
      : !state.report && loading()
        ? t("Читаем последние записи…")
        : !state.report && error()
          ? t("Не удалось прочитать журнал. Причина указана выше.")
          : state.report?.missing
            ? t("Файл лога ещё не создан. Панель проверит его снова.")
            : state.report?.entries.length && !filtered().length
              ? t("Нет записей по выбранному фильтру.")
              : !sources().length
                ? t("Логи этого проекта пока не подключены. Источники можно указать в настройках.")
                : t("В загруженном хвосте пока нет записей.")
  );
  let output!: HTMLDivElement;
  let downloadLink!: HTMLAnchorElement;
  let controller: AbortController | null = null;
  let sequence = 0;
  const downloads = new Map<string, ReturnType<typeof setTimeout>>();
  const atBottom = () =>
    !output || output.scrollHeight - output.clientHeight - output.scrollTop <= 1;
  const jumpToLatest = () => {
    if (output) output.scrollTop = output.scrollHeight;
    setUnread(0);
  };
  function cancel() {
    controller?.abort();
    controller = null;
    sequence += 1;
    setLoading(false);
  }

  async function load(force = false) {
    if (!active() || (!force && (paused() || loading()))) return;
    controller?.abort();
    controller = new AbortController();
    const current = controller,
      request = ++sequence,
      projectId = panel.route().projectId,
      sourceId = panel.route().sourceId;
    const timeout = setTimeout(() => current.abort('timeout'), 10000);
    setLoading(true);
    try {
      const params = new URLSearchParams({ lines: '200' });
      params.set(sourceId ? 'source' : 'project', sourceId || projectId);
      const data = await panel.api(`/api/logs?${params}`, { signal: current.signal });
      if (
        request !== sequence ||
        projectId !== panel.route().projectId ||
        sourceId !== panel.route().sourceId ||
        !active()
      )
        return;
      if ((sourceId && !('lines' in data)) || (!sourceId && !('entries' in data)))
        throw new Error(t("Панель вернула некорректный ответ журнала."));
      const service = sourceService(sourceId);
      const next =
        'lines' in data
          ? normalizeLegacy(data, sourceId, { serviceId: service?.id, serviceName: service?.name })
          : data;
      const previous = filtered().map(entryKey),
        nextEntries = filterEntries(next.entries);
      let added = 0;
      if (state.report)
        for (const entry of nextEntries) {
          const index = previous.indexOf(entryKey(entry));
          if (index === -1) added += 1;
          else previous.splice(index, 1);
        }
      const bottom = atBottom(),
        scrollTop = output?.scrollTop || 0;
      const changed = JSON.stringify(nextEntries) !== JSON.stringify(filtered());
      batch(() => {
        setError('');
        setState('report', reconcile(next, { key: 'id' }));
        if (changed && added && !bottom) setUnread((count) => count + added);
      });
      queueMicrotask(() => {
        if (request !== sequence || !output || !changed) return;
        output.scrollTop = autoscroll() && !paused() && bottom ? output.scrollHeight : scrollTop;
        if (atBottom() || !filtered().length) setUnread(0);
      });
    } catch (cause) {
      if (
        request !== sequence ||
        projectId !== panel.route().projectId ||
        sourceId !== panel.route().sourceId ||
        (current.signal.aborted && current.signal.reason !== 'timeout')
      )
        return;
      setError(
        current.signal.reason === 'timeout'
          ? t("Журнал не ответил за 10 секунд. Повторим чтение автоматически.")
          : errorMessage(cause, t("Не удалось прочитать журнал."))
      );
    } finally {
      clearTimeout(timeout);
      if (request === sequence) {
        setLoading(false);
        controller = null;
      }
    }
  }

  createEffect(
    on(
      () => [active(), panel.route().projectId, panel.route().sourceId] as const,
      ([enabled, projectId, sourceId], previous) => {
        cancel();
        const changed = !previous || previous[1] !== projectId || previous[2] !== sourceId;
        if (changed)
          batch(() => {
            setState('report', null);
            setError('');
            setUnread(0);
          });
        if (!enabled) return;
        untrack(() => {
          if (changed || !paused()) void load(changed);
        });
        const timer = setInterval(() => {
          void load();
        }, 2000);
        onCleanup(() => {
          clearInterval(timer);
          cancel();
        });
      }
    )
  );
  onCleanup(() => {
    cancel();
    for (const [url, timer] of downloads) {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
  });

  function changeFilter(update: () => void) {
    const bottom = atBottom();
    update();
    setUnread(0);
    queueMicrotask(() => {
      if (bottom && autoscroll() && !paused()) jumpToLatest();
    });
  }
  function togglePause() {
    setPaused((value) => !value);
    if (paused()) cancel();
    else void load(true);
  }
  const exportText = () =>
    filtered()
      .map(
        (entry) =>
          `${entry.at ? formatMoment(entry.at) : t("Время записи неизвестно; файл {0}", {"0": formatMoment(entry.fileUpdatedAt)})} [${entryServiceName(entry)} / ${entry.label || entry.source}]\n${entry.text}`
      )
      .join('\n\n');
  async function copy() {
    try {
      await navigator.clipboard.writeText(exportText());
      panel.notify(t("Загруженные записи по текущему фильтру скопированы."));
    } catch {
      panel.notify(t("Браузер не разрешил копирование. Можно скачать журнал в .txt."), true);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([exportText()], { type: 'text/plain;charset=utf-8' }));
    downloadLink.href = url;
    downloadLink.download = `${panel.route().projectId || 'local-panel'}-logs.txt`;
    downloadLink.click();
    downloads.set(
      url,
      setTimeout(() => {
        URL.revokeObjectURL(url);
        downloads.delete(url);
      }, 1000)
    );
  }

  return (
    <section
      id="log-section"
      class="log-section"
      aria-labelledby="logs-heading"
      hidden={!panel.project()}
    >
      <div class="section-heading log-heading">
        <div class="log-heading-label">
          <h2 id="logs-heading">{t("Логи")}</h2>
          <span class="section-context">{t("Последние записи · период графиков не ограничивает журнал")}</span>
          <span id="log-service-name" class="section-context">
            {panel.route().sourceId
              ? sourceService(panel.route().sourceId)?.name || ''
              : t("Все компоненты")}
          </span>
        </div>
        <div class="log-live-state" id="log-live-state" classList={{ paused: paused() }}>
          <span class="live-dot" aria-hidden="true" />
          <span id="log-refresh-state">{paused() ? t("На паузе") : t("Обновление каждые 2 с")}</span>
        </div>
      </div>
      <div class="log-controls">
        <label class="source-field">
          <span class="field-label">{t("Источник")}</span>
          <select
            id="log-source"
            aria-label={t("Источник логов")}
            onChange={(event) => {
              const sourceId = event.currentTarget.value,
                service = sourceService(sourceId);
              panel.setRoute({ sourceId, ...(service ? { serviceId: service.id } : {}) });
            }}
          >
            <option value="" selected={!panel.route().sourceId}>
              {t("Общий журнал проекта")}</option>
            <For each={sources()}>
              {(source) => (
                <option value={source.id} selected={panel.route().sourceId === source.id}>
                  {tService(sourceService(source.id))} / {source.label}
                </option>
              )}
            </For>
          </select>
        </label>
        <label class="search-field log-search">
          <Icon name="search" />
          <input
            type="search"
            id="log-search"
            placeholder={t("Найти в строках")}
            aria-label={t("Поиск в логах")}
            autocomplete="off"
            value={query()}
            onInput={(event) => changeFilter(() => setQuery(event.currentTarget.value))}
          />
        </label>
        <label class="level-field">
          <span class="sr-only">{t("Уровень строк")}</span>
          <select
            id="log-level"
            aria-label={t("Уровень строк")}
            value={panel.route().logLevel}
            onChange={(event) =>
              changeFilter(() =>
                panel.setRoute({ logLevel: event.currentTarget.value as Route['logLevel'] })
              )
            }
          >
            <option value="all">{t("Все уровни")}</option>
            <option value="error">{t("Ошибки")}</option>
            <option value="warning">{t("Предупреждения")}</option>
          </select>
        </label>
      </div>
      <div class="log-toolbar">
        <div class="log-actions">
          <button
            id="log-pause"
            class="button button-quiet"
            type="button"
            aria-pressed={paused()}
            onClick={togglePause}
          >
            <span id="pause-icon" aria-hidden="true">
              {paused() ? '▷' : 'Ⅱ'}
            </span>
            <span id="pause-label">{paused() ? t("Продолжить") : t("Пауза")}</span>
          </button>
          <button
            id="log-reload"
            class="button button-quiet"
            type="button"
            disabled={loading()}
            onClick={() => load(true)}
          >
            <Icon name="refresh" />
            {t("Обновить")}</button>
        </div>
        <div class="log-output-actions">
          <button
            id="log-new-lines"
            class="button button-quiet"
            type="button"
            aria-controls="log-output"
            hidden={!unread()}
            onClick={jumpToLatest}
          >
            {t("К новым строкам (")}{unread()})
          </button>
          <button
            id="log-copy"
            class="button button-quiet"
            type="button"
            disabled={!filtered().length}
            onClick={copy}
          >
            {t("Копировать")}</button>
          <button
            id="log-export"
            class="button button-quiet"
            type="button"
            disabled={!filtered().length}
            onClick={download}
          >
            {t("Скачать .txt")}</button>
          <label class="check-label">
            <input
              id="log-autoscroll"
              type="checkbox"
              checked={autoscroll()}
              onChange={(event) => {
                setAutoscroll(event.currentTarget.checked);
                if (autoscroll()) jumpToLatest();
              }}
            />
            <span>{t("Автопрокрутка")}</span>
          </label>
        </div>
      </div>
      <div
        id="log-error"
        class="notice notice-log"
        role="status"
        aria-live="polite"
        hidden={!errors()}
      >
        {errors()}
      </div>
      <div
        ref={output}
        id="log-output"
        class="log-output"
        aria-label={t("Последние записи журнала")}
        onScroll={() => {
          if (atBottom()) setUnread(0);
        }}
      >
        <div id="log-empty" class="log-empty" hidden={Boolean(filtered().length)}>
          {empty()}
        </div>
        <div id="log-lines" hidden={!filtered().length}>
          <For each={filtered()}>
            {(entry) => (
              <article class={`log-entry log-entry-${entry.level}`}>
                <div class="log-entry-header">
                  <span class="log-entry-source">
                    {entryServiceName(entry)} / {entry.label || entry.source}
                  </span>
                  <span class="log-entry-time">
                    {entry.at ? formatMoment(entry.at) : t("Время записи неизвестно")}
                  </span>
                  <Show when={!entry.at && entry.fileUpdatedAt}>
                    <span class="log-entry-file-time">
                      {t("Файл: ")}{formatMoment(entry.fileUpdatedAt)}
                    </span>
                  </Show>
                </div>
                <pre class="log-entry-text">{entry.text}</pre>
              </article>
            )}
          </For>
        </div>
      </div>
      <div class="log-footer">
        <span id="log-count">
          {state.report
            ? t("{0} из {1} записей / поиск только в загруженном хвосте{2}", {"0": filtered().length, "1": state.report.entries.length, "2": state.report.truncated ? t(" / выборка ограничена по объёму") : ''})
            : t("Выборка: до 200 строк")}
        </span>
        <span id="log-updated">
          {state.report?.updatedAt
            ? `${state.report.legacy ? t("Файл обновлён в") : t("Выборка прочитана в")} ${formatMoment(state.report.updatedAt)}`
            : ''}
        </span>
      </div>
      <a ref={downloadLink} hidden />
    </section>
  );
}
