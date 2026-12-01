import { Popover } from '@kobalte/core/popover'
import type { JSX } from 'solid-js'
import { createEffect, createMemo, createSignal, onCleanup, Show } from 'solid-js'

import { t } from '../i18n.ts'
import type { ResourceValue } from '../lib/format.ts'
import { resourceMetrics } from '../lib/format.ts'
import type { Snapshot } from '../types.ts'

const paths: Record<string, string> = {
  'chevron-down': 'm5 8 5 5 5-5',
  check: 'm4 10 4 4 8-8',
  external: 'M10 3h7v7M17 3l-9 9M7 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3',
  logs: 'M5 4h10v12H5zM8 8h4M8 11h4',
  settings: 'M7 3h6l1 3 3 1v6l-3 1-1 3H7l-1-3-3-1V7l3-1 1-3zm3 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  bell: 'M5 8a5 5 0 0 1 10 0v5l2 2H3l2-2V8zm3 9h4',
  plus: 'M10 3v14M3 10h14',
  copy: 'M7 3h10v11H7zM3 7v10h10',
  download: 'M10 3v10m-4-4 4 4 4-4M3 14v3h14v-3',
  edit: 'm4 13-1 4 4-1L17 6l-3-3L4 13zm8-8 3 3',
  search: 'M14.5 8.8a5.7 5.7 0 1 1-11.4 0 5.7 5.7 0 0 1 11.4 0Zm-1.3 4.4L17 17',
  refresh: 'M16.5 8A6.7 6.7 0 1 0 17 11m-.5-3V3m0 5h-5',
  more: 'M4 10h.1m5.9 0h.1m5.9 0h.1',
  info: 'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM10 9v4.5m0-7h.01',
}

export function Icon(props: { name: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d={paths[props.name] || paths.logs}
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

export function PageHeading(props: {
  id: string
  title: string
  context?: JSX.Element
  children?: JSX.Element
}) {
  return (
    <header class="page-heading">
      <div class="heading-title">
        <h1 id={props.id}>{props.title}</h1>
        {props.context}
      </div>
      {props.children}
    </header>
  )
}

export function InfoTip(props: { topic: string; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false)
  const label = () => `${t('Подробнее')} · ${props.topic}`
  createEffect(() => {
    if (!open()) return
    const close = () => setOpen(false)
    window.addEventListener('hashchange', close)
    onCleanup(() => window.removeEventListener('hashchange', close))
  })
  return (
    <Popover
      open={open()}
      onOpenChange={setOpen}
      placement="bottom-start"
      gutter={8}
      overflowPadding={12}
    >
      <Popover.Trigger class="info-trigger" aria-label={label()}>
        <Icon name="info" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="info-popover">
          <Popover.Title class="sr-only">{props.topic}</Popover.Title>
          <Popover.Description as="div">{props.children}</Popover.Description>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}

export function createResourceHighlight<Id extends string>() {
  const [hovered, setHovered] = createSignal<Id | null>(null)
  const [focused, setFocused] = createSignal<Id | null>(null)
  return {
    active: () => hovered() ?? focused(),
    hover: (id: Id | null) => setHovered(() => id),
    focus: (id: Id | null) => setFocused(() => id),
  }
}

export function ResourceSegment(props: {
  percent: number
  color: string | undefined
  active: boolean
  label: string
  controls?: string
  onHover(active: boolean): void
  onFocus(active: boolean): void
  onOpen(): void
}) {
  return (
    <button
      type="button"
      class="resource-segment"
      classList={{ 'is-active': props.active }}
      style={{ width: `${props.percent}%`, '--segment-color': props.color }}
      title={props.label}
      aria-label={props.label}
      aria-controls={props.controls}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
      onFocus={() => props.onFocus(true)}
      onBlur={() => props.onFocus(false)}
      onClick={() => props.onOpen()}
    />
  )
}

export function ResourceIndicator(props: {
  value: ResourceValue
  snapshot: Snapshot | null
  now: number
}) {
  const metrics = createMemo(() => resourceMetrics(props.value, props.snapshot, props.now))
  return (
    <span
      class="load-indicator"
      classList={{ 'is-unavailable': !metrics().available }}
      title={metrics().title}
      role="img"
      aria-label={metrics().title}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" class="load-rings">
        <circle cx="12" cy="12" r="10" stroke-width="2" fill="none" class="load-ring-track" />
        <circle
          cx="12"
          cy="12"
          r="10"
          stroke-width="2"
          fill="none"
          class="load-ring-cpu"
          stroke={metrics().cpuColor}
          pathLength="100"
          stroke-dasharray="100"
          stroke-dashoffset={metrics().cpuOffset}
          transform="rotate(-90 12 12)"
        />
        <circle cx="12" cy="12" r="6.5" stroke-width="2" fill="none" class="load-ring-track" />
        <circle
          cx="12"
          cy="12"
          r="6.5"
          stroke-width="2"
          fill="none"
          class="load-ring-ram"
          stroke={metrics().ramColor}
          pathLength="100"
          stroke-dasharray="100"
          stroke-dashoffset={metrics().ramOffset}
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span class="load-readings">
        <span class="load-reading">
          <span class="load-value">{metrics().cpuText}</span>
          <span class="load-label">CPU</span>
        </span>
        <span class="load-reading">
          <span class="load-value">{metrics().ramText}</span>
          <span class="load-label">RAM</span>
        </span>
      </span>
    </span>
  )
}

const projectStates: Record<string, [string, string]> = {
  running: ['Работает', 'good'],
  partial: ['Требует внимания', 'warning'],
  stopped: ['Остановлен', 'error'],
  unknown: ['Нет данных', 'muted'],
}
const serviceStates: Record<string, [string, string]> = {
  responding: ['HTTP доступен', 'good'],
  listening: ['Порт открыт', 'quiet'],
  running: ['Процесс работает', 'good'],
  stopped: ['Выключен', 'muted'],
  unavailable: ['Не отвечает', 'warning'],
  unknown: ['Нет данных', 'muted'],
}

export function Status(props: { status: string; service?: boolean }) {
  const state = () =>
    (props.service ? serviceStates : projectStates)[props.status] || projectStates.unknown
  return (
    <span class={`project-status tone-${state()[1]}`}>
      <span class="status-dot" />
      {t(state()[0])}
    </span>
  )
}

export function Notice(props: { children?: JSX.Element; error?: boolean }) {
  return (
    <Show when={props.children}>
      <div
        class={`notice${props.error ? 'notice-error' : ''}`}
        role={props.error ? 'alert' : 'status'}
      >
        {props.children}
      </div>
    </Show>
  )
}
