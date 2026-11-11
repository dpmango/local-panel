import { $, el, icon, replaceContent, formatBytes, formatCpu, formatTime, formatMoment, localUrl, confirmAction } from './ui.js';
import { createHistory } from './history.js';
import { createSettings } from './settings.js';

const readPreference = (name, fallback = '') => { try { return localStorage.getItem(`local-panel.${name}`) ?? fallback; } catch { return fallback; } };
const savePreference = (name, value) => { try { localStorage.setItem(`local-panel.${name}`, value); } catch { /* Браузер может запретить локальное хранилище. */ } };
const state = {
  snapshot: null, projectId: readPreference('project'), serviceId: '', sourceId: '', view: 'projects',
  connected: false, transportError: '', csrfToken: '', sessionError: '', registry: null,
  logs: null, logError: '', logLoading: false, paused: false,
  compact: readPreference('compact') === 'true', notifications: readPreference('notifications') === 'true',
  pendingControl: null,
};
const projectStates = { running: ['Работает', 'good'], partial: ['Требует внимания', 'warning'], stopped: ['Остановлен', 'muted'], unknown: ['Нет данных', 'muted'] };
const serviceStates = { responding: ['HTTP доступен', 'good'], listening: ['Порт открыт', 'quiet'], running: ['Процесс работает', 'good'], stopped: ['Выключен', 'muted'], unavailable: ['Не отвечает', 'warning'], unknown: ['Нет данных', 'muted'] };
const expectedStates = { running: 'Должен работать', stopped: 'Должен быть выключен', manual: 'Ручной режим' };
const errors = /\b(error|err|fatal|critical|traceback|exception)\b|ошибк|критич/i;
const warnings = /\b(warn(?:ing)?|wrn)\b|предупрежд/i;
let snapshotRequest = false;
let logController = null;
let logSequence = 0;
let issueIds = new Set();
let notificationsInitialized = false;
let notificationBaseline = true;
let notificationQuietUntil = 0;
let previousResumedAt = null;
let lastHistoryRefresh = 0;

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const mutation = method !== 'GET';
  if (mutation && !state.csrfToken) {
    const error = new Error('Нет действующего ключа сессии. Обновите страницу перед сохранением или управлением службами.');
    error.status = 403; throw error;
  }
  let response;
  try {
    response = await fetch(path, {
      method, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(mutation ? 30000 : 10000),
      headers: mutation ? { 'Content-Type': 'application/json', 'X-Panel-Token': state.csrfToken } : {},
      body: mutation ? JSON.stringify(options.body) : undefined,
    });
  } catch (cause) {
    const error = new Error(mutation ? 'Результат запроса неизвестен: соединение прервалось. Проверьте актуальное состояние перед новым действием.' : cause.name === 'TimeoutError' ? 'Локальная панель не ответила вовремя.' : 'Нет соединения с локальной панелью.');
    error.unknown = mutation; throw error;
  }
  let data;
  try { data = await response.json(); }
  catch {
    const error = new Error(mutation && response.ok ? 'Результат запроса неизвестен: подтверждение не удалось прочитать.' : `Панель вернула некорректный ответ (HTTP ${response.status}).`);
    error.unknown = mutation && response.ok; throw error;
  }
  if (!response.ok) {
    const error = new Error(response.status === 403 ? 'Ключ сессии устарел или запрос отклонён. Обновите страницу; действие автоматически не повторялось.' : data.error || `Запрос не выполнен: HTTP ${response.status}.`);
    error.status = response.status; throw error;
  }
  return data;
}

function showNotice(text, error = false) {
  $('action-notice').hidden = !text; $('action-notice').textContent = text;
  $('action-notice').classList.toggle('notice-error', error);
}

function visibleProjects() {
  return [...(state.snapshot?.projects || [])].filter(item => !item.hidden).sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || Number(Boolean(a.temporary)) - Number(Boolean(b.temporary)) || (a.group || '').localeCompare(b.group || '', 'ru') || a.name.localeCompare(b.name, 'ru'));
}

function project() { return state.snapshot?.projects.find(item => item.id === state.projectId) || null; }
function service() { return project()?.services.find(item => item.id === state.serviceId) || null; }
function projectSources(item = project()) { return (item?.services || []).flatMap(component => component.logs.map(source => ({ ...source, serviceId: component.id, serviceName: component.name }))); }
function projectPorts(item) { return [...new Set(item.services.flatMap(component => component.endpoints.map(endpoint => endpoint.port)))].sort((a, b) => a - b); }

function statusNode(status, states = projectStates) {
  const [label, tone] = states[status] || states.unknown;
  const node = el('span', `project-status tone-${tone}`); node.append(el('span', 'status-dot'), document.createTextNode(label)); return node;
}

function clearLogSelection() {
  logController?.abort(); logController = null; logSequence += 1;
  state.logs = null; state.logError = ''; state.logLoading = false;
}

function reconcileSelection() {
  const previousProject = state.projectId, previousSource = state.sourceId;
  const projects = visibleProjects();
  if (!projects.some(item => item.id === state.projectId)) { state.projectId = projects[0]?.id || ''; state.serviceId = ''; state.sourceId = ''; }
  const current = project();
  if (current && !current.services.some(item => item.id === state.serviceId)) state.serviceId = current.services[0]?.id || '';
  if (state.sourceId && !projectSources().some(item => item.id === state.sourceId)) state.sourceId = '';
  if (!current) { state.serviceId = ''; state.sourceId = ''; }
  const changed = previousProject !== state.projectId || previousSource !== state.sourceId;
  if (changed) clearLogSelection();
  return changed;
}

function issueProjects() { return new Map((state.snapshot?.projects || []).map(item => [item.id, item])); }

function renderIssueCount(snapshot) {
  const projects = new Map(snapshot.projects.map(item => [item.id, item]));
  const visibleIssues = (snapshot.issues || []).filter(issue => !projects.get(issue.projectId)?.hidden);
  const count = visibleIssues.length;
  document.title = count ? `(${count}) Local Panel` : 'Local Panel';
  const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
  const context = canvas.getContext('2d');
  context.fillStyle = '#202329'; context.beginPath(); context.roundRect(0, 0, 64, 64, 13); context.fill();
  context.strokeStyle = '#9ebce7'; context.lineWidth = 4; context.lineCap = 'round';
  for (const [x, start] of [[18, 24], [30, 34], [42, 17]]) { context.beginPath(); context.moveTo(x, start); context.lineTo(x, 45); context.stroke(); }
  if (count) {
    context.fillStyle = '#bc625c'; context.beginPath(); context.arc(47, 16, 16, 0, Math.PI * 2); context.fill();
    context.fillStyle = '#fff'; context.font = `600 ${count > 9 ? 17 : 21}px -apple-system, sans-serif`; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(count > 99 ? '99' : String(count), 47, 17);
  }
  document.querySelector('link[rel="icon"]').href = canvas.toDataURL('image/png');
}

function handleNotifications(snapshot) {
  const all = snapshot.issues || [];
  const nextIds = new Set(all.map(issue => issue.id));
  const resumed = snapshot.resumedAt && previousResumedAt && snapshot.resumedAt !== previousResumedAt;
  if (snapshot.resumedAt) previousResumedAt = snapshot.resumedAt;
  if (resumed) { notificationBaseline = true; notificationQuietUntil = Date.now() + 20000; }
  if (snapshot.scannedAt && !snapshot.error && Date.now() - new Date(snapshot.scannedAt).getTime() < 15000 && notificationsInitialized && !notificationBaseline && Date.now() >= notificationQuietUntil && state.notifications && 'Notification' in window && Notification.permission === 'granted') {
    const projects = issueProjects();
    const fresh = all.filter(issue => {
      const item = projects.get(issue.projectId), component = item?.services.find(service => service.id === issue.serviceId);
      return !issueIds.has(issue.id) && item && !item.hidden && !item.quiet && (!component?.expected || component.expected === 'running');
    });
    if (fresh.length) {
      const first = fresh[0], item = projects.get(first.projectId);
      try {
        const notification = new Notification(fresh.length === 1 ? `${item.name}: требуется внимание` : `${fresh.length} новых проблем в Local Panel`, { body: fresh.length === 1 ? first.message : fresh.slice(0, 3).map(issue => `${projects.get(issue.projectId)?.name}: ${issue.message}`).join('\n'), tag: `local-panel-${first.id}` });
        notification.onclick = () => { window.focus(); chooseProject(first.projectId); changeView('projects'); notification.close(); };
      } catch { state.notifications = false; savePreference('notifications', 'false'); renderPreferences(); showNotice('Браузер отклонил уведомление. Проблемы остаются видны в панели.', true); }
    }
  }
  if (snapshot.scannedAt) { issueIds = nextIds; notificationsInitialized = true; notificationBaseline = false; }
}

function applySnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.projects) || !Array.isArray(snapshot.ports)) throw new Error('Панель получила неполный снимок процессов.');
  if (state.snapshot?.scannedAt && snapshot.scannedAt && new Date(snapshot.scannedAt) < new Date(state.snapshot.scannedAt)) return;
  state.snapshot = snapshot; state.transportError = '';
  const changed = reconcileSelection();
  renderSnapshot(); handleNotifications(snapshot); renderIssueCount(snapshot);
  history.updateProjects();
  if (changed || !state.logs && !state.logLoading && !state.paused) loadLogs(changed);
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

function renderSnapshot() {
  const projects = visibleProjects();
  $('nav-project-count').textContent = String(projects.length); $('nav-port-count').textContent = String(state.snapshot.ports.length); $('sidebar-count').textContent = String(projects.length);
  renderConnection(); renderProjectList(); renderProject(); renderPorts(); renderCompact();
}

function renderProjectList() {
  const query = $('project-search').value.trim().toLocaleLowerCase('ru-RU');
  const items = visibleProjects().filter(item => `${item.name} ${item.path} ${item.stack.join(' ')} ${item.group || ''}`.toLocaleLowerCase('ru-RU').includes(query));
  const fragment = document.createDocumentFragment();
  let previousGroup = null;
  for (const item of items) {
    const group = item.favorite ? 'Избранное' : item.temporary ? 'Временные проекты' : item.group || 'Проекты';
    if (group !== previousGroup && (group !== 'Проекты' || previousGroup !== null)) fragment.append(el('div', 'project-group-label', group));
    previousGroup = group;
    const button = el('button', `project-button${item.id === state.projectId ? ' is-selected' : ''}`);
    button.type = 'button'; button.dataset.projectId = item.id; button.dataset.focusKey = `project:${item.id}`; button.setAttribute('aria-pressed', String(item.id === state.projectId));
    const [status, tone] = projectStates[item.status] || projectStates.unknown;
    button.setAttribute('aria-label', `${item.name}: ${status}`);
    const top = el('span', 'project-line'); const indicator = el('span', `status-dot tone-${tone}`); indicator.setAttribute('aria-hidden', 'true');
    top.append(el('span', 'project-name', `${item.favorite ? '★ ' : ''}${item.name}`), indicator);
    button.append(top, el('div', 'project-runtime', item.stack.join(' / ') || 'Локальный процесс'));
    const ports = projectPorts(item), endpointList = el('div', 'project-ports');
    for (const port of ports) endpointList.append(el('span', 'project-port', `:${port}`));
    if (!ports.length) endpointList.append(el('span', 'project-port', item.services.some(component => component.pids.length) ? 'Фоновый процесс' : 'Нет открытых портов'));
    button.append(endpointList);
    if (item.issues?.length) button.append(el('div', 'project-issue-count tone-warning', `Требует внимания: ${item.issues.length}`));
    else if (item.services.some(component => component.pids.length)) button.append(el('div', 'project-metrics', `${formatCpu(item.cpuPercent)} CPU   ${formatBytes(item.memoryBytes)} RSS`));
    fragment.append(button);
  }
  if (!items.length) fragment.append(el('p', 'sidebar-empty', query ? 'Проектов по этому запросу нет.' : 'Нет видимых проектов. Каталог, включая скрытые, доступен в настройках.'));
  replaceContent($('project-list'), fragment);
}

function renderCompact() {
  const fragment = document.createDocumentFragment();
  const header = el('div', 'compact-heading'); header.append(el('h1', '', 'Локальные проекты'), el('span', 'section-context', 'Нажмите проект для подробностей')); fragment.append(header);
  for (const item of visibleProjects()) {
    const row = el('button', 'compact-project'); row.type = 'button'; row.dataset.projectId = item.id; row.dataset.focusKey = `compact:${item.id}`;
    const name = el('span', 'compact-name'); name.append(el('strong', '', `${item.favorite ? '★ ' : ''}${item.name}`), statusNode(item.status));
    const ports = el('span', 'compact-ports', projectPorts(item).map(port => `:${port}`).join('  ') || 'Без TCP-портов');
    const stats = el('span', 'compact-stats', item.services.some(component => component.pids.length) ? `${formatCpu(item.cpuPercent)} CPU / ${formatBytes(item.memoryBytes)} RSS` : 'Процессов нет');
    const issues = el('span', `compact-issues${item.issues?.length ? ' tone-warning' : ''}`, item.issues?.length ? item.issues.map(issue => issue.message).join('; ') : item.group || `Компонентов: ${item.services.length}`);
    row.append(name, ports, stats, issues); fragment.append(row);
  }
  if (!visibleProjects().length) fragment.append(el('p', 'settings-empty', 'Нет видимых проектов. Добавьте проект или измените скрытие в настройках.'));
  replaceContent($('compact-overview'), fragment);
}

function renderProject() {
  const item = project();
  $('services-section').hidden = !item; $('log-section').hidden = !item;
  if (!item) {
    const empty = el('div', 'initial-state'); empty.append(el('span', 'initial-symbol', '⌁'), el('h2', '', 'Проект не выбран'), el('p', '', 'Выберите проект слева, посмотрите порты или добавьте настройку проекта.'));
    const add = el('button', 'button button-link', 'Добавить проект'); add.type = 'button'; add.dataset.openSettings = ''; empty.append(add);
    $('project-overview').replaceChildren(empty); return;
  }
  const fragment = document.createDocumentFragment(), titleRow = el('div', 'project-title-row');
  titleRow.append(el('h1', 'project-title', item.name));
  const titleActions = el('div', 'project-title-actions');
  const edit = el('button', 'button button-quiet icon-button'); edit.type = 'button'; edit.append(icon('settings')); edit.dataset.editProject = item.id; edit.dataset.focusKey = 'edit-project'; edit.setAttribute('aria-label', `Настроить ${item.name}`); edit.title = 'Настроить проект'; titleActions.append(edit);
  const url = item.services.map(component => localUrl(component.url)).find(Boolean);
  if (url) { const open = el('a', 'button button-link', 'Открыть проект'); open.href = url; open.target = '_blank'; open.rel = 'noopener noreferrer'; open.dataset.focusKey = 'open-project'; open.setAttribute('aria-label', `Открыть ${item.name}`); open.append(icon('external')); titleActions.append(open); }
  titleRow.append(titleActions); fragment.append(titleRow, el('p', 'project-path', item.path));
  const badges = el('div', 'project-badges'); badges.append(statusNode(item.status));
  for (const stack of item.stack) badges.append(el('span', 'stack-label', stack));
  if (item.source === 'discovered') badges.append(el('span', 'discovered-label', 'Обнаружен автоматически'));
  if (item.group) badges.append(el('span', 'discovered-label', item.group));
  fragment.append(badges);
  const totals = el('div', 'project-totals'), hasProcesses = item.services.some(component => component.pids.length);
  for (const [value, label] of [[hasProcesses ? formatCpu(item.cpuPercent) : '—', 'CPU'], [hasProcesses ? formatBytes(item.memoryBytes) : '—', 'RSS']]) { const metric = el('span'); metric.append(el('strong', '', value), document.createTextNode(label)); totals.append(metric); }
  const portTotal = el('span'); portTotal.append(document.createTextNode('Портов: '), el('strong', '', projectPorts(item).length)); totals.append(portTotal); fragment.append(totals);
  if (item.issues?.length) { const issues = el('ul', 'project-issues'); for (const issue of item.issues) issues.append(el('li', `tone-${issue.level === 'error' ? 'error' : 'warning'}`, issue.message)); fragment.append(issues); }
  replaceContent($('project-overview'), fragment);
  $('services-count').textContent = `${item.services.length} в проекте`;
  renderServices(item); renderLogControls(); if (!state.logs) renderLogs();
}

function renderServices(item) {
  const fragment = document.createDocumentFragment();
  for (const component of item.services) {
    const row = el('article', `service-row service-row-rich${component.id === state.serviceId ? ' is-selected' : ''}`), main = el('div', 'service-main');
    const select = el('button', 'service-name-button', component.name); select.type = 'button'; select.dataset.serviceId = component.id; select.dataset.focusKey = `service:${component.id}`; select.setAttribute('aria-pressed', String(component.id === state.serviceId)); select.setAttribute('aria-label', `Показать логи: ${component.name}`);
    if (component.logs.length) select.append(icon('logs'));
    main.append(select, el('div', 'service-runtime', `${component.runtime || component.kind || 'Процесс'}${component.pids.length ? ` / PID ${component.pids.join(', ')}` : ''}`));
    main.append(el('div', 'service-expected', expectedStates[component.expected || 'running']));
    const facts = el('div', 'service-facts');
    const processTone = component.status === 'unknown' ? 'muted' : component.pids.length ? 'good' : 'muted';
    facts.append(el('div', `service-fact tone-${processTone}`, component.status === 'unknown' ? 'Процесс: нет данных' : component.pids.length ? 'Процесс найден' : 'Процесс не найден'));
    const [, httpTone] = serviceStates[component.status] || serviceStates.unknown;
    let http = component.probe ? component.probe.code ? `HTTP ${component.probe.code}${component.probe.latencyMs != null ? ` / ${Math.round(component.probe.latencyMs)} мс` : ''}` : 'HTTP не ответил' : component.endpoints.length ? 'Порт открыт / HTTP не проверялся' : 'HTTP-проверка не настроена';
    facts.append(el('div', `service-fact tone-${component.probe ? httpTone : 'muted'}`, http));
    if (component.endpoints.length) facts.append(el('div', 'service-endpoints', component.endpoints.map(endpoint => `:${endpoint.port}`).join('  ')));
    if (component.probe?.error) facts.append(el('div', 'service-note', component.probe.error));
    const activity = component.activity;
    const activityLabel = activity?.state === 'ok' ? 'Активность подтверждена' : activity?.state === 'stale' ? 'Активность просрочена' : activity?.state === 'not-configured' ? 'Активность не настроена' : 'Активность: нет данных';
    const activityNode = el('div', 'service-activity'); activityNode.append(el('div', `service-fact tone-${activity?.state === 'ok' ? 'good' : activity?.state === 'stale' ? 'warning' : 'muted'}`, activityLabel));
    if (activity?.detail) activityNode.append(el('div', 'service-note', activity.detail));
    activityNode.append(el('div', 'service-note', `Heartbeat: ${formatMoment(activity?.heartbeatAt)}`), el('div', 'service-note', `Последний успех: ${formatMoment(activity?.lastSuccessAt)}`));
    const metrics = el('div', 'service-numbers'); metrics.append(el('div', '', `${component.pids.length ? formatCpu(component.cpuPercent) : '—'} CPU`), el('div', 'service-memory', `${component.pids.length ? formatBytes(component.memoryBytes) : '—'} RSS`));
    if (component.uptime) metrics.append(el('div', 'service-note', `Работает ${component.uptime}`));
    const controls = el('div', 'service-controls');
    if (component.control?.available) {
      const running = component.pids.length > 0;
      for (const [action, label] of [['start', 'Запустить'], ['stop', 'Остановить'], ['restart', 'Перезапустить']]) {
        const button = el('button', `button button-quiet${action === 'stop' ? ' control-stop' : ''}`, label); button.type = 'button'; button.dataset.controlAction = action; button.dataset.serviceId = component.id; button.dataset.focusKey = `control:${component.id}:${action}`;
        button.disabled = Boolean(state.pendingControl) || !state.csrfToken || action === 'start' && running || action !== 'start' && !running;
        if (!state.csrfToken) button.title = state.sessionError || 'Загружаем сессию управления';
        controls.append(button);
      }
      if (state.pendingControl?.serviceId === component.id) controls.append(el('span', 'service-note', 'Операция выполняется…'));
    } else controls.append(el('span', 'service-note', component.control?.reason || 'Управление не подключено'));
    row.append(main, facts, activityNode, metrics, controls);
    if (component.issues?.length) { const issues = el('ul', 'service-issues'); for (const issue of component.issues) issues.append(el('li', `tone-${issue.level === 'error' ? 'error' : 'warning'}`, issue.message)); row.append(issues); }
    fragment.append(row);
  }
  replaceContent($('service-list'), fragment);
}

function renderLogControls() {
  const options = document.createDocumentFragment(), all = el('option', '', 'Общий журнал проекта'); all.value = ''; options.append(all);
  for (const source of projectSources()) { const option = el('option', '', `${source.serviceName} / ${source.label}`); option.value = source.id; options.append(option); }
  $('log-source').replaceChildren(options); $('log-source').value = state.sourceId; $('log-source').disabled = !project();
  $('log-service-name').textContent = state.sourceId ? projectSources().find(source => source.id === state.sourceId)?.serviceName || '' : 'Все компоненты';
  $('log-pause').disabled = !project(); $('log-reload').disabled = !project() || state.logLoading;
  $('log-pause').setAttribute('aria-pressed', String(state.paused)); $('pause-label').textContent = state.paused ? 'Продолжить' : 'Пауза'; $('pause-icon').textContent = state.paused ? '▷' : 'Ⅱ';
  $('log-refresh-state').textContent = state.paused ? 'На паузе' : 'Обновление каждые 2 с'; $('log-live-state').classList.toggle('paused', state.paused); $('log-live-state').hidden = !project();
}

function filteredEntries() {
  const query = $('log-search').value.toLocaleLowerCase('ru-RU'), level = $('log-level').value;
  return (state.logs?.entries || []).filter(entry => (!query || `${entry.text} ${entry.serviceName} ${entry.label || ''}`.toLocaleLowerCase('ru-RU').includes(query)) && (level === 'all' || level === 'error' && entry.level === 'error' || level === 'warning' && entry.level === 'warn'));
}

function renderLogs() {
  const entries = state.logs?.entries || [], filtered = filteredEntries(), fragment = document.createDocumentFragment();
  for (const entry of filtered) {
    const block = el('article', `log-entry log-entry-${entry.level}`), header = el('div', 'log-entry-header');
    header.append(el('span', 'log-entry-source', `${entry.serviceName} / ${entry.label || entry.source}`));
    header.append(el('span', 'log-entry-time', entry.at ? formatMoment(entry.at) : 'Время записи неизвестно'));
    if (!entry.at && entry.fileUpdatedAt) header.append(el('span', 'log-entry-file-time', `Файл: ${formatMoment(entry.fileUpdatedAt)}`));
    const text = el('pre', 'log-entry-text', entry.text); block.append(header, text); fragment.append(block);
  }
  const output = $('log-output'), scrollTop = output.scrollTop;
  $('log-lines').replaceChildren(fragment); $('log-lines').hidden = !filtered.length; $('log-empty').hidden = Boolean(filtered.length);
  const sourceErrors = state.logs?.errors?.map(item => `${item.source}: ${item.error}`).join('\n') || '';
  const error = [state.logError, sourceErrors].filter(Boolean).join('\n'); $('log-error').hidden = !error; $('log-error').textContent = error;
  let empty = 'В загруженном хвосте пока нет записей.';
  if (!project()) empty = 'Выберите проект.';
  else if (!state.logs && state.logLoading) empty = 'Читаем последние записи…';
  else if (!state.logs && state.logError) empty = 'Не удалось прочитать журнал. Причина указана выше.';
  else if (state.logs?.missing) empty = 'Файл лога ещё не создан. Панель проверит его снова.';
  else if (entries.length && !filtered.length) empty = 'Нет записей по выбранному фильтру.';
  else if (!projectSources().length) empty = 'Логи этого проекта пока не подключены. Источники можно указать в настройках.';
  $('log-empty').textContent = empty;
  $('log-count').textContent = state.logs ? `${filtered.length} из ${entries.length} записей / поиск только в загруженном хвосте${state.logs.truncated ? ' / выборка ограничена по объёму' : ''}` : 'Выборка: до 200 строк';
  $('log-updated').textContent = state.logs?.updatedAt ? `${state.logs.legacy ? 'Файл обновлён в' : 'Выборка прочитана в'} ${formatMoment(state.logs.updatedAt)}` : '';
  output.scrollTop = $('log-autoscroll').checked && !state.paused ? output.scrollHeight : scrollTop;
  $('log-reload').disabled = !project() || state.logLoading; $('log-copy').disabled = !filtered.length; $('log-export').disabled = !filtered.length;
}

function normalizeLegacy(data) {
  const source = projectSources().find(item => item.id === state.sourceId), entries = [];
  let block = [];
  const flush = () => {
    if (!block.length) return;
    const text = block.join('\n');
    entries.push({ id: `${state.sourceId}:${entries.length}`, source: data.source, label: data.label, serviceId: source?.serviceId || '', serviceName: source?.serviceName || 'Лог', at: null, fileUpdatedAt: data.updatedAt, level: errors.test(text) ? 'error' : warnings.test(text) ? 'warn' : 'unknown', text }); block = [];
  };
  for (const line of data.lines) {
    if (block.length && /^(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\[?\d{2}:\d{2}:\d{2}|\[(?:INFO|WARN|ERROR|DEBUG)\])/.test(line)) flush();
    block.push(String(line));
  }
  flush(); return { entries, truncated: data.truncated, updatedAt: data.updatedAt, missing: data.missing, errors: [], legacy: true };
}

async function loadLogs(force = false) {
  if (!project() || state.view !== 'projects' || state.compact || !force && (state.paused || state.logLoading || document.hidden)) return;
  logController?.abort(); const controller = new AbortController(); logController = controller;
  const selectedProject = state.projectId, source = state.sourceId, sequence = ++logSequence;
  state.logLoading = true; if (!state.logs) renderLogs(); else $('log-reload').disabled = true;
  const timeout = setTimeout(() => controller.abort('timeout'), 10000);
  try {
    const query = new URLSearchParams({ lines: '200' }); query.set(source ? 'source' : 'project', source || selectedProject);
    const response = await fetch(`/api/logs?${query}`, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `Не удалось прочитать журнал: HTTP ${response.status}.`);
    if (sequence !== logSequence || source !== state.sourceId || selectedProject !== state.projectId) return;
    if (source && !Array.isArray(data.lines) || !source && !Array.isArray(data.entries)) throw new Error('Панель вернула некорректный ответ журнала.');
    state.logs = source ? normalizeLegacy(data) : data; state.logError = '';
  } catch (error) {
    if (sequence !== logSequence || source !== state.sourceId || selectedProject !== state.projectId) return;
    if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
    state.logError = controller.signal.reason === 'timeout' ? 'Журнал не ответил за 10 секунд. Повторим чтение автоматически.' : error.message || 'Не удалось прочитать журнал.';
  } finally {
    clearTimeout(timeout);
    if (sequence === logSequence) { state.logLoading = false; logController = null; renderLogs(); }
  }
}

function exportText() {
  return filteredEntries().map(entry => `${entry.at ? formatMoment(entry.at) : `Время записи неизвестно; файл ${formatMoment(entry.fileUpdatedAt)}`} [${entry.serviceName} / ${entry.label || entry.source}]\n${entry.text}`).join('\n\n');
}

function renderPorts() {
  const all = state.snapshot?.ports || [], query = $('port-search').value.trim().toLocaleLowerCase('ru-RU'), category = $('port-category').value;
  const rows = all.filter(port => (category === 'all' || port.category === category) && `${port.port} ${port.process} ${port.projectName || ''} ${port.addresses.join(' ')} ${port.pids.join(' ')}`.toLocaleLowerCase('ru-RU').includes(query)).sort((a, b) => a.port - b.port || a.process.localeCompare(b.process));
  const fragment = document.createDocumentFragment();
  for (const port of rows) {
    const row = el('tr'); row.append(el('td', 'port-number', `:${port.port}`), el('td', 'port-process', port.process));
    const projectCell = el('td'), owner = state.snapshot.projects.find(item => item.id === port.projectId);
    if (owner && !owner.hidden) { const button = el('button', 'port-project-button', port.projectName || port.projectId); button.type = 'button'; button.dataset.projectId = port.projectId; button.dataset.serviceId = port.serviceId || ''; button.dataset.focusKey = `port-project:${port.id}`; projectCell.append(button); if (port.temporary) projectCell.append(el('div', 'port-scope', 'Временный проект')); }
    else projectCell.append(el('span', 'port-category-label', owner?.hidden ? `${owner.name} (скрыт)` : port.category === 'infrastructure' ? 'Инфраструктура' : 'Система / приложение'));
    const addresses = el('td', 'port-address'); addresses.append(el('div', '', port.addresses.join(', ')), el('div', `port-scope${port.scope === 'network' ? ' network' : ''}`, port.scope === 'network' ? 'Сетевой адрес' : 'Этот Mac'));
    row.append(projectCell, addresses, el('td', 'port-pids', port.pids.join(', '))); fragment.append(row);
  }
  replaceContent($('port-table-body'), fragment); $('ports-empty').hidden = Boolean(rows.length); $('port-result-count').textContent = `${rows.length} из ${all.length}`;
}

function chooseProject(id, requestedService = '') {
  const next = state.snapshot?.projects.find(item => item.id === id && !item.hidden); if (!next) return;
  const changed = state.projectId !== id; state.projectId = id;
  if (changed || requestedService) { state.serviceId = requestedService; state.sourceId = ''; clearLogSelection(); }
  reconcileSelection(); savePreference('project', state.projectId); history.setProject(state.projectId);
  renderProjectList(); renderProject(); renderCompact(); if (changed || requestedService) loadLogs(true);
}

function changeView(view) {
  state.view = view;
  for (const name of ['ports', 'history', 'settings']) $(`${name}-view`).hidden = name !== view;
  $('projects-view').hidden = view !== 'projects' || state.compact; $('compact-overview').hidden = view !== 'projects' || !state.compact;
  for (const button of document.querySelectorAll('[data-view]')) { button.classList.toggle('is-active', button.dataset.view === view); button.setAttribute('aria-pressed', String(button.dataset.view === view)); }
  if (view === 'projects') { renderProjectList(); renderProject(); renderCompact(); loadLogs(!state.logs); }
  if (view === 'history') { lastHistoryRefresh = Date.now(); history.show(state.projectId); }
  if (view === 'settings') settings.load();
}

async function loadSnapshot() {
  if (snapshotRequest) return; snapshotRequest = true;
  try { applySnapshot(await api('/api/snapshot')); }
  catch (error) { state.transportError = error.message || 'Нет соединения с локальной панелью.'; renderConnection(); }
  finally { snapshotRequest = false; }
}

async function controlService(serviceId, action) {
  const item = project(), component = item?.services.find(value => value.id === serviceId);
  if (!item || !component?.control?.available || state.pendingControl) return;
  if (!state.csrfToken) { showNotice(state.sessionError || 'Сессия ещё не готова. Обновите страницу перед управлением службами.', true); return; }
  const verbs = { start: 'Запустить', stop: 'Остановить', restart: 'Перезапустить' };
  const expectedLabel = component.control.label;
  if (!await confirmAction({ title: `${verbs[action]} «${item.name} / ${component.name}»?`, message: `Служба: ${expectedLabel || component.id}.\nЭто изменит состояние локального процесса.`, danger: action === 'stop' })) return;
  const operationId = crypto.randomUUID();
  state.pendingControl = { serviceId, operationId }; $('control-result').hidden = false; $('control-result').classList.remove('notice-error'); $('control-result').textContent = `${verbs[action]}: операция выполняется…`; renderServices(item);
  try {
    const result = await api('/api/control', { method: 'POST', body: { projectId: item.id, serviceId, action, operationId, expectedLabel } });
    $('control-result').textContent = `${item.name} / ${component.name}: ${result.message || 'Операция завершена. Обновляем состояние.'}`;
    await loadSnapshot(); if (state.view === 'history') history.refresh();
  } catch (error) {
    $('control-result').classList.add('notice-error');
    $('control-result').textContent = `${item.name} / ${component.name}: ${error.unknown ? 'результат операции неизвестен: подтверждение не получено. Проверьте состояние компонента и события в истории. Автоматического повтора не будет.' : error.message}`;
    if (error.unknown) loadSnapshot();
  } finally { state.pendingControl = null; if (project()) renderServices(project()); }
}

function renderPreferences() {
  document.body.classList.toggle('compact-mode', state.compact); $('compact-toggle').setAttribute('aria-pressed', String(state.compact));
  const allowed = 'Notification' in window && Notification.permission === 'granted';
  $('notification-toggle').setAttribute('aria-pressed', String(state.notifications && allowed));
  const label = state.notifications && allowed ? 'Выключить уведомления' : 'Включить уведомления'; $('notification-toggle').setAttribute('aria-label', label); $('notification-toggle').title = label;
}

const settings = createSettings({ container: $('settings-view'), api, onRegistry(registry) { state.registry = registry; loadSnapshot(); } });
const history = createHistory({ container: $('history-view'), api, getProjects: () => state.snapshot?.projects || [], onProjectSelect(id) { if (id) chooseProject(id); } });

$('project-list').addEventListener('click', event => { const button = event.target.closest('[data-project-id]'); if (button) chooseProject(button.dataset.projectId); });
$('project-search').addEventListener('input', () => state.snapshot && renderProjectList());
$('compact-overview').addEventListener('click', event => { const button = event.target.closest('[data-project-id]'); if (button) { state.compact = false; savePreference('compact', 'false'); renderPreferences(); chooseProject(button.dataset.projectId); changeView('projects'); } });
$('project-overview').addEventListener('click', event => { const button = event.target.closest('[data-edit-project],[data-open-settings]'); if (button) { changeView('settings'); settings.openEditor(button.dataset.editProject || null); } });
$('service-list').addEventListener('click', event => {
  const control = event.target.closest('[data-control-action]'); if (control) { controlService(control.dataset.serviceId, control.dataset.controlAction); return; }
  const button = event.target.closest('[data-service-id]'); if (!button) return;
  const component = project()?.services.find(item => item.id === button.dataset.serviceId); if (!component) return;
  state.serviceId = component.id; state.sourceId = component.logs[0]?.id || ''; clearLogSelection(); renderServices(project()); renderLogControls(); renderLogs(); loadLogs(true);
});
$('log-source').addEventListener('change', () => { state.sourceId = $('log-source').value; const source = projectSources().find(item => item.id === state.sourceId); if (source) state.serviceId = source.serviceId; clearLogSelection(); renderServices(project()); renderLogControls(); renderLogs(); loadLogs(true); });
$('log-search').addEventListener('input', renderLogs); $('log-level').addEventListener('change', renderLogs);
$('log-pause').addEventListener('click', () => { state.paused = !state.paused; if (state.paused) { logController?.abort(); logController = null; logSequence += 1; state.logLoading = false; } renderLogControls(); renderLogs(); if (!state.paused) loadLogs(true); });
$('log-reload').addEventListener('click', () => loadLogs(true));
$('log-autoscroll').addEventListener('change', () => { if ($('log-autoscroll').checked) $('log-output').scrollTop = $('log-output').scrollHeight; });
$('log-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(exportText()); showNotice('Загруженные записи по текущему фильтру скопированы.'); } catch { showNotice('Браузер не разрешил копирование. Можно скачать журнал в .txt.', true); } });
$('log-export').addEventListener('click', () => { const blob = new Blob([exportText()], { type: 'text/plain;charset=utf-8' }), url = URL.createObjectURL(blob), link = el('a'); link.href = url; link.download = `${state.projectId || 'local-panel'}-logs.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
$('port-search').addEventListener('input', renderPorts); $('port-category').addEventListener('change', renderPorts);
$('port-table-body').addEventListener('click', event => { const button = event.target.closest('[data-project-id]'); if (button) { chooseProject(button.dataset.projectId, button.dataset.serviceId); changeView('projects'); } });
for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => changeView(button.dataset.view));
$('compact-toggle').addEventListener('click', () => { state.compact = !state.compact; savePreference('compact', String(state.compact)); renderPreferences(); changeView('projects'); });
$('notification-toggle').addEventListener('click', async () => {
  if (!('Notification' in window)) { showNotice('Этот браузер не поддерживает локальные уведомления.', true); return; }
  if (state.notifications && Notification.permission === 'granted') { state.notifications = false; savePreference('notifications', 'false'); renderPreferences(); showNotice('Уведомления выключены.'); return; }
  let permission;
  try { permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission; }
  catch { showNotice('Браузер не разрешил запрос уведомлений. Состояние проектов по-прежнему доступно в панели.', true); return; }
  state.notifications = permission === 'granted'; savePreference('notifications', String(state.notifications)); notificationBaseline = true; renderPreferences();
  showNotice(state.notifications ? 'Уведомления включены только для новых проблем. Скрытые и тихие проекты не уведомляют.' : 'Разрешение на уведомления не получено. Панель продолжит показывать проблемы в браузере.', !state.notifications);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (!state.connected) loadSnapshot(); loadLogs(); renderConnection(); } });
$('host-label').textContent = `${location.host} / время MSK`;
renderPreferences(); changeView('projects');
api('/api/session').then(data => { state.csrfToken = data.csrfToken; if (project()) renderServices(project()); }).catch(error => { state.sessionError = error.message; if (project()) renderServices(project()); });
settings.load(); loadSnapshot();
const events = new EventSource('/api/events');
events.addEventListener('open', () => { if (notificationsInitialized) { notificationBaseline = true; notificationQuietUntil = Date.now() + 20000; } state.connected = true; renderConnection(); });
events.addEventListener('snapshot', event => { try { applySnapshot(JSON.parse(event.data)); } catch (error) { state.transportError = error.message || 'Не удалось разобрать снимок процессов.'; renderConnection(); } });
events.addEventListener('error', () => { state.connected = false; notificationBaseline = true; renderConnection(); });
const logTimer = setInterval(() => loadLogs(), 2000);
const statusTimer = setInterval(() => { renderConnection(); if (!state.connected && !document.hidden) loadSnapshot(); if (state.view === 'history' && !document.hidden && Date.now() - lastHistoryRefresh > 30000) { lastHistoryRefresh = Date.now(); history.refresh(); } }, 5000);
window.addEventListener('beforeunload', () => { events.close(); clearInterval(logTimer); clearInterval(statusTimer); logController?.abort(); });
