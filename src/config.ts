import { realpath, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, resolve, sep } from 'node:path'

import { PanelError } from './errors.ts'
import { PROJECT_ID_PATTERN } from './types.ts'
import type {
  ActivityConfig,
  Expected,
  ExternalPrometheusConfig,
  ExternalServerConfig,
  ProjectConfig,
  ServiceConfig,
} from './types.ts'

const EXPECTED = new Set<Expected>(['running', 'stopped', 'manual'])
const SLUG = new RegExp(`^${PROJECT_ID_PATTERN}$`)
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function object(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PanelError(message)
  return value as Record<string, unknown>
}
function text(value: unknown, label: string, limit: number, optional = false): string | undefined {
  if (optional && (value === undefined || value === '')) return undefined
  if (typeof value !== 'string') throw new PanelError(`Проверь поле «${label}»`)
  const result = value.trim()
  if (optional && !result) return undefined
  if (!result || result.length > limit || /[\x00-\x1f\x7f]/.test(result))
    throw new PanelError(`Проверь поле «${label}»`)
  return result
}
function flag(value: unknown, label: string): boolean {
  if (value === undefined) return false
  if (typeof value !== 'boolean') throw new PanelError(`Проверь поле «${label}»`)
  return value
}
function slug(value: unknown, label: string): string {
  const result = text(value, label, 80)!
  if (!SLUG.test(result))
    throw new PanelError(`Поле «${label}»: латинские строчные буквы, цифры и дефис`)
  return result
}

export function validateExternalServer(input: unknown): ExternalServerConfig {
  const config = object(input, 'Expected an external server object')
  const host = text(config.host, 'host', 253)!
  const user = text(config.user, 'user', 64)!
  const port = config.port ?? 22
  const identityFile = text(config.identityFile, 'identityFile', 1024, true)
  if (!isIP(host) && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host))
    throw new PanelError('Expected an SSH hostname or IP address')
  if (!/^[a-z_][a-z0-9_.-]*$/i.test(user)) throw new PanelError('Invalid SSH user')
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new PanelError('Expected an SSH port between 1 and 65535')
  if (identityFile && (!isAbsolute(identityFile) || !noEnv(identityFile)))
    throw new PanelError('Expected an absolute SSH identity file path')
  let prometheus: ExternalPrometheusConfig | undefined
  if (config.prometheus !== undefined) {
    const source = object(config.prometheus, 'Expected a Prometheus source object')
    const instance = text(source.instance, 'Prometheus instance', 253)!
    const sourcePort = source.port ?? 9090
    const servicePrefix = text(source.servicePrefix, 'Prometheus service prefix', 80, true)
    if (
      typeof sourcePort !== 'number' ||
      !Number.isInteger(sourcePort) ||
      sourcePort < 1 ||
      sourcePort > 65535
    )
      throw new PanelError('Expected a Prometheus port between 1 and 65535')
    if (servicePrefix && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(servicePrefix))
      throw new PanelError('Invalid Prometheus service metric prefix')
    prometheus = { instance, port: sourcePort, servicePrefix }
  }
  if (!Array.isArray(config.units) || !config.units.length || config.units.length > 32)
    throw new PanelError('Expected between 1 and 32 systemd services')
  const units = config.units.map((value) => {
    const unit = object(value, 'Expected a systemd service object')
    const id = text(unit.id, 'unit id', 128)!
    if (!/^[a-z0-9][a-z0-9_.@:-]*\.service$/i.test(id))
      throw new PanelError('Expected a systemd .service unit name')
    const prometheusLabel = text(unit.prometheusLabel, 'Prometheus service label', 128, true)
    if (prometheusLabel && !prometheus?.servicePrefix)
      throw new PanelError('Prometheus service labels require a service metric prefix')
    return { id, name: text(unit.name, 'unit name', 120, true) ?? id, prometheusLabel }
  })
  if (new Set(units.map((unit) => unit.id)).size !== units.length)
    throw new PanelError('Systemd service names must be unique')
  return {
    id: slug(config.id, 'server id'),
    projectId: slug(config.projectId, 'project id'),
    name: text(config.name, 'server name', 120)!,
    host,
    user,
    port,
    identityFile,
    dashboardUrl: localUrl(config.dashboardUrl, 'Grafana'),
    prometheus,
    units,
  }
}

function localUrl(value: unknown, label: string): string | undefined {
  const result = text(value, label, 1024, true)
  if (result === undefined) return undefined
  let url: URL
  try {
    url = new URL(result)
  } catch {
    throw new PanelError(`Проверь поле «${label}»`)
  }
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new PanelError(
      `Поле «${label}»: только локальный HTTP-адрес 127.0.0.1 без ключей и параметров`,
    )
  }
  return url.toString()
}
function within(path: string, root: string): boolean {
  return path.startsWith(root + sep)
}
export function isTaskPath(path: string, projectsRoot = resolve(homedir(), 'projects')): boolean {
  const tasks = resolve(projectsRoot, 'work/tasks')
  const actual = resolve(path)
  return actual === tasks || within(actual, tasks)
}
export function noEnv(path: string): boolean {
  return !path.split(sep).some((part) => part.toLowerCase().startsWith('.env'))
}

export function isSafeRelativePath(value: string): boolean {
  return (
    !!value &&
    value.length <= 1024 &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    !/[\x00-\x1f\x7f]/.test(value) &&
    !value
      .split('/')
      .some(
        (part) => !part || part === '.' || part === '..' || part.toLowerCase().startsWith('.env'),
      )
  )
}

async function confinedPath(
  project: string,
  value: unknown,
  label: string,
  pattern: 'heartbeat' | 'log' | false = false,
): Promise<string> {
  const path = text(value, label, 1024)!
  if (!isSafeRelativePath(path))
    throw new PanelError(`Поле «${label}»: нужен относительный путь внутри проекта, без .env`)
  const count = (path.match(/\*/g) ?? []).length
  if (
    (!pattern && count) ||
    count > 1 ||
    (count && dirname(path).includes('*')) ||
    path.includes('?') ||
    /[\[\]{}]/.test(path)
  ) {
    throw new PanelError(`Поле «${label}»: допустим один * только в имени файла`)
  }
  if (pattern === 'heartbeat' && !/\.json$/i.test(path))
    throw new PanelError('Heartbeat должен быть JSON-файлом')
  let candidate = count ? resolve(project, dirname(path)) : resolve(project, path)
  while (true) {
    try {
      const actual = await realpath(candidate)
      if ((actual !== project && !within(actual, project)) || !noEnv(actual))
        throw new PanelError(`Поле «${label}»: путь выходит за пределы проекта или ведёт к .env`)
      const info = await stat(actual)
      if (!count && candidate === resolve(project, path)) {
        if (!info.isFile()) throw new PanelError(`Поле «${label}»: нужен обычный файл`)
      } else if (!info.isDirectory()) throw new PanelError(`Поле «${label}»: проверь папку файла`)
      break
    } catch (error: any) {
      if (error instanceof PanelError) throw error
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')
        throw new PanelError(`Не удалось проверить поле «${label}»`)
      if (candidate === project) throw new PanelError(`Не удалось проверить поле «${label}»`)
      candidate = dirname(candidate)
    }
  }
  return path
}

async function activity(value: unknown, project: string): Promise<ActivityConfig | undefined> {
  if (value === undefined || value === null) return undefined
  const input = object(value, 'Проверь настройки активности')
  const result: ActivityConfig = {}
  if (input.heartbeat !== undefined && input.heartbeat !== '') {
    result.heartbeat = await confinedPath(project, input.heartbeat, 'Heartbeat', 'heartbeat')
    const field = text(input.heartbeatField ?? 'updated_at', 'Поле времени heartbeat', 80)!
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field))
      throw new PanelError('Поле времени heartbeat должно быть простым именем JSON-поля')
    result.heartbeatField = field
    const age = input.maxAgeSeconds ?? 120
    if (!Number.isInteger(age) || Number(age) < 10 || Number(age) > 86400)
      throw new PanelError('Возраст heartbeat: целое число от 10 до 86400 секунд')
    result.maxAgeSeconds = Number(age)
  }
  if (input.successLog !== undefined && input.successLog !== '') {
    result.successLog = await confinedPath(project, input.successLog, 'Лог успешных заданий', 'log')
    result.successContains = text(input.successContains, 'Признак успешного задания', 160)!
  } else if (input.successContains !== undefined && input.successContains !== '')
    throw new PanelError('Укажи лог для поиска успешных заданий')
  return result.heartbeat || result.successLog ? result : undefined
}

export async function validateProject(
  input: unknown,
  projectsRoot = resolve(homedir(), 'projects'),
): Promise<ProjectConfig> {
  const data = object(input, 'Проверь настройки проекта')
  const root = await realpath(projectsRoot)
  const pathInput = text(data.path, 'Папка проекта', 1024)!
  if (!isAbsolute(pathInput)) throw new PanelError('Укажи абсолютный путь к папке проекта')
  let path: string
  try {
    path = await realpath(pathInput)
    if (!(await stat(path)).isDirectory()) throw new Error()
  } catch {
    throw new PanelError('Папка проекта не найдена')
  }
  if (!within(path, root) || !noEnv(path))
    throw new PanelError('Папка должна находиться внутри каталога проектов')
  if (!Array.isArray(data.stack) || data.stack.length > 12)
    throw new PanelError('Укажи не более 12 технологий')
  if (!Array.isArray(data.services) || data.services.length > 32)
    throw new PanelError('Укажи не более 32 компонентов')
  const result: ProjectConfig = {
    id: slug(data.id, 'ID проекта'),
    name: text(data.name, 'Название проекта', 160)!,
    path,
    stack: [...new Set(data.stack.map((v) => text(v, 'Технология', 80)!))],
    services: [],
    source: data.source === 'discovered' ? 'discovered' : 'configured',
    favorite: flag(data.favorite, 'Избранное'),
    hidden: flag(data.hidden, 'Скрыть'),
    quiet: flag(data.quiet, 'Без уведомлений'),
    archived: flag(data.archived, 'Архив'),
    group: text(data.group, 'Группа', 80, true) ?? '',
  }
  const ids = new Set<string>(),
    labels = new Set<string>()
  let logCount = 0
  for (const raw of data.services) {
    const item = object(raw, 'Проверь настройки компонента')
    const service: ServiceConfig = {
      id: slug(item.id, 'ID компонента'),
      name: text(item.name, 'Название компонента', 160)!,
      kind: text(item.kind, 'Тип компонента', 40)!,
      runtime: text(item.runtime, 'Среда выполнения', 80)!,
    }
    if (ids.has(service.id)) throw new PanelError('ID компонентов должны различаться')
    ids.add(service.id)
    if (item.port !== undefined && item.port !== null && item.port !== '') {
      if (!Number.isInteger(item.port) || Number(item.port) < 1 || Number(item.port) > 65535)
        throw new PanelError('Порт: целое число от 1 до 65535')
      service.port = Number(item.port)
    }
    const url = localUrl(item.url, 'Адрес приложения'),
      probe = localUrl(item.probe, 'HTTP-проверка')
    if (url) service.url = url
    if (probe) service.probe = probe
    if (item.launchd !== undefined && item.launchd !== '') {
      const label = text(item.launchd, 'LaunchAgent', 160)!
      if (!LABEL.test(label) || labels.has(label))
        throw new PanelError('Проверь уникальное имя LaunchAgent')
      labels.add(label)
      service.launchd = label
    }
    service.expected = (item.expected ?? 'manual') as Expected
    if (!EXPECTED.has(service.expected))
      throw new PanelError('Проверь ожидаемое состояние компонента')
    service.control = flag(item.control, 'Управление службой')
    if (service.control && !service.launchd)
      throw new PanelError('Для управления нужен пользовательский LaunchAgent')
    if (item.logs !== undefined) {
      if (!Array.isArray(item.logs) || item.logs.length > 24)
        throw new PanelError('Укажи не более 24 источников логов')
      service.logs = []
      for (const log of item.logs) service.logs.push(await confinedPath(path, log, 'Лог', 'log'))
      service.logs = [...new Set(service.logs)]
      logCount += service.logs.length
      if (logCount > 24) throw new PanelError('Укажи не более 24 источников логов в проекте')
    }
    const settings = await activity(item.activity, path)
    if (settings) service.activity = settings
    result.services.push(service)
  }
  return result
}
