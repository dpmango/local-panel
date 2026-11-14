import { t } from "../i18n.ts";
import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from 'solid-js';
import { Portal } from 'solid-js/web';
import type { Accessor, JSX } from 'solid-js';
import { errorMessage } from '../types.ts';
import type {
  ApiOptions,
  PanelProps,
  SoftwareEndpoint,
  SoftwareFilter,
  VersionFact,
} from '../types.ts';
import type { CatalogItem, CatalogUsage, MatrixFact } from '../lib/software.ts';

type PackageActions = { onOpen: (item: CatalogItem) => void; onProject: (id: string) => void };
type PackageItemProps = { item: Accessor<CatalogItem> };
type PackageTableProps = PackageActions & { items: Accessor<CatalogItem[]>; label: string };
type PackageFamilyProps = PackageActions & {
  packages: Accessor<CatalogItem[]>;
  expanded: Accessor<boolean>;
  resetKey: string;
};
type PackageDetailsProps = PackageItemProps & {
  onClose: () => void;
  onProject: (id: string) => void;
};
type PaginationProps = {
  index: number;
  total: number;
  size: number;
  onChange: (index: number) => void;
};
const attentionFilters = ['active-risk', 'lock-risk', 'update', 'unknown'] as const;
const contexts: VersionFact['context'][] = ['local', 'ci', 'deploy'];
import { formatMoment } from '../lib/format.ts';
import {
  RUNTIMES,
  SEVERITY,
  buildCatalog,
  selectCatalog,
  securityStatus,
  updateInfo,
  projectVersions,
  nameOf,
  familyOf,
  scoreOf,
  maxScore,
} from '../lib/software.ts';

const PAGE = 30;
const filters: [SoftwareFilter, string][] = [
  ['all', 'Все состояния'],
  ['active-risk', 'Запущенные среды с CVE'],
  ['lock-risk', 'Зависимости с CVE из lock-файлов'],
  ['risk', 'Все совпадения CVE'],
  ['update', 'Есть обновление'],
  ['unknown', 'Неполные проверки'],
];
const Badge = (props: { tone?: 'neutral' | 'risk' | 'warning'; children?: JSX.Element }) => (
  <span class={`software-badge software-badge-${props.tone || 'neutral'}`}>{props.children}</span>
);

function SecurityState(props: PackageItemProps) {
  const status = createMemo(() => securityStatus(props.item()));
  return (
    <div class="software-state">
      <Badge
        tone={
          status().kind === 'risk'
            ? 'risk'
            : ['error', 'stale'].includes(status().kind)
              ? 'warning'
              : 'neutral'
        }
      >
        {status().label}
      </Badge>
      <Show when={status().kind === 'risk'}>
        <div class="software-risk-line">
          <span class="software-cvss">
            <Show when={status().cvss} fallback={t("CVSS: нет данных")}>
              {(cvss) => t("Макс. CVSS {0}/10", {"0": cvss().score.toFixed(1)})}
            </Show>
          </span>
          <span class={`software-severity software-severity-${status().severity}`}>
            {t(SEVERITY[status().severity]?.[0] || "Серьёзность не указана")}
          </span>
        </div>
        <Show when={status().aged || status().failed}>
          <span class="software-cell-note software-warning">
            {status().failed ? t("Проверка неполная") : t("Данные устарели")}
          </span>
        </Show>
      </Show>
    </div>
  );
}

function ProjectLink(props: { project: CatalogUsage; onProject: (id: string) => void }) {
  return (
    <button
      type="button"
      class="software-project-link"
      onClick={() => props.onProject(props.project.id)}
    >
      {props.project.name}
    </button>
  );
}

function PackageRow(props: PackageItemProps & PackageActions) {
  const item = () => props.item();
  const update = createMemo(() => updateInfo(item()));
  return (
    <tr
      classList={{ 'software-row-used': item().used }}
      onClick={(event) => {
        if (event.target instanceof Element && !event.target.closest('button,a'))
          props.onOpen(item());
      }}
    >
      <td data-label={t("Пакет")} class="software-identity">
        <button
          type="button"
          class="software-name"
          data-focus-key={`package:${item().key}`}
          aria-label={t("Подробности {0} {1}", {"0": nameOf(item()), "1": item().version})}
          aria-haspopup="dialog"
          onClick={() => props.onOpen(item())}
        >
          {nameOf(item())}
        </button>
        <span class="software-cell-note">
          {item().project
            ? t("{0} · lock-файл", {"0": item().ecosystem})
            : item().ecosystem === 'runtime'
              ? t("Среда выполнения")
              : item().ecosystem}
        </span>
      </td>
      <td data-label={t("Используется в")} class="software-usage">
        <For
          each={item().usage}
          fallback={<span class="software-cell-note">{t("Запуск не подтверждён")}</span>}
        >
          {(project) => <ProjectLink project={project} onProject={props.onProject} />}
        </For>
        <Show when={item().project}>
          <span class="software-cell-note">{t("Указан в lock-файле")}</span>
        </Show>
      </td>
      <td data-label={t("Установлено / lock")} class="software-installed">
        <code>{item().version}</code>
        <Show when={item().used}>
          <span class="software-cell-note software-live">{t("Используется сейчас")}</span>
        </Show>
      </td>
      <td data-label={t("Обновление")} class="software-update">
        <span class={update().available ? 'software-update-version' : 'software-cell-note'}>
          {item().check ? update().primary : t("Не проверено")}
        </span>
        <Show when={update().other}>
          <span class="software-cell-note">{t("Другая ветка: ")}{update().other}</span>
        </Show>
        <Show when={update().failed || update().aged}>
          <span class="software-cell-note software-warning">
            {update().failed ? t("Ошибка проверки обновлений") : t("Проверка устарела")}
          </span>
        </Show>
      </td>
      <td data-label="CVE" class="software-security">
        <SecurityState item={item} />
      </td>
    </tr>
  );
}

function PackageTable(props: PackageTableProps) {
  const byKey = createMemo(() => new Map(props.items().map((item) => [item.key, item])));
  return (
    <div class="software-table-scroll" tabindex="0" role="region" aria-label={props.label}>
      <table class="software-table">
        <thead>
          <tr>
            <For each={['Пакет', 'Используется в', 'Установлено / lock', 'Обновление', 'CVE']}>
              {(label) => <th scope="col">{t(label)}</th>}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={[...byKey().keys()]}>
            {(key) => (
              <PackageRow
                item={() => byKey().get(key)!}
                onOpen={props.onOpen}
                onProject={props.onProject}
              />
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

function Pagination(props: PaginationProps) {
  let root!: HTMLDivElement;
  function move(index: number, direction: 'previous' | 'next') {
    props.onChange(index);
    queueMicrotask(() =>
      (
        root.querySelector<HTMLButtonElement>(`[data-direction="${direction}"]:not(:disabled)`) ||
        root.querySelector<HTMLButtonElement>('button:not(:disabled)')
      )?.focus({ preventScroll: true })
    );
  }
  return (
    <div
      ref={root}
      class="software-pagination"
      role="group"
      aria-label={props.size === PAGE ? t("Страницы основного списка") : t("Страницы других установок")}
    >
      <button
        type="button"
        class="button button-quiet"
        data-direction="previous"
        disabled={!props.index}
        onClick={() => move(props.index - 1, 'previous')}
      >
        {t("Назад")}</button>
      <span class="software-cell-note" role="status">
        {props.index * props.size + 1}–{Math.min((props.index + 1) * props.size, props.total)} {t(" из")}{' '}
        {props.total}
      </span>
      <button
        type="button"
        class="button button-quiet"
        data-direction="next"
        disabled={(props.index + 1) * props.size >= props.total}
        onClick={() => move(props.index + 1, 'next')}
      >
        {t("Далее")}</button>
    </div>
  );
}

function PackageDetails(props: PackageDetailsProps) {
  let dialog!: HTMLDialogElement, closeButton!: HTMLButtonElement;
  const previous = document.activeElement;
  const item = () => props.item();
  const facts = createMemo(() => {
    const p = item(),
      source =
        p.check?.securitySource ||
        (p.check?.securityAt
          ? ['npm', 'PyPI', 'Go'].includes(p.ecosystem) || p.runtime === 'go'
            ? 'OSV'
            : p.runtime === 'node'
              ? 'Node Security WG'
              : 'NVD'
          : null);
    return [
      [
        'Тип',
        p.project
          ? t("Версия из lock-файла; установка не подтверждена")
          : p.used
            ? t("Используется работающим проектом")
            : t("Другой установленный экземпляр"),
      ],
      ['Источник установки', `${p.ecosystem} · ${p.source}`],
      ['Путь', p.location],
      ['Требование проекта', p.requirement],
      ['Версия текущей ветки', updateInfo(p).branch],
      ['Последняя версия', p.check?.latest],
      ['Источник CVE', source],
      ['Проверка обновлений', formatMoment(p.check?.updateAt)],
      ['Проверка CVE', formatMoment(p.check?.securityAt)],
    ].filter(([, value]) => value);
  });
  onMount(() => {
    dialog.showModal();
    closeButton.focus({ preventScroll: true });
  });
  onCleanup(() => {
    dialog?.close();
    queueMicrotask(() => {
      const target =
        previous instanceof HTMLElement && previous.isConnected && !previous.closest('[hidden]')
          ? previous
          : document.querySelector<HTMLButtonElement>('.view-button.is-active');
      target?.focus({ preventScroll: true });
    });
  });
  const link = (value: string): string | undefined => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' &&
        ['osv.dev', 'nvd.nist.gov', 'nodejs.org', 'github.com'].includes(url.hostname)
        ? url.href
        : undefined;
    } catch {
      return undefined;
    }
  };
  return (
    <Portal>
      <dialog
        ref={dialog}
        class="software-drawer"
        aria-label={t("Подробности {0} {1}", {"0": nameOf(item()), "1": item().version})}
        onClose={() => props.onClose()}
        onClick={(event) => {
          const box = dialog.getBoundingClientRect();
          if (
            event.target === dialog &&
            (event.clientX < box.left ||
              event.clientX > box.right ||
              event.clientY < box.top ||
              event.clientY > box.bottom)
          )
            props.onClose();
        }}
      >
        <div class="software-drawer-heading">
          <div>
            <h2>{nameOf(item())}</h2>
            <p>{item().version}</p>
          </div>
          <button
            ref={closeButton}
            type="button"
            class="button button-quiet"
            aria-label={t("Закрыть подробности пакета")}
            onClick={() => props.onClose()}
          >
            {t("Закрыть")}</button>
        </div>
        <div class="software-drawer-body">
          <SecurityState item={item} />
          <dl class="software-detail-facts">
            <For each={facts()}>
              {([label, value]) => (
                <div>
                  <dt>{t(label)}</dt>
                  <dd>{value}</dd>
                </div>
              )}
            </For>
          </dl>
          <Show when={item().usage.length}>
            <div class="software-detail-projects">
              <For each={item().usage}>
                {(project) => (
                  <ProjectLink
                    project={project}
                    onProject={(id) => {
                      props.onClose();
                      props.onProject(id);
                    }}
                  />
                )}
              </For>
            </div>
          </Show>
          <Show
            when={item().public === false || item().check?.security === 'skipped'}
            fallback={
              <>
                <Show when={t(item().check?.updateError)}>
                  <p class="software-detail-warning">{t("Обновления: ")}{t(item().check?.updateError)}</p>
                </Show>
                <Show when={t(item().check?.securityError)}>
                  <p class="software-detail-warning">CVE: {t(item().check?.securityError)}</p>
                </Show>
              </>
            }
          >
            <p class="software-cell-note">
              {t("Публичный источник не подтверждён; имя и версия не отправлялись во внешние сервисы.")}</p>
          </Show>
          <h3>{t("Совпадения с базой уязвимостей")}</h3>
          <For
            each={item().check?.advisories || []}
            fallback={
              <p class="software-cell-note">
                {securityStatus(item()).kind === 'clear'
                  ? t("Источник не вернул совпадений для этой версии.")
                  : t("Полного результата CVE для этой версии пока нет.")}
              </p>
            }
          >
            {(advisory) => {
              const score = () => scoreOf(advisory),
                severity = () => score()?.severity || String(advisory.severity).toLowerCase();
              return (
                <article class="software-advisory">
                  <div class="software-advisory-heading">
                    <a
                      href={link(advisory.url)}
                      target={link(advisory.url) ? '_blank' : undefined}
                      rel="noopener noreferrer"
                    >
                      {[...new Set([advisory.id, ...(advisory.aliases || [])])].join(' · ')}
                    </a>
                    <Badge tone={['critical', 'high'].includes(severity()) ? 'risk' : 'neutral'}>
                      {t(SEVERITY[severity()]?.[0] || "Серьёзность не указана")}
                    </Badge>
                    <Badge>
                      <Show when={score()} fallback={t("CVSS: нет данных")}>
                        {(cvss) =>
                          `CVSS${cvss().version ? ' ' + cvss().version : ''}: ${cvss().score.toFixed(1)}/10`
                        }
                      </Show>
                    </Badge>
                  </div>
                  <p>{advisory.summary}</p>
                  <p class="software-cell-note">
                    {advisory.fixed.length
                      ? t("Исправления по источнику: {0}", {"0": advisory.fixed.join(', ')})
                      : t("Источник не указал версию исправления.")}
                  </p>
                  <Show when={advisory.cvss}>
                    {(cvss) => (
                      <>
                        <p class="software-cell-note">
                          {score() ? t("Источник балла") : t("Источник вектора")}: {cvss().source}
                          {cvss().cveId ? ` · ${cvss().cveId}` : ''}
                          {cvss().calculated ? t(" · базовый балл по вектору") : ''}
                        </p>
                        <Show when={cvss().vector}>
                          <p class="software-source-path">{cvss().vector}</p>
                        </Show>
                      </>
                    )}
                  </Show>
                  <Show when={t(advisory.cvssError)}>
                    <p class="software-detail-warning">{t(advisory.cvssError)}</p>
                  </Show>
                </article>
              );
            }}
          </For>
          <p class="software-footer-note">
            {t("Совпадение по версии требует проверки условий эксплуатации. Отсутствие совпадений не доказывает безопасность.")}</p>
        </div>
      </dialog>
    </Portal>
  );
}

export function Software(props: PanelProps) {
  const panel = props.panel;
  let scopeSelect: HTMLSelectElement | undefined;
  const [error, setError] = createSignal(''),
    [pending, setPending] = createSignal(false),
    [page, setPage] = createSignal(0),
    [otherPage, setOtherPage] = createSignal(0),
    [otherOpen, setOtherOpen] = createSignal(false),
    [selected, setSelected] = createSignal<CatalogItem | null>(null);
  const catalog = createMemo(() => buildCatalog(panel.software(), panel.snapshot(), panel.now()));
  const selection = createMemo(() =>
    selectCatalog(catalog(), panel.route().scope, panel.route().query, panel.route().filter)
  );
  const groups = createMemo(() => {
    const values = new Map<string, CatalogItem[]>();
    for (const p of selection().other) {
      const key = familyOf(p);
      if (!values.has(key)) values.set(key, []);
      values.get(key)!.push(p);
    }
    return values;
  });
  const currentPage = createMemo(() =>
    Math.min(page(), Math.max(0, Math.ceil(selection().primary.length / PAGE) - 1))
  );
  const currentOtherPage = createMemo(() =>
    Math.min(otherPage(), Math.max(0, Math.ceil(groups().size / 20) - 1))
  );
  const project = createMemo(() =>
    panel.software()?.projects.find((project) => project.projectId === panel.route().scope)
  );
  const selectionKey = createMemo(() =>
    JSON.stringify([panel.route().scope, panel.route().filter, panel.route().query])
  );
  createEffect(
    on(selectionKey, () => {
      setPage(0);
      setOtherPage(0);
      setOtherOpen(Boolean(panel.route().query) || panel.route().filter !== 'all');
    })
  );
  createEffect(() => {
    if (panel.route().view !== 'software') setSelected(null);
  });
  createEffect(() => {
    const scope = panel.route().scope;
    panel.software()?.projects.map((project) => project.projectId);
    // Восстанавливаем выбор после добавления асинхронных option.
    if (scopeSelect) scopeSelect.value = scope;
  });
  function projectSelect(id: string) {
    panel.selectProject(id);
    window.scrollTo(0, 0);
  }
  async function mutate(
    path: SoftwareEndpoint,
    method: NonNullable<ApiOptions['method']>,
    body: unknown
  ) {
    if (pending()) return;
    setPending(true);
    setError('');
    try {
      panel.acceptSoftware(await panel.api(path, { method, body }));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div class="software-heading">
        <div>
          <h1>{t("Версии и CVE")}</h1>
          <p class="software-description">
            {t("Среды работающих проектов, доступные обновления и совпадения с базами уязвимостей.")}</p>
        </div>
        <button
          type="button"
          class="button button-primary"
          disabled={!panel.software() || panel.software()?.checking || pending()}
          onClick={() => mutate('/api/software/refresh', 'POST', {})}
        >
          {panel.software()?.checking
            ? t("Проверяем…")
            : panel.software()?.networkEnabled
              ? t("Проверить сейчас")
              : t("Обновить каталог")}
        </button>
      </div>
      <Show when={t(error() || panel.softwareError() || panel.software()?.error)}>
        <p class="notice notice-error" role="status">
          {t(error() || panel.softwareError() || panel.software()?.error)}
        </p>
      </Show>
      <Show
        when={panel.software()}
        fallback={
          <p class="software-empty">{t("Собираем версии. Данные появятся после первого сканирования.")}</p>
        }
      >
        <div class="software-attention" aria-label={t("Фильтры по сводке")}>
          <For each={attentionFilters}>
            {(key) => (
              <button
                type="button"
                class={`software-counter software-counter-${['active-risk', 'lock-risk'].includes(key) ? 'risk' : key === 'update' ? 'warning' : 'neutral'}`}
                aria-pressed={panel.route().filter === key}
                onClick={() =>
                  panel.setRoute({ filter: panel.route().filter === key ? 'all' : key })
                }
              >
                <strong>
                  {
                    selection().counts[
                      key === 'active-risk' ? 'risk' : key === 'lock-risk' ? 'lockRisk' : key
                    ]
                  }
                </strong>
                <span>
                  {
                    {
                      get 'active-risk'() { return t("Запущенные среды с CVE"); },
                      get 'lock-risk'() { return t("Зависимости с CVE из lock-файлов"); },
                      get update() { return t("Доступны обновления"); },
                      get unknown() { return t("Неполные проверки"); },
                    }[key]
                  }
                </span>
              </button>
            )}
          </For>
        </div>
        <div class="software-meta">
          <span>
            {panel.route().scope === 'local'
              ? t("Софт на Mac")
              : panel.route().scope === 'all'
                ? t("Весь каталог")
                : project()?.name || t("Проект")}
            {panel.route().query ? t(" · поиск «{0}»", {"0": panel.route().query}) : ''} {t(" · версий:")}{' '}
            {selection().counts.total}
          </span>
          <span>
            {t("Проверено по CVE: ")}{selection().counts.checked} {t(" из ")}{selection().counts.total}
          </span>
          <span>
            {panel.software()?.checking
              ? t("Проверка выполняется…")
              : t("Проверка: {0}", {"0": formatMoment(panel.software()?.checkedAt)})}
          </span>
        </div>
        <details class="software-settings">
          <summary>
            {t("Параметры проверки ·")}{' '}
            {panel.software()?.networkEnabled ? t("раз в сутки") : t("сеть выключена")}
          </summary>
          <div class="software-settings-body">
            <label class="check-label">
              <input
                type="checkbox"
                checked={panel.software()?.networkEnabled}
                disabled={pending()}
                onChange={(event) =>
                  mutate('/api/software/network', 'PUT', { enabled: event.currentTarget.checked })
                }
              />
              <span>{t("Проверять обновления и CVE раз в сутки")}</span>
            </label>
            <p>
              {t("Публичным реестрам, OSV и NVD передаются только публичные имена и версии пакетов. Обновления автоматически не устанавливаются.")}</p>
            <p>
              {t("Локальный каталог: ")}{formatMoment(panel.software()?.scannedAt)}{t(". Проверки старше 48 часов помечаются как устаревшие. Совпадение CVE требует оценки условий эксплуатации; отсутствие совпадений не доказывает безопасность.")}</p>
          </div>
        </details>
        <div class="software-controls">
          <input
            type="search"
            placeholder={t("Пакет, версия, проект или CVE")}
            aria-label={t("Найти пакет")}
            value={panel.route().query}
            onInput={(event) =>
              panel.setRoute({ query: event.currentTarget.value }, { replace: true })
            }
          />
          <select
            ref={scopeSelect}
            aria-label={t("Источник пакетов")}
            value={panel.route().scope}
            onChange={(event) => panel.setRoute({ scope: event.currentTarget.value })}
          >
            <option value="local">{t("Софт на Mac")}</option>
            <option value="all">{t("Весь каталог")}</option>
            <For each={panel.software()?.projects}>
              {(p) => <option value={p.projectId}>{p.name}</option>}
            </For>
          </select>
          <select
            aria-label={t("Состояние пакетов")}
            value={panel.route().filter}
            onChange={(event) =>
              panel.setRoute({ filter: event.currentTarget.value as SoftwareFilter })
            }
          >
            <For each={filters}>{([value, label]) => <option value={value}>{t(label)}</option>}</For>
          </select>
        </div>
        <div class="software-catalog-heading">
          <h2>
            {panel.route().scope === 'local'
              ? t("Используются сейчас")
              : t("Используемые среды и зависимости")}
          </h2>
          <span class="software-cell-note">{t("Версий: ")}{selection().primary.length}</span>
          <Show when={panel.route().query || panel.route().filter !== 'all'}>
            <button
              type="button"
              class="button button-link"
              onClick={() => panel.setRoute({ query: '', filter: 'all' })}
            >
              {t("Сбросить фильтры")}</button>
          </Show>
        </div>
        <Show
          when={selection().primary.length}
          fallback={
            <p class="software-empty">
              {selection().other.length
                ? t("Среди используемых версий совпадений с фильтром нет. Другие установки показаны ниже.")
                : t("По выбранному фильтру версий нет. Измените поиск или состояние пакетов.")}
            </p>
          }
        >
          <PackageTable
            items={() =>
              selection().primary.slice(currentPage() * PAGE, (currentPage() + 1) * PAGE)
            }
            label={t("Используемые версии и зависимости")}
            onOpen={setSelected}
            onProject={projectSelect}
          />
          <Show when={selection().primary.length > PAGE}>
            <Pagination
              index={currentPage()}
              total={selection().primary.length}
              size={PAGE}
              onChange={setPage}
            />
          </Show>
        </Show>
        <Show when={selection().other.length}>
          <details
            class="software-other"
            open={otherOpen()}
            onToggle={(event) => setOtherOpen(event.currentTarget.open)}
          >
            <summary>
              <span>{t("Другие установленные версии")}</span>
              <Badge>{selection().other.length}</Badge>
              <span class="software-cell-note">{t("Запуск не подтверждён")}</span>
            </summary>
            <For
              each={[...groups().keys()].slice(
                currentOtherPage() * 20,
                (currentOtherPage() + 1) * 20
              )}
            >
              {(key) => (
                <PackageFamily
                  packages={() => groups().get(key) || []}
                  expanded={() => Boolean(panel.route().query) || panel.route().filter !== 'all'}
                  resetKey={selectionKey()}
                  onOpen={setSelected}
                  onProject={projectSelect}
                />
              )}
            </For>
            <Show when={groups().size > 20}>
              <Pagination
                index={currentOtherPage()}
                total={groups().size}
                size={20}
                onChange={setOtherPage}
              />
            </Show>
          </details>
        </Show>
        <Show when={project()?.notes.length}>
          <details class="software-notes">
            <summary>{t("Покрытие и ограничения")}</summary>
            <For each={project()?.notes}>{(note) => <p>{t(note)}</p>}</For>
          </details>
        </Show>
        <p class="software-footer-note">
          {t("Версии из lock-файлов не подтверждают установку зависимостей. Нажмите на пакет, чтобы увидеть источники, даты и описание CVE.")}</p>
      </Show>
      <Show when={selected()}>
        {(item) => (
          <PackageDetails item={item} onClose={() => setSelected(null)} onProject={projectSelect} />
        )}
      </Show>
    </>
  );
}

function PackageFamily(props: PackageFamilyProps) {
  const [open, setOpen] = createSignal(false);
  createEffect(
    on(
      () => props.resetKey,
      () => setOpen(props.expanded())
    )
  );
  const risk = createMemo(
    () => props.packages().filter((p) => securityStatus(p).kind === 'risk').length
  );
  return (
    <details
      class="software-family"
      open={open()}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <strong>{props.packages()[0] ? nameOf(props.packages()[0]) : ''}</strong>
        <span class="software-cell-note">{t("Версий: ")}{props.packages().length}</span>
        <Show when={risk()}>
          <Badge tone="risk">{t("CVE у ")}{risk()}</Badge>
        </Show>
      </summary>
      <PackageTable
        items={props.packages}
        label={t("Другие версии {0}", {"0": props.packages()[0] ? nameOf(props.packages()[0]) : ''})}
        onOpen={props.onOpen}
        onProject={props.onProject}
      />
    </details>
  );
}

function RequirementCell(props: {
  facts: Accessor<MatrixFact[]>;
  context: VersionFact['context'];
}) {
  const groups = createMemo(() => {
    const values = new Map<string, MatrixFact[]>();
    for (const fact of props.facts().filter((f) => f.context === props.context)) {
      const version = fact.kind === 'minimum'
        ? `≥ ${fact.version}`
        : fact.kind === 'toolchain'
          ? t("Рекомендуется {0}", {"0": fact.version})
          : fact.version;
      if (!values.has(version)) values.set(version, []);
      values.get(version)!.push(fact);
    }
    return values;
  });
  return (
    <td data-label={{ get local() { return t("Проект"); }, ci: 'CI', get deploy() { return t("Деплой"); } }[props.context]}>
      <For
        each={[...groups().keys()]}
        fallback={<span class="software-cell-note">{t("Не указано")}</span>}
      >
        {(version) => (
          <details class="software-fact">
            <summary
              classList={{
                'software-conflict': groups()
                  .get(version)!
                  .some((f) => f.results.includes(false)),
              }}
            >
              {version}
            </summary>
            <For each={groups().get(version)}>
              {(fact) => <p class="software-source-path">{fact.source}</p>}
            </For>
            <Show
              when={groups()
                .get(version)!
                .some((f) => f.results.includes(null))}
            >
              <p class="software-cell-note">
                {t("Условие не распознано полностью; автоматическое сравнение недоступно.")}</p>
            </Show>
          </details>
        )}
      </For>
    </td>
  );
}

export function ProjectSoftware(props: PanelProps & { projectId: Accessor<string> }) {
  const panel = props.panel;
  const [selected, setSelected] = createSignal<CatalogItem | null>(null);
  const project = createMemo(() =>
    panel.software()?.projects.find((p) => p.projectId === props.projectId())
  );
  const rows = createMemo(() => {
    const current = project();
    return current
      ? projectVersions(current, buildCatalog(panel.software(), panel.snapshot(), panel.now()))
      : [];
  });
  const byRuntime = createMemo(() => new Map(rows().map((row) => [row.runtime, row])));
  const conflicts = createMemo(() => rows().filter((row) => row.conflict).length);
  const packages = () => project()?.packages || [];
  const selectionKey = createMemo(() => `${panel.route().view}:${props.projectId()}`);
  createEffect(on(selectionKey, () => setSelected(null)));
  return (
    <>
      <div class="software-catalog-heading">
        <h2>{t("Среда и версии")}</h2>
        <Show when={conflicts()}>
          <Badge tone="warning">{t("Расхождения: ")}{conflicts()}</Badge>
        </Show>
      </div>
      <Show
        when={project()}
        fallback={
          <p class="software-cell-note">{t(panel.softwareError() || "Версии ещё не собраны.")}</p>
        }
      >
        <Show
          when={rows().length}
          fallback={
            <p class="software-cell-note">{t("Версии запуска и требования среды пока не распознаны.")}</p>
          }
        >
          <div class="software-environment-scroll">
            <table class="software-environment">
              <thead>
                <tr>
                  <For each={['Среда', 'Сейчас запущено', 'Проект', 'CI', 'Деплой']}>
                    {(name) => <th scope="col">{t(name)}</th>}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={[...byRuntime().keys()]}>
                  {(runtime) => {
                    const row = () => byRuntime().get(runtime)!,
                      risks = () =>
                        row()
                          .live.map(securityStatus)
                          .filter((status) => status.kind === 'risk'),
                      score = () => maxScore(risks().map((status) => status.cvss));
                    return (
                      <tr>
                        <td data-label={t("Среда")} class="software-env-runtime">
                          <strong>{RUNTIMES[runtime] || runtime}</strong>
                          <Show
                            when={row().conflict}
                            fallback={
                              <Show when={row().unknown && row().live.length}>
                                <span class="software-cell-note">
                                  {t("Часть условий не сравнивалась")}</span>
                              </Show>
                            }
                          >
                            <Badge tone="warning">{t("Расхождение")}</Badge>
                          </Show>
                          <Show when={risks().length}>
                            <Badge tone="risk">{t("Совпадения CVE")}</Badge>
                            <span class="software-cvss">
                              <Show when={score()} fallback={t("CVSS: нет данных")}>
                                {(cvss) => `CVSS ${cvss().score.toFixed(1)}/10`}
                              </Show>
                            </span>
                          </Show>
                        </td>
                        <td data-label={t("Сейчас запущено")}>
                          <For
                            each={row().live}
                            fallback={<span class="software-cell-note">{t("Не подтверждено")}</span>}
                          >
                            {(p) => (
                              <>
                                <button
                                  type="button"
                                  class="software-version-button"
                                  aria-label={t("Подробности {0} {1}", {"0": nameOf(p), "1": p.version})}
                                  aria-haspopup="dialog"
                                  onClick={() => setSelected(p)}
                                >
                                  {p.version}
                                </button>
                                <span class="software-cell-note">
                                  {[
                                    ...new Set(
                                      p.usage
                                        .filter((u) => u.id === props.projectId())
                                        .flatMap((u) => [...(u.services || [])])
                                    ),
                                  ].join(', ')}
                                </span>
                              </>
                            )}
                          </For>
                        </td>
                        <For each={contexts}>
                          {(context) => (
                            <RequirementCell facts={() => row().facts} context={context} />
                          )}
                        </For>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <div class="software-project-footer">
          <button
            type="button"
            class="button button-link"
            onClick={() =>
              panel.navigate('software', { scope: props.projectId(), query: '', filter: 'all' })
            }
          >
            {t("Зависимости: ")}{packages().length}
          </button>
          <Show when={packages().some((p) => p.check?.update === 'available')}>
            <Badge tone="warning">
              {t("Обновления: ")}{packages().filter((p) => p.check?.update === 'available').length}
            </Badge>
          </Show>
          <Show when={packages().some((p) => securityStatus(p).kind === 'risk')}>
            <Badge tone="risk">
              CVE: {packages().filter((p) => securityStatus(p).kind === 'risk').length}
            </Badge>
          </Show>
          <Show when={packages().length}>
            <span class="software-cell-note">
              {t("Проверено: ")}{packages().filter((p) => p.check?.securityAt).length}/{packages().length}
            </span>
          </Show>
        </div>
        <details class="software-project-explanation">
          <summary>{t("Как сравниваются версии")}</summary>
          <p>
            {t("Запуск определяется по исполняемому файлу и свежему снимку процессов. CI и деплой показывают конфигурацию на диске; удалённый сервер не опрашивается. Подсветка означает расхождение с распознанным условием, а не доказанную ошибку приложения. Переменные и неизвестные выражения автоматически не сравниваются.")}</p>
          <For each={project()?.notes}>{(note) => <p>{t(note)}</p>}</For>
          <p>
            {t("Каталог: ")}{formatMoment(panel.software()?.scannedAt)}{t(". Проверка CVE:")}{' '}
            {formatMoment(panel.software()?.checkedAt)}{t(". Версии lock-файла не подтверждают установку.")}</p>
        </details>
      </Show>
      <Show when={selected()}>
        {(item) => (
          <PackageDetails
            item={item}
            onClose={() => setSelected(null)}
            onProject={(id) => panel.selectProject(id)}
          />
        )}
      </Show>
    </>
  );
}
