import { createSignal } from 'solid-js'

import {
  locales,
  resolveLocale,
  translate,
  translateEvent,
  translateRendered,
  translateServiceName,
} from '../src/i18n.ts'
import type { Locale } from '../src/i18n.ts'

export const supportedLocales: ReadonlyArray<{ value: Locale; label: string; flag: string }> = [
  { value: 'en', label: 'English', flag: '🇬🇧' },
  { value: 'de', label: 'Deutsch', flag: '🇩🇪' },
  { value: 'fr', label: 'Français', flag: '🇫🇷' },
  { value: 'es', label: 'Español', flag: '🇪🇸' },
  { value: 'zh-CN', label: '简体中文', flag: '🇨🇳' },
  { value: 'ja', label: '日本語', flag: '🇯🇵' },
  { value: 'ru', label: 'Русский', flag: '🇷🇺' },
  { value: 'pt-BR', label: 'Português (Brasil)', flag: '🇧🇷' },
]

export function initialLocale(languages: readonly string[], saved: string | null = null): Locale {
  return saved && locales.includes(saved as Locale) ? (saved as Locale) : resolveLocale(languages)
}
function readLanguage() {
  try {
    return localStorage.getItem('local-panel.language')
  } catch {
    return null
  }
}
const [language, updateLanguage] = createSignal<Locale>(
  initialLocale(
    typeof document === 'undefined'
      ? ['ru']
      : navigator.languages?.length
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : [],
    readLanguage(),
  ),
)
export const locale = language
export const localeTag = () => (locale() === 'en' ? 'en-US' : locale())
export function setLocale(value: string) {
  if (!locales.includes(value as Locale)) return
  updateLanguage(value as Locale)
  try {
    localStorage.setItem('local-panel.language', value)
  } catch {
    /* Storage may be disabled. */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = value
}
export function t(message: string | null | undefined, params?: Record<string, unknown>): string {
  if (!message) return ''
  return params
    ? translate(
        locale(),
        message,
        Object.fromEntries(
          Object.entries(params).map(([key, value]) => [key, String(value ?? '')]),
        ),
      )
    : translateRendered(locale(), message)
}

export const tEvent = (event: { kind: unknown; message: string }) =>
  translateEvent(locale(), event.kind, event.message)
export const tService = (
  service: { kind: string; name: string; customName?: boolean } | null | undefined,
) => (service ? translateServiceName(locale(), service) : '')
