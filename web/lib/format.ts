import type { Project, Service, Snapshot, ProjectFilter } from '../types.ts';
export type ResourceValue =
  | (Pick<Service, 'status' | 'cpuPercent' | 'memoryBytes' | 'pids'> & { services?: undefined })
  | (Pick<Project, 'status' | 'cpuPercent' | 'memoryBytes' | 'services'> & { pids?: undefined });
export function filterProjects(projects: Project[], mode: ProjectFilter = 'all') {
  return projects.filter(
    (project) =>
      !project.hidden &&
      (mode === 'archive' ? project.archived : !project.archived) &&
      (mode !== 'active' || project.services.some((service) => service.pids.length))
  );
}

export function isFreshSnapshot(snapshot: Snapshot | null | undefined, now = Date.now()) {
  return Boolean(
    snapshot?.scannedAt &&
    !snapshot.error &&
    now - Date.parse(snapshot.scannedAt) < Math.max(15000, (snapshot.intervalMs || 5000) * 3)
  );
}

export function formatBytes(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value < 1024 ** 2) return `${Math.round(value / 1024)} КБ`;
  if (value < 1024 ** 3) return `${Math.round(value / 1024 ** 2)} МБ`;
  return `${(value / 1024 ** 3).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ГБ`;
}

export function formatCpu(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`
    : '—';
}

function resourceColor(percent: number | null, capacity: number) {
  if (percent === null || !(capacity > 0)) return 'var(--muted)';
  const green = Math.min(100, capacity / 8),
    yellow = (capacity * 3) / 8,
    red = (capacity * 3) / 4;
  const hue =
    percent <= green
      ? 120
      : percent <= yellow
        ? 120 - (60 * (percent - green)) / (yellow - green)
        : 60 - 60 * Math.min(1, (percent - yellow) / (red - yellow));
  return `hsl(${Math.round(hue)} 60% 60%)`;
}

export function resourceMetrics(value: ResourceValue, snapshot: Snapshot | null | undefined, now = Date.now()) {
  const active = value.pids
    ? value.pids.length > 0
    : value.services.some((service) => service.pids.length);
  const available = isFreshSnapshot(snapshot, now) && value.status !== 'unknown' && active;
  const host = snapshot?.host,
    cpu = available ? value.cpuPercent : null;
  const ram = available ? (value.memoryBytes / 1024 ** 3) * 100 : null;
  const cpuText = formatCpu(cpu),
    ramText = available ? formatBytes(value.memoryBytes) : '—';
  const offset = (percent: number | null) => String(100 - Math.max(0, Math.min(100, percent ?? 0)));
  return {
    available,
    cpuText,
    ramText,
    cpuOffset: offset(cpu),
    ramOffset: offset(ram),
    cpuColor: resourceColor(cpu, (host?.cpuCount ?? NaN) * 100),
    ramColor: resourceColor(ram, ((host?.memoryBytes ?? NaN) / 1024 ** 3) * 100),
    title: available
      ? `CPU: ${cpuText} (${formatCpu(value.cpuPercent / (host?.cpuCount ?? NaN))} всех CPU Mac). RAM: ${ramText}, ${formatCpu((value.memoryBytes / (host?.memoryBytes ?? NaN)) * 100)} памяти Mac по RSS. Внешнее кольцо: 100% = 1 ядро; внутреннее: 100% = 1 ГБ. Цвет: зелёный до 1 ядра / 1 ГБ (не более 12,5% Mac), жёлтый при 37,5%, красный при 75% ресурсов Mac. Общие страницы RSS могут учитываться повторно.`
      : 'Нет текущих данных о нагрузке. Внешнее кольцо — CPU, внутреннее — RAM.',
  };
}

export function formatTime(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('ru-RU', {
        timeZone: 'Europe/Moscow',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
}

export function formatMoment(value: string | null | undefined) {
  if (!value) return 'нет данных';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'нет данных'
    : date.toLocaleString('ru-RU', {
        timeZone: 'Europe/Moscow',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

export function localUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export const readPreference = (name: string, fallback = '') => {
  try {
    return localStorage.getItem(`local-panel.${name}`) ?? fallback;
  } catch {
    return fallback;
  }
};
export const savePreference = (name: string, value: string) => {
  try {
    localStorage.setItem(`local-panel.${name}`, value);
  } catch {
    /* Хранилище может быть запрещено браузером. */
  }
};
