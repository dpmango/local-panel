import { t, locale } from "./i18n.ts";
import {
  ApiError,
  DEFAULT_MONITORING_INTERVAL_MS,
  errorMessage,
  type Panel,
  type Snapshot,
  type Registry,
  type SoftwareReport,
  type AiUsageReport,
  type Notice,
  type ConfirmOptions,
  type NotificationReport,
  type MenuScale,
  type MonitoringSettings,
  type Route,
  type View,
  type ApiOptions,
  type ApiResult,
} from './types.ts';
import { batch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { createRouter } from './router.ts';
import { filterProjects, isFreshSnapshot, readPreference, savePreference } from './lib/format.ts';
import { buildCatalog } from './lib/software.ts';
import { summarizeSecurity } from './lib/dashboard.ts';

export function createPanel(): Panel {
  const router = createRouter({ projectId: readPreference('project') });
  const [data, setData] = createStore<{
    snapshot: Snapshot | null;
    registry: Registry | null;
    software: SoftwareReport | null;
    aiUsage: AiUsageReport | null;
  }>({ snapshot: null, registry: null, software: null, aiUsage: null });
  const [visible, setVisible] = createSignal(!document.hidden);
  const [now, setNow] = createSignal(Date.now());
  const [connected, setConnected] = createSignal(false);
  const [transportError, setTransportError] = createSignal('');
  const [csrfToken, setCsrfToken] = createSignal('');
  const [sessionError, setSessionError] = createSignal('');
  const [softwareError, setSoftwareError] = createSignal('');
  const [aiUsageError, setAiUsageError] = createSignal('');
  const [monitoringPending, setMonitoringPending] = createSignal(false);
  const [notice, setNotice] = createSignal<Notice | null>(null);
  const [editor, setEditor] = createSignal<string | null | undefined>(undefined);
  const [confirmation, setConfirmation] = createSignal<ConfirmOptions | null>(null);
  const [notificationReport, setNotificationReport] = createSignal<NotificationReport | null>(null);
  const [notificationPending, setNotificationPending] = createSignal(false);
  const lifetime = new AbortController();
  let softwareTimer: ReturnType<typeof setTimeout> | undefined;
  let softwareController: AbortController | null = null;
  let aiUsageTimer: ReturnType<typeof setTimeout> | undefined;
  let aiUsageController: AbortController | null = null;
  let snapshotController: AbortController | null = null;
  let registryRequest: Promise<Registry> | undefined;
  let softwareGeneration = 0;
  let confirmationResolve: ((accepted: boolean) => void) | undefined;
  let confirmationFocus: HTMLElement | null = null;
  const monitoringInterval = createMemo(() => data.snapshot?.intervalMs ?? DEFAULT_MONITORING_INTERVAL_MS);
  const softwareFresh = createMemo(() => isFreshSnapshot(data.snapshot, now()));
  const softwareMinute = createMemo(() => Math.floor(now() / 60000));
  const softwareCatalog = createMemo(() => {
    if (!data.software) return null;
    // Старение проверок обновляем раз в минуту, отдельно от секундных метрик CPU/RAM.
    softwareMinute();
    return buildCatalog(data.software, data.snapshot, undefined, softwareFresh());
  });
  const security = createMemo(() => summarizeSecurity(softwareCatalog()));

  async function api<Path extends string>(
    path: Path,
    options: ApiOptions = {}
  ): Promise<ApiResult<Path>> {
    const method = options.method || 'GET',
      mutation = method !== 'GET';
    if (mutation && !csrfToken()) {
      const error = new ApiError(
        t("Нет действующего ключа сессии. Обновите страницу перед сохранением или управлением службами.")
      );
      error.status = 403;
      throw error;
    }
    let response: Response;
    try {
      response = await fetch(path, {
        method,
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.any([
          lifetime.signal,
          AbortSignal.timeout(mutation ? 30000 : 10000),
          ...(options.signal ? [options.signal] : []),
        ]),
        headers: mutation
          ? { 'Content-Type': 'application/json', 'X-Panel-Token': csrfToken(), 'Accept-Language': 'ru' }
          : { 'Accept-Language': 'ru' },
        body: mutation ? JSON.stringify(options.body) : undefined,
      });
    } catch (cause) {
      if (!mutation && (lifetime.signal.aborted || options.signal?.aborted)) throw cause;
      const error = new ApiError(
        mutation
          ? t("Результат запроса неизвестен: соединение прервалось. Проверьте актуальное состояние перед новым действием.")
          : cause instanceof Error && cause.name === 'TimeoutError'
            ? t("Локальная панель не ответила вовремя.")
            : t("Нет соединения с локальной панелью.")
      );
      error.unknown = mutation;
      throw error;
    }
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      const error = new ApiError(
        mutation && response.ok
          ? t("Результат запроса неизвестен: подтверждение не удалось прочитать.")
          : t("Панель вернула некорректный ответ (HTTP {0}).", {"0": response.status})
      );
      error.unknown = mutation && response.ok;
      throw error;
    }
    if (!response.ok) {
      const error = new ApiError(
        response.status === 403
          ? t("Ключ сессии устарел или запрос отклонён. Обновите страницу; действие автоматически не повторялось.")
          : typeof result === 'object' &&
              result !== null &&
              'error' in result &&
              typeof result.error === 'string'
            ? result.error
            : t("Запрос не выполнен: HTTP {0}.", {"0": response.status})
      );
      error.status = response.status;
      throw error;
    }
    return result as ApiResult<Path>;
  }

  function applySnapshot(snapshot: Snapshot) {
    if (!visible()) return;
    if (!snapshot || !Array.isArray(snapshot.projects) || !Array.isArray(snapshot.ports))
      throw new ApiError(t("Панель получила неполный снимок процессов."));
    if (
      data.snapshot?.scannedAt &&
      snapshot.scannedAt &&
      Date.parse(snapshot.scannedAt) < Date.parse(data.snapshot.scannedAt)
    )
      return;
    // Сохраняем объекты с теми же id: For обновляет значения, а не пересоздаёт строки.
    batch(() => {
      setData('snapshot', reconcile(snapshot));
      setTransportError('');
      setConnected(true);
    });
  }

  async function refreshSnapshot() {
    if (!visible() || snapshotController) return;
    const controller = new AbortController();
    snapshotController = controller;
    try {
      const snapshot = await api('/api/snapshot', { signal: controller.signal });
      if (!controller.signal.aborted) applySnapshot(snapshot);
    } catch (error) {
      if (!controller.signal.aborted) {
        setConnected(false);
        setTransportError(errorMessage(error));
      }
    } finally {
      if (snapshotController === controller) snapshotController = null;
    }
  }

  function refreshRegistry() {
    if (registryRequest) return registryRequest;
    registryRequest = api('/api/projects')
      .then((registry) => {
        acceptRegistry(registry);
        return registry;
      })
      .catch((error) => {
        notify(errorMessage(error), true);
        throw error;
      })
      .finally(() => {
        registryRequest = undefined;
      });
    return registryRequest;
  }

  function acceptRegistry(registry: Registry) {
    if (!data.registry || registry.revision >= data.registry.revision)
      batch(() => {
        setData('registry', reconcile(registry));
        if (data.snapshot) setData('snapshot', 'projectOrder', reconcile(registry.projectOrder));
      });
  }

  function acceptSoftware(report: SoftwareReport) {
    softwareGeneration += 1;
    setData('software', reconcile(report));
    setSoftwareError('');
    clearTimeout(softwareTimer);
    if (visible()) softwareTimer = setTimeout(refreshSoftware, report.checking ? 3000 : 60000);
  }

  async function refreshSoftware() {
    clearTimeout(softwareTimer);
    if (!visible() || softwareController) return;
    const controller = new AbortController(),
      generation = softwareGeneration;
    softwareController = controller;
    try {
      const report = await api('/api/software', { signal: controller.signal });
      if (generation === softwareGeneration) {
        setData('software', reconcile(report));
        setSoftwareError('');
      }
    } catch (error) {
      if (!controller.signal.aborted && generation === softwareGeneration)
        setSoftwareError(errorMessage(error));
    } finally {
      if (softwareController !== controller) return;
      softwareController = null;
      clearTimeout(softwareTimer);
      if (visible() && !lifetime.signal.aborted)
        softwareTimer = setTimeout(refreshSoftware, data.software?.checking ? 3000 : 60000);
    }
  }

  async function refreshAiUsage() {
    clearTimeout(aiUsageTimer);
    if (!visible() || router.route().view !== 'ai' || aiUsageController) return;
    const controller = new AbortController();
    aiUsageController = controller;
    try {
      const report = await api(`/api/ai-usage?period=${router.route().usagePeriod}`, { signal: controller.signal });
      setData('aiUsage', reconcile(report));
      setAiUsageError('');
    } catch (error) {
      if (!controller.signal.aborted) setAiUsageError(errorMessage(error));
    } finally {
      if (aiUsageController !== controller) return;
      aiUsageController = null;
      clearTimeout(aiUsageTimer);
      if (!visible() || router.route().view !== 'ai' || lifetime.signal.aborted) return;
      const report = data.aiUsage;
      const pending = report?.refreshing || report?.status === 'loading';
      const delay = pending ? 2000 : aiUsageError() || report?.errorCode ? 30000 : 60000;
      aiUsageTimer = setTimeout(() => void refreshAiUsage(), delay);
    }
  }

  function notify(text: string, error = false) {
    setNotice(text ? { text, error } : null);
  }
  function navigate(view: View, options: Partial<Route> = {}) {
    const next = { ...options, view };
    if (view === 'projects' && !router.route().projectId && !Object.hasOwn(options, 'projectId'))
      next.projectId = readPreference('project');
    router.setRoute(next);
    window.scrollTo(0, 0);
  }
  function selectProject(id: string, serviceId = '') {
    const item = data.snapshot?.projects.find((project) => project.id === id && !project.hidden);
    if (!item) return;
    const mode = filterProjects([item], router.route().projectFilter).length
      ? router.route().projectFilter
      : item.archived
        ? 'archive'
        : 'all';
    router.setRoute({
      view: 'projects',
      projectId: id,
      serviceId,
      sourceId: '',
      projectFilter: mode,
    });
    window.scrollTo(0, 0);
  }
  const project = createMemo(
    () =>
      data.snapshot?.projects.find(
        (project) => project.id === router.route().projectId && !project.hidden
      ) || null
  );

  createEffect(() => {
    const route = router.route();
    if (
      route.view === 'history' &&
      route.projectId &&
      data.snapshot?.scannedAt &&
      !data.snapshot.error &&
      !data.snapshot.projects.some((project) => project.id === route.projectId)
    )
      router.setRoute({ projectId: '', serviceId: '', sourceId: '' }, { replace: true });
  });

  createEffect(() => {
    const route = router.route();
    if (route.view !== 'projects' || !data.snapshot?.scannedAt || data.snapshot.error) return;
    const projects = filterProjects(data.snapshot.projects, route.projectFilter);
    const selected = projects.find((project) => project.id === route.projectId) || projects[0];
    const id = selected?.id || '';
    const serviceId = selected?.services.some((service) => service.id === route.serviceId)
      ? route.serviceId
      : selected?.services[0]?.id || '';
    const sourceId = selected?.services.some((service) =>
      service.logs.some((source) => source.id === route.sourceId)
    )
      ? route.sourceId
      : '';
    if (id !== route.projectId || serviceId !== route.serviceId || sourceId !== route.sourceId)
      router.setRoute({ projectId: id, serviceId, sourceId }, { replace: true });
    savePreference('project', id);
  });

  function answerConfirmation(accepted: boolean) {
    const resolve = confirmationResolve;
    confirmationResolve = undefined;
    setConfirmation(null);
    resolve?.(accepted);
    if (confirmationFocus?.isConnected) confirmationFocus.focus({ preventScroll: true });
  }
  function confirm(options: ConfirmOptions): Promise<boolean> {
    if (confirmationResolve) return Promise.resolve(false);
    confirmationFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return new Promise((resolve) => {
      confirmationResolve = resolve;
      setConfirmation(options);
    });
  }

  async function refreshNotifications() {
    try {
      setNotificationReport(await api('/api/notifications'));
    } catch (error) {
      notify(errorMessage(error), true);
    }
  }
  async function changeNotifications() {
    if (notificationPending()) return;
    setNotificationPending(true);
    try {
      const report = await api('/api/notifications', {
        method: 'PUT',
        body: { enabled: !notificationReport()?.enabled },
      });
      setNotificationReport(report);
      notify(
        report.enabled
            ? t("Системные уведомления включены для этого Mac и работают при закрытой вкладке.")
            : t("Системные уведомления выключены для этого Mac.")
      );
    } catch (error) {
      notify(errorMessage(error), true);
      await refreshNotifications();
    } finally {
      setNotificationPending(false);
    }
  }

  async function changeMonitoringSettings(changes: Partial<MonitoringSettings>) {
    if (monitoringPending()) return;
    setMonitoringPending(true);
    try {
      const settings = await api('/api/monitoring', { method: 'PUT', body: changes });
      snapshotController?.abort();
      snapshotController = null;
      if (data.snapshot) setData('snapshot', settings);
      notify(changes.httpProbeIntervalMs === undefined
        ? t("Интервал мониторинга сохранён для этого Mac.")
        : t("Интервал HTTP-проверок сохранён для этого Mac."));
    } catch (error) {
      notify(errorMessage(error), true);
      await refreshSnapshot();
    } finally {
      setMonitoringPending(false);
    }
  }

  async function changeMenuScale(scale: MenuScale) {
    try {
      const saved = await api('/api/menu-scale', { method: 'PUT', body: scale });
      snapshotController?.abort();
      snapshotController = null;
      if (data.snapshot) setData('snapshot', 'menuScale', saved);
      notify(t("Шкалы индикатора сохранены."));
      return true;
    } catch (error) {
      notify(errorMessage(error), true);
      void refreshSnapshot();
      return false;
    }
  }

  createEffect(() => {
    const intervalMs = monitoringInterval();
    if (!visible()) return;
    const timer = setInterval(() => void refreshSnapshot(), intervalMs);
    onCleanup(() => clearInterval(timer));
  });

  createEffect(
    on(
      () => router.route().view,
      (view) => {
        if (view === 'settings') void refreshRegistry().catch(() => {});
        else setEditor(undefined);
      }
    )
  );

  createEffect(on(
    () => [router.route().view, router.route().usagePeriod, visible()] as const,
    ([view, _usagePeriod, visible]) => {
      if (view !== 'ai' || !visible) {
        aiUsageController?.abort();
        aiUsageController = null;
        clearTimeout(aiUsageTimer);
        return;
      }
      void refreshAiUsage();
      onCleanup(() => {
        aiUsageController?.abort();
        aiUsageController = null;
        clearTimeout(aiUsageTimer);
      });
    }
  ));

  createEffect(() => {
    if (visible()) {
      void refreshSnapshot();
      void refreshSoftware();
    } else {
      setConnected(false);
      snapshotController?.abort();
      snapshotController = null;
      softwareController?.abort();
      softwareController = null;
      clearTimeout(softwareTimer);
      aiUsageController?.abort();
      aiUsageController = null;
      clearTimeout(aiUsageTimer);
    }
  });

  createEffect(on(locale, () => {
    snapshotController?.abort();
    snapshotController = null;
    softwareController?.abort();
    softwareController = null;
    aiUsageController?.abort();
    aiUsageController = null;
    clearTimeout(aiUsageTimer);
    setNotice(null);
    void refreshSnapshot();
    void refreshSoftware();
    void refreshNotifications();
    if (router.route().view === 'ai') void refreshAiUsage();
  }, { defer: true }));

  onMount(() => {
    void api('/api/session')
      .then((session) => {
        setCsrfToken(session.csrfToken);
        return refreshNotifications();
      })
      .catch((error) => setSessionError(errorMessage(error)));
    void refreshRegistry().catch(() => {});
    const visibility = () => {
      setVisible(!document.hidden);
      if (!document.hidden) void refreshNotifications();
    };
    const clock = setInterval(() => {
      if (visible()) setNow(Date.now());
    }, 1000);
    document.addEventListener('visibilitychange', visibility);
    onCleanup(() => {
      clearInterval(clock);
      document.removeEventListener('visibilitychange', visibility);
    });
  });
  onCleanup(() => {
    lifetime.abort();
    clearTimeout(softwareTimer);
    clearTimeout(aiUsageTimer);
    answerConfirmation(false);
  });

  return {
    api,
    route: router.route,
    setRoute: router.setRoute,
    snapshot: () => data.snapshot,
    registry: () => data.registry,
    software: () => data.software,
    aiUsage: () => data.aiUsage,
    aiUsageError,
    refreshAiUsage,
    softwareCatalog,
    security,
    softwareError,
    visible,
    now,
    connected,
    transportError,
    sessionError,
    sessionReady: () => Boolean(csrfToken()),
    refreshSnapshot,
    refreshRegistry,
    refreshSoftware,
    acceptRegistry,
    acceptSoftware,
    project,
    navigate,
    selectProject,
    notify,
    notice,
    editor,
    openEditor(id: string | null = null) {
      navigate('settings');
      setEditor(id);
    },
    closeEditor() {
      setEditor(undefined);
    },
    confirm,
    confirmation,
    answerConfirmation,
    notificationReport,
    notificationPending,
    changeNotifications,
    monitoringPending,
    changeMonitoringSettings,
    changeMenuScale,
  };
}
