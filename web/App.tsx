import {
  createEffect,
  createMemo,
  createSignal,
  ErrorBoundary,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'

import { AiTools } from './components/AiTools.tsx'
import { Dashboard } from './components/Dashboard.tsx'
import { History } from './components/History.tsx'
import { Ports } from './components/Ports.tsx'
import { Projects } from './components/Projects.tsx'
import { SelectControl } from './components/SelectControl.tsx'
import { Settings } from './components/Settings.tsx'
import { Software } from './components/Software.tsx'
import { Icon } from './components/ui.tsx'
import { locale, setLocale, supportedLocales, t } from './i18n.ts'
import { formatTime, isFreshSnapshot } from './lib/format.ts'
import { createPanel } from './state.ts'
import type { ConfirmOptions, Panel, View } from './types.ts'

function Confirmation(props: { panel: Panel; options: ConfirmOptions }) {
  let dialog!: HTMLDialogElement, cancel!: HTMLButtonElement
  onMount(() => {
    dialog.showModal()
    cancel.focus({ preventScroll: true })
  })
  onCleanup(() => dialog.close())
  return (
    <dialog
      ref={dialog}
      class="confirmation-dialog"
      aria-label={t('Подтверждение: {0}', { '0': props.options.title })}
      aria-describedby="confirmation-description"
      onCancel={(event) => {
        event.preventDefault()
        props.panel.answerConfirmation(false)
      }}
    >
      <h2 class="confirmation-title">{t(props.options.title)}</h2>
      <p id="confirmation-description" class="confirmation-description">
        {t(props.options.description || props.options.message)}
      </p>
      <div class="confirmation-actions">
        <button
          ref={cancel}
          type="button"
          class="button button-link"
          onClick={() => props.panel.answerConfirmation(false)}
        >
          {t('Отмена')}
        </button>
        <button
          type="button"
          class={`button ${props.options.danger ? 'button-danger' : 'button-primary'}`}
          onClick={() => props.panel.answerConfirmation(true)}
        >
          {t(props.options.confirmLabel || 'Подтвердить')}
        </button>
      </div>
    </dialog>
  )
}

function LocalPanel() {
  const panel = createPanel()
  let viewNav!: HTMLElement
  const currentView = createMemo(() => panel.route().view)
  createEffect(() => {
    const active = viewNav.querySelector(`[data-view="${currentView()}"]`)
    if (viewNav.scrollWidth > viewNav.clientWidth)
      active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
  const selectedLanguage = () => supportedLocales.find((language) => language.value === locale())!
  createEffect(() => {
    document.documentElement.lang = locale()
  })
  const security = panel.security
  const securityLabel = () =>
    security()
      ? t('Запущенные среды с CVE: {0}; зависимости с CVE из lock-файлов: {1}', {
          '0': security()!.activeRisk.length,
          '1': security()!.lockRisk.length,
        })
      : t('CVE ещё не собраны: запущенные среды / зависимости из lock-файлов')
  const fresh = () => isFreshSnapshot(panel.snapshot(), panel.now())
  const error = () => panel.snapshot()?.error || panel.transportError()
  const connection = () =>
    !panel.visible()
      ? t('Обновление на паузе')
      : !fresh() && panel.snapshot()?.scannedAt
        ? t('Данные устарели')
        : error()
          ? t('Сбор с ошибкой')
          : !panel.snapshot()?.scannedAt
            ? t('Первый сбор…')
            : panel.connected()
              ? t('Обновляется')
              : t('Переподключение…')
  const issues = createMemo(() =>
    (panel.snapshot()?.issues || []).filter(
      (issue) =>
        !panel.snapshot()!.projects.find((project) => project.id === issue.projectId)?.hidden,
    ),
  )
  const notificationLabel = () =>
    panel.notificationReport()?.enabled
      ? t('Выключить системные уведомления')
      : t('Включить системные уведомления')
  const notificationDisabled = () =>
    !panel.sessionReady() || !panel.notificationReport()?.available || panel.notificationPending()
  const [brandIcon, setBrandIcon] = createSignal<HTMLImageElement>()
  createEffect(() => {
    const count = issues().length
    document.title = count ? `(${count}) Local Panel` : 'Local Panel'
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
    const icon = brandIcon()
    if (!count || !icon) {
      link.type = 'image/svg+xml'
      link.href = '/favicon.svg'
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 48
    const context = canvas.getContext('2d')!
    context.drawImage(icon, 0, 0, 48, 48)
    const label = count > 99 ? '99+' : String(count)
    const badgeWidth = label.length * 8 + 8
    const badgeX = 47 - badgeWidth
    context.fillStyle = '#e1a19e'
    context.beginPath()
    context.roundRect(badgeX, 34, badgeWidth, 13, 5)
    context.fill()
    context.fillStyle = '#17191d'
    context.font = 'bold 12px sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(label, badgeX + badgeWidth / 2, 40)
    link.type = 'image/png'
    link.href = canvas.toDataURL()
  })
  return (
    <div class="app-shell">
      <Show when={document.body.hasAttribute('data-demo')}>
        <div class="demo-banner">{t('Демо · Пример данных · Только чтение')}</div>
      </Show>
      <header class="topbar">
        <a class="brand" href="#/dashboard" aria-label={t('Local Panel — главная')}>
          <img
            src="/favicon.svg"
            alt=""
            width="25"
            height="25"
            onLoad={(event) => setBrandIcon(event.currentTarget)}
          />
          <span>Local Panel</span>
        </a>
        <nav ref={viewNav} class="view-nav" aria-label={t('Разделы панели')}>
          <For
            each={
              [
                ['dashboard', 'Обзор'],
                ['projects', 'Проекты'],
                ['ai', 'AI'],
                ['ports', 'Порты'],
                ['history', 'История'],
                ['software', 'Версии и CVE'],
              ] as const
            }
          >
            {(entry) => (
              <button
                type="button"
                class="view-button"
                classList={{ 'is-active': panel.route().view === entry[0] }}
                data-view={entry[0]}
                aria-pressed={panel.route().view === entry[0]}
                onClick={() => panel.navigate(entry[0])}
              >
                {t(entry[1])}
                <Show when={entry[0] === 'software'}>
                  <span
                    class="nav-count nav-cve-count"
                    role="img"
                    aria-label={securityLabel()}
                    title={securityLabel()}
                  >
                    <span classList={{ 'has-risk': Boolean(security()?.activeRisk.length) }}>
                      {security()?.activeRisk.length ?? '—'}
                    </span>
                    <span aria-hidden="true">/</span>
                    <span classList={{ 'has-risk': Boolean(security()?.lockRisk.length) }}>
                      {security()?.lockRisk.length ?? '—'}
                    </span>
                  </span>
                </Show>
              </button>
            )}
          </For>
        </nav>
        <div class="topbar-tools">
          <div
            class="connection"
            id="connection"
            classList={{
              connected: panel.visible() && panel.connected() && fresh() && !error(),
              stale: Boolean(error()) || (!fresh() && Boolean(panel.snapshot()?.scannedAt)),
            }}
            role="status"
            aria-live="polite"
            title={connection()}
          >
            <span class="connection-dot" />
            <span id="connection-text">{connection()}</span>
          </div>
          <div class="header-actions">
            <button
              id="notification-toggle"
              type="button"
              class="button button-quiet icon-button"
              aria-label={notificationLabel()}
              title={t(panel.notificationReport()?.error) || notificationLabel()}
              aria-pressed={Boolean(panel.notificationReport()?.enabled)}
              disabled={notificationDisabled()}
              onClick={() => panel.changeNotifications()}
            >
              <Icon name="bell" />
            </button>
            <button
              type="button"
              class="button button-quiet icon-button"
              classList={{ 'is-active': panel.route().view === 'settings' }}
              data-view="settings"
              aria-label={t('Настройки')}
              title={t('Настройки')}
              aria-pressed={panel.route().view === 'settings'}
              onClick={() => panel.navigate('settings')}
            >
              <Icon name="settings" />
            </button>
            <SelectControl
              class="language-picker"
              options={supportedLocales.map((language) => ({ ...language, lang: language.value }))}
              value={locale()}
              onChange={setLocale}
              id="language-selector"
              label={t('Язык')}
              title={`${t('Язык')}: ${selectedLanguage().label}`}
              iconOnly
            />
          </div>
        </div>
      </header>
      <div id="snapshot-error" class="notice notice-error" role="alert" hidden={!error()}>
        {t(error())}
        {panel.snapshot()?.scannedAt
          ? t(' Последний снимок: {0}.', { '0': formatTime(panel.snapshot()!.scannedAt) })
          : ''}
      </div>
      <div
        id="action-notice"
        class="notice action-notice"
        classList={{ 'notice-error': panel.notice()?.error }}
        role="status"
        aria-live="polite"
        hidden={!panel.notice()}
      >
        {t(panel.notice()?.text)}
      </div>
      <main>
        <Dashboard panel={panel} />
        <Projects panel={panel} />
        <AiTools panel={panel} />
        <Ports panel={panel} />
        <History panel={panel} />
        <section
          id="software-view"
          class="page-view software-view"
          aria-labelledby="software-heading"
          hidden={panel.route().view !== 'software'}
        >
          <Software panel={panel} />
        </section>
        <section
          id="settings-view"
          class="page-view"
          aria-labelledby="settings-heading"
          hidden={panel.route().view !== 'settings'}
        >
          <Settings panel={panel} />
        </section>
      </main>
      <Show when={panel.confirmation()} keyed>
        {(options) => <Confirmation panel={panel} options={options} />}
      </Show>
    </div>
  )
}

export function App() {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <div class="app-shell">
          <div class="notice notice-error" role="alert">
            {t('Не удалось отобразить панель: ')}
            {error.message}.{' '}
            <button type="button" class="button" onClick={() => location.reload()}>
              {t('Обновить страницу')}
            </button>
          </div>
        </div>
      )}
    >
      <LocalPanel />
    </ErrorBoundary>
  )
}
