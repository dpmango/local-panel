import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import type { Accessor, JSX } from 'solid-js'
import { Portal } from 'solid-js/web'

import { localeTag, t } from '../i18n.ts'
import { formatMoment } from '../lib/format.ts'
import type { CatalogItem, CatalogUsage, MatrixFact } from '../lib/software.ts'
import {
  familyOf,
  maxScore,
  nameOf,
  projectVersions,
  RUNTIMES,
  scoreOf,
  securityStatus,
  selectCatalog,
  SEVERITY,
  updateInfo,
} from '../lib/software.ts'
import { errorMessage } from '../types.ts'
import type {
  ApiOptions,
  PanelProps,
  SoftwareEndpoint,
  SoftwareFilter,
  VersionFact,
} from '../types.ts'
import { SelectControl } from './SelectControl.tsx'
import { Icon, InfoTip, PageHeading } from './ui.tsx'

type PackageActions = { onOpen: (item: CatalogItem) => void; onProject: (id: string) => void }
type PackageItemProps = { item: Accessor<CatalogItem> }
type PackageTableProps = PackageActions & {
  items: Accessor<CatalogItem[]>
  label: string
  resetKey?: string
}
type PackageFamilyProps = PackageActions & {
  packages: Accessor<CatalogItem[]>
  expanded: Accessor<boolean>
  resetKey: string
}
type PackageDetailsProps = PackageItemProps & {
  onClose: () => void
  onProject: (id: string) => void
}
type PaginationProps = {
  index: number
  total: number
  size: number
  onChange: (index: number) => void
}
const attentionFilters = ['active-risk', 'lock-risk', 'update', 'unknown'] as const
const contexts: VersionFact['context'][] = ['local', 'ci', 'deploy']

const PACKAGE_BATCH = 100
const PACKAGE_OVERSCAN = 5
const filters: [SoftwareFilter, string][] = [
  ['all', 'Все состояния'],
  ['active-risk', 'Запущенные среды с CVE'],
  ['lock-risk', 'Зависимости с CVE из lock-файлов'],
  ['risk', 'Все совпадения CVE'],
  ['update', 'Есть обновление'],
  ['unknown', 'Неполные проверки'],
]
const Badge = (props: { tone?: 'neutral' | 'risk' | 'warning'; children?: JSX.Element }) => (
  <span class={`software-badge software-badge-${props.tone || 'neutral'}`}>{props.children}</span>
)

function SecurityState(props: PackageItemProps) {
  const status = createMemo(() => securityStatus(props.item()))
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
            <Show when={status().cvss} fallback={t('CVSS: нет данных')}>
              {t('Макс. CVSS {0}/10', {
                '0': status().cvss?.score.toLocaleString(localeTag(), {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
              })}
            </Show>
          </span>
          <span class={`software-severity software-severity-${status().severity}`}>
            {t(SEVERITY[status().severity]?.[0] || 'Серьёзность не указана')}
          </span>
        </div>
        <Show when={status().aged || status().failed}>
          <span class="software-cell-note software-warning">
            {status().failed ? t('Проверка неполная') : t('Данные устарели')}
          </span>
        </Show>
      </Show>
    </div>
  )
}

function ProjectLink(props: { project: CatalogUsage; onProject: (id: string) => void }) {
  return (
    <Show when={props.project.canOpen} fallback={<span>{props.project.name}</span>}>
      <button
        type="button"
        class="software-project-link"
        onClick={() => props.onProject(props.project.id)}
      >
        {props.project.name}
      </button>
    </Show>
  )
}

function PackageRow(
  props: PackageItemProps &
    PackageActions & {
      rowIndex?: number
      observe?: (row: HTMLTableRowElement) => void
    },
) {
  const item = () => props.item()
  const update = createMemo(() => updateInfo(item()))
  return (
    <tr
      ref={(row) => props.observe?.(row)}
      data-package-key={item().key}
      aria-rowindex={props.rowIndex}
      classList={{ 'software-row-used': item().used }}
      onClick={(event) => {
        if (event.target instanceof Element && !event.target.closest('button,a'))
          props.onOpen(item())
      }}
    >
      <td data-label={t('Пакет')} class="software-identity">
        <button
          type="button"
          class="software-name"
          data-focus-key={`package:${item().key}`}
          aria-label={t('Подробности {0} {1}', { '0': nameOf(item()), '1': item().version })}
          aria-haspopup="dialog"
          onClick={() => props.onOpen(item())}
        >
          {nameOf(item())}
        </button>
        <span class="software-cell-note">
          {item().project
            ? t('{0} · lock-файл', { '0': item().ecosystem })
            : item().ecosystem === 'runtime'
              ? t('Среда выполнения')
              : item().ecosystem}
        </span>
      </td>
      <td data-label={t('Используется в')} class="software-usage">
        <For
          each={item().usage}
          fallback={<span class="software-cell-note">{t('Запуск не подтверждён')}</span>}
        >
          {(project) => <ProjectLink project={project} onProject={props.onProject} />}
        </For>
        <Show when={item().project}>
          <span class="software-cell-note">{t('Указан в lock-файле')}</span>
        </Show>
      </td>
      <td data-label={t('Установлено / lock')} class="software-installed">
        <code>{item().version}</code>
        <Show when={item().used}>
          <span class="software-cell-note software-live">{t('Используется сейчас')}</span>
        </Show>
      </td>
      <td data-label={t('Обновление')} class="software-update">
        <span class={update().available ? 'software-update-version' : 'software-cell-note'}>
          {item().check ? update().primary : t('Не проверено')}
        </span>
        <Show when={update().other}>
          <span class="software-cell-note">
            {t('Другая ветка: ')}
            {update().other}
          </span>
        </Show>
        <Show when={update().failed || update().aged}>
          <span class="software-cell-note software-warning">
            {update().failed ? t('Ошибка проверки обновлений') : t('Проверка устарела')}
          </span>
        </Show>
      </td>
      <td data-label="CVE" class="software-security">
        <SecurityState item={item} />
      </td>
    </tr>
  )
}

function packageIndexAt(offsets: number[], top: number) {
  let first = 0
  let last = offsets.length - 2
  while (first < last) {
    const middle = Math.ceil((first + last) / 2)
    if (offsets[middle] <= top) first = middle
    else last = middle - 1
  }
  return first
}

function PackageTableSpacer(props: { height: number }) {
  return (
    <tr class="software-table-spacer" aria-hidden="true">
      <td colspan="5" style={{ height: `${props.height}px` }} />
    </tr>
  )
}

function PackageTable(props: PackageTableProps) {
  let root!: HTMLDivElement, head!: HTMLTableSectionElement
  const virtual = 'resetKey' in props
  const [limit, setLimit] = createSignal(PACKAGE_BATCH)
  const [viewport, setViewport] = createSignal({ top: 0, height: 0 })
  const [width, setWidth] = createSignal(0)
  const [heights, setHeights] = createSignal(new Map<string, number>())
  const [focused, setFocused] = createSignal<string>()
  let observer: ResizeObserver | undefined

  const byKey = createMemo(
    () => new Map(props.items().map((item, index) => [item.key, { item, index }])),
  )
  const keys = createMemo(() => [...byKey().keys()].slice(0, virtual ? limit() : undefined))
  const offsets = createMemo(() => {
    const result = [0]
    const estimate = width() > 0 && window.matchMedia('(max-width: 700px)').matches ? 240 : 70
    const measured = heights()
    for (const key of keys())
      result.push(result[result.length - 1] + (measured.get(key) ?? estimate))
    return result
  })
  const visible = createMemo(() => {
    const all = keys()
    if (!virtual) return all
    const { top, height } = viewport()
    const positions = offsets()
    const start = Math.max(0, packageIndexAt(positions, top) - PACKAGE_OVERSCAN)
    const end = Math.min(all.length, packageIndexAt(positions, top + height) + 1 + PACKAGE_OVERSCAN)
    const rows = all.slice(start, end)
    const focus = focused()
    const index = focus === undefined ? undefined : byKey().get(focus)?.index
    if (focus !== undefined && index !== undefined && index < all.length) {
      if (index < start) rows.unshift(focus)
      if (index >= end) rows.push(focus)
    }
    return rows
  })
  const positionAfter = (key: string | undefined) =>
    key === undefined ? 0 : offsets()[(byKey().get(key)?.index ?? -1) + 1]

  function readViewport() {
    if (!root.clientHeight) return
    const top = root.scrollTop
    const height = Math.max(0, root.clientHeight - head.offsetHeight)
    setViewport((previous) =>
      previous.top === top && previous.height === height ? previous : { top, height },
    )
  }

  function scroll() {
    const load =
      keys().length < byKey().size &&
      root.scrollHeight - root.clientHeight - root.scrollTop <= root.clientHeight / 2
    batch(() => {
      readViewport()
      if (load) setLimit((current) => current + PACKAGE_BATCH)
    })
  }

  if (virtual) {
    createEffect(
      on(
        () => props.resetKey,
        () => {
          setLimit(PACKAGE_BATCH)
          root.scrollTop = 0
          readViewport()
        },
      ),
    )
    const resizeObserver = new ResizeObserver((entries) => {
      const currentWidth = root.clientWidth
      if (!currentWidth) return
      const previous = offsets()
      const top = root.scrollTop
      const anchor = packageIndexAt(previous, top)
      const cached = heights()
      let measured = currentWidth === width() ? cached : new Map<string, number>()
      for (const entry of entries) {
        if (!(entry.target instanceof HTMLTableRowElement) || !root.contains(entry.target)) continue
        const key = entry.target.dataset.packageKey!
        const height =
          entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height
        if (height > 0 && measured.get(key) !== height) {
          if (measured === cached) measured = new Map(cached)
          measured.set(key, height)
        }
      }
      if (measured !== cached) {
        batch(() => {
          setWidth(currentWidth)
          setHeights(measured)
        })
        // Keep the top row in place as estimated heights above it are replaced.
        root.scrollTop = top + offsets()[anchor] - previous[anchor]
      }
      readViewport()
    })
    observer = resizeObserver
    onMount(() => {
      resizeObserver.observe(root)
      resizeObserver.observe(head)
      readViewport()
    })
    onCleanup(() => resizeObserver.disconnect())
  }

  const observe = (row: HTMLTableRowElement) => {
    const current = observer
    if (!current) return
    current.observe(row, { box: 'border-box' })
    onCleanup(() => current.unobserve(row))
  }
  return (
    <>
      <div
        ref={root}
        class="software-table-scroll"
        classList={{ 'software-table-virtual': virtual }}
        tabindex="0"
        role="region"
        aria-label={props.label}
        onScroll={virtual ? scroll : undefined}
        onFocusIn={
          virtual
            ? (event) => {
                setFocused(event.target.closest<HTMLTableRowElement>('tr')?.dataset.packageKey)
              }
            : undefined
        }
        onFocusOut={
          virtual
            ? (event) => {
                if (!(event.relatedTarget instanceof Node) || !root.contains(event.relatedTarget))
                  setFocused(undefined)
              }
            : undefined
        }
      >
        <table class="software-table" aria-rowcount={virtual ? byKey().size + 1 : undefined}>
          <thead ref={head}>
            <tr>
              <For each={['Пакет', 'Используется в', 'Установлено / lock', 'Обновление', 'CVE']}>
                {(label) => <th scope="col">{t(label)}</th>}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={visible()}>
              {(key, position) => {
                const entry = () => byKey().get(key)!
                const gap = () =>
                  offsets()[entry().index] - positionAfter(visible()[position() - 1])
                return (
                  <>
                    <Show when={virtual && gap() > 0}>
                      <PackageTableSpacer height={gap()} />
                    </Show>
                    <PackageRow
                      item={() => entry().item}
                      rowIndex={virtual ? entry().index + 2 : undefined}
                      observe={virtual ? observe : undefined}
                      onOpen={props.onOpen}
                      onProject={props.onProject}
                    />
                  </>
                )
              }}
            </For>
            <Show when={virtual && positionAfter(visible().at(-1)) < offsets().at(-1)!}>
              <PackageTableSpacer height={offsets().at(-1)! - positionAfter(visible().at(-1))} />
            </Show>
          </tbody>
        </table>
      </div>
      <Show when={virtual && byKey().size > PACKAGE_BATCH}>
        <div class="software-pagination">
          <span class="software-cell-note" role="status">
            1–{keys().length} {t(' из')} {byKey().size}
          </span>
        </div>
      </Show>
    </>
  )
}

function Pagination(props: PaginationProps) {
  let root!: HTMLDivElement
  function move(index: number, direction: 'previous' | 'next') {
    props.onChange(index)
    queueMicrotask(() =>
      (
        root.querySelector<HTMLButtonElement>(`[data-direction="${direction}"]:not(:disabled)`) ||
        root.querySelector<HTMLButtonElement>('button:not(:disabled)')
      )?.focus({ preventScroll: true }),
    )
  }
  return (
    <div
      ref={root}
      class="software-pagination"
      role="group"
      aria-label={t('Страницы других установок')}
    >
      <button
        type="button"
        class="button button-quiet"
        data-direction="previous"
        disabled={!props.index}
        onClick={() => move(props.index - 1, 'previous')}
      >
        {t('Назад')}
      </button>
      <span class="software-cell-note" role="status">
        {props.index * props.size + 1}–{Math.min((props.index + 1) * props.size, props.total)}{' '}
        {t(' из')} {props.total}
      </span>
      <button
        type="button"
        class="button button-quiet"
        data-direction="next"
        disabled={(props.index + 1) * props.size >= props.total}
        onClick={() => move(props.index + 1, 'next')}
      >
        {t('Далее')}
      </button>
    </div>
  )
}

function PackageDetails(props: PackageDetailsProps) {
  let dialog!: HTMLDialogElement, closeButton!: HTMLButtonElement
  const previous = document.activeElement
  const item = () => props.item()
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
          : null)
    return [
      [
        'Тип',
        p.project
          ? t('Версия из lock-файла; установка не подтверждена')
          : p.used
            ? t('Используется работающим проектом')
            : t('Другой установленный экземпляр'),
      ],
      ['Источник установки', `${p.ecosystem} · ${t(p.source)}`],
      ['Путь', p.location],
      ['Требование проекта', p.requirement],
      ['Версия текущей ветки', updateInfo(p).branch],
      ['Последняя версия', p.check?.latest],
      ['Источник CVE', source],
      ['Проверка обновлений', formatMoment(p.check?.updateAt)],
      ['Проверка CVE', formatMoment(p.check?.securityAt)],
    ].filter(([, value]) => value)
  })
  onMount(() => {
    dialog.showModal()
    closeButton.focus({ preventScroll: true })
  })
  onCleanup(() => {
    dialog?.close()
    queueMicrotask(() => {
      const target =
        previous instanceof HTMLElement && previous.isConnected && !previous.closest('[hidden]')
          ? previous
          : document.querySelector<HTMLButtonElement>('.view-button.is-active')
      target?.focus({ preventScroll: true })
    })
  })
  const link = (value: string): string | undefined => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' &&
        ['osv.dev', 'nvd.nist.gov', 'nodejs.org', 'github.com'].includes(url.hostname)
        ? url.href
        : undefined
    } catch {
      return undefined
    }
  }
  return (
    <Portal>
      <dialog
        ref={dialog}
        class="software-drawer"
        aria-label={t('Подробности {0} {1}', { '0': nameOf(item()), '1': item().version })}
        onClose={() => props.onClose()}
        onClick={(event) => {
          const box = dialog.getBoundingClientRect()
          if (
            event.target === dialog &&
            (event.clientX < box.left ||
              event.clientX > box.right ||
              event.clientY < box.top ||
              event.clientY > box.bottom)
          )
            props.onClose()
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
            aria-label={t('Закрыть подробности пакета')}
            onClick={() => props.onClose()}
          >
            {t('Закрыть')}
          </button>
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
                      props.onClose()
                      props.onProject(id)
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
                  <p class="software-detail-warning">
                    {t('Обновления: ')}
                    {t(item().check?.updateError)}
                  </p>
                </Show>
                <Show when={t(item().check?.securityError)}>
                  <p class="software-detail-warning">CVE: {t(item().check?.securityError)}</p>
                </Show>
              </>
            }
          >
            <p class="software-cell-note">
              {t(
                'Публичный источник не подтверждён; имя и версия не отправлялись во внешние сервисы.',
              )}
            </p>
          </Show>
          <h3>{t('Совпадения с базой уязвимостей')}</h3>
          <For
            each={item().check?.advisories || []}
            fallback={
              <p class="software-cell-note">
                {securityStatus(item()).kind === 'clear'
                  ? t('Источник не вернул совпадений для этой версии.')
                  : t('Полного результата CVE для этой версии пока нет.')}
              </p>
            }
          >
            {(advisory) => {
              const score = () => scoreOf(advisory),
                severity = () => score()?.severity || String(advisory.severity).toLowerCase()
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
                      {t(SEVERITY[severity()]?.[0] || 'Серьёзность не указана')}
                    </Badge>
                    <Badge>
                      <Show when={score()} fallback={t('CVSS: нет данных')}>
                        {(cvss) =>
                          `CVSS${cvss().version ? ' ' + cvss().version : ''}: ${cvss().score.toFixed(1)}/10`
                        }
                      </Show>
                    </Badge>
                  </div>
                  <p>{advisory.summary}</p>
                  <p class="software-cell-note">
                    {advisory.fixed.length
                      ? t('Исправления по источнику: {0}', { '0': advisory.fixed.join(', ') })
                      : t('Источник не указал версию исправления.')}
                  </p>
                  <Show when={advisory.cvss}>
                    {(cvss) => (
                      <>
                        <p class="software-cell-note">
                          {score() ? t('Источник балла') : t('Источник вектора')}: {cvss().source}
                          {cvss().cveId ? ` · ${cvss().cveId}` : ''}
                          {cvss().calculated ? t(' · базовый балл по вектору') : ''}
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
              )
            }}
          </For>
          <p class="software-footer-note">
            {t(
              'Совпадение по версии требует проверки условий эксплуатации. Отсутствие совпадений не доказывает безопасность.',
            )}
          </p>
        </div>
      </dialog>
    </Portal>
  )
}

export function Software(props: PanelProps) {
  const [error, setError] = createSignal(''),
    [pending, setPending] = createSignal(false),
    [otherPage, setOtherPage] = createSignal(0),
    [otherOpen, setOtherOpen] = createSignal(false),
    [selected, setSelected] = createSignal<CatalogItem | null>(null)
  const catalog = () => props.panel.softwareCatalog() || []
  const selection = createMemo(() =>
    selectCatalog(
      catalog(),
      props.panel.route().scope,
      props.panel.route().query,
      props.panel.route().filter,
    ),
  )
  const groups = createMemo(() => {
    const values = new Map<string, CatalogItem[]>()
    for (const p of selection().other) {
      const key = familyOf(p)
      if (!values.has(key)) values.set(key, [])
      values.get(key)!.push(p)
    }
    return values
  })
  const currentOtherPage = createMemo(() =>
    Math.min(otherPage(), Math.max(0, Math.ceil(groups().size / 20) - 1)),
  )
  const project = createMemo(() =>
    props.panel
      .software()
      ?.projects.find((project) => project.projectId === props.panel.route().scope),
  )
  const selectionKey = createMemo(() =>
    JSON.stringify([
      props.panel.route().scope,
      props.panel.route().filter,
      props.panel.route().query,
    ]),
  )
  createEffect(
    on(selectionKey, () => {
      setOtherPage(0)
      setOtherOpen(Boolean(props.panel.route().query) || props.panel.route().filter !== 'all')
    }),
  )
  createEffect(() => {
    if (props.panel.route().view !== 'software') setSelected(null)
  })
  function projectSelect(id: string) {
    props.panel.selectProject(id)
    window.scrollTo(0, 0)
  }
  async function mutate(
    path: SoftwareEndpoint,
    method: NonNullable<ApiOptions['method']>,
    body: unknown,
  ) {
    if (pending()) return
    setPending(true)
    setError('')
    try {
      props.panel.acceptSoftware(await props.panel.api(path, { method, body }))
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <PageHeading id="software-heading" title={t('Версии и CVE')}>
        <button
          type="button"
          class="button button-outline"
          disabled={
            !props.panel.sessionReady() ||
            !props.panel.software() ||
            props.panel.software()?.checking ||
            pending()
          }
          onClick={() => mutate('/api/software/refresh', 'POST', {})}
        >
          <Icon name="refresh" />
          {props.panel.software()?.checking
            ? t('Проверяем…')
            : props.panel.software()?.networkEnabled
              ? t('Проверить сейчас')
              : t('Обновить каталог')}
        </button>
      </PageHeading>
      <Show when={t(error() || props.panel.softwareError() || props.panel.software()?.error)}>
        <p class="notice notice-error" role="status">
          {t(error() || props.panel.softwareError() || props.panel.software()?.error)}
        </p>
      </Show>
      <Show
        when={props.panel.software()}
        fallback={
          <p class="software-empty">
            {t('Собираем версии. Данные появятся после первого сканирования.')}
          </p>
        }
      >
        <div class="software-attention" aria-label={t('Фильтры по сводке')}>
          <For each={attentionFilters}>
            {(key) => (
              <button
                type="button"
                class={`software-counter software-counter-${['active-risk', 'lock-risk'].includes(key) ? 'risk' : key === 'update' ? 'warning' : 'neutral'}`}
                aria-pressed={props.panel.route().filter === key}
                onClick={() =>
                  props.panel.setRoute({ filter: props.panel.route().filter === key ? 'all' : key })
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
                      get 'active-risk'() {
                        return t('Запущенные среды с CVE')
                      },
                      get 'lock-risk'() {
                        return t('Зависимости с CVE из lock-файлов')
                      },
                      get update() {
                        return t('Доступны обновления')
                      },
                      get unknown() {
                        return t('Неполные проверки')
                      },
                    }[key]
                  }
                </span>
              </button>
            )}
          </For>
        </div>
        <div class="software-meta">
          <span>
            {t('Проверено по CVE: ')}
            {selection().counts.checked} {t(' из ')}
            {selection().counts.total}
          </span>
          <span>
            {props.panel.software()?.checking
              ? t('Проверка выполняется…')
              : t('Проверка: {0}', { '0': formatMoment(props.panel.software()?.checkedAt) })}
          </span>
        </div>
        <details class="software-settings">
          <summary>
            {t('Параметры проверки ·')}{' '}
            {props.panel.software()?.networkEnabled ? t('раз в сутки') : t('сеть выключена')}
          </summary>
          <div class="software-settings-body">
            <label class="check-label">
              <input
                type="checkbox"
                checked={props.panel.software()?.networkEnabled}
                disabled={!props.panel.sessionReady() || !props.panel.software() || pending()}
                onChange={async (event) => {
                  const input = event.currentTarget
                  const enabled = input.checked
                  input.checked = Boolean(props.panel.software()?.networkEnabled)
                  await mutate('/api/software/network', 'PUT', { enabled })
                }}
              />
              <span>{t('Проверять обновления и CVE раз в сутки')}</span>
            </label>
            <p>
              {t(
                'Публичным реестрам, OSV и NVD передаются только публичные имена и версии пакетов. Обновления автоматически не устанавливаются.',
              )}
            </p>
            <p>
              {t('Локальный каталог: ')}
              {formatMoment(props.panel.software()?.scannedAt)}
              {t(
                '. Проверки старше 48 часов помечаются как устаревшие. Совпадение CVE требует оценки условий эксплуатации; отсутствие совпадений не доказывает безопасность.',
              )}
            </p>
          </div>
        </details>
        <div class="filter-bar software-controls">
          <label class="search-field">
            <Icon name="search" />
            <input
              type="search"
              placeholder={t('Пакет, версия, проект или CVE')}
              aria-label={t('Найти пакет')}
              autocomplete="off"
              value={props.panel.route().query}
              onInput={(event) =>
                props.panel.setRoute({ query: event.currentTarget.value }, { replace: true })
              }
            />
          </label>
          <SelectControl
            label={t('Источник пакетов')}
            value={props.panel.route().scope}
            onChange={(value) => props.panel.setRoute({ scope: value })}
            options={[
              { value: 'local', label: t('Софт на Mac') },
              { value: 'all', label: t('Весь каталог') },
              ...(props.panel.software()?.projects || []).map((project) => ({
                value: project.projectId,
                label: project.name,
              })),
            ]}
          />
          <SelectControl
            label={t('Состояние пакетов')}
            value={props.panel.route().filter}
            onChange={(value) => props.panel.setRoute({ filter: value as SoftwareFilter })}
            options={filters.map(([value, label]) => ({ value, label: t(label) }))}
          />
        </div>
        <div class="software-catalog-heading">
          <div class="heading-title">
            <h2>
              {props.panel.route().scope === 'local'
                ? t('Используются сейчас')
                : t('Используемые среды и зависимости')}
            </h2>
            <InfoTip topic={t('Версии и CVE')}>
              <p>
                {t(
                  'Версии из lock-файлов не подтверждают установку зависимостей. Нажмите на пакет, чтобы увидеть источники, даты и описание CVE.',
                )}
              </p>
            </InfoTip>
          </div>
          <span class="software-cell-note">
            {t('Версий: ')}
            {selection().primary.length}
          </span>
          <Show when={props.panel.route().query || props.panel.route().filter !== 'all'}>
            <button
              type="button"
              class="button button-link"
              onClick={() => props.panel.setRoute({ query: '', filter: 'all' })}
            >
              {t('Сбросить фильтры')}
            </button>
          </Show>
        </div>
        <Show
          when={selection().primary.length}
          fallback={
            <p class="software-empty">
              {selection().other.length
                ? t(
                    'Среди используемых версий совпадений с фильтром нет. Другие установки показаны ниже.',
                  )
                : t('По выбранному фильтру версий нет. Измените поиск или состояние пакетов.')}
            </p>
          }
        >
          <PackageTable
            items={() => selection().primary}
            resetKey={selectionKey()}
            label={t('Используемые версии и зависимости')}
            onOpen={setSelected}
            onProject={projectSelect}
          />
        </Show>
        <Show when={selection().other.length}>
          <details
            class="software-other"
            open={otherOpen()}
            onToggle={(event) => setOtherOpen(event.currentTarget.open)}
          >
            <summary>
              <span>{t('Другие установленные версии')}</span>
              <Badge>{selection().other.length}</Badge>
              <span class="software-cell-note">{t('Запуск не подтверждён')}</span>
            </summary>
            <For
              each={[...groups().keys()].slice(
                currentOtherPage() * 20,
                (currentOtherPage() + 1) * 20,
              )}
            >
              {(key) => (
                <PackageFamily
                  packages={() => groups().get(key) || []}
                  expanded={() =>
                    Boolean(props.panel.route().query) || props.panel.route().filter !== 'all'
                  }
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
            <summary>{t('Покрытие и ограничения')}</summary>
            <For each={project()?.notes}>{(note) => <p>{t(note)}</p>}</For>
          </details>
        </Show>
      </Show>
      <Show when={selected()}>
        {(item) => (
          <PackageDetails item={item} onClose={() => setSelected(null)} onProject={projectSelect} />
        )}
      </Show>
    </>
  )
}

function PackageFamily(props: PackageFamilyProps) {
  const [open, setOpen] = createSignal(false)
  createEffect(
    on(
      () => props.resetKey,
      () => setOpen(props.expanded()),
    ),
  )
  const risk = createMemo(
    () => props.packages().filter((p) => securityStatus(p).kind === 'risk').length,
  )
  return (
    <details
      class="software-family"
      open={open()}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <strong>{props.packages()[0] ? nameOf(props.packages()[0]) : ''}</strong>
        <span class="software-cell-note">
          {t('Версий: ')}
          {props.packages().length}
        </span>
        <Show when={risk()}>
          <Badge tone="risk">
            {t('CVE у ')}
            {risk()}
          </Badge>
        </Show>
      </summary>
      <PackageTable
        items={props.packages}
        label={t('Другие версии {0}', {
          '0': props.packages()[0] ? nameOf(props.packages()[0]) : '',
        })}
        onOpen={props.onOpen}
        onProject={props.onProject}
      />
    </details>
  )
}

function RequirementCell(props: {
  facts: Accessor<MatrixFact[]>
  context: VersionFact['context']
}) {
  const groups = createMemo(() => {
    const values = new Map<string, MatrixFact[]>()
    for (const fact of props.facts().filter((f) => f.context === props.context)) {
      const version =
        fact.kind === 'minimum'
          ? `≥ ${fact.version}`
          : fact.kind === 'toolchain'
            ? t('Рекомендуется {0}', { '0': fact.version })
            : fact.version
      if (!values.has(version)) values.set(version, [])
      values.get(version)!.push(fact)
    }
    return values
  })
  return (
    <td
      data-label={
        {
          get local() {
            return t('Проект')
          },
          ci: 'CI',
          get deploy() {
            return t('Деплой')
          },
        }[props.context]
      }
    >
      <For
        each={[...groups().keys()]}
        fallback={<span class="software-cell-note">{t('Не указано')}</span>}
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
                {t('Условие не распознано полностью; автоматическое сравнение недоступно.')}
              </p>
            </Show>
          </details>
        )}
      </For>
    </td>
  )
}

export function ProjectSoftware(props: PanelProps & { projectId: Accessor<string> }) {
  const [selected, setSelected] = createSignal<CatalogItem | null>(null)
  const project = createMemo(() =>
    props.panel.software()?.projects.find((p) => p.projectId === props.projectId()),
  )
  const rows = createMemo(() => {
    const current = project()
    return current ? projectVersions(current, props.panel.softwareCatalog() || []) : []
  })
  const byRuntime = createMemo(() => new Map(rows().map((row) => [row.runtime, row])))
  const conflicts = createMemo(() => rows().filter((row) => row.conflict).length)
  const packages = () => project()?.packages || []
  const selectionKey = createMemo(() => `${props.panel.route().view}:${props.projectId()}`)
  createEffect(on(selectionKey, () => setSelected(null)))
  return (
    <>
      <div class="software-catalog-heading">
        <div class="heading-title">
          <h2>{t('Среда и версии')}</h2>
          <Show when={project()}>
            <InfoTip topic={t('Как сравниваются версии')}>
              <p>
                {t(
                  'Запуск определяется по исполняемому файлу и свежему снимку процессов. CI и деплой показывают конфигурацию на диске; удалённый сервер не опрашивается. Подсветка означает расхождение с распознанным условием, а не доказанную ошибку приложения. Переменные и неизвестные выражения автоматически не сравниваются.',
                )}
              </p>
              <For each={project()?.notes}>{(note) => <p>{t(note)}</p>}</For>
              <p>
                {t('Каталог: ')}
                {formatMoment(props.panel.software()?.scannedAt)}
                {t('. Проверка CVE:')} {formatMoment(props.panel.software()?.checkedAt)}
                {t('. Версии lock-файла не подтверждают установку.')}
              </p>
            </InfoTip>
          </Show>
        </div>
        <Show when={conflicts()}>
          <Badge tone="warning">
            {t('Расхождения: ')}
            {conflicts()}
          </Badge>
        </Show>
      </div>
      <Show
        when={project()}
        fallback={
          <p class="software-cell-note">
            {t(props.panel.softwareError() || 'Версии ещё не собраны.')}
          </p>
        }
      >
        <Show
          when={rows().length}
          fallback={
            <p class="software-cell-note">
              {t('Версии запуска и требования среды пока не распознаны.')}
            </p>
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
                      score = () => maxScore(risks().map((status) => status.cvss))
                    return (
                      <tr>
                        <td data-label={t('Среда')} class="software-env-runtime">
                          <strong>{RUNTIMES[runtime] || runtime}</strong>
                          <Show
                            when={row().conflict}
                            fallback={
                              <Show when={row().unknown && row().live.length}>
                                <span class="software-cell-note">
                                  {t('Часть условий не сравнивалась')}
                                </span>
                              </Show>
                            }
                          >
                            <Badge tone="warning">{t('Расхождение')}</Badge>
                          </Show>
                          <Show when={risks().length}>
                            <Badge tone="risk">{t('Совпадения CVE')}</Badge>
                            <span class="software-cvss">
                              <Show when={score()} fallback={t('CVSS: нет данных')}>
                                {(cvss) => `CVSS ${cvss().score.toFixed(1)}/10`}
                              </Show>
                            </span>
                          </Show>
                        </td>
                        <td data-label={t('Сейчас запущено')}>
                          <For
                            each={row().live}
                            fallback={
                              <span class="software-cell-note">{t('Не подтверждено')}</span>
                            }
                          >
                            {(p) => (
                              <>
                                <button
                                  type="button"
                                  class="software-version-button"
                                  aria-label={t('Подробности {0} {1}', {
                                    '0': nameOf(p),
                                    '1': p.version,
                                  })}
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
                                        .flatMap((u) => [...(u.services || [])]),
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
                    )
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
              props.panel.navigate('software', {
                scope: props.projectId(),
                query: '',
                filter: 'all',
              })
            }
          >
            {t('Зависимости: ')}
            {packages().length}
          </button>
          <Show when={packages().some((p) => p.check?.update === 'available')}>
            <Badge tone="warning">
              {t('Обновления: ')}
              {packages().filter((p) => p.check?.update === 'available').length}
            </Badge>
          </Show>
          <Show when={packages().some((p) => securityStatus(p).kind === 'risk')}>
            <Badge tone="risk">
              CVE: {packages().filter((p) => securityStatus(p).kind === 'risk').length}
            </Badge>
          </Show>
          <Show when={packages().length}>
            <span class="software-cell-note">
              {t('Проверено: ')}
              {packages().filter((p) => p.check?.securityAt).length}/{packages().length}
            </span>
          </Show>
        </div>
      </Show>
      <Show when={selected()}>
        {(item) => (
          <PackageDetails
            item={item}
            onClose={() => setSelected(null)}
            onProject={(id) => props.panel.selectProject(id)}
          />
        )}
      </Show>
    </>
  )
}
