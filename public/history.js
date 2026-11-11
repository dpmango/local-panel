import { el, formatBytes, formatCpu, formatMoment } from './ui.js';

const ns = 'http://www.w3.org/2000/svg';

function svgNode(tag, attributes = {}, text) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createHistory({ container, api, getProjects, onProjectSelect }) {
  const state = { projectId: '', hours: 1, data: null, error: '', loading: false, request: 0 };
  const header = el('div', 'page-heading');
  const heading = el('div');
  heading.append(el('h1', '', 'История'), el('p', 'page-description', 'Ресурсы и события за время работы панели.'));
  const selectors = el('div', 'history-selectors');
  const projectSelect = el('select');
  projectSelect.setAttribute('aria-label', 'Проект для истории');
  const rangeSelect = el('select');
  rangeSelect.setAttribute('aria-label', 'Период истории');
  for (const [value, label] of [[1, 'За час'], [6, 'За 6 часов'], [24, 'За 24 часа']]) {
    const option = el('option', '', label); option.value = value; rangeSelect.append(option);
  }
  const refresh = el('button', 'button button-link', 'Обновить'); refresh.type = 'button';
  selectors.append(projectSelect, rangeSelect, refresh); header.append(heading, selectors);
  const since = el('p', 'history-since');
  const error = el('div', 'notice notice-error'); error.hidden = true; error.setAttribute('role', 'status');
  const charts = el('div', 'history-charts');
  const eventsHeading = el('div', 'section-heading');
  eventsHeading.append(el('h2', '', 'События'));
  const count = el('span', 'section-context'); eventsHeading.append(count);
  const eventList = el('div', 'event-list');
  container.append(header, since, error, charts, eventsHeading, eventList);

  function updateProjects() {
    const current = state.projectId;
    projectSelect.replaceChildren();
    const all = el('option', '', 'Все проекты: события'); all.value = ''; projectSelect.append(all);
    for (const project of getProjects()) {
      const option = el('option', '', `${project.name}${project.hidden ? ' (скрыт)' : ''}`);
      option.value = project.id; projectSelect.append(option);
    }
    projectSelect.value = current;
    if (projectSelect.value !== current) state.projectId = '';
  }

  function chart(metric, title) {
    const panel = el('section', 'history-chart');
    const header = el('div', 'chart-heading');
    header.append(el('h2', '', title));
    const points = (state.data?.series.find(series => series.projectId === state.projectId)?.points || [])
      .filter(point => point.status !== 'unknown' && Number.isFinite(new Date(point.at).getTime()) && Number.isFinite(point[metric]))
      .sort((a, b) => new Date(a.at) - new Date(b.at));
    if (points.length) header.append(el('span', 'chart-current', metric === 'cpuPercent' ? formatCpu(points.at(-1)[metric]) : formatBytes(points.at(-1)[metric])));
    panel.append(header);
    const canvas = el('div', 'chart-canvas');
    panel.append(canvas);
    if (!points.length) {
      canvas.append(el('p', 'chart-empty', state.projectId ? 'Точек пока нет. Метрики сохраняются раз в 30 секунд.' : 'Выберите проект, чтобы посмотреть его ресурсы.'));
      return panel;
    }
    const columns = window.matchMedia('(min-width: 950px)').matches ? 2 : 1;
    const inset = window.matchMedia('(max-width: 540px)').matches ? 18 : 30;
    const width = Math.max(230, Math.floor((charts.clientWidth - (columns === 2 ? 18 : 0)) / columns - inset));
    const height = 190;
    const left = 51, top = 14, right = 15, bottom = 32;
    const start = new Date(state.data.from).getTime();
    const end = new Date(state.data.to).getTime();
    const duration = Math.max(1, end - start);
    const max = Math.max(metric === 'cpuPercent' ? 1 : 1024 * 1024, ...points.map(point => point[metric])) * 1.12;
    const x = at => left + (new Date(at).getTime() - start) / duration * (width - left - right);
    const y = value => height - bottom - value / max * (height - top - bottom);
    const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}. ${points.length} точек с ${formatMoment(points[0].at)}. Пробелы в наблюдении не соединяются.` });
    for (const part of [0, .5, 1]) {
      const value = max * part;
      svg.append(svgNode('line', { x1: left, y1: y(value), x2: width - right, y2: y(value), class: 'chart-grid' }));
      svg.append(svgNode('text', { x: left - 8, y: y(value) + 3, 'text-anchor': 'end', class: 'chart-label' }, metric === 'cpuPercent' ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : formatBytes(value)));
    }
    const ticks = width < 370 ? 3 : 5;
    for (let i = 0; i < ticks; i++) {
      const at = start + duration * i / (ticks - 1);
      svg.append(svgNode('text', { x: left + (width - left - right) * i / (ticks - 1), y: height - 8, 'text-anchor': i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle', class: 'chart-label' }, new Date(at).toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })));
    }
    let segment = [];
    const flush = () => {
      if (segment.length > 1) svg.append(svgNode('polyline', { points: segment.map(point => `${x(point.at).toFixed(2)},${y(point[metric]).toFixed(2)}`).join(' '), fill: 'none', class: 'chart-series' }));
      if (segment.length === 1) svg.append(svgNode('circle', { cx: x(segment[0].at), cy: y(segment[0][metric]), r: 2.5, class: 'chart-single-point' }));
      segment = [];
    };
    for (const point of points) {
      if (new Date(point.at).getTime() < start || new Date(point.at).getTime() > end) continue;
      if (segment.length && new Date(point.at) - new Date(segment.at(-1).at) > 90000) flush();
      segment.push(point);
    }
    flush();
    for (const point of points) {
      if (new Date(point.at).getTime() < start || new Date(point.at).getTime() > end) continue;
      const circle = svgNode('circle', { cx: x(point.at), cy: y(point[metric]), r: 5, class: 'chart-hit' });
      circle.append(svgNode('title', {}, `${formatMoment(point.at)} — ${metric === 'cpuPercent' ? formatCpu(point[metric]) : formatBytes(point[metric])}`));
      svg.append(circle);
    }
    canvas.append(svg);
    return panel;
  }

  function render() {
    error.hidden = !state.error;
    error.textContent = state.error;
    refresh.disabled = state.loading;
    since.textContent = state.data?.since ? `Наблюдение с ${formatMoment(state.data.since)}. Время — московское. До начала наблюдения данных нет.` : state.loading ? 'Загружаем историю наблюдения…' : 'История появится после начала наблюдения.';
    charts.replaceChildren(chart('cpuPercent', 'Загрузка CPU'), chart('memoryBytes', 'Память RSS'));
    const projects = new Map(getProjects().map(project => [project.id, project.name]));
    const events = state.data?.events || [];
    count.textContent = `${events.length} за выбранный период`;
    const fragment = document.createDocumentFragment();
    for (const event of events) {
      const row = el('article', `event-row event-${event.level}`);
      const time = el('time', 'event-time', formatMoment(event.at)); time.dateTime = event.at;
      const body = el('div', 'event-body');
      body.append(el('p', 'event-message', event.message));
      const context = [projects.get(event.projectId) || (event.projectId ? event.projectId : 'Панель'), event.serviceId].filter(Boolean).join(' / ');
      body.append(el('span', 'event-context', context));
      row.append(time, body); fragment.append(row);
    }
    if (!events.length) fragment.append(el('p', 'history-empty', state.loading ? 'Загружаем события…' : 'Событий за этот период нет.'));
    eventList.replaceChildren(fragment);
  }

  async function load() {
    const request = ++state.request;
    state.loading = true; state.error = ''; render();
    try {
      const query = new URLSearchParams({ hours: String(state.hours) });
      if (state.projectId) query.set('project', state.projectId);
      const result = await api(`/api/history?${query}`);
      if (request !== state.request) return;
      state.data = result;
    } catch (error) {
      if (request === state.request) state.error = error.message || 'Не удалось загрузить историю.';
    } finally {
      if (request === state.request) { state.loading = false; render(); }
    }
  }

  projectSelect.addEventListener('change', () => { state.projectId = projectSelect.value; state.data = null; onProjectSelect?.(state.projectId); load(); });
  rangeSelect.addEventListener('change', () => { state.hours = Number(rangeSelect.value); state.data = null; load(); });
  refresh.addEventListener('click', load);
  let previousWidth = 0;
  const resize = new ResizeObserver(entries => {
    const width = Math.floor(entries[0].contentRect.width);
    if (width && width !== previousWidth) { previousWidth = width; if (state.data) render(); }
  });
  resize.observe(charts);
  updateProjects(); render();
  return {
    show(projectId) { if (projectId !== undefined && projectId !== state.projectId) { state.projectId = projectId; state.data = null; } updateProjects(); return load(); },
    refresh: load,
    updateProjects,
    setProject(projectId) { state.projectId = projectId; updateProjects(); state.data = null; },
  };
}
