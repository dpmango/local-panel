import { expect, test } from 'bun:test'

import { allowedRequest, validMutation } from '../src/server.ts'

test('local API rejects cross-origin and DNS-rebinding requests', () => {
  const make = (headers: Record<string, string>) =>
    new Request('http://127.0.0.1:8480/api/snapshot', { headers })
  expect(allowedRequest(make({ Host: '127.0.0.1:8480' }), 8480)).toBe(true)
  expect(
    allowedRequest(make({ Host: 'localhost:8480', Origin: 'http://localhost:8480' }), 8480),
  ).toBe(true)
  expect(allowedRequest(make({ Host: 'evil.example:8480' }), 8480)).toBe(false)
  expect(
    allowedRequest(make({ Host: '127.0.0.1:8480', Origin: 'https://evil.example' }), 8480),
  ).toBe(false)
  expect(
    allowedRequest(make({ Host: '127.0.0.1:8480', 'Sec-Fetch-Site': 'cross-site' }), 8480),
  ).toBe(false)
  const navigation = new Request('http://127.0.0.1:8480/', {
    headers: {
      Host: '127.0.0.1:8480',
      Origin: 'chrome-extension://test',
      'Sec-Fetch-Site': 'cross-site',
    },
  })
  expect(allowedRequest(navigation, 8480)).toBe(true)
})

test('mutations require the current session token and exact same origin', () => {
  const make = (headers: Record<string, string>) =>
    new Request('http://127.0.0.1:8480/api/control', { method: 'POST', headers })
  expect(
    validMutation(make({ origin: 'http://127.0.0.1:8480', 'x-panel-token': 'secret' }), 'secret'),
  ).toBe(true)
  expect(validMutation(make({ origin: 'http://127.0.0.1:8480' }), 'secret')).toBe(false)
  expect(
    validMutation(make({ origin: 'https://other.example', 'x-panel-token': 'secret' }), 'secret'),
  ).toBe(false)
  expect(validMutation(make({ 'x-panel-token': 'secret' }), 'secret')).toBe(false)
  expect(
    validMutation(make({ origin: 'http://127.0.0.1:8480', 'x-panel-token': 'éééééé' }), 'secret'),
  ).toBe(false)
})
