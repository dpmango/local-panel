import { expect, test } from 'bun:test'

import { decodeWorkerTasks } from '../src/outreach-worker.ts'

const NOW = Date.parse('2026-11-11T12:00:00Z')
const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const stamp = (seconds: number) => new Date(NOW + seconds * 1000).toISOString()
function snapshot(): any {
  return {
    protocol: 1,
    pid: 123,
    phase: 'running',
    heartbeatAt: NOW / 1000,
    secret: 'DO_NOT_EXPOSE',
    taskMetrics: {
      schemaVersion: 1,
      sampledAt: stamp(-2),
      lastProgressAt: stamp(-30),
      activeJobs: [
        {
          id: first,
          kind: 'source.collect',
          attempt: 2,
          startedAt: stamp(-120),
          lastProgressAt: stamp(-30),
          progressKind: 'rpc_complete',
          pause: { reason: 'comment_page', until: stamp(45) },
          payload: 'DO_NOT_EXPOSE',
        },
        {
          id: second,
          kind: 'intent.classify',
          attempt: 1,
          startedAt: stamp(-10),
          lastProgressAt: stamp(-10),
          progressKind: 'started',
          pause: null,
        },
      ],
      queue: {
        sampledAt: stamp(-10),
        readyCount: 1,
        oldestReady: {
          id: '33333333-3333-4333-8333-333333333333',
          kind: 'inbox.receive',
          readySince: stamp(-70),
        },
        plannedCount: 4,
        planned: [
          { reason: 'scheduled', count: 3, until: stamp(600) },
          { reason: 'account_busy', count: 1, until: null },
        ],
      },
    },
  }
}

test('task age and progress come from the same attempt, while planned waits remain separate', () => {
  const value = decodeWorkerTasks(snapshot(), [123], NOW)
  expect(value.state).toBe('available')
  expect(value.longestJobId).toBe(first)
  expect(value.activeJobs[0]?.durationSeconds).toBe(120)
  expect(value.activeJobs[0]?.progressAgeSeconds).toBe(30)
  expect(value.activeJobs[0]?.pause?.remainingSeconds).toBe(45)
  expect(value.queue?.oldestReady?.waitSeconds).toBe(60)
  expect(value.queue?.readyCount).toBe(1)
  expect(value.queue?.plannedCount).toBe(4)
  expect(JSON.stringify(value)).not.toContain('DO_NOT_EXPOSE')
})

test('old PID, missing fields and stale samples cannot look like an idle healthy worker', () => {
  expect(decodeWorkerTasks(snapshot(), [999], NOW).state).toBe('unavailable')
  const absent = snapshot()
  delete absent.taskMetrics
  expect(decodeWorkerTasks(absent, [123], NOW).state).toBe('missing')
  const old = snapshot()
  old.taskMetrics.sampledAt = stamp(-40)
  expect(decodeWorkerTasks(old, [123], NOW).state).toBe('stale')
  const queue = snapshot()
  queue.taskMetrics.queue.sampledAt = stamp(-70)
  const value = decodeWorkerTasks(queue, [123], NOW)
  expect(value.state).toBe('available')
  expect(value.queue?.state).toBe('stale')
  expect(value.queue?.readyCount).toBeNull()
  expect(value.queue?.oldestReady).toBeNull()
  const bad = snapshot()
  bad.taskMetrics.activeJobs[0].startedAt = stamp(60)
  expect(decodeWorkerTasks(bad, [123], NOW).state).toBe('unavailable')
})

test('recovery and drain do not present a cached queue as runnable work', () => {
  const recovery = snapshot()
  recovery.phase = 'recovering'
  expect(decodeWorkerTasks(recovery, [123], NOW).state).toBe('unavailable')
  const drain = snapshot()
  drain.phase = 'draining'
  const value = decodeWorkerTasks(drain, [123], NOW)
  expect(value.activeJobs).toHaveLength(2)
  expect(value.queue).toBeNull()
  expect(value.error).toContain('новые задания не берёт')
})
