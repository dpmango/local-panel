import { expect, test } from 'bun:test'

import { startServer } from '../src/server.ts'

test('HTTP mutations enforce origin, session token and bounded JSON before changing settings', async () => {
  const app = await startServer(0, { dbPath: ':memory:', seed: [], softwareNetwork: false })
  const base = `http://127.0.0.1:${app.server.port}`
  try {
    const { csrfToken } = await (await fetch(`${base}/api/session`)).json()
    const mutate = (headers: Record<string, string>, body = '{"enabled":false}') =>
      fetch(`${base}/api/notifications`, { method: 'PUT', headers, body })
    const headers = { Origin: base, 'X-Panel-Token': csrfToken, 'Content-Type': 'application/json' }
    expect((await mutate({ ...headers, Origin: 'http://other.example' })).status).toBe(403)
    expect((await mutate({ ...headers, 'X-Panel-Token': 'expired' })).status).toBe(403)
    expect((await mutate({ ...headers, 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await mutate(headers, '{')).status).toBe(400)
    expect(
      (await mutate(headers, JSON.stringify({ enabled: false, padding: 'x'.repeat(65536) })))
        .status,
    ).toBe(413)
    expect((await mutate(headers)).status).toBe(200)
    expect(app.notifications.report.enabled).toBe(false)
  } finally {
    await app.stop()
  }
}, 15000)

test('legacy snapshot events release connections so other local requests can complete', async () => {
  const app = await startServer(0, { dbPath: ':memory:', seed: [], softwareNetwork: false })
  const base = `http://127.0.0.1:${app.server.port}`
  try {
    const snapshots = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const response = await fetch(`${base}/api/events`, { signal: AbortSignal.timeout(1000) })
        expect(response.headers.get('content-type')).toBe('text/event-stream')
        const text = await response.text()
        expect(text).toContain('retry: 5000\n')
        expect(text).toContain('event: snapshot\n')
        return JSON.parse(text.split('data: ')[1]!.trim())
      }),
    )
    expect(
      snapshots.every((value) => Array.isArray(value.projects) && Array.isArray(value.ports)),
    ).toBe(true)
    expect(app.monitor.subscribers.size).toBe(0)
    const response = await fetch(`${base}/api/history?hours=1`, {
      signal: AbortSignal.timeout(1000),
    })
    expect(response.status).toBe(200)
    expect((await response.json()).events).toBeArray()
  } finally {
    await app.stop()
  }
}, 15000)
