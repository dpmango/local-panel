import de from '../locales/system-de.json'
import en from '../locales/system-en.json'
import es from '../locales/system-es.json'
import fr from '../locales/system-fr.json'
import ja from '../locales/system-ja.json'
import pt from '../locales/system-pt-BR.json'
import zh from '../locales/system-zh-CN.json'
import webDe from '../locales/web-de.json'
import webEn from '../locales/web-en.json'
import webEs from '../locales/web-es.json'
import webFr from '../locales/web-fr.json'
import webJa from '../locales/web-ja.json'
import webPt from '../locales/web-pt-BR.json'
import webRu from '../locales/web-ru.json'
import webZh from '../locales/web-zh-CN.json'

export const locales = ['en', 'ru', 'zh-CN', 'de', 'es', 'fr', 'ja', 'pt-BR'] as const
export type Locale = (typeof locales)[number]
export type TranslationParams = Record<string, string | number>
const catalogs: Record<string, Record<string, string>> = {
  en: { ...en, ...webEn },
  de: { ...de, ...webDe },
  es: { ...es, ...webEs },
  fr: { ...fr, ...webFr },
  ja: { ...ja, ...webJa },
  'pt-BR': { ...pt, ...webPt },
  'zh-CN': { ...zh, ...webZh },
  ru: webRu,
}

export function resolveLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const tag = language.trim().replace(/_/g, '-').toLowerCase()
    const exact = locales.find((locale) => locale.toLowerCase() === tag)
    if (exact) return exact
    const base = tag.split('-')[0]
    const match = locales.find((locale) => locale.split('-')[0] === base)
    if (match) return match
  }
  return 'en'
}

export function translate(locale: string, message: string, params: TranslationParams = {}): string {
  const value =
    catalogs[locale]?.[message] ?? (locale === 'ru' ? message : (catalogs.en![message] ?? message))
  return value.replace(/\{([\w]+)\}/g, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  )
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const templates = Object.keys(catalogs.en!)
  .filter((key) => /\{\w+\}/.test(key))
  .map((key) => {
    const names: string[] = []
    let cursor = 0,
      pattern = '^'
    for (const match of key.matchAll(/\{(\w+)\}/g)) {
      pattern += escapePattern(key.slice(cursor, match.index)) + '([\\s\\S]*?)'
      names.push(match[1]!)
      cursor = match.index! + match[0].length
    }
    pattern += escapePattern(key.slice(cursor)) + '$'
    return { key, names, pattern: new RegExp(pattern), weight: key.replace(/\{\w+\}/g, '').length }
  })
  .sort((a, b) => b.weight - a.weight)

export function translateRendered(locale: string, message: string): string {
  if (Object.hasOwn(catalogs[locale] ?? {}, message) || Object.hasOwn(catalogs.en!, message))
    return translate(locale, message)
  if (locale === 'ru') return message
  for (const template of templates) {
    const match = template.pattern.exec(message)
    if (match) {
      const params = Object.fromEntries(
        template.names.map((name, index) => [name, match[index + 1]!]),
      )
      if (template.key === '{0}: {1} запрошен пользователем')
        params['1'] = translate(locale, params['1']!)
      if (/^[Пп]оле «\{0\}»|поле «\{0\}»/.test(template.key))
        params['0'] = translate(locale, params['0']!)
      return translate(locale, template.key, params)
    }
  }
  const boundary = message.lastIndexOf(': ')
  if (boundary >= 0) {
    const suffix = message.slice(boundary + 2)
    const canonical = suffix.charAt(0).toUpperCase() + suffix.slice(1)
    const localized = Object.hasOwn(catalogs.en!, canonical)
      ? translate(locale, canonical)
      : translateRendered(locale, suffix)
    if (localized !== suffix) return message.slice(0, boundary + 2) + localized
  }
  return message
}

export function requestLocale(request: Request): Locale {
  const header = request.headers.get('accept-language')
  if (!header) return 'ru'
  const languages = header
    .split(',')
    .map((part, index) => {
      const [language, ...parameters] = part.trim().split(';')
      const quality = parameters.find((value) => value.trim().startsWith('q='))
      return { language: language!, quality: quality ? Number(quality.trim().slice(2)) : 1, index }
    })
    .filter((value) => value.quality > 0 && value.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
  return resolveLocale(languages.map((value) => value.language))
}

export function translateEvent(locale: string, kind: unknown, message: string): string {
  if (kind === 'status_changed') {
    const states = [
      'HTTP отвечает',
      'порт открыт',
      'процесс работает',
      'остановлен',
      'нет HTTP-ответа',
      'нет данных',
    ]
    for (const before of states)
      for (const after of states) {
        const suffix = `: ${before} → ${after}`
        if (message.endsWith(suffix))
          return (
            message.slice(0, -suffix.length) +
            `: ${translate(locale, before)} → ${translate(locale, after)}`
          )
      }
  }
  if (kind === 'issue_resolved' && message.startsWith('Проблема больше не наблюдается: ')) {
    return (
      translate(locale, 'Проблема больше не наблюдается: ') +
      translateRendered(locale, message.slice('Проблема больше не наблюдается: '.length))
    )
  }
  if (
    [
      'project_configured',
      'project_discovered',
      'project_services_discovered',
      'project_expected_changed',
    ].includes(String(kind))
  ) {
    const boundary = message.lastIndexOf('): ')
    if (boundary >= 0) {
      const tail = message.slice(boundary + 3)
      if (kind === 'project_expected_changed') {
        const separator = tail.lastIndexOf(' — ')
        if (separator >= 0)
          return (
            message.slice(0, boundary + 3) +
            tail.slice(0, separator + 3) +
            translate(locale, tail.slice(separator + 3))
          )
      } else {
        let depth = 0,
          start = 0
        const changes: string[] = []
        for (let index = 0; index < tail.length; index++) {
          if (tail[index] === '«') depth++
          if (tail[index] === '»') depth--
          if (depth === 0 && tail.slice(index, index + 2) === '; ') {
            changes.push(tail.slice(start, index))
            start = index + 2
          }
        }
        changes.push(tail.slice(start))
        return (
          message.slice(0, boundary + 3) +
          changes.map((change) => translateRendered(locale, change)).join('; ')
        )
      }
    }
  }
  return translateRendered(locale, message)
}

export function translateServiceName(
  locale: string,
  service: { kind: string; name: string; customName?: boolean },
): string {
  if (service.kind !== 'discovered' || service.customName) return service.name
  const [label, ...suffix] = service.name.split(' · ')
  if (!suffix.length && !label!.endsWith(' (фоновый)')) return service.name
  return [translateRendered(locale, label!), ...suffix].join(' · ')
}

const presentationFields = new Set([
  'message',
  'error',
  'detail',
  'reason',
  'updateError',
  'securityError',
  'cvssError',
])
export function localizeResponse(value: unknown, locale: string, field = ''): unknown {
  if (locale === 'ru') return value
  if (typeof value === 'string')
    return presentationFields.has(field) || field === 'notes'
      ? translateRendered(locale, value)
      : value
  if (Array.isArray(value)) return value.map((item) => localizeResponse(item, locale, field))
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(object).map(([key, item]) => {
        if (key === 'message' && typeof item === 'string')
          return [key, translateEvent(locale, object.kind, item)]
        if (key === 'name' && object.kind === 'discovered' && typeof item === 'string') {
          return [
            key,
            translateServiceName(locale, {
              kind: 'discovered',
              name: item,
              customName: object.customName === true,
            }),
          ]
        }
        return [key, localizeResponse(item, locale, key)]
      }),
    )
  }
  return value
}
