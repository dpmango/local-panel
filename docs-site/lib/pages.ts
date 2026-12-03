export type Locale = 'en' | 'ru'

export const pageGroups = [
  {
    title: { en: 'User guide', ru: 'Руководство' },
    pages: [
      { en: 'guide/overview', ru: 'ru/guide' },
      { en: 'guide/getting-started', ru: 'ru/getting-started' },
      { en: 'guide/interface', ru: 'ru/interface' },
      { en: 'guide/monitoring', ru: 'ru/monitoring' },
      { en: 'guide/external-servers', ru: 'ru/external-servers' },
      { en: 'guide/macos', ru: 'ru/macos' },
      { en: 'guide/software', ru: 'ru/software' },
      { en: 'guide/troubleshooting', ru: 'ru/troubleshooting' },
    ],
  },
  {
    title: { en: 'Reference', ru: 'Справочник' },
    pages: [
      { en: 'guide/api', ru: 'api' },
      { en: 'guide/worker-tasks', ru: 'worker-tasks' },
    ],
  },
  {
    title: { en: 'Contributors', ru: 'Разработчикам' },
    pages: [
      { en: 'guide/development', ru: 'ru/development' },
      { en: 'guide/publishing', ru: 'ru/publishing' },
    ],
  },
]

export const pagePairs = [{ en: '', ru: 'ru' }, ...pageGroups.flatMap((group) => group.pages)]

export function pageLocale(slugs: string[] = []): Locale {
  const path = slugs.join('/')
  return pagePairs.some((pair) => pair.ru === path) ? 'ru' : 'en'
}

export function alternatePage(slugs: string[], locale: Locale): string {
  const path = slugs.join('/')
  const pair = pagePairs.find((pair) => pair.en === path || pair.ru === path)
  if (!pair) throw new Error(`Documentation page has no translation pair: ${path}`)
  return '/' + pair[locale]
}
