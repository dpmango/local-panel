'use client'

import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { RootProvider } from 'fumadocs-ui/provider/next'

import SearchDialog from './search'

const ru = {
  'Search(search trigger)': 'Поиск',
  'Open Search(search trigger)(aria-label)': 'Открыть поиск',
  'Search(search dialog)': 'Поиск',
  'Close Search(search dialog)(aria-label)': 'Закрыть поиск',
  'No results found(search dialog)': 'Ничего не найдено',
  'Search failed(search dialog)': 'Не удалось выполнить поиск',
  'Search failed, showing results for {query}(search dialog)':
    'Ошибка поиска, показаны результаты для {query}',
  'On this page(table of contents)': 'На этой странице',
  'No Headings(table of contents)': 'Нет заголовков',
  'Choose a language(language switcher)': 'Выбрать язык',
  'Choose a language(language switcher)(aria-label)': 'Выбрать язык',
  'Next Page(pagination)': 'Следующая страница',
  'Previous Page(pagination)': 'Предыдущая страница',
  'Toggle Theme(theme switcher)(aria-label)': 'Переключить тему',
  'Light(theme switcher)(aria-label)': 'Светлая',
  'Dark(theme switcher)(aria-label)': 'Тёмная',
  'System(theme switcher)(aria-label)': 'Системная',
  'Open Sidebar(sidebar)(aria-label)': 'Открыть меню',
  'Close Sidebar(sidebar)(aria-label)': 'Закрыть меню',
  'Collapse Sidebar(sidebar)(aria-label)': 'Свернуть меню',
  'Copy Text(code block)(aria-label)': 'Скопировать текст',
  'Copied Text(code block)(aria-label)': 'Текст скопирован',
  'Copy Anchor Link(heading anchor)(aria-label)': 'Скопировать ссылку на раздел',
  'Copied Anchor Link(heading anchor)(aria-label)': 'Ссылка скопирована',
  'Skip to Content(skip link)': 'Перейти к содержимому',
}

export function Provider({
  locale,
  alternate,
  children,
}: {
  locale: 'en' | 'ru'
  alternate: string
  children: ReactNode
}) {
  const router = useRouter()
  return (
    <RootProvider
      i18n={{
        locale,
        locales: [
          { locale: 'en', name: 'English' },
          { locale: 'ru', name: 'Русский' },
        ],
        onLocaleChange: (value) => {
          if (value !== locale) router.push(alternate)
        },
        translations: locale === 'ru' ? ru : undefined,
      }}
      search={{ SearchDialog }}
    >
      {children}
    </RootProvider>
  )
}
