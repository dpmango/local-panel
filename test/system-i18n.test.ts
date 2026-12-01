import { expect, test } from 'bun:test'

import {
  localizeResponse,
  requestLocale,
  resolveLocale,
  translate,
  translateEvent,
  translateRendered,
  translateServiceName,
} from '../src/i18n.ts'
import { startServer } from '../src/server.ts'

test('language negotiation honors language order, regions and HTTP quality weights', () => {
  expect(resolveLocale(['it-IT', 'de-AT', 'en-US'])).toBe('de')
  expect(resolveLocale(['zh_Hans_CN'])).toBe('zh-CN')
  expect(resolveLocale(['pt-PT'])).toBe('pt-BR')
  expect(resolveLocale(['it'])).toBe('en')
  expect(
    requestLocale(
      new Request('http://127.0.0.1', {
        headers: { 'Accept-Language': 'ru;q=0,de;q=0.8,en;q=0.5' },
      }),
    ),
  ).toBe('de')
  expect(requestLocale(new Request('http://127.0.0.1'))).toBe('ru')
})

test('templates preserve supplied names and replacement metacharacters', () => {
  const name = '<script>$& {1} Проекты</script>'
  expect(translate('en', '{0}: требуется внимание', { 0: name })).toBe(`${name}: needs attention`)
  expect(translateRendered('en', 'Служба запущена')).toBe('Service started')
  expect(translateRendered('de', 'Порт 8480 уже занят. Второй экземпляр не запущен.')).toBe(
    'Port 8480 ist bereits belegt. Keine zweite Instanz gestartet.',
  )
  expect(translateRendered('en', 'API {1}: Нет HTTP-ответа за 1,5 секунды')).toBe(
    'API {1}: No HTTP response within 1.5 seconds',
  )
  expect(translateRendered('en', 'Проекты: API: HTTP недоступен')).toBe(
    'Проекты: API: HTTP unavailable',
  )
  expect(translateEvent('en', 'control-done', 'API: служба запущена')).toBe('API: Service started')
  expect(translateEvent('ru', 'control-done', 'API: служба запущена')).toBe('API: служба запущена')
  expect(translateEvent('de', 'control-error', 'API: Компонент не найден')).toBe(
    'API: Komponente nicht gefunden',
  )
})

test('response localization leaves project names, identifiers and untrusted log text unchanged', () => {
  const source = {
    id: 'Проект не найден',
    name: 'Проекты',
    text: 'Проект не найден',
    path: '/projects/Проекты',
    error: 'Проект не найден',
    activity: { detail: 'Свежий heartbeat' },
    services: [
      { kind: 'configured', name: 'Сборка' },
      { kind: 'discovered', name: 'Тесты · Bun' },
    ],
    events: [{ kind: 'status_changed', message: 'Проекты: остановлен → процесс работает' }],
  }
  const localized = localizeResponse(source, 'en') as typeof source
  expect(localized.id).toBe(source.id)
  expect(localized.name).toBe(source.name)
  expect(localized.text).toBe(source.text)
  expect(localized.path).toBe(source.path)
  expect(localized.error).toBe('Project not found')
  expect(localized.activity.detail).toBe('Fresh heartbeat')
  expect(localized.services[0]!.name).toBe('Сборка')
  expect(localized.services[1]!.name).toBe('Tests · Bun')
  expect(localized.events[0]!.message).toBe('Проекты: stopped → process running')
  expect(source.error).toBe('Проект не найден')
  expect(
    translateServiceName('en', { kind: 'discovered', name: 'Тесты · Bun', customName: true }),
  ).toBe('Тесты · Bun')
  expect(translateServiceName('en', { kind: 'discovered', name: 'Тесты' })).toBe('Тесты')
})

test('HTTP languages are isolated per request and keep the legacy default', async () => {
  const app = await startServer(0, { dbPath: ':memory:', seed: [], softwareNetwork: false })
  try {
    const base = `http://127.0.0.1:${app.server.port}`
    const results = await Promise.all(
      ['en', 'de', 'ru'].map(async (language) => {
        const response = await fetch(`${base}/api/history?hours=2`, {
          headers: { 'Accept-Language': language },
        })
        expect(response.status).toBe(400)
        expect(response.headers.get('content-language')).toBe(language)
        expect(response.headers.get('vary')).toBe('Accept-Language')
        return (await response.json()).error
      }),
    )
    expect(results).toEqual([
      'Choose 1, 6, 24 hours, 7 or 30 days',
      '1, 6, 24 Stunden, 7 oder 30 Tage wählen',
      'Допустимы 1, 6, 24 часа, 7 или 30 дней',
    ])
    const session = await (await fetch(`${base}/api/session`)).json()
    const headers = {
      'Accept-Language': 'en',
      'Content-Type': 'application/json',
      'X-Panel-Token': session.csrfToken,
      Origin: base,
    }
    for (const invalid of [
      { ...headers, Origin: 'http://other.example' },
      { ...headers, 'X-Panel-Token': 'expired' },
    ]) {
      const rejected = await fetch(`${base}/api/notifications`, {
        method: 'PUT',
        headers: invalid,
        body: '{"enabled":false}',
      })
      expect(rejected.status).toBe(403)
    }
    const accepted = await fetch(`${base}/api/notifications`, {
      method: 'PUT',
      headers,
      body: '{"enabled":false}',
    })
    expect(accepted.status).toBe(200)
    expect(app.notifications.report.enabled).toBe(false)
    const legacy = await fetch(`${base}/api/history?hours=2`)
    expect((await legacy.json()).error).toBe(results[2])
  } finally {
    await app.stop()
  }
}, 15000)
