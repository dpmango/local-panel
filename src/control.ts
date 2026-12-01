import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve, sep } from 'node:path'

import { PanelError } from './errors.ts'
import { descendants, parseProcesses } from './scanner.ts'
import type { Store } from './store.ts'
import { runCommand } from './system.ts'
import type { ControlResult, ProjectConfig, ServiceConfig } from './types.ts'

const OWN_ROOT = resolve(import.meta.dir, '..')
const LABEL = /^[A-Za-z0-9._-]{1,160}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Operation = {
  operationId: string
  projectId: string
  serviceId: string
  action: 'start' | 'stop' | 'restart'
  expectedLabel?: string
}
type Agent = { path: string; args: string[] }
const inside = (path: string, root: string) => path === root || path.startsWith(root + sep)
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function ownedAgent(
  project: ProjectConfig,
  service: ServiceConfig,
  agentsDirectory = resolve(homedir(), 'Library/LaunchAgents'),
): Promise<Agent> {
  if (!service.control || !service.launchd || !LABEL.test(service.launchd))
    throw new PanelError('Управление этим компонентом не разрешено', 403)
  const root = await realpath(project.path)
  if (root === OWN_ROOT) throw new PanelError('Панель не управляет собственным процессом', 403)
  const directory = await realpath(agentsDirectory)
  const standard = resolve(directory, service.launchd + '.plist')
  const paths = await stat(standard).then(
    () => [standard],
    async () =>
      (await readdir(directory))
        .filter((n) => n.endsWith('.plist'))
        .map((n) => resolve(directory, n)),
  )
  for (const candidate of paths) {
    const actual = await realpath(candidate).catch(() => '')
    if (!actual.startsWith(directory + sep)) continue
    const info = await stat(actual).catch(() => null)
    if (!info?.isFile() || info.uid !== process.getuid!() || info.size > 256 * 1024) continue
    let plist: Record<string, any>
    try {
      plist = JSON.parse(
        await runCommand(['/usr/bin/plutil', '-convert', 'json', '-o', '-', actual]),
      )
    } catch {
      continue
    }
    if (plist.Label !== service.launchd) continue
    const args: string[] = Array.isArray(plist.ProgramArguments)
      ? plist.ProgramArguments.filter((x: unknown) => typeof x === 'string')
      : typeof plist.Program === 'string'
        ? [plist.Program]
        : []
    const cwd =
      typeof plist.WorkingDirectory === 'string'
        ? await realpath(plist.WorkingDirectory).catch(() => '')
        : ''
    if (!args.length || !cwd || !inside(cwd, root))
      throw new PanelError('Рабочая папка LaunchAgent не принадлежит этому проекту', 403)
    return { path: actual, args }
  }
  throw new PanelError('Пользовательский LaunchAgent не найден', 404)
}

async function status(label: string) {
  const text = await runCommand(
    ['/bin/launchctl', 'print', `gui/${process.getuid!()}/${label}`],
    [0, 113],
  )
  return { loaded: text.length > 0, pid: Number(text.match(/^\s*pid = (\d+)/m)?.[1]) || 0, text }
}

async function liveOwnership(project: ProjectConfig, current: Awaited<ReturnType<typeof status>>) {
  if (!current.loaded) return
  const root = await realpath(project.path)
  const liveCwd = current.text.match(/^\s*working directory = (.+)$/m)?.[1]?.trim()
  const ownedDefinition = Boolean(liveCwd && inside(await realpath(liveCwd).catch(() => ''), root))
  if (!ownedDefinition)
    throw new PanelError(
      'Загруженная служба не принадлежит этому проекту. Файл LaunchAgent мог измениться без перезагрузки.',
      403,
    )
  if (current.pid) {
    const files = await runCommand(
      ['/usr/sbin/lsof', '-a', '-p', String(current.pid), '-d', 'cwd', '-Fn'],
      [0, 1],
    )
    const cwd = files
      .split('\n')
      .find((s) => s.startsWith('n'))
      ?.slice(1)
    if (!cwd || !inside(await realpath(cwd).catch(() => ''), root))
      throw new PanelError('Не подтверждена принадлежность работающего процесса проекту', 403)
  }
}

export class Controls {
  private pending = new Map<string, { input: Operation; promise: Promise<ControlResult> }>()
  private labels = new Set<string>()
  private projects = new Set<string>()
  private descriptions = new Map<
    string,
    { at: number; result: { available: boolean; label: string | null; reason: string | null } }
  >()
  constructor(private store: Store) {}
  busy(projectId: string) {
    return this.projects.has(projectId)
  }
  async close() {
    await Promise.allSettled([...this.pending.values()].map((p) => p.promise))
  }

  async describe(project: ProjectConfig, service: ServiceConfig) {
    const key = JSON.stringify([project.path, service.launchd, service.control])
    const cached = this.descriptions.get(key)
    if (cached && Date.now() - cached.at < 15000) return cached.result
    let result
    try {
      await ownedAgent(project, service)
      await liveOwnership(project, await status(service.launchd!))
      result = { available: true, label: service.launchd!, reason: null }
    } catch (error) {
      result = {
        available: false,
        label: service.launchd ?? null,
        reason:
          error instanceof PanelError
            ? error.message
            : 'Не удалось проверить принадлежность службы',
      }
    }
    this.descriptions.set(key, { at: Date.now(), result })
    return result
  }

  execute(value: unknown): Promise<ControlResult> {
    const input = value as Operation
    if (
      !input ||
      !UUID.test(input.operationId ?? '') ||
      typeof input.projectId !== 'string' ||
      typeof input.serviceId !== 'string' ||
      !['start', 'stop', 'restart'].includes(input.action)
    )
      return Promise.reject(new PanelError('Неверная операция управления'))
    if (
      input.expectedLabel !== undefined &&
      (typeof input.expectedLabel !== 'string' || !LABEL.test(input.expectedLabel))
    )
      return Promise.reject(new PanelError('Неверная привязка службы'))
    const same = (old: Pick<Operation, 'projectId' | 'serviceId' | 'action' | 'expectedLabel'>) =>
      old.projectId === input.projectId &&
      old.serviceId === input.serviceId &&
      old.action === input.action &&
      (old.expectedLabel ?? null) === (input.expectedLabel ?? null)
    const pending = this.pending.get(input.operationId)
    if (pending)
      return same(pending.input)
        ? pending.promise
        : Promise.reject(new PanelError('Этот ID уже занят другой операцией', 409))
    const done = this.store.getOperation(input.operationId)
    if (done) {
      if (!same(done))
        return Promise.reject(new PanelError('Этот ID уже использован для другой операции', 409))
      return done.status === 'done'
        ? Promise.resolve(done)
        : Promise.reject(new PanelError(done.message, done.statusCode))
    }
    const promise = this.perform(input).finally(() => this.pending.delete(input.operationId))
    this.pending.set(input.operationId, { input, promise })
    return promise
  }

  private async perform(input: Operation): Promise<ControlResult> {
    const project = this.store.getConfigs().find((p) => p.id === input.projectId)
    const service = project?.services.find((s) => `${project.id}:${s.id}` === input.serviceId)
    if (!project || !service || !service.launchd) throw new PanelError('Компонент не найден', 404)
    if (input.expectedLabel !== undefined && input.expectedLabel !== service.launchd)
      throw new PanelError(
        'Привязка компонента изменилась. Обнови карточку и подтверди действие заново.',
        409,
      )
    const label = service.launchd
    if (this.labels.has(label) || this.projects.has(project.id))
      throw new PanelError('Операция с этим проектом уже выполняется', 409)
    this.labels.add(label)
    this.projects.add(project.id)
    let changed = false
    let claimed = false
    try {
      const agent = await ownedAgent(project, service)
      let current = await status(label)
      if (current.pid && !alive(current.pid)) current.pid = 0
      await liveOwnership(project, current)
      this.store.putOperation({
        ...input,
        status: 'pending',
        statusCode: 409,
        message:
          'Операция уже была начата, её итог не подтверждён. Проверь состояние и историю; повтор этого ID не выполняется.',
      })
      claimed = true
      this.store.addEvent({
        projectId: project.id,
        serviceId: input.serviceId,
        kind: 'control-started',
        level: 'info',
        message: `${service.name}: ${input.action === 'start' ? 'запуск' : input.action === 'stop' ? 'остановка' : 'перезапуск'} запрошен пользователем`,
      })
      if ((input.action === 'stop' || input.action === 'restart') && current.loaded) {
        const ps = parseProcesses(
          await runCommand(['/bin/ps', '-axo', 'pid=,ppid=,pcpu=,rss=,etime=,comm=']),
        )
        const oldPids = descendants(current.pid, ps)
        changed = true
        await runCommand(['/bin/launchctl', 'bootout', `gui/${process.getuid!()}/${label}`])
        const deadline = Date.now() + 10000
        while (oldPids.some(alive)) {
          if (Date.now() > deadline)
            throw new PanelError(
              'Предыдущие процессы ещё завершаются. Новый экземпляр не запущен.',
              409,
            )
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
        current = await status(label)
        if (current.loaded)
          throw new PanelError('Служба осталась загружена; результат остановки не подтверждён', 502)
      }
      if (input.action === 'stop' && service.port) {
        const listening = await runCommand(
          ['/usr/sbin/lsof', '-nP', `-iTCP:${service.port}`, '-sTCP:LISTEN', '-Fp'],
          [0, 1],
        )
        if (/^p\d+/m.test(listening))
          throw new PanelError(
            `LaunchAgent не работает, но порт ${service.port} занят внешним процессом. Этот процесс не остановлен.`,
            409,
          )
      }
      if (input.action !== 'stop' && !current.pid) {
        if (service.port) {
          const listening = await runCommand(
            ['/usr/sbin/lsof', '-nP', `-iTCP:${service.port}`, '-sTCP:LISTEN', '-Fp'],
            [0, 1],
          )
          if (/^p\d+/m.test(listening))
            throw new PanelError(
              `Порт ${service.port} уже занят. Второй экземпляр не запущен.`,
              409,
            )
        }
        changed = true
        if (!current.loaded)
          await runCommand(['/bin/launchctl', 'bootstrap', `gui/${process.getuid!()}`, agent.path])
        current = await status(label)
        if (!current.pid)
          await runCommand(['/bin/launchctl', 'kickstart', `gui/${process.getuid!()}/${label}`])
        const deadline = Date.now() + 10000
        let previous = 0,
          stable = 0
        while (stable < 2) {
          current = await status(label)
          stable = current.pid && current.pid === previous && alive(current.pid) ? stable + 1 : 0
          previous = current.pid
          if (Date.now() > deadline)
            throw new PanelError(
              'Запуск запрошен, но стабильный процесс не подтверждён. Проверь логи.',
              502,
            )
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
      }
      if (input.action !== 'stop' && (!current.pid || !alive(current.pid)))
        throw new PanelError('Служба не подтвердила работающий процесс. Проверь логи.', 502)
      const expected = input.action === 'stop' ? 'stopped' : 'running'
      this.store.setExpected(project.id, input.serviceId, expected)
      const result: ControlResult = {
        ...input,
        status: 'done',
        expected,
        message:
          input.action === 'stop'
            ? 'Служба остановлена'
            : !changed
              ? 'Служба уже работает'
              : input.action === 'restart'
                ? 'Служба перезапущена'
                : 'Служба запущена',
      }
      this.store.putOperation(result)
      this.store.addEvent({
        projectId: project.id,
        serviceId: input.serviceId,
        kind: 'control-done',
        level: 'info',
        message: `${service.name}: ${result.message.toLowerCase()}`,
      })
      return result
    } catch (error) {
      const message =
        error instanceof PanelError
          ? error.message
          : 'Не удалось подтвердить результат команды launchd. Проверь состояние и историю.'
      if (claimed)
        this.store.putOperation({
          ...input,
          status: 'failed',
          message,
          statusCode: error instanceof PanelError ? error.status : 502,
        })
      this.store.addEvent({
        projectId: project.id,
        serviceId: input.serviceId,
        kind: 'control-error',
        level: 'error',
        message: `${service.name}: ${message}`,
      })
      throw error instanceof PanelError ? error : new PanelError(message, 502)
    } finally {
      this.labels.delete(label)
      this.projects.delete(project.id)
    }
  }
}
