import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Local Panel',
  description: 'A local macOS dashboard for development projects, processes, ports, and logs.',
  base: process.env.DOCS_BASE || '/',
  vite: { envDir: false },
  locales: {
    root: {
      label: 'English', lang: 'en',
      themeConfig: {
        nav: [{ text: 'Guide', link: '/guide/getting-started' }, { text: 'Development', link: '/guide/development' }],
        sidebar: [{ text: 'User guide', items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Using the interface', link: '/guide/interface' },
          { text: 'Monitoring and history', link: '/guide/monitoring' },
          { text: 'macOS integration', link: '/guide/macos' },
          { text: 'Versions & CVE', link: '/guide/software' },
          { text: 'Troubleshooting', link: '/guide/troubleshooting' },
        ] }, { text: 'Contributors', items: [
          { text: 'Development', link: '/guide/development' },
          { text: 'Publishing documentation', link: '/guide/publishing' },
        ] }],
      },
    },
    ru: {
      label: 'Русский', lang: 'ru',
      description: 'Локальная панель macOS для проектов, процессов, портов и логов.',
      themeConfig: {
        nav: [{ text: 'Руководство', link: '/ru/getting-started' }, { text: 'Контракт API', link: '/api' }],
        sidebar: [{ text: 'Руководство', items: [
          { text: 'Быстрый старт', link: '/ru/getting-started' },
          { text: 'Полное руководство', link: '/ru/guide' },
          { text: 'Контракт API', link: '/api' },
          { text: 'Метрики worker', link: '/outreach-worker-tasks' },
        ] }],
        outline: { label: 'На этой странице' },
        docFooter: { prev: 'Предыдущая страница', next: 'Следующая страница' },
        darkModeSwitchLabel: 'Оформление', lightModeSwitchTitle: 'Светлая тема', darkModeSwitchTitle: 'Тёмная тема',
        sidebarMenuLabel: 'Меню', returnToTopLabel: 'Наверх', langMenuLabel: 'Выбрать язык',
      },
    },
  },
  themeConfig: {
    outline: { level: [2, 3] },
    search: { provider: 'local', options: { locales: {
      ru: { translations: {
        button: { buttonText: 'Поиск', buttonAriaLabel: 'Поиск по документации' },
        modal: {
          displayDetails: 'Показать подробности', resetButtonTitle: 'Очистить поиск', backButtonTitle: 'Назад',
          noResultsText: 'Ничего не найдено по запросу',
          footer: { selectText: 'выбрать', navigateText: 'перейти', closeText: 'закрыть' },
        },
      } },
    } } },
  },
});
