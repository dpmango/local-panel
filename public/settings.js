import { el, icon, confirmAction } from './ui.js';

const slugPattern = '[a-z0-9][a-z0-9-]*';

function textField(label, name, value = '', options = {}) {
  const wrapper = el('label', `form-field${options.wide ? ' form-field-wide' : ''}`);
  wrapper.append(el('span', 'field-label', label));
  const input = el(options.multiline ? 'textarea' : 'input');
  input.name = name;
  input.value = value ?? '';
  if (!options.multiline) input.type = options.type || 'text';
  else input.rows = options.rows || 3;
  if (options.required) input.required = true;
  if (options.pattern) input.pattern = options.pattern;
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.min != null) input.min = options.min;
  if (options.max != null) input.max = options.max;
  if (options.readOnly) input.readOnly = true;
  if (options.hint) {
    const hint = el('span', 'field-hint', options.hint);
    wrapper.append(input, hint);
  } else wrapper.append(input);
  return wrapper;
}

function selectField(label, name, value, options) {
  const wrapper = el('label', 'form-field');
  wrapper.append(el('span', 'field-label', label));
  const select = el('select'); select.name = name;
  for (const [optionValue, title] of options) { const option = el('option', '', title); option.value = optionValue; select.append(option); }
  select.value = value;
  wrapper.append(select); return wrapper;
}

function checkField(label, name, checked) {
  const wrapper = el('label', 'check-label settings-check');
  const input = el('input'); input.type = 'checkbox'; input.name = name; input.checked = Boolean(checked);
  wrapper.append(input, el('span', '', label)); return wrapper;
}

function lines(value) {
  return String(value || '').split('\n').map(item => item.trim()).filter(Boolean);
}

export function createSettings({ container, api, onRegistry }) {
  const state = { registry: null, pending: false, original: null, conflict: false, formRevision: null };
  const header = el('div', 'page-heading');
  const heading = el('div'); heading.append(el('h1', '', 'Настройки проектов'), el('p', 'page-description', 'Состав компонентов, проверки и источники активности. Сохранение не выполняет команды.'));
  const actions = el('div', 'settings-header-actions');
  const reload = el('button', 'button button-quiet', 'Обновить каталог'); reload.type = 'button';
  const add = el('button', 'button button-link', 'Добавить проект'); add.type = 'button'; add.prepend(icon('plus'));
  actions.append(reload, add); header.append(heading, actions);
  const message = el('div', 'notice action-notice'); message.hidden = true; message.setAttribute('role', 'status');
  const list = el('div', 'settings-list');
  container.append(header, message, list);

  const dialog = el('dialog', 'project-editor');
  dialog.setAttribute('aria-labelledby', 'project-editor-heading');
  const form = el('form', 'project-form'); form.noValidate = true;
  const editorHeader = el('div', 'editor-header');
  const editorTitle = el('h2', '', 'Добавить проект'); editorTitle.id = 'project-editor-heading';
  const close = el('button', 'button button-quiet', 'Закрыть'); close.type = 'button';
  editorHeader.append(editorTitle, close);
  const editorBody = el('div', 'editor-body');
  const editorMessage = el('div', 'notice action-notice'); editorMessage.hidden = true; editorMessage.setAttribute('role', 'status');
  const reloadForm = el('button', 'button button-quiet', 'Загрузить актуальную карточку'); reloadForm.type = 'button'; reloadForm.hidden = true;
  const fields = el('div', 'project-fields');
  const serviceHeading = el('div', 'section-heading editor-services-heading');
  serviceHeading.append(el('h3', '', 'Компоненты'));
  const addService = el('button', 'button button-link', 'Добавить компонент'); addService.type = 'button'; serviceHeading.append(addService);
  const serviceFields = el('div', 'service-fields');
  editorBody.append(editorMessage, reloadForm, fields, serviceHeading, serviceFields);
  const footer = el('div', 'editor-footer');
  const saveHint = el('span', 'editor-save-hint', 'Меняются только настройки панели.');
  const save = el('button', 'button button-primary', 'Сохранить'); save.type = 'submit';
  footer.append(saveHint, save);
  form.append(editorHeader, editorBody, footer); dialog.append(form); document.body.append(dialog);

  function showMessage(node, text, tone = '') {
    node.textContent = text; node.hidden = !text;
    node.classList.toggle('notice-error', tone === 'error');
  }

  function serviceCard(config = {}) {
    const details = el('details', 'service-editor'); details.open = true;
    const summary = el('summary', 'service-editor-summary', config.name || 'Новый компонент');
    details.append(summary);
    const grid = el('div', 'service-editor-grid');
    grid.append(
      textField('Название', 'name', config.name || '', { required: true, placeholder: 'Веб-приложение' }),
      textField('ID компонента', 'id', config.id || '', { required: true, pattern: slugPattern, placeholder: 'web' }),
      textField('Назначение', 'kind', config.kind || '', { required: true, placeholder: 'web, api, worker, database' }),
      textField('Среда выполнения', 'runtime', config.runtime || '', { required: true, placeholder: 'Bun, Python, PostgreSQL' }),
      textField('LaunchAgent', 'launchd', config.launchd || '', { placeholder: 'com.my-project.server' }),
      textField('TCP-порт', 'port', config.port ?? '', { type: 'number', min: 1, max: 65535, placeholder: '3000' }),
      textField('Адрес приложения', 'url', config.url || '', { type: 'url', placeholder: 'http://127.0.0.1:3000' }),
      textField('Адрес HTTP-проверки', 'probe', config.probe || '', { type: 'url', placeholder: 'http://127.0.0.1:3000/health' }),
      selectField('Ожидаемое состояние', 'expected', config.expected || 'running', [['running', 'Должен работать'], ['stopped', 'Должен быть выключен'], ['manual', 'Ручной режим']]),
      checkField('Разрешить управление этим LaunchAgent', 'control', config.control),
      textField('Файлы логов', 'logs', (config.logs || []).join('\n'), { multiline: true, wide: true, placeholder: 'data/server.log\n.local/logs/worker.log', hint: 'По одному пути в строке, относительно папки проекта.' }),
    );
    const activity = el('fieldset', 'activity-fields');
    activity.append(el('legend', '', 'Активность фонового процесса'));
    const activityGrid = el('div', 'service-editor-grid');
    activityGrid.append(
      textField('Файл heartbeat', 'heartbeat', config.activity?.heartbeat || '', { placeholder: '.local/worker.health.json', hint: 'Относительный путь; допускается один * в имени файла.' }),
      textField('Поле времени heartbeat', 'heartbeatField', config.activity?.heartbeatField || '', { placeholder: 'updated_at' }),
      textField('Допустимый возраст, секунд', 'maxAgeSeconds', config.activity?.maxAgeSeconds ?? '', { type: 'number', min: 1, placeholder: '120' }),
      textField('Лог успешных действий', 'successLog', config.activity?.successLog || '', { placeholder: '.local/logs/worker.log' }),
      textField('Фраза успешного действия', 'successContains', config.activity?.successContains || '', { wide: true, placeholder: 'Job completed', hint: 'Время последнего успеха берётся из достоверного timestamp записи.' }),
    );
    activity.append(activityGrid);
    const remove = el('button', 'button button-quiet remove-service', 'Убрать компонент из настройки'); remove.type = 'button';
    details.append(grid, activity, remove);
    grid.querySelector('[name=name]').addEventListener('input', event => { summary.textContent = event.target.value || 'Новый компонент'; });
    remove.addEventListener('click', () => { if (!state.pending) details.remove(); });
    return details;
  }

  function renderEditor(project = null) {
    state.original = project ? structuredClone(project) : null;
    state.formRevision = state.registry.revision;
    state.conflict = false;
    editorTitle.textContent = project ? `Настроить ${project.name}` : 'Добавить проект';
    showMessage(editorMessage, ''); reloadForm.hidden = true;
    fields.replaceChildren(); serviceFields.replaceChildren();
    const general = el('div', 'project-editor-grid');
    general.append(
      textField('Название проекта', 'projectName', project?.name || '', { required: true, placeholder: 'Мой проект' }),
      textField('ID проекта', 'projectId', project?.id || '', { required: true, pattern: slugPattern, readOnly: Boolean(project), placeholder: 'my-project' }),
      textField('Папка проекта', 'projectPath', project?.path || '', { required: true, wide: true, placeholder: '/Users/admin/projects/my-project' }),
      textField('Стек', 'projectStack', (project?.stack || []).join(', '), { placeholder: 'Bun, TypeScript, React', hint: 'Названия через запятую.' }),
      textField('Группа', 'projectGroup', project?.group || '', { placeholder: 'Рабочие, личные…' }),
    );
    const preferences = el('div', 'project-preferences');
    preferences.append(checkField('Избранный', 'projectFavorite', project?.favorite), checkField('Скрыть из обзора', 'projectHidden', project?.hidden), checkField('Не присылать уведомления', 'projectQuiet', project?.quiet));
    fields.append(general, preferences);
    for (const component of project?.services || []) serviceFields.append(serviceCard(component));
    if (!project) serviceFields.append(serviceCard({ expected: 'manual' }));
    save.disabled = false; addService.disabled = false;
  }

  function readProject() {
    const value = name => form.elements.namedItem(name)?.value.trim() || '';
    const checked = name => Boolean(form.elements.namedItem(name)?.checked);
    const services = [...serviceFields.querySelectorAll('.service-editor')].map(card => {
      const get = name => card.querySelector(`[name="${name}"]`).value.trim();
      const component = { id: get('id'), name: get('name'), kind: get('kind'), runtime: get('runtime'), expected: get('expected'), control: card.querySelector('[name=control]').checked, logs: lines(get('logs')) };
      for (const key of ['launchd', 'url', 'probe']) if (get(key)) component[key] = get(key);
      if (get('port')) component.port = Number(get('port'));
      const activity = {};
      for (const key of ['heartbeat', 'heartbeatField', 'successLog', 'successContains']) if (get(key)) activity[key] = get(key);
      if (get('maxAgeSeconds')) activity.maxAgeSeconds = Number(get('maxAgeSeconds'));
      if (Object.keys(activity).length) component.activity = activity;
      return component;
    });
    return {
      id: value('projectId'), name: value('projectName'), path: value('projectPath'),
      stack: value('projectStack').split(',').map(item => item.trim()).filter(Boolean), services,
      favorite: checked('projectFavorite'), hidden: checked('projectHidden'), quiet: checked('projectQuiet'), group: value('projectGroup'),
      source: state.original?.source || 'configured',
    };
  }

  function renderList() {
    const fragment = document.createDocumentFragment();
    const projects = [...(state.registry?.projects || [])].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (a.group || '').localeCompare(b.group || '', 'ru') || a.name.localeCompare(b.name, 'ru'));
    for (const project of projects) {
      const row = el('article', `settings-project${project.hidden ? ' is-hidden' : ''}`);
      const description = el('div', 'settings-project-info');
      const name = el('h2', '', `${project.favorite ? '★ ' : ''}${project.name}`);
      description.append(name, el('p', 'project-path', project.path));
      const tags = [project.group, project.hidden ? 'Скрыт' : '', project.quiet ? 'Без уведомлений' : '', `Компонентов: ${project.services.length}`].filter(Boolean);
      description.append(el('div', 'settings-project-meta', tags.join(' / ')));
      const buttons = el('div', 'settings-project-actions');
      const edit = el('button', 'button button-link', 'Настроить'); edit.type = 'button'; edit.disabled = state.pending;
      edit.addEventListener('click', () => openEditor(project.id));
      const remove = el('button', 'button button-quiet', 'Удалить настройку'); remove.type = 'button'; remove.disabled = state.pending;
      remove.addEventListener('click', () => removeProject(project));
      buttons.append(edit, remove); row.append(description, buttons); fragment.append(row);
    }
    if (!projects.length) fragment.append(el('p', 'settings-empty', state.registry ? 'В каталоге пока нет проектов. Добавьте папку и её компоненты.' : 'Загружаем каталог…'));
    list.replaceChildren(fragment);
    add.disabled = state.pending || !state.registry;
    reload.disabled = state.pending;
  }

  function acceptRegistry(registry) {
    state.registry = registry;
    renderList(); onRegistry(registry);
  }

  async function load() {
    try { acceptRegistry(await api('/api/projects')); return true; }
    catch (error) { showMessage(message, error.message || 'Не удалось загрузить настройки.', 'error'); renderList(); return false; }
  }

  async function openEditor(id = null) {
    if (!state.registry && !await load()) return;
    const project = id ? state.registry.projects.find(item => item.id === id) : null;
    if (id && !project) { showMessage(message, 'Проекта уже нет в каталоге. Обновите список.', 'error'); return; }
    renderEditor(project);
    if (!dialog.open) dialog.showModal();
    fields.querySelector('input')?.focus();
  }

  async function removeProject(project) {
    const revision = state.registry.revision;
    if (state.pending || !await confirmAction({ title: `Удалить настройку «${project.name}»?`, message: 'Файлы и службы останутся на месте. Работающий процесс может появиться снова; чтобы исключить его из обзора, лучше скрыть проект.', danger: true })) return;
    state.pending = true; renderList();
    try {
      acceptRegistry(await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE', body: { revision } }));
      showMessage(message, `Настройка «${project.name}» удалена. Файлы проекта не изменялись.`);
    } catch (error) {
      if (error.status === 409) { await load(); showMessage(message, 'Каталог изменился в другой вкладке. Список обновлён; удаление не повторялось.', 'error'); }
      else showMessage(message, error.message || 'Не удалось удалить настройку.', 'error');
    } finally { state.pending = false; renderList(); }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (state.pending) return;
    const invalid = form.querySelector(':invalid');
    if (invalid) { const section = invalid.closest('details'); if (section) section.open = true; }
    if (!form.reportValidity()) return;
    const project = readProject();
    state.pending = true; save.disabled = true; addService.disabled = true; close.disabled = true; renderList();
    for (const field of form.querySelectorAll('input,select,textarea,button')) field.disabled = true;
    showMessage(editorMessage, 'Сохраняем настройки…');
    try {
      const registry = await api('/api/projects', { method: 'PUT', body: { revision: state.formRevision, project } });
      acceptRegistry(registry); dialog.close(); showMessage(message, `Настройки «${project.name}» сохранены. Команды не выполнялись.`);
    } catch (error) {
      if (error.status === 409) {
        await load(); state.formRevision = state.registry.revision; state.conflict = true; reloadForm.hidden = false;
        showMessage(editorMessage, 'Каталог изменился в другой вкладке. Введённые поля оставлены в форме, редакция каталога обновлена. Загрузите актуальную карточку или проверьте поля перед повторным сохранением своей версии.', 'error');
      } else showMessage(editorMessage, error.message || 'Не удалось сохранить настройки.', 'error');
    } finally { state.pending = false; for (const field of form.querySelectorAll('input,select,textarea,button')) field.disabled = false; save.disabled = false; addService.disabled = false; close.disabled = false; renderList(); }
  });
  add.addEventListener('click', () => openEditor());
  reload.addEventListener('click', () => { showMessage(message, ''); load(); });
  addService.addEventListener('click', () => { if (!state.pending) serviceFields.append(serviceCard({ expected: 'manual' })); });
  close.addEventListener('click', () => { if (!state.pending) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (state.pending) event.preventDefault(); });
  reloadForm.addEventListener('click', async () => {
    if (!state.pending && await confirmAction({ title: 'Загрузить актуальную карточку?', message: 'Несохранённые изменения формы будут заменены настройками из каталога.' })) {
      const id = state.original?.id || form.elements.namedItem('projectId').value;
      renderEditor(state.registry.projects.find(project => project.id === id) || null);
    }
  });
  renderList();
  return { load, openEditor, getRegistry: () => state.registry };
}
