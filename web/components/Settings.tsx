import { DropdownMenu } from '@kobalte/core/dropdown-menu'
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from 'solid-js'
import type { Accessor, JSX } from 'solid-js'
import { createStore, reconcile, unwrap } from 'solid-js/store'
import { Portal } from 'solid-js/web'

import type { SetupRole, SetupSuggestion } from '../../src/types.ts'
import { locale, localeTag, t } from '../i18n.ts'
import type { MenuScale, PanelProps, ProjectConfig, ServiceConfig } from '../types.ts'
import {
  ApiError,
  DEFAULT_HTTP_PROBE_INTERVAL_MS,
  DEFAULT_MENU_SCALE,
  DEFAULT_MONITORING_INTERVAL_MS,
  errorMessage,
  HTTP_PROBE_INTERVALS,
  MONITORING_INTERVALS,
  PROJECT_ID_PATTERN,
} from '../types.ts'
import { MenuIndicatorPreview } from './MenuIndicatorPreview.tsx'
import { SelectControl } from './SelectControl.tsx'
import { Icon, InfoTip, PageHeading } from './ui.tsx'

type FieldProps = {
  label: string
  name: string
  value?: string | number
  onInput(value: string): void
  wide?: boolean
  multiline?: boolean
  disabled?: boolean
  required?: boolean
  type?: JSX.InputHTMLAttributes<HTMLInputElement>['type']
  pattern?: string
  placeholder?: string
  min?: string
  max?: string
  readOnly?: boolean
  rows?: number
  hint?: string
}
type CheckProps = {
  label: string
  name: string
  checked: boolean
  onChange(value: boolean): void
  class?: string
  disabled?: boolean
}
type ServiceDraft = {
  _key: number
  customName?: boolean
  id: string
  name: string
  kind: string
  runtime: string
  launchd: string
  port: string
  url: string
  probe: string
  expected: NonNullable<ServiceConfig['expected']>
  control: boolean
  logs: string
  heartbeat: string
  heartbeatField: string
  maxAgeSeconds: string
  successLog: string
  successContains: string
}
type ProjectDraft = {
  id: string
  name: string
  path: string
  stack: string
  group: string
  favorite: boolean
  hidden: boolean
  quiet: boolean
  archived: boolean
  source: NonNullable<ProjectConfig['source']>
  services: ServiceDraft[]
}
type ServiceEditorProps = {
  service: Accessor<ServiceDraft>
  pending: Accessor<boolean>
  onRemove(): void
  onChange<Key extends keyof ServiceDraft>(name: Key, value: ServiceDraft[Key]): void
}

const discoveredNames: Record<SetupRole, string> = {
  web: 'Frontend',
  api: 'Backend',
  worker: 'Worker',
}
const lines = (value: string) =>
  String(value || '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
let serviceKey = 0

function Field(props: FieldProps) {
  return (
    <label class={`form-field${props.wide ? 'form-field-wide' : ''}`}>
      <span class="field-label">{props.label}</span>
      <Show
        when={props.multiline}
        fallback={
          <input
            name={props.name}
            type={props.type || 'text'}
            value={props.value ?? ''}
            onInput={(event) => props.onInput(event.currentTarget.value)}
            disabled={props.disabled}
            required={props.required}
            pattern={props.pattern}
            placeholder={props.placeholder}
            min={props.min}
            max={props.max}
            readonly={props.readOnly}
          />
        }
      >
        <textarea
          name={props.name}
          rows={props.rows || 3}
          value={props.value ?? ''}
          onInput={(event) => props.onInput(event.currentTarget.value)}
          disabled={props.disabled}
          required={props.required}
          placeholder={props.placeholder}
        />
      </Show>
      <Show when={props.hint}>
        <span class="field-hint">{props.hint}</span>
      </Show>
    </label>
  )
}

const menuScaleFields = [
  { key: 'cpuPercent', name: 'CPU', label: 'Полная шкала CPU, %', presets: [50, 100, 200, 400] },
  { key: 'memoryGiB', name: 'RAM', label: 'Полная шкала RAM, ГиБ', presets: [0.5, 1, 2, 4, 8] },
] as const

type ScaleField = (typeof menuScaleFields)[number]
type ScaleDraft = { choice: string; text?: string }

function parseScale(text: string) {
  const decimal = text.trim().replace(',', '.')
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal) ? Number(decimal) : NaN
}

function validScale(value: number) {
  return Number.isFinite(value) && value > 0
}

function MenuScaleSettings(props: PanelProps) {
  const saved = () => props.panel.snapshot()?.menuScale ?? DEFAULT_MENU_SCALE
  const [draft, setDraft] = createSignal<Partial<Record<keyof MenuScale, ScaleDraft>>>({})
  const [pending, setPending] = createSignal(false)
  function scaleOptions(field: ScaleField) {
    const presets: readonly number[] = field.presets
    const value = saved()[field.key]
    return presets.includes(value) ? presets : [...presets, value].sort((a, b) => a - b)
  }
  const choice = (field: ScaleField) => draft()[field.key]?.choice ?? String(saved()[field.key])
  function customText(field: ScaleField) {
    const preset = choice(field)
    const initial = preset !== 'custom' ? Number(preset) : saved()[field.key]
    return (
      draft()[field.key]?.text ??
      initial.toLocaleString(localeTag(), { useGrouping: false, maximumSignificantDigits: 17 })
    )
  }
  const scale = createMemo(() => {
    const result = { ...saved() }
    for (const field of menuScaleFields) {
      result[field.key] =
        choice(field) === 'custom' ? parseScale(customText(field)) : Number(choice(field))
    }
    return result
  })
  const valid = () => Object.values(scale()).every(validScale)
  const changed = () =>
    scale().cpuPercent !== saved().cpuPercent || scale().memoryGiB !== saved().memoryGiB
  const ready = () => props.panel.sessionReady() && !!props.panel.snapshot()
  const canSave = () => ready() && !pending() && valid() && changed()

  function choose(field: ScaleField, next: string) {
    const text = next === 'custom' ? customText(field) : draft()[field.key]?.text
    setDraft((previous) => ({ ...previous, [field.key]: { choice: next, text } }))
  }

  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (!canSave()) return
    setPending(true)
    try {
      if (await props.panel.changeMenuScale(scale())) setDraft({})
    } finally {
      setPending(false)
    }
  }

  return (
    <article class="settings-card menu-scale-settings">
      <MenuIndicatorPreview
        panel={props.panel}
        scale={{
          cpuPercent: validScale(scale().cpuPercent) ? scale().cpuPercent : saved().cpuPercent,
          memoryGiB: validScale(scale().memoryGiB) ? scale().memoryGiB : saved().memoryGiB,
        }}
      />
      <form
        aria-labelledby="menu-scale-title"
        aria-description={t('Задайте нагрузку, при которой внешняя дуга заполнится целиком.')}
        aria-busy={pending()}
        onSubmit={save}
      >
        <div class="menu-scale-fields">
          <For each={menuScaleFields}>
            {(field) => (
              <div class="settings-scale-row">
                <span class="settings-scale-label">{field.name}</span>
                <div class="settings-scale-controls">
                  <SelectControl
                    label={t(field.label)}
                    value={choice(field)}
                    disabled={!ready() || pending()}
                    onChange={(next) => choose(field, next)}
                    options={[
                      ...scaleOptions(field).map((preset) => {
                        const formatted = preset.toLocaleString(localeTag(), {
                          maximumSignificantDigits: 17,
                        })
                        return {
                          value: String(preset),
                          label:
                            field.key === 'cpuPercent'
                              ? `${formatted}%`
                              : t('{0} ГиБ', { 0: formatted }),
                        }
                      }),
                      { value: 'custom', label: t('Своё значение') },
                    ]}
                  />
                  <Show when={choice(field) === 'custom'}>
                    <div class="form-field menu-scale-custom">
                      <input
                        type="text"
                        inputmode="decimal"
                        autocomplete="off"
                        value={customText(field)}
                        readonly={pending()}
                        aria-label={t(field.label)}
                        title={t(field.label)}
                        aria-invalid={!validScale(scale()[field.key])}
                        aria-describedby={
                          !validScale(scale()[field.key])
                            ? `menu-scale-${field.key}-error`
                            : undefined
                        }
                        onInput={(event) => {
                          const text = event.currentTarget.value
                          setDraft((previous) => ({
                            ...previous,
                            [field.key]: { choice: 'custom', text },
                          }))
                        }}
                      />
                      <p
                        class="menu-scale-error"
                        id={`menu-scale-${field.key}-error`}
                        aria-live="polite"
                      >
                        <Show when={!validScale(scale()[field.key])}>
                          {t('Введите число больше нуля.')}
                        </Show>
                      </p>
                    </div>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
        <Show when={changed() || pending()}>
          <div class="menu-scale-footer" role="status">
            <span class="menu-scale-status">{t('Изменения не сохранены')}</span>
            <button
              type="submit"
              class="button"
              classList={{ 'button-primary': canSave(), 'button-link': !canSave() }}
              aria-disabled={!canSave()}
            >
              {t('Сохранить')}
            </button>
          </div>
        </Show>
      </form>
    </article>
  )
}

function MonitoringSettings(props: PanelProps) {
  const groups = [
    {
      field: 'intervalMs',
      title: 'Интервал мониторинга',
      hint: 'По умолчанию — 5 секунд. Новые процессы и порты обнаруживаются не чаще раза в 10 секунд. Журналы обновляются отдельно.',
      fallback: DEFAULT_MONITORING_INTERVAL_MS,
      options: MONITORING_INTERVALS.map((value) => ({ value, changes: { intervalMs: value } })),
    },
    {
      field: 'httpProbeIntervalMs',
      title: 'Интервал HTTP-проверок',
      hint: 'Минимальное время между проверками каждого настроенного HTTP-адреса во всех проектах.',
      fallback: DEFAULT_HTTP_PROBE_INTERVAL_MS,
      options: HTTP_PROBE_INTERVALS.map((value) => ({
        value,
        changes: { httpProbeIntervalMs: value },
      })),
    },
  ] as const
  return (
    <For each={groups}>
      {(group) => {
        const labelId = `monitoring-${group.field}-label`
        const current = () => props.panel.snapshot()?.[group.field] ?? group.fallback
        return (
          <article class="settings-card settings-monitoring">
            <div class="heading-title">
              <h2 id={labelId}>{t(group.title)}</h2>
              <InfoTip topic={t(group.title)}>
                <p>{t(group.hint)}</p>
              </InfoTip>
            </div>
            <fieldset
              class="settings-fieldset"
              aria-labelledby={labelId}
              aria-busy={props.panel.monitoringPending()}
              disabled={!props.panel.sessionReady() || !props.panel.snapshot()}
              onKeyDown={(event) => {
                if (
                  props.panel.monitoringPending() &&
                  (event.key.startsWith('Arrow') || event.key === ' ')
                )
                  event.preventDefault()
              }}
            >
              <div class="settings-options segmented-control">
                <For each={group.options}>
                  {(option) => (
                    <label class="settings-option">
                      <input
                        type="radio"
                        name={group.field}
                        value={option.value}
                        checked={current() === option.value}
                        onClick={(event) => {
                          if (props.panel.monitoringPending()) event.preventDefault()
                        }}
                        onChange={async (event) => {
                          const fieldset = event.currentTarget.closest('fieldset')
                          await props.panel.changeMonitoringSettings(option.changes)
                          const selected = fieldset?.querySelector<HTMLInputElement>(
                            `input[value="${current()}"]`,
                          )
                          if (selected) selected.checked = true
                        }}
                      />
                      <span>{t('{0} с', { 0: option.value / 1000 })}</span>
                    </label>
                  )}
                </For>
              </div>
            </fieldset>
          </article>
        )
      }}
    </For>
  )
}

function Check(props: CheckProps) {
  return (
    <label class={`check-label ${props.class || ''}`}>
      <input
        name={props.name}
        type="checkbox"
        checked={Boolean(props.checked)}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  )
}

function serviceDraft(config: Partial<ServiceConfig> = {}): ServiceDraft {
  return {
    _key: ++serviceKey,
    customName: config.customName,
    id: config.id || '',
    name: config.name || '',
    kind: config.kind || '',
    runtime: config.runtime || '',
    launchd: config.launchd || '',
    port: config.port == null ? '' : String(config.port),
    url: config.url || '',
    probe: config.probe || '',
    expected: config.expected || 'running',
    control: Boolean(config.control),
    logs: (config.logs || []).join('\n'),
    heartbeat: config.activity?.heartbeat || '',
    heartbeatField: config.activity?.heartbeatField || '',
    maxAgeSeconds:
      config.activity?.maxAgeSeconds == null ? '' : String(config.activity.maxAgeSeconds),
    successLog: config.activity?.successLog || '',
    successContains: config.activity?.successContains || '',
  }
}

function ServiceEditor(props: ServiceEditorProps) {
  const field = <Key extends keyof ServiceDraft>(name: Key): ServiceDraft[Key] =>
    props.service()[name]
  const initial = untrack(() => props.service())
  const initiallyOpen = !initial.id
  const hasConnection = Boolean(initial.port || initial.url || initial.probe)
  const hasLaunchAgent = Boolean(initial.launchd || initial.control)
  const expectedLabel = () =>
    field('expected') === 'running'
      ? t('Должен работать')
      : field('expected') === 'stopped'
        ? t('Должен быть выключен')
        : t('Ручной режим')
  return (
    <details class="service-editor" open={initiallyOpen}>
      <summary class="service-editor-summary">
        <span class="service-editor-name">{field('name') || t('Новый компонент')}</span>
        <span class="service-editor-meta">
          <Show when={field('runtime')}>
            <span>{field('runtime')}</span>
          </Show>
          <Show when={field('port')}>
            <span>:{field('port')}</span>
          </Show>
          <span>{expectedLabel()}</span>
        </span>
      </summary>
      <div class="service-editor-body">
        <fieldset class="service-editor-section">
          <legend>{t('Основные данные')}</legend>
          <div class="service-editor-grid">
            <Field
              label={t('Название')}
              name="name"
              value={field('name')}
              onInput={(value) => props.onChange('name', value)}
              disabled={props.pending()}
              required
              placeholder={t('Веб-приложение')}
            />
            <Field
              label={t('ID компонента')}
              name="id"
              value={field('id')}
              onInput={(value) => props.onChange('id', value)}
              disabled={props.pending()}
              required
              pattern={PROJECT_ID_PATTERN}
              placeholder="web"
            />
            <Field
              label={t('Назначение')}
              name="kind"
              value={field('kind')}
              onInput={(value) => props.onChange('kind', value)}
              disabled={props.pending()}
              required
              placeholder="web, api, worker, database"
            />
            <Field
              label={t('Среда выполнения')}
              name="runtime"
              value={field('runtime')}
              onInput={(value) => props.onChange('runtime', value)}
              disabled={props.pending()}
              required
              placeholder="Bun, Python, PostgreSQL"
            />
          </div>
        </fieldset>
        <details class="service-options" open={hasConnection}>
          <summary>
            <span>{t('Подключение')}</span>
            <span class="service-options-note">
              {field('port')
                ? `:${field('port')}`
                : field('url') || field('probe') || t('Не настроено')}
            </span>
          </summary>
          <div class="service-editor-grid service-connection-grid">
            <Field
              label={t('TCP-порт')}
              name="port"
              type="number"
              min="1"
              max="65535"
              value={field('port')}
              onInput={(value) => props.onChange('port', value)}
              disabled={props.pending()}
              placeholder="3000"
            />
            <Field
              label={t('Адрес приложения')}
              name="url"
              type="url"
              value={field('url')}
              onInput={(value) => props.onChange('url', value)}
              disabled={props.pending()}
              placeholder="http://127.0.0.1:3000"
            />
            <Field
              label={t('Адрес HTTP-проверки')}
              name="probe"
              type="url"
              value={field('probe')}
              onInput={(value) => props.onChange('probe', value)}
              disabled={props.pending()}
              placeholder="http://127.0.0.1:3000/health"
              wide
            />
          </div>
        </details>
        <details class="service-options" open={hasLaunchAgent}>
          <summary>
            <span>{t('Запуск и управление')}</span>
            <span class="service-options-note">{expectedLabel()}</span>
          </summary>
          <div class="service-editor-grid">
            <Field
              label="LaunchAgent"
              name="launchd"
              value={field('launchd')}
              onInput={(value) => props.onChange('launchd', value)}
              disabled={props.pending()}
              placeholder="com.my-project.server"
            />
            <div class="form-field">
              <span class="field-label">{t('Ожидаемое состояние')}</span>
              <SelectControl
                name="expected"
                label={t('Ожидаемое состояние')}
                value={field('expected')}
                disabled={props.pending()}
                onChange={(value) => props.onChange('expected', value as ServiceDraft['expected'])}
                options={[
                  { value: 'running', label: t('Должен работать') },
                  { value: 'stopped', label: t('Должен быть выключен') },
                  { value: 'manual', label: t('Ручной режим') },
                ]}
              />
            </div>
            <Check
              label={t('Разрешить управление этим LaunchAgent')}
              name="control"
              checked={field('control')}
              onChange={(value) => props.onChange('control', value)}
              disabled={props.pending()}
              class="settings-check form-field-wide"
            />
          </div>
        </details>
        <details class="service-options">
          <summary>
            <span>{t('Файлы логов')}</span>
            <span class="service-options-note">
              {field('logs').trim()
                ? t('Файлов: {0}', { '0': lines(field('logs')).length })
                : t('Не настроено')}
            </span>
          </summary>
          <div class="service-editor-grid">
            <Field
              label={t('Файлы логов')}
              name="logs"
              value={field('logs')}
              onInput={(value) => props.onChange('logs', value)}
              disabled={props.pending()}
              multiline
              wide
              rows={2}
              placeholder={'data/server.log\n.local/logs/worker.log'}
              hint={t('По одному пути в строке, относительно папки проекта.')}
            />
          </div>
        </details>
        <details class="service-options">
          <summary>
            <span>{t('Активность фонового процесса')}</span>
            <span class="service-options-note">
              {field('heartbeat') ||
              field('heartbeatField') ||
              field('maxAgeSeconds') ||
              field('successLog') ||
              field('successContains')
                ? t('Настроено')
                : t('Не настроено')}
            </span>
          </summary>
          <div class="service-editor-grid">
            <Field
              label={t('Файл heartbeat')}
              name="heartbeat"
              value={field('heartbeat')}
              onInput={(value) => props.onChange('heartbeat', value)}
              disabled={props.pending()}
              placeholder=".local/worker.health.json"
              hint={t('Относительный путь; допускается один * в имени файла.')}
              wide
            />
            <Field
              label={t('Поле времени heartbeat')}
              name="heartbeatField"
              value={field('heartbeatField')}
              onInput={(value) => props.onChange('heartbeatField', value)}
              disabled={props.pending()}
              placeholder="updated_at"
            />
            <Field
              label={t('Допустимый возраст, секунд')}
              name="maxAgeSeconds"
              type="number"
              min="1"
              value={field('maxAgeSeconds')}
              onInput={(value) => props.onChange('maxAgeSeconds', value)}
              disabled={props.pending()}
              placeholder="120"
            />
            <Field
              label={t('Лог успешных действий')}
              name="successLog"
              value={field('successLog')}
              onInput={(value) => props.onChange('successLog', value)}
              disabled={props.pending()}
              placeholder=".local/logs/worker.log"
              wide
            />
            <Field
              label={t('Фраза успешного действия')}
              name="successContains"
              value={field('successContains')}
              onInput={(value) => props.onChange('successContains', value)}
              disabled={props.pending()}
              wide
              placeholder="Job completed"
              hint={t('Время последнего успеха берётся из достоверного timestamp записи.')}
            />
          </div>
        </details>
        <button
          type="button"
          class="button button-quiet remove-service"
          disabled={props.pending()}
          onClick={() => props.onRemove()}
        >
          {t('Убрать компонент из настройки')}
        </button>
      </div>
    </details>
  )
}

export function Settings(props: PanelProps) {
  let dialog!: HTMLDialogElement
  let form!: HTMLFormElement
  let editorBody!: HTMLDivElement
  let fields!: HTMLDivElement
  const [pending, setPending] = createSignal(false),
    [catalogFilter, setCatalogFilter] = createSignal('current'),
    [projectMenu, setProjectMenu] = createSignal<string>(),
    [message, setMessage] = createSignal(''),
    [messageError, setMessageError] = createSignal(false),
    [editorMessage, setEditorMessage] = createSignal(''),
    [editorError, setEditorError] = createSignal(false),
    [conflict, setConflict] = createSignal(false),
    [original, setOriginal] = createSignal<ProjectConfig | null>(null),
    [revision, setRevision] = createSignal<number | null>(null),
    [suggestions, setSuggestions] = createSignal<SetupSuggestion[]>([])
  const [draft, setDraft] = createStore<ProjectDraft>({
    id: '',
    name: '',
    path: '',
    stack: '',
    group: '',
    favorite: false,
    hidden: false,
    quiet: false,
    archived: false,
    source: 'configured',
    services: [],
  })
  const projects = createMemo(() =>
    (props.panel.registry()?.projects || [])
      .filter((project) => catalogFilter() === 'all' || !project.archived)
      .sort(
        (a, b) =>
          Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
          (a.group || '').localeCompare(b.group || '', localeTag()) ||
          a.name.localeCompare(b.name, localeTag()),
      ),
  )
  createEffect(
    on(
      locale,
      () => {
        setMessage('')
        setEditorMessage('')
      },
      { defer: true },
    ),
  )
  createEffect(
    on(
      () => props.panel.route().view,
      () => setProjectMenu(undefined),
      { defer: true },
    ),
  )
  function feedback(text: string, error = false, editor = false) {
    ;(editor ? setEditorMessage : setMessage)(text)
    ;(editor ? setEditorError : setMessageError)(error)
  }
  function fill(project: ProjectConfig | null = null) {
    const source = project ? structuredClone(unwrap(project)) : null
    setOriginal(source)
    setRevision(props.panel.registry()?.revision ?? null)
    setConflict(false)
    setSuggestions([])
    feedback('', false, true)
    setDraft(
      reconcile(
        {
          id: source?.id || '',
          name: source?.name || '',
          path: source?.path || '',
          stack: (source?.stack || []).join(', '),
          group: source?.group || '',
          favorite: Boolean(source?.favorite),
          hidden: Boolean(source?.hidden),
          quiet: Boolean(source?.quiet),
          archived: Boolean(source?.archived),
          source: source?.source || 'configured',
          services: source
            ? source.services.map(serviceDraft)
            : [serviceDraft({ expected: 'manual' })],
        },
        { key: '_key' },
      ),
    )
  }
  createEffect(
    on(
      () => props.panel.editor(),
      async (id) => {
        if (id === undefined) {
          if (dialog?.open) dialog.close()
          return
        }
        try {
          const cached = props.panel.registry()
          const registry =
            cached && (!id || cached.projects.some((item) => item.id === id))
              ? cached
              : await props.panel.refreshRegistry()
          if (props.panel.editor() !== id) return
          const project = id ? registry.projects.find((item) => item.id === id) || null : null
          if (id && !project) {
            feedback(t('Проекта уже нет в каталоге. Обновите список.'), true)
            props.panel.closeEditor()
            return
          }
          fill(project)
          if (!dialog.open) dialog.showModal()
          fields.querySelector('input')?.focus()
        } catch (error) {
          feedback(errorMessage(error, t('Не удалось загрузить настройки.')), true)
          props.panel.closeEditor()
        }
      },
    ),
  )
  onCleanup(() => dialog?.close())
  async function reload() {
    feedback('')
    try {
      await props.panel.refreshRegistry()
    } catch (error) {
      feedback(errorMessage(error, t('Не удалось загрузить настройки.')), true)
    }
  }
  function readDraft(): ProjectConfig {
    const services = draft.services.map((service) => {
      const component: ServiceConfig = {
        id: service.id.trim(),
        name: service.name.trim(),
        kind: service.kind.trim(),
        runtime: service.runtime.trim(),
        expected: service.expected,
        control: service.control,
        logs: lines(service.logs),
        ...(service.customName ? { customName: true } : {}),
      }
      for (const key of ['launchd', 'url', 'probe'] as const)
        if (service[key].trim()) component[key] = service[key].trim()
      if (service.port !== '') component.port = Number(service.port)
      const activity: NonNullable<ServiceConfig['activity']> = {}
      for (const key of ['heartbeat', 'heartbeatField', 'successLog', 'successContains'] as const)
        if (service[key].trim()) activity[key] = service[key].trim()
      if (service.maxAgeSeconds !== '') activity.maxAgeSeconds = Number(service.maxAgeSeconds)
      if (Object.keys(activity).length) component.activity = activity
      return component
    })
    return {
      id: draft.id.trim(),
      name: draft.name.trim(),
      path: draft.path.trim(),
      stack: draft.stack
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
      group: draft.group.trim(),
      favorite: draft.favorite,
      hidden: draft.hidden,
      quiet: draft.quiet,
      archived: draft.archived,
      source: draft.source,
      services,
    }
  }
  async function autoSetup() {
    const project = original()
    if (!project || draft.path.trim() !== project.path || pending()) return
    setPending(true)
    setSuggestions([])
    feedback(t('Ищем настройки мониторинга…'), false, true)
    try {
      const found = await props.panel.api('/api/projects/setup', {
        method: 'POST',
        body: { projectId: project.id },
      })
      const applied: SetupSuggestion[] = []
      for (const suggestion of found) {
        const service = draft.services.find((item) => item.id === suggestion.serviceId)
        if (!service) continue
        const role = service.kind === 'discovered' ? suggestion.role : undefined
        const kind = role?.kind ?? service.kind
        const check = suggestion.probe
        const probe =
          check &&
          (kind === 'api' || kind === 'web') &&
          !service.probe &&
          (!service.port || service.port === new URL(check.url).port)
            ? check
            : undefined
        const heartbeat = kind === 'worker' && !service.heartbeat ? suggestion.heartbeat : undefined
        if (!role && !probe && !heartbeat) continue
        const detectedName =
          role &&
          !service.customName &&
          service.name === project.services.find((item) => item.id === service.id)?.name
            ? discoveredNames[role.kind]
            : undefined
        setDraft('services', (item) => item._key === service._key, {
          ...(role ? { kind } : {}),
          ...(detectedName ? { name: detectedName } : {}),
          ...(probe ? { probe: probe.url } : {}),
          ...(heartbeat ? { heartbeat: heartbeat.path, heartbeatField: heartbeat.field } : {}),
        })
        applied.push({ serviceId: service.id, role, probe, heartbeat })
      }
      setSuggestions(applied)
      feedback(
        applied.length
          ? t('Поля заполнены. Проверьте предложения и сохраните проект.')
          : t('Новых настроек по запущенным компонентам не найдено.'),
        false,
        true,
      )
    } catch (error) {
      feedback(errorMessage(error, t('Не удалось подобрать настройки мониторинга.')), true, true)
    } finally {
      setPending(false)
    }
  }
  async function recoverConflict(editor: boolean, message: string) {
    try {
      await props.panel.refreshRegistry()
    } catch {
      /* Сохраняем сообщение о конфликте и введённые поля. */
    }
    if (editor) {
      if (original()) setConflict(true)
      else setRevision(props.panel.registry()?.revision ?? null)
    }
    feedback(message, true, editor)
  }
  async function saveProject(
    project: ProjectConfig,
    expectedRevision: number | null,
    editor: boolean,
    archiving = false,
  ) {
    if (pending()) return
    setPending(true)
    feedback(t('Сохраняем настройки…'), false, editor)
    try {
      props.panel.acceptRegistry(
        await props.panel.api('/api/projects', {
          method: 'PUT',
          body: { revision: expectedRevision, project, createOnly: editor && !original() },
        }),
      )
      if (editor) props.panel.closeEditor()
      feedback(
        archiving
          ? t('Проект «{0}» {1}. Файлы и службы не менялись.', {
              '0': project.name,
              '1': project.archived ? t('перемещён в архив') : t('возвращён из архива'),
            })
          : t('Настройки «{0}» сохранены. Команды не выполнялись.', { '0': project.name }),
      )
      void props.panel.refreshSnapshot()
    } catch (error) {
      if (error instanceof ApiError && error.revisionConflict)
        await recoverConflict(
          editor,
          editor && original()
            ? t('Каталог изменился. Загрузите актуальную карточку перед сохранением.')
            : t('Каталог изменился в другой вкладке. Список обновлён; действие не повторялось.'),
        )
      else feedback(errorMessage(error, t('Не удалось сохранить настройки.')), true, editor)
      if (editor) editorBody.scrollTop = 0
    } finally {
      setPending(false)
    }
  }
  async function saveEditor(archiving = false) {
    if (pending() || conflict()) return
    const invalid = form.querySelector(':invalid')
    let section = invalid?.closest<HTMLDetailsElement>('details')
    while (section) {
      section.open = true
      section = section.parentElement?.closest<HTMLDetailsElement>('details')
    }
    if (!form.reportValidity()) return
    const project = readDraft()
    if (archiving) project.archived = !project.archived
    await saveProject(project, revision(), true, archiving)
  }
  async function removeProject(project: ProjectConfig | null, editor = false) {
    if (!project || (editor && conflict())) return
    const expectedRevision = editor ? revision() : (props.panel.registry()?.revision ?? null)
    if (
      pending() ||
      !(await props.panel.confirm({
        title: t('Удалить настройку «{0}»?', { '0': project.name }),
        get description() {
          return t(
            'Файлы и службы останутся на месте. Работающий процесс может появиться снова; чтобы исключить его из обзора, лучше скрыть проект.',
          )
        },
        get confirmLabel() {
          return t('Удалить настройку')
        },
        danger: true,
      }))
    )
      return
    setPending(true)
    feedback(t('Удаляем проект из панели…'), false, editor)
    try {
      props.panel.acceptRegistry(
        await props.panel.api(`/api/projects/${encodeURIComponent(project.id)}`, {
          method: 'DELETE',
          body: { revision: expectedRevision },
        }),
      )
      if (editor) props.panel.closeEditor()
      feedback(t('Настройка «{0}» удалена. Файлы проекта не изменялись.', { '0': project.name }))
      void props.panel.refreshSnapshot()
    } catch (error) {
      if (error instanceof ApiError && error.revisionConflict)
        await recoverConflict(
          editor,
          t('Каталог изменился в другой вкладке. Список обновлён; удаление не повторялось.'),
        )
      else feedback(errorMessage(error, t('Не удалось удалить настройку.')), true, editor)
      if (editor) editorBody.scrollTop = 0
    } finally {
      setPending(false)
    }
  }
  async function reloadEditor() {
    if (
      pending() ||
      !(await props.panel.confirm({
        get title() {
          return t('Загрузить актуальную карточку?')
        },
        get description() {
          return t('Несохранённые изменения формы будут заменены настройками из каталога.')
        },
        get confirmLabel() {
          return t('Загрузить карточку')
        },
      }))
    )
      return
    const id = original()?.id || draft.id
    try {
      const registry = await props.panel.refreshRegistry()
      fill(registry.projects.find((project) => project.id === id) || null)
    } catch (error) {
      feedback(errorMessage(error), true, true)
    }
  }
  return (
    <>
      <PageHeading id="settings-heading" title={t('Настройки')}>
        <button
          type="button"
          class="button button-primary"
          disabled={pending() || !props.panel.registry()}
          onClick={() => props.panel.openEditor()}
        >
          <Icon name="plus" />
          {t('Добавить проект')}
        </button>
      </PageHeading>
      <div class="settings-layout">
        <div class="settings-preferences">
          <MonitoringSettings panel={props.panel} />
          <MenuScaleSettings panel={props.panel} />
        </div>
        <section class="settings-catalog" aria-labelledby="settings-catalog-title">
          <header class="settings-catalog-header">
            <h2 id="settings-catalog-title">{t('Проекты')}</h2>
            <div class="settings-catalog-actions">
              <SelectControl
                label={t('Проекты в настройках')}
                value={catalogFilter()}
                disabled={pending()}
                onChange={setCatalogFilter}
                options={[
                  { value: 'current', label: t('Без архивных') },
                  { value: 'all', label: t('Все, включая архив') },
                ]}
              />
              <button
                type="button"
                class="button button-outline settings-catalog-refresh"
                aria-label={t('Обновить каталог')}
                title={t('Обновить каталог')}
                disabled={pending()}
                onClick={reload}
              >
                <Icon name="refresh" />
                <span>{t('Обновить каталог')}</span>
              </button>
            </div>
          </header>
          <Show when={t(message())}>
            <div
              class="notice action-notice"
              classList={{ 'notice-error': messageError() }}
              role="status"
            >
              {t(message())}
            </div>
          </Show>
          <div class="settings-list">
            <For
              each={projects()}
              fallback={
                <p class="settings-empty">
                  {props.panel.registry()
                    ? t(
                        'Нет проектов в этом фильтре. Выберите «Все, включая архив» или добавьте проект.',
                      )
                    : t('Загружаем каталог…')}
                </p>
              }
            >
              {(project) => (
                <article class="settings-project" classList={{ 'is-hidden': project.hidden }}>
                  <div class="settings-project-info">
                    <h3 id={`settings-project-${project.id}`}>
                      {project.favorite ? '★ ' : ''}
                      {project.name}
                    </h3>
                    <p class="project-path" title={project.path}>
                      {project.path}
                    </p>
                    <div class="settings-project-meta">
                      {[
                        project.group,
                        project.archived ? t('В архиве') : '',
                        project.hidden ? t('Скрыт') : '',
                        project.quiet ? t('Без уведомлений') : '',
                        t('Компонентов: {0}', { '0': project.services.length }),
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </div>
                  </div>
                  <div class="settings-project-actions split-actions">
                    <button
                      type="button"
                      class="button button-outline"
                      disabled={pending()}
                      aria-describedby={`settings-project-${project.id}`}
                      onClick={() => props.panel.openEditor(project.id)}
                    >
                      {t('Настроить')}
                    </button>
                    <DropdownMenu
                      open={projectMenu() === project.id}
                      onOpenChange={(open) =>
                        setProjectMenu((previous) =>
                          open ? project.id : previous === project.id ? undefined : previous,
                        )
                      }
                      placement="bottom-end"
                      gutter={6}
                      modal={false}
                    >
                      <DropdownMenu.Trigger
                        class="button button-outline icon-button settings-project-menu-trigger"
                        disabled={pending()}
                        aria-label={t('Действия с проектом')}
                        title={t('Действия с проектом')}
                        aria-describedby={`settings-project-${project.id}`}
                      >
                        <Icon name="more" />
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content class="select-menu select-listbox settings-project-menu">
                          <DropdownMenu.Item
                            class="select-option"
                            onSelect={() =>
                              void saveProject(
                                { ...unwrap(project), archived: !project.archived },
                                props.panel.registry()?.revision ?? null,
                                false,
                                true,
                              )
                            }
                          >
                            {project.archived ? t('Из архива') : t('В архив')}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator class="menu-separator" />
                          <DropdownMenu.Item
                            class="select-option settings-project-delete"
                            onSelect={() => void removeProject(project)}
                          >
                            {t('Удалить настройку')}
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu>
                  </div>
                </article>
              )}
            </For>
          </div>
        </section>
      </div>
      <Portal>
        <dialog
          ref={dialog}
          class="project-editor"
          aria-labelledby="project-editor-heading"
          onCancel={(event) => {
            if (pending()) event.preventDefault()
          }}
          onClose={() => props.panel.closeEditor()}
        >
          <form
            ref={form}
            class="project-form"
            novalidate
            onSubmit={(event) => {
              event.preventDefault()
              saveEditor()
            }}
          >
            <div class="editor-header">
              <h2 id="project-editor-heading">
                {original() ? t('Настроить {0}', { '0': original()?.name }) : t('Добавить проект')}
              </h2>
              <button
                type="button"
                class="button button-quiet"
                disabled={pending()}
                onClick={() => props.panel.closeEditor()}
              >
                {t('Закрыть')}
              </button>
            </div>
            <div ref={editorBody} class="editor-body">
              <Show when={t(editorMessage())}>
                <div
                  class="notice action-notice"
                  classList={{ 'notice-error': editorError() }}
                  role="status"
                >
                  {t(editorMessage())}
                </div>
              </Show>
              <Show when={conflict()}>
                <button
                  type="button"
                  class="button button-quiet"
                  disabled={pending()}
                  onClick={reloadEditor}
                >
                  {t('Загрузить актуальную карточку')}
                </button>
              </Show>
              <div ref={fields} class="project-fields">
                <div class="project-editor-grid">
                  <Field
                    label={t('Название проекта')}
                    name="projectName"
                    value={draft.name}
                    onInput={(value) => setDraft('name', value)}
                    disabled={pending()}
                    required
                    placeholder={t('Мой проект')}
                  />
                  <Field
                    label={t('ID проекта')}
                    name="projectId"
                    value={draft.id}
                    onInput={(value) => setDraft('id', value)}
                    disabled={pending()}
                    required
                    pattern={PROJECT_ID_PATTERN}
                    readOnly={Boolean(original())}
                    placeholder="my-project"
                  />
                  <Field
                    label={t('Папка проекта')}
                    name="projectPath"
                    value={draft.path}
                    onInput={(value) => setDraft('path', value)}
                    disabled={pending()}
                    required
                    wide
                    placeholder="/path/to/projects/my-project"
                  />
                  <Field
                    label={t('Стек')}
                    name="projectStack"
                    value={draft.stack}
                    onInput={(value) => setDraft('stack', value)}
                    disabled={pending()}
                    placeholder="Bun, TypeScript, Solid"
                    hint={t('Названия через запятую.')}
                  />
                  <Field
                    label={t('Группа')}
                    name="projectGroup"
                    value={draft.group}
                    onInput={(value) => setDraft('group', value)}
                    disabled={pending()}
                    placeholder={t('Рабочие, личные…')}
                  />
                </div>
                <div class="project-preferences">
                  <Check
                    label={t('Избранный')}
                    name="projectFavorite"
                    checked={draft.favorite}
                    onChange={(value) => setDraft('favorite', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                  <Check
                    label={t('Скрыть из обзора')}
                    name="projectHidden"
                    checked={draft.hidden}
                    onChange={(value) => setDraft('hidden', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                  <Check
                    label={t('Не присылать уведомления')}
                    name="projectQuiet"
                    checked={draft.quiet}
                    onChange={(value) => setDraft('quiet', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                </div>
              </div>
              <div class="section-heading editor-services-heading">
                <h3>
                  {t('Компоненты')}{' '}
                  <span class="editor-service-count">{draft.services.length}</span>
                </h3>
                <div class="editor-footer-actions">
                  <Show when={original()}>
                    <button
                      type="button"
                      class="button button-link"
                      disabled={
                        pending() ||
                        !props.panel.sessionReady() ||
                        draft.path.trim() !== original()?.path
                      }
                      onClick={autoSetup}
                    >
                      {t('Автонастройка мониторинга')}
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="button button-link"
                    disabled={pending()}
                    onClick={() => {
                      setDraft('services', (services) => [
                        ...services,
                        serviceDraft({ expected: 'manual' }),
                      ])
                      editorBody
                        .querySelector<HTMLInputElement>('.service-editor:last-child input')
                        ?.focus()
                    }}
                  >
                    {t('Добавить компонент')}
                  </button>
                </div>
              </div>
              <Show when={suggestions().length}>
                <ul class="notice">
                  <For each={suggestions()}>
                    {(suggestion) => (
                      <li>
                        <strong>
                          {draft.services.find((service) => service.id === suggestion.serviceId)
                            ?.name ?? suggestion.serviceId}
                        </strong>
                        <Show when={suggestion.role}>
                          {(role) => (
                            <>
                              {' '}
                              · {role().kind} (
                              {role().manifest ?? role().source ?? t('Команда процесса')})
                            </>
                          )}
                        </Show>
                        <Show when={suggestion.probe}>
                          {(probe) => (
                            <>
                              {' '}
                              · {probe().url} (HTTP {probe().status}, {probe().source})
                            </>
                          )}
                        </Show>
                        <Show when={suggestion.heartbeat}>
                          {(heartbeat) => (
                            <>
                              {' '}
                              · {heartbeat().path} ({heartbeat().field},{' '}
                              <time dateTime={heartbeat().at}>
                                {new Date(heartbeat().at).toLocaleTimeString(localeTag())}
                              </time>
                              )
                            </>
                          )}
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <div class="service-fields">
                <For each={draft.services}>
                  {(service) => (
                    <ServiceEditor
                      service={() => service}
                      pending={pending}
                      onChange={(name, value) =>
                        setDraft(
                          'services',
                          (item) => item._key === service._key,
                          (item) => ({ ...item, [name]: value }),
                        )
                      }
                      onRemove={() =>
                        setDraft('services', (services) =>
                          services.filter((item) => item._key !== service._key),
                        )
                      }
                    />
                  )}
                </For>
              </div>
            </div>
            <div class="editor-footer">
              <span class="editor-save-hint">{t('Меняются только настройки панели.')}</span>
              <div class="editor-footer-actions">
                <Show when={original()}>
                  <button
                    type="button"
                    class="button button-link"
                    disabled={pending() || conflict()}
                    onClick={() => saveEditor(true)}
                  >
                    {draft.archived ? t('Из архива') : t('В архив')}
                  </button>
                  <button
                    type="button"
                    class="button button-danger"
                    disabled={pending() || conflict()}
                    onClick={() => removeProject(original(), true)}
                  >
                    {t('Удалить проект')}
                  </button>
                </Show>
                <button
                  type="submit"
                  class="button button-primary"
                  disabled={pending() || conflict()}
                >
                  {t('Сохранить')}
                </button>
              </div>
            </div>
          </form>
        </dialog>
      </Portal>
    </>
  )
}
