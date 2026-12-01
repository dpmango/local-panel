import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { logTimestamp, readProjectFile } from './logs.ts'
import type { WorkerTask, WorkerTasks } from './types.ts'

type WorkerBinding = { projectId: string; launchd: string }

export function readWorkerBinding(
  path = resolve(import.meta.dir, '../data/worker-adapter.json'),
): WorkerBinding | null {
  try {
    const binding = JSON.parse(readFileSync(path, 'utf8'))
    if (
      typeof binding?.projectId !== 'string' ||
      !binding.projectId.trim() ||
      typeof binding.launchd !== 'string' ||
      !binding.launchd.trim()
    )
      throw new Error('Invalid binding')
    return { projectId: binding.projectId, launchd: binding.launchd }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('Local Panel: check worker-adapter.json. Queue monitoring is disabled.')
    return null
  }
}

const TASK_STALE_MS = 30_000
const QUEUE_STALE_MS = 60_000
const CLOCK_TOLERANCE_MS = 5_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE = /^[A-Za-z0-9_.-]{1,100}$/

function missing(
  state: WorkerTasks['state'],
  error: string,
  sampledAt: string | null = null,
  age: number | null = null,
): WorkerTasks {
  return {
    state,
    error,
    sampledAt,
    sampleAgeSeconds: age,
    activeJobs: [],
    longestJobId: null,
    lastProgressAt: null,
    lastProgressAgeSeconds: null,
    queue: null,
  }
}
function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object')
  return value as Record<string, any>
}
function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1_000_000_000)
    throw new Error('Invalid count')
  return value as number
}
function code(value: unknown, job = false): string {
  if (typeof value !== 'string' || !(job ? UUID : CODE).test(value))
    throw new Error('Invalid identifier')
  return value
}
function timestamp(value: unknown, at: number, nullable = false): string | null {
  if (nullable && value == null) return null
  const stamp = typeof value === 'string' ? logTimestamp(value) : null
  if (!stamp || Date.parse(stamp) > at + CLOCK_TOLERANCE_MS) throw new Error('Invalid timestamp')
  return stamp
}
const seconds = (at: number, since: string | null) =>
  since ? Math.max(0, Math.floor((at - Date.parse(since)) / 1000)) : null

export function decodeWorkerTasks(input: unknown, pids: number[], now = Date.now()): WorkerTasks {
  try {
    const runtime = object(input)
    if (runtime.protocol !== 1 || !Number.isSafeInteger(runtime.pid) || !pids.includes(runtime.pid))
      return missing('unavailable', 'Снимок относится к другому процессу worker')
    if (runtime.phase === 'starting')
      return missing('missing', 'Worker запускается; данные задач ещё не готовы')
    if (runtime.phase === 'recovering')
      return missing(
        'unavailable',
        'Worker восстанавливает соединение с базой; текущие данные задач недоступны',
      )
    if (runtime.phase === 'stopped') return missing('unavailable', 'Worker завершает работу')
    if (!['running', 'draining', 'drained'].includes(runtime.phase))
      return missing('unavailable', 'Режим worker не распознан')
    if (runtime.taskMetrics == null)
      return missing('missing', 'Worker ещё не публикует метрики задач')
    const data = object(runtime.taskMetrics)
    if (data.schemaVersion !== 1)
      return missing('unavailable', 'Версия снимка задач не поддерживается')
    const sampledAt = timestamp(data.sampledAt, now)!
    const age = seconds(now, sampledAt)!
    if (now - Date.parse(sampledAt) > TASK_STALE_MS)
      return missing('stale', 'Снимок задач устарел; текущие значения неизвестны', sampledAt, age)
    if (!Array.isArray(data.activeJobs) || data.activeJobs.length > 8)
      throw new Error('Invalid active jobs')
    const ids = new Set<string>()
    const activeJobs: WorkerTask[] = data.activeJobs.map((value: unknown) => {
      const job = object(value)
      const id = code(job.id, true)
      if (ids.has(id)) throw new Error('Duplicate job')
      ids.add(id)
      const startedAt = timestamp(job.startedAt, Date.parse(sampledAt), true)
      const lastProgressAt = timestamp(job.lastProgressAt, Date.parse(sampledAt), true)
      if (startedAt && lastProgressAt && Date.parse(lastProgressAt) < Date.parse(startedAt))
        throw new Error('Progress precedes attempt')
      const progressKind = job.progressKind ?? null
      if (![null, 'started', 'rpc_complete', 'finished'].includes(progressKind))
        throw new Error('Invalid progress kind')
      let pause: WorkerTask['pause'] = null
      if (job.pause != null) {
        const value = object(job.pause)
        const until = timestamp(value.until, Number.POSITIVE_INFINITY)!
        if (Date.parse(until) > now)
          pause = {
            reason: code(value.reason),
            until,
            remainingSeconds: Math.max(0, Math.ceil((Date.parse(until) - now) / 1000)),
          }
      }
      return {
        id,
        kind: code(job.kind),
        attempt: count(job.attempt),
        startedAt,
        durationSeconds: seconds(now, startedAt),
        lastProgressAt,
        progressAgeSeconds: seconds(now, lastProgressAt),
        progressKind,
        pause,
      }
    })
    const longest = activeJobs
      .filter((job) => job.durationSeconds != null)
      .sort((a, b) => b.durationSeconds! - a.durationSeconds!)[0]
    const lastProgressAt = timestamp(data.lastProgressAt, Date.parse(sampledAt), true)
    let queue: WorkerTasks['queue'] = null
    if (data.queue != null && runtime.phase === 'running') {
      const raw = object(data.queue),
        at = timestamp(raw.sampledAt, Date.parse(sampledAt))!
      const stale = now - Date.parse(at) > QUEUE_STALE_MS
      const base = {
        state: stale ? ('stale' as const) : ('available' as const),
        sampledAt: at,
        sampleAgeSeconds: seconds(now, at)!,
      }
      if (stale)
        queue = { ...base, readyCount: null, oldestReady: null, plannedCount: null, planned: [] }
      else {
        if (!Array.isArray(raw.planned) || raw.planned.length > 32)
          throw new Error('Invalid planned waits')
        const readyCount = count(raw.readyCount)
        let oldestReady: NonNullable<WorkerTasks['queue']>['oldestReady'] = null
        if (raw.oldestReady != null) {
          const old = object(raw.oldestReady),
            readySince = timestamp(old.readySince, Date.parse(at))!
          oldestReady = {
            id: code(old.id, true),
            kind: code(old.kind),
            readySince,
            waitSeconds: seconds(Date.parse(at), readySince)!,
          }
        }
        if ((readyCount === 0) !== (oldestReady === null))
          throw new Error('Invalid oldest ready job')
        queue = {
          ...base,
          readyCount,
          oldestReady,
          plannedCount: count(raw.plannedCount),
          planned: raw.planned.map((value: unknown) => {
            const wait = object(value)
            return {
              reason: code(wait.reason),
              count: count(wait.count),
              until: timestamp(wait.until, Number.POSITIVE_INFINITY, true),
            }
          }),
        }
      }
    }
    const error =
      runtime.phase === 'draining' || runtime.phase === 'drained'
        ? 'Worker завершает текущие задачи для обновления; новые задания не берёт'
        : null
    return {
      state: 'available',
      sampledAt,
      sampleAgeSeconds: age,
      activeJobs,
      longestJobId: longest?.id ?? null,
      lastProgressAt,
      lastProgressAgeSeconds: seconds(now, lastProgressAt),
      queue,
      error,
    }
  } catch {
    return missing('unavailable', 'Некорректный снимок задач worker')
  }
}

export async function readOutreachWorkerTasks(
  root: string,
  pids: number[],
  now = Date.now(),
): Promise<WorkerTasks> {
  if (!pids.length) return missing('missing', 'Worker не запущен')
  try {
    const data = await readProjectFile(
      { root, path: resolve(root, '.local/runtime/worker/worker.json') },
      128 * 1024,
      false,
    )
    if (data.missing) return missing('missing', 'Снимок задач worker ещё не создан')
    return decodeWorkerTasks(JSON.parse(data.text), pids, now)
  } catch {
    return missing('unavailable', 'Не удалось прочитать снимок задач worker')
  }
}
