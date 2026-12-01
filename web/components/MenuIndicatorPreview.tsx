import { createMemo, Show } from 'solid-js'

import { t } from '../i18n.ts'
import { filterProjects, formatBytes, formatCpu, isFreshSnapshot } from '../lib/format.ts'
import type { MenuScale, PanelProps } from '../types.ts'
import { InfoTip } from './ui.tsx'

const gib = 1024 ** 3

function MeterArc(props: {
  path: string
  inner: string
  value?: number
  capacity?: number
  scale: number
}) {
  const fill = () =>
    props.value !== undefined && Number.isFinite(props.scale) && props.scale > 0
      ? Math.min(1, Math.max(0, props.value / props.scale))
      : 0
  const overflow = () => {
    const { value, capacity, scale } = props
    if (fill() !== 1 || value === undefined || !capacity || capacity <= 0 || value <= scale)
      return 0
    const red = capacity * 0.75
    return value >= red ? 1 : (value - scale) / (red - scale)
  }
  const color = () => {
    if (!overflow()) return 'currentColor'
    const share = props.value! / props.capacity!
    return share >= 0.75 ? 'var(--red)' : share >= 0.375 ? 'var(--amber)' : 'var(--green)'
  }
  return (
    <g stroke={color()}>
      <path d={props.path} class="menu-preview-track" stroke-width="1.4" />
      <Show when={fill() > 0}>
        <path d={props.path} pathLength="1" stroke-width="2" stroke-dasharray={`${fill()} 1`} />
      </Show>
      <Show when={overflow() > 0}>
        <path
          d={props.inner}
          pathLength="1"
          stroke-width="1.55"
          stroke-dasharray={`${overflow()} 1`}
        />
      </Show>
    </g>
  )
}

export function MenuIndicatorPreview(props: PanelProps & { scale: MenuScale }) {
  const load = createMemo(() => {
    const panel = props.panel
    if (panel.route().view !== 'settings' || !panel.connected()) return
    const snapshot = panel.snapshot()
    const now = panel.now()
    if (
      !snapshot?.scannedAt ||
      !isFreshSnapshot(snapshot, now) ||
      Date.parse(snapshot.scannedAt) > now + 5000
    )
      return
    const known = filterProjects(snapshot.projects).filter(
      (project) => project.status !== 'unknown',
    )
    if (!known.length) return
    let cpu = 0,
      bytes = 0
    for (const project of known) {
      if (!project.services.some((service) => service.pids.length)) continue
      cpu += project.cpuPercent
      bytes += project.memoryBytes
    }
    return { cpu, bytes, memoryGiB: bytes / gib, host: snapshot.host }
  })
  const label = () =>
    load()
      ? t('Сверху CPU: {0}. Снизу RAM: {1}.', {
          0: formatCpu(load()?.cpu),
          1: formatBytes(load()?.bytes),
        })
      : t('Нет свежих данных')
  return (
    <div class="heading-title">
      <svg
        class="menu-indicator-preview"
        viewBox="0 0 20 20"
        fill="none"
        stroke-linecap="round"
        role="img"
        aria-label={label()}
      >
        <title>{label()}</title>
        <MeterArc
          path="M2.56 8.01 A7.7 7.7 0 0 1 17.44 8.01"
          inner="M5.41 8.77 A4.75 4.75 0 0 1 14.59 8.77"
          value={load()?.cpu}
          capacity={(load()?.host?.cpuCount ?? 0) * 100}
          scale={props.scale.cpuPercent}
        />
        <MeterArc
          path="M2.56 11.99 A7.7 7.7 0 0 0 17.44 11.99"
          inner="M5.41 11.23 A4.75 4.75 0 0 0 14.59 11.23"
          value={load()?.memoryGiB}
          capacity={(load()?.host?.memoryBytes ?? 0) / gib}
          scale={props.scale.memoryGiB}
        />
        <Show when={!load()}>
          <path d="M7.5 10h5" stroke="currentColor" stroke-width="1.35" />
        </Show>
      </svg>
      <h2 id="menu-scale-title">{t('Индикатор в строке меню')}</h2>
      <InfoTip topic={t('Индикатор в строке меню')}>
        <p>{label()}</p>
        <p>{t('Задайте нагрузку, при которой внешняя дуга заполнится целиком.')}</p>
      </InfoTip>
    </div>
  )
}
