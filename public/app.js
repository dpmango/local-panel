(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const state = {
    snapshot: null,
    projectId: readSelection(),
    serviceId: '',
    sourceId: '',
    view: 'projects',
    connected: false,
    transportError: '',
    logs: null,
    logError: '',
    logLoading: false,
    paused: false,
  };
  const projectStates = {
    running: ['Работает', 'good'],
    partial: ['Часть компонентов недоступна', 'warning'],
    stopped: ['Остановлен', 'muted'],
    unknown: ['Нет данных', 'muted'],
  };
  const serviceStates = {
    responding: ['HTTP доступен', 'good'],
    listening: ['Порт открыт', 'quiet'],
    running: ['Процесс работает', 'good'],
    stopped: ['Выключен', 'muted'],
    unavailable: ['Не отвечает', 'warning'],
    unknown: ['Нет данных', 'muted'],
  };
  const errors = /\b(error|err|fatal|critical|traceback|exception)\b|ошибк|критич/i;
  const warnings = /\b(warn(?:ing)?|wrn)\b|предупрежд/i;
  let snapshotRequest = false;
  let logController = null;
  let logSequence = 0;
  let logTimer = null;

  function readSelection() {
    try { return localStorage.getItem('local-panel.project') || ''; }
    catch { return ''; }
  }

  function saveSelection() {
    try { localStorage.setItem('local-panel.project', state.projectId); }
    catch { /* Выбор остаётся в памяти, если браузер запретил localStorage. */ }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function icon(name) {
    const paths = {
      external: 'M10 3h7v7M17 3l-9 9M7 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3',
      logs: 'M5 4h10v12H5zM8 8h4M8 11h4',
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', paths[name] || paths.logs);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.4');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  function replaceContent(container, content) {
    const focused = container.contains(document.activeElement) ? document.activeElement.dataset.focusKey : '';
    container.replaceChildren(content);
    if (focused) {
      const target = [...container.querySelectorAll('[data-focus-key]')].find(node => node.dataset.focusKey === focused);
      target?.focus({ preventScroll: true });
    }
  }

  function formatBytes(value) {
    if (!Number.isFinite(value)) return '—';
    if (value < 1024 * 1024) return `${Math.round(value / 1024)} КБ`;
    if (value < 1024 * 1024 * 1024) return `${Math.round(value / 1024 / 1024)} МБ`;
    return `${(value / 1024 / 1024 / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ГБ`;
  }

  function formatCpu(value) {
    return Number.isFinite(value) ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : '—';
  }

  function formatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function project() {
    return state.snapshot?.projects.find(item => item.id === state.projectId) || null;
  }

  function service() {
    return project()?.services.find(item => item.id === state.serviceId) || null;
  }

  function projectSources(item = project()) {
    return (item?.services || []).flatMap(component => component.logs.map(source => ({ ...source, serviceId: component.id, serviceName: component.name })));
  }

  function projectPorts(item) {
    return [...new Set(item.services.flatMap(component => component.endpoints.map(endpoint => endpoint.port)))].sort((a, b) => a - b);
  }

  function localUrl(value) {
    if (!value) return null;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.href : null;
    } catch { return null; }
  }

  function statusNode(status, states) {
    const [label, tone] = states[status] || states.unknown;
    const node = el('span', `project-status tone-${tone}`);
    node.append(el('span', 'status-dot'), document.createTextNode(label));
    return node;
  }

  function clearLogSelection() {
    logController?.abort();
    logController = null;
    logSequence += 1;
    state.logs = null;
    state.logError = '';
    state.logLoading = false;
  }

  function reconcileSelection() {
    const previousSource = state.sourceId;
    const projects = state.snapshot?.projects || [];
    if (!projects.some(item => item.id === state.projectId)) {
      state.projectId = projects[0]?.id || '';
      state.serviceId = '';
      state.sourceId = '';
    }
    const current = project();
    if (current && !current.services.some(item => item.id === state.serviceId)) {
      const preferred = current.services.find(item => item.logs.length) || current.services[0];
      state.serviceId = preferred?.id || '';
      state.sourceId = preferred?.logs[0]?.id || '';
    }
    const currentService = service();
    if (currentService && !currentService.logs.some(item => item.id === state.sourceId)) {
      state.sourceId = currentService.logs[0]?.id || '';
    }
    if (!current) {
      state.serviceId = '';
      state.sourceId = '';
    }
    if (previousSource !== state.sourceId) clearLogSelection();
    return previousSource !== state.sourceId;
  }

  function applySnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.projects) || !Array.isArray(snapshot.ports)) throw new Error('Панель получила неполный снимок процессов.');
    if (state.snapshot?.scannedAt && snapshot.scannedAt && new Date(snapshot.scannedAt) < new Date(state.snapshot.scannedAt)) return;
    state.snapshot = snapshot;
    state.transportError = '';
    const sourceChanged = reconcileSelection();
    renderSnapshot();
    if (sourceChanged) loadLogs(true);
  }

  function renderSnapshot() {
    $('nav-project-count').textContent = String(state.snapshot.projects.length);
    $('nav-port-count').textContent = String(state.snapshot.ports.length);
    $('sidebar-count').textContent = String(state.snapshot.projects.length);
    renderConnection();
    renderProjectList();
    renderProject();
    renderPorts();
  }

  function renderConnection() {
    const snapshot = state.snapshot;
    const time = snapshot?.scannedAt ? new Date(snapshot.scannedAt).getTime() : 0;
    const stale = time > 0 && Date.now() - time > Math.max((snapshot.intervalMs || 5000) * 3, 15000);
    const error = snapshot?.error || state.transportError;
    $('connection').classList.toggle('connected', state.connected && !stale && !error && Boolean(time));
    $('connection').classList.toggle('stale', stale || Boolean(error));
    $('connection-text').textContent = stale ? 'Данные устарели' : error ? 'Сбор с ошибкой' : !time ? 'Первый сбор…' : state.connected ? 'Обновляется' : 'Переподключение…';
    $('snapshot-time').textContent = time ? `Проверено в ${formatTime(snapshot.scannedAt)}` : '';
    $('snapshot-error').hidden = !error;
    $('snapshot-error').textContent = error ? `${error}${time ? ` Последний снимок: ${formatTime(snapshot.scannedAt)}.` : ''}` : '';
  }

  function renderProjectList() {
    const query = $('project-search').value.trim().toLocaleLowerCase('ru-RU');
    const items = state.snapshot.projects.filter(item => `${item.name} ${item.path} ${item.stack.join(' ')}`.toLocaleLowerCase('ru-RU').includes(query));
    const fragment = document.createDocumentFragment();
    if (!items.length) {
      fragment.append(el('p', 'sidebar-empty', query ? 'Проектов по этому запросу нет.' : state.snapshot.scanning && !state.snapshot.scannedAt ? 'Собираем список процессов…' : 'Пока нет локальных проектов с известными службами или открытыми портами.'));
    }
    for (const temporary of [false, true]) {
      const group = items.filter(item => Boolean(item.temporary) === temporary);
      if (temporary && group.length) fragment.append(el('div', 'project-group-label', 'Временные проекты'));
      for (const item of group) {
        const button = el('button', `project-button${item.id === state.projectId ? ' is-selected' : ''}`);
        button.type = 'button';
        button.dataset.projectId = item.id;
        button.dataset.focusKey = `project:${item.id}`;
        button.setAttribute('aria-pressed', String(item.id === state.projectId));
        const [status, tone] = projectStates[item.status] || projectStates.unknown;
        button.setAttribute('aria-label', `${item.name}: ${status}`);
        const top = el('span', 'project-line');
        const indicator = el('span', `status-dot tone-${tone}`);
        indicator.setAttribute('aria-hidden', 'true');
        top.append(el('span', 'project-name', item.name), indicator);
        button.append(top, el('div', 'project-runtime', item.stack.join(' / ') || 'Локальный процесс'));
        const ports = projectPorts(item);
        const endpointList = el('div', 'project-ports');
        for (const port of ports) endpointList.append(el('span', 'project-port', `:${port}`));
        if (!ports.length) endpointList.append(el('span', 'project-port', item.services.some(component => component.pids.length) ? 'Фоновый процесс' : 'Нет открытых портов'));
        button.append(endpointList);
        if (item.services.some(component => component.pids.length)) button.append(el('div', 'project-metrics', `${formatCpu(item.cpuPercent)} CPU   ${formatBytes(item.memoryBytes)} RSS`));
        fragment.append(button);
      }
    }
    replaceContent($('project-list'), fragment);
  }

  function renderProject() {
    const item = project();
    $('services-section').hidden = !item;
    $('log-section').hidden = !item;
    if (!item) {
      const empty = el('div', 'initial-state');
      empty.append(el('span', 'initial-symbol', '⌁'), el('h2', '', state.snapshot.scanning && !state.snapshot.scannedAt ? 'Что сейчас работает' : 'Проект не выбран'), el('p', '', state.snapshot.scanning && !state.snapshot.scannedAt ? 'Идёт первый сбор локальных процессов.' : 'Выбери проект слева или посмотри все занятые порты.'));
      $('project-overview').replaceChildren(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    const titleRow = el('div', 'project-title-row');
    titleRow.append(el('h1', 'project-title', item.name));
    const url = item.services.map(component => localUrl(component.url)).find(Boolean);
    if (url) {
      const open = el('a', 'button button-link', 'Открыть проект');
      open.href = url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.dataset.focusKey = 'open-project';
      open.setAttribute('aria-label', `Открыть ${item.name}`);
      open.append(icon('external'));
      titleRow.append(open);
    }
    fragment.append(titleRow, el('p', 'project-path', item.path));
    const badges = el('div', 'project-badges');
    badges.append(statusNode(item.status, projectStates));
    for (const stack of item.stack) badges.append(el('span', 'stack-label', stack));
    if (item.source === 'discovered') badges.append(el('span', 'discovered-label', 'Обнаружен автоматически'));
    fragment.append(badges);
    const totals = el('div', 'project-totals');
    const hasProcesses = item.services.some(component => component.pids.length);
    for (const [value, label] of [[hasProcesses ? formatCpu(item.cpuPercent) : '—', 'CPU'], [hasProcesses ? formatBytes(item.memoryBytes) : '—', 'RSS']]) {
      const metric = el('span');
      metric.append(el('strong', '', value), document.createTextNode(label));
      totals.append(metric);
    }
    const portTotal = el('span');
    portTotal.append(document.createTextNode('Портов: '), el('strong', '', projectPorts(item).length));
    totals.append(portTotal);
    fragment.append(totals);
    replaceContent($('project-overview'), fragment);
    $('services-count').textContent = `${item.services.length} в проекте`;
    renderServices(item);
    renderLogControls();
    if (!state.logs) renderLogs();
  }

  function renderServices(item) {
    const fragment = document.createDocumentFragment();
    for (const component of item.services) {
      const row = el('article', `service-row${component.id === state.serviceId ? ' is-selected' : ''}`);
      const main = el('div', 'service-main');
      const select = el('button', 'service-name-button', component.name);
      select.type = 'button';
      select.dataset.serviceId = component.id;
      select.dataset.focusKey = `service:${component.id}`;
      select.setAttribute('aria-pressed', String(component.id === state.serviceId));
      select.setAttribute('aria-label', `Показать логи: ${component.name}`);
      if (component.logs.length) select.append(icon('logs'));
      main.append(select, el('div', 'service-runtime', `${component.runtime || component.kind || 'Процесс'}${component.pids.length ? ` / PID ${component.pids.join(', ')}` : ''}`));
      const details = el('div', 'service-details');
      const [label, tone] = serviceStates[component.status] || serviceStates.unknown;
      const status = el('div', `service-state tone-${tone}`);
      status.append(el('span', 'status-dot'), document.createTextNode(component.probe?.code ? `HTTP ${component.probe.code}` : label));
      if (component.probe?.latencyMs != null) status.append(el('span', '', `${Math.round(component.probe.latencyMs)} мс`));
      details.append(status);
      details.append(el('div', 'service-endpoints', component.endpoints.length ? component.endpoints.map(endpoint => `:${endpoint.port}`).join('   ') : component.status === 'stopped' ? 'Процесс не найден' : 'Без TCP-порта'));
      if (component.probe?.error) details.append(el('div', 'service-note', component.probe.error));
      const metrics = el('div', 'service-numbers');
      metrics.append(el('div', '', `${component.pids.length ? formatCpu(component.cpuPercent) : '—'} CPU`), el('div', 'service-memory', `${component.pids.length ? formatBytes(component.memoryBytes) : '—'} RSS`));
      if (component.uptime) row.title = `Время работы: ${component.uptime}`;
      row.append(main, details, metrics);
      fragment.append(row);
    }
    replaceContent($('service-list'), fragment);
  }

  function renderLogControls() {
    const current = service();
    const sources = projectSources();
    const options = document.createDocumentFragment();
    if (!state.sourceId) {
      const placeholder = el('option', '', current ? `У «${current.name}» нет лога` : 'Нет источников');
      placeholder.value = '';
      options.append(placeholder);
    }
    for (const source of sources) {
      const option = el('option', '', `${source.serviceName} / ${source.label}`);
      option.value = source.id;
      options.append(option);
    }
    $('log-source').replaceChildren(options);
    $('log-source').value = state.sourceId;
    $('log-source').disabled = !sources.length;
    $('log-service-name').textContent = current?.name || '';
    $('log-pause').disabled = !state.sourceId;
    $('log-reload').disabled = !state.sourceId || state.logLoading;
    $('log-pause').setAttribute('aria-pressed', String(state.paused));
    $('pause-label').textContent = state.paused ? 'Продолжить' : 'Пауза';
    $('pause-icon').textContent = state.paused ? '▷' : 'Ⅱ';
    $('log-refresh-state').textContent = state.paused ? 'На паузе' : 'Обновление каждые 2 с';
    $('log-live-state').classList.toggle('paused', state.paused);
    $('log-live-state').hidden = !state.sourceId;
  }

  function renderLogs() {
    const query = $('log-search').value.toLocaleLowerCase('ru-RU');
    const level = $('log-level').value;
    const lines = state.logs?.lines || [];
    const filtered = lines.filter(line => (!query || line.toLocaleLowerCase('ru-RU').includes(query)) && (level === 'all' || level === 'error' && errors.test(line) || level === 'warning' && warnings.test(line)));
    const fragment = document.createDocumentFragment();
    for (const line of filtered) {
      fragment.append(el('span', `log-line${errors.test(line) ? ' is-error' : warnings.test(line) ? ' is-warning' : ''}`, line));
    }
    const output = $('log-output');
    const scrollTop = output.scrollTop;
    $('log-lines').replaceChildren(fragment);
    $('log-lines').hidden = !filtered.length;
    $('log-empty').hidden = Boolean(filtered.length);
    $('log-error').hidden = !state.logError;
    $('log-error').textContent = state.logError;
    let empty = 'Лог пока пуст.';
    if (!state.sourceId) empty = service() ? `Логи компонента «${service().name}» пока не подключены.` : 'В этом проекте нет подключённых логов.';
    else if (state.logs?.missing) empty = 'Файл лога ещё не создан. Панель проверит его снова.';
    else if (state.logLoading && !state.logs) empty = 'Читаем последние строки…';
    else if (state.logError && !state.logs) empty = 'Не удалось прочитать источник. Причина указана выше.';
    else if (lines.length && !filtered.length) empty = 'Нет строк по выбранному фильтру.';
    $('log-empty').textContent = empty;
    $('log-count').textContent = !state.sourceId ? 'Нет источника' : !state.logs ? 'Ожидание данных' : `${filtered.length} из ${lines.length} последних строк${state.logs.truncated ? ' / файл обрезан до выборки' : ''}`;
    $('log-updated').textContent = state.logs?.updatedAt ? `Файл обновлён в ${formatTime(state.logs.updatedAt)}` : '';
    output.scrollTop = $('log-autoscroll').checked && !state.paused ? output.scrollHeight : scrollTop;
    $('log-reload').disabled = !state.sourceId || state.logLoading;
  }

  function renderPorts() {
    const all = state.snapshot?.ports || [];
    const query = $('port-search').value.trim().toLocaleLowerCase('ru-RU');
    const category = $('port-category').value;
    const rows = all.filter(port => (category === 'all' || port.category === category) && `${port.port} ${port.process} ${port.projectName || ''} ${port.addresses.join(' ')} ${port.pids.join(' ')}`.toLocaleLowerCase('ru-RU').includes(query)).sort((a, b) => a.port - b.port || a.process.localeCompare(b.process));
    const fragment = document.createDocumentFragment();
    for (const port of rows) {
      const row = el('tr');
      row.append(el('td', 'port-number', `:${port.port}`), el('td', 'port-process', port.process));
      const projectCell = el('td');
      if (port.projectId && state.snapshot.projects.some(item => item.id === port.projectId)) {
        const button = el('button', 'port-project-button', port.projectName || port.projectId);
        button.type = 'button';
        button.dataset.projectId = port.projectId;
        button.dataset.serviceId = port.serviceId || '';
        button.dataset.focusKey = `port-project:${port.id}`;
        projectCell.append(button);
        if (port.temporary) projectCell.append(el('div', 'port-scope', 'Временный проект'));
      } else projectCell.append(el('span', 'port-category-label', port.category === 'infrastructure' ? 'Инфраструктура' : 'Система / приложение'));
      const addresses = el('td', 'port-address');
      addresses.append(el('div', '', port.addresses.join(', ')), el('div', `port-scope${port.scope === 'network' ? ' network' : ''}`, port.scope === 'network' ? 'Сетевой адрес' : 'Этот Mac'));
      row.append(projectCell, addresses, el('td', 'port-pids', port.pids.join(', ')));
      fragment.append(row);
    }
    replaceContent($('port-table-body'), fragment);
    $('ports-empty').hidden = Boolean(rows.length);
    $('port-result-count').textContent = `${rows.length} из ${all.length}`;
  }

  function chooseProject(id, requestedService = '') {
    if (!state.snapshot?.projects.some(item => item.id === id)) return;
    const changed = state.projectId !== id;
    state.projectId = id;
    if (changed || requestedService) {
      state.serviceId = requestedService;
      state.sourceId = '';
      clearLogSelection();
    }
    reconcileSelection();
    saveSelection();
    renderProjectList();
    renderProject();
    if (changed || requestedService) loadLogs(true);
  }

  function changeView(view) {
    state.view = view;
    $('projects-view').hidden = view !== 'projects';
    $('ports-view').hidden = view !== 'ports';
    for (const button of document.querySelectorAll('[data-view]')) {
      button.classList.toggle('is-active', button.dataset.view === view);
      button.setAttribute('aria-pressed', String(button.dataset.view === view));
    }
    if (view === 'projects') loadLogs(!state.logs);
  }

  async function loadSnapshot() {
    if (snapshotRequest) return;
    snapshotRequest = true;
    try {
      const response = await fetch('/api/snapshot', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`Не удалось получить список процессов: HTTP ${response.status}.`);
      applySnapshot(await response.json());
    } catch (error) {
      state.transportError = error.name === 'TimeoutError' ? 'Панель не ответила вовремя.' : error.message || 'Нет соединения с локальной панелью.';
      renderConnection();
    } finally { snapshotRequest = false; }
  }

  async function loadLogs(force = false) {
    if (!state.sourceId || state.view !== 'projects' || !force && (state.paused || state.logLoading || document.hidden)) return;
    logController?.abort();
    const controller = new AbortController();
    logController = controller;
    const source = state.sourceId;
    const sequence = ++logSequence;
    state.logLoading = true;
    renderLogs();
    const timeout = setTimeout(() => controller.abort('timeout'), 8000);
    try {
      const query = new URLSearchParams({ source, lines: '200' });
      const response = await fetch(`/api/logs?${query}`, { cache: 'no-store', signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Не удалось прочитать лог: HTTP ${response.status}.`);
      if (sequence !== logSequence || source !== state.sourceId) return;
      if (!Array.isArray(data.lines)) throw new Error('Панель вернула некорректный ответ источника логов.');
      state.logs = { ...data, lines: data.lines.map(String) };
      state.logError = '';
    } catch (error) {
      if (sequence !== logSequence || source !== state.sourceId) return;
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      state.logError = controller.signal.reason === 'timeout' ? 'Источник не ответил за 8 секунд. Повторим чтение автоматически.' : error.message || 'Не удалось прочитать источник логов.';
    } finally {
      clearTimeout(timeout);
      if (sequence === logSequence) {
        state.logLoading = false;
        logController = null;
        renderLogs();
      }
    }
  }

  $('project-list').addEventListener('click', event => {
    const button = event.target.closest('[data-project-id]');
    if (button) chooseProject(button.dataset.projectId);
  });
  $('project-search').addEventListener('input', () => state.snapshot && renderProjectList());
  $('service-list').addEventListener('click', event => {
    const button = event.target.closest('[data-service-id]');
    if (!button) return;
    const component = project()?.services.find(item => item.id === button.dataset.serviceId);
    if (!component) return;
    state.serviceId = component.id;
    state.sourceId = component.logs[0]?.id || '';
    clearLogSelection();
    renderServices(project());
    renderLogControls();
    renderLogs();
    loadLogs(true);
  });
  $('log-source').addEventListener('change', () => {
    const source = projectSources().find(item => item.id === $('log-source').value);
    if (!source) return;
    state.sourceId = source.id;
    state.serviceId = source.serviceId;
    clearLogSelection();
    renderServices(project());
    renderLogControls();
    renderLogs();
    loadLogs(true);
  });
  $('log-search').addEventListener('input', renderLogs);
  $('log-level').addEventListener('change', renderLogs);
  $('log-pause').addEventListener('click', () => {
    state.paused = !state.paused;
    if (state.paused) {
      logController?.abort();
      logSequence += 1;
      state.logLoading = false;
    }
    renderLogControls();
    renderLogs();
    if (!state.paused) loadLogs(true);
  });
  $('log-reload').addEventListener('click', () => loadLogs(true));
  $('log-autoscroll').addEventListener('change', () => {
    if ($('log-autoscroll').checked) $('log-output').scrollTop = $('log-output').scrollHeight;
  });
  $('port-search').addEventListener('input', renderPorts);
  $('port-category').addEventListener('change', renderPorts);
  $('port-table-body').addEventListener('click', event => {
    const button = event.target.closest('[data-project-id]');
    if (!button) return;
    chooseProject(button.dataset.projectId, button.dataset.serviceId);
    changeView('projects');
  });
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => changeView(button.dataset.view));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (!state.connected) loadSnapshot();
      loadLogs();
      renderConnection();
    }
  });
  $('host-label').textContent = location.host;
  loadSnapshot();
  const events = new EventSource('/api/events');
  events.addEventListener('open', () => { state.connected = true; renderConnection(); });
  events.addEventListener('snapshot', event => {
    try { applySnapshot(JSON.parse(event.data)); }
    catch (error) { state.transportError = error.message || 'Не удалось разобрать снимок процессов.'; renderConnection(); }
  });
  events.addEventListener('error', () => { state.connected = false; renderConnection(); });
  logTimer = setInterval(loadLogs, 2000);
  const statusTimer = setInterval(() => {
    renderConnection();
    if (!state.connected && !document.hidden) loadSnapshot();
  }, 5000);
  window.addEventListener('beforeunload', () => {
    events.close();
    clearInterval(logTimer);
    clearInterval(statusTimer);
    logController?.abort();
  });
})();
