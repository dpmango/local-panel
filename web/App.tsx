import { t, locale, setLocale, supportedLocales } from "./i18n.ts";
import type { Panel, ConfirmOptions, View } from './types.ts';
import { createEffect, createMemo, ErrorBoundary, For, onCleanup, onMount, Show } from 'solid-js';
import { createPanel } from './state.ts';
import { formatTime, isFreshSnapshot } from './lib/format.ts';
import { summarizeSecurity } from './lib/dashboard.ts';
import { Dashboard } from './components/Dashboard.tsx';
import { Projects } from './components/Projects.tsx';
import { Ports } from './components/Ports.tsx';
import { History } from './components/History.tsx';
import { Software } from './components/Software.tsx';
import { Settings } from './components/Settings.tsx';
import { Icon } from './components/ui.tsx';

function Confirmation(props: { panel: Panel; options: ConfirmOptions }) {
  let dialog!: HTMLDialogElement, cancel!: HTMLButtonElement;
  onMount(() => {
    dialog.showModal();
    cancel.focus({ preventScroll: true });
  });
  onCleanup(() => dialog.close());
  return (
    <dialog
      ref={dialog}
      class="confirmation-dialog"
      aria-label={t("Подтверждение: {0}", {"0": props.options.title})}
      aria-describedby="confirmation-description"
      onCancel={(event) => {
        event.preventDefault();
        props.panel.answerConfirmation(false);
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
          {t("Отмена")}</button>
        <button
          type="button"
          class={`button ${props.options.danger ? 'button-danger' : 'button-primary'}`}
          onClick={() => props.panel.answerConfirmation(true)}
        >
          {t(props.options.confirmLabel || "Подтвердить")}
        </button>
      </div>
    </dialog>
  );
}

function Panel() {
  const panel = createPanel();
  createEffect(() => { document.documentElement.lang = locale(); });
  const security = createMemo(() => summarizeSecurity(panel.software(), panel.snapshot(), panel.now()));
  const securityLabel = () => security()
    ? t("Запущенные среды с CVE: {0}; зависимости с CVE из lock-файлов: {1}", {"0": security()!.activeRisk.length, "1": security()!.lockRisk.length})
    : t("CVE ещё не собраны: запущенные среды / зависимости из lock-файлов");
  const fresh = () => isFreshSnapshot(panel.snapshot(), panel.now());
  const error = () => panel.snapshot()?.error || panel.transportError();
  const connection = () =>
    !panel.visible()
      ? t("Обновление на паузе")
      : !fresh() && panel.snapshot()?.scannedAt
        ? t("Данные устарели")
        : error()
          ? t("Сбор с ошибкой")
          : !panel.snapshot()?.scannedAt
            ? t("Первый сбор…")
            : panel.connected()
              ? t("Обновляется")
              : t("Переподключение…");
  const issues = createMemo(() =>
    (panel.snapshot()?.issues || []).filter(
      (issue) =>
        !panel.snapshot()!.projects.find((project) => project.id === issue.projectId)?.hidden
    )
  );
  const notificationLabel = () =>
    panel.notificationReport()?.enabled
      ? t("Выключить системные уведомления")
      : t("Включить системные уведомления");
  const notificationDisabled = () =>
    !panel.sessionReady() || !panel.notificationReport()?.available || panel.notificationPending();
  createEffect(() => {
    const count = issues().length;
    document.title = count ? `(${count}) Local Panel` : 'Local Panel';
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
    if (!count) {
      link.href = '/favicon.svg';
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 48;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#e1a19e';
    context.beginPath();
    context.arc(24, 24, 23, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#17191d';
    context.font = 'bold 26px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(count > 99 ? '99+' : String(count), 24, 25);
    link.href = canvas.toDataURL();
  });
  return (
    <div class="app-shell">
      <header class="topbar">
        <a class="brand" href="#/dashboard" aria-label={t("Local Panel — главная")}>
          <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <rect
              x="3.5"
              y="4.5"
              width="21"
              height="19"
              rx="4"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M9 10v8m5-5v5m5-10v10"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          <span>Local Panel</span>
        </a>
        <nav class="view-nav" aria-label={t("Разделы панели")}>
          <For
            each={
              [
                ['dashboard', 'Обзор'],
                ['projects', 'Проекты'],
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
                  <span class="nav-count nav-cve-count" role="img" aria-label={securityLabel()} title={securityLabel()}>
                    <span classList={{ 'has-risk': Boolean(security()?.activeRisk.length) }}>
                      {security()?.activeRisk.length ?? '—'}
                    </span>
                    <span aria-hidden="true">/</span>
                    <span classList={{ 'has-risk': Boolean(security()?.lockRisk.length) }}>
                      {security()?.lockRisk.length ?? '—'}
                    </span>
                  </span>
                </Show>
                <Show when={entry[0] === 'projects' || entry[0] === 'ports'}>
                  <span
                    id={entry[0] === 'projects' ? 'nav-project-count' : 'nav-port-count'}
                    class="nav-count"
                  >
                    {panel.snapshot()!
                      ? entry[0] === 'ports'
                        ? panel.snapshot()!.ports.length
                        : panel
                            .snapshot()!
                            .projects.filter((project) => !project.hidden && !project.archived)
                            .length
                      : '—'}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </nav>
        <div
          class="connection"
          id="connection"
          classList={{
            connected: panel.visible() && panel.connected() && fresh() && !error(),
            stale: Boolean(error()) || (!fresh() && Boolean(panel.snapshot()?.scannedAt)),
          }}
          role="status"
          aria-live="polite"
        >
          <span class="connection-dot" />
          <span id="connection-text">{connection()}</span>
        </div>
        <div class="header-actions">
          <select
            id="language-selector"
            class="language-selector"
            aria-label={t('Язык')}
            title={t('Язык')}
            value={locale()}
            onChange={(event) => setLocale(event.currentTarget.value)}
          >
            <For each={supportedLocales}>{(language) => <option value={language.value}>{language.label}</option>}</For>
          </select>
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
            aria-label={t("Настройки")}
            title={t("Настройки")}
            aria-pressed={panel.route().view === 'settings'}
            onClick={() => panel.navigate('settings')}
          >
            <Icon name="settings" />
          </button>
        </div>
      </header>
      <div id="snapshot-error" class="notice notice-error" role="alert" hidden={!error()}>
        {t(error())}
        {panel.snapshot()?.scannedAt
          ? t(" Последний снимок: {0}.", {"0": formatTime(panel.snapshot()!.scannedAt)})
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
        <Ports panel={panel} />
        <History panel={panel} />
        <section
          id="software-view"
          class="software-view"
          aria-label={t("Версии, обновления и уязвимости")}
          hidden={panel.route().view !== 'software'}
        >
          <Software panel={panel} />
        </section>
        <section
          id="settings-view"
          class="settings-view"
          aria-label={t("Настройки проектов")}
          hidden={panel.route().view !== 'settings'}
        >
          <Settings panel={panel} />
        </section>
      </main>
      <footer class="app-footer">
        <span id="host-label">{location.host} {t(" / время MSK")}</span>
        <span>{t("Данные остаются на этом Mac")}</span>
      </footer>
      <Show when={panel.confirmation()} keyed>
        {(options) => <Confirmation panel={panel} options={options} />}
      </Show>
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <div class="app-shell">
          <div class="notice notice-error" role="alert">
            {t("Не удалось отобразить панель: ")}{error.message}.{' '}
            <button type="button" class="button" onClick={() => location.reload()}>
              {t("Обновить страницу")}</button>
          </div>
        </div>
      )}
    >
      <Panel />
    </ErrorBoundary>
  );
}
