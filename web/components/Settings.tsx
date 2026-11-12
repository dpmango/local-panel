import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import type { Accessor, JSX } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { Portal } from 'solid-js/web';
import { Icon } from './ui.tsx';
import type { PanelProps, ProjectConfig, ServiceConfig } from '../types.ts';
import { ApiError, errorMessage } from '../types.ts';

type FieldProps = {
  label: string;
  name: string;
  value?: string | number;
  onInput(value: string): void;
  wide?: boolean;
  multiline?: boolean;
  disabled?: boolean;
  required?: boolean;
  type?: JSX.InputHTMLAttributes<HTMLInputElement>['type'];
  pattern?: string;
  placeholder?: string;
  min?: string;
  max?: string;
  readOnly?: boolean;
  rows?: number;
  hint?: string;
};
type CheckProps = {
  label: string;
  name: string;
  checked: boolean;
  onChange(value: boolean): void;
  class?: string;
  disabled?: boolean;
};
type ServiceDraft = {
  _key: number;
  id: string;
  name: string;
  kind: string;
  runtime: string;
  launchd: string;
  port: string;
  url: string;
  probe: string;
  expected: NonNullable<ServiceConfig['expected']>;
  control: boolean;
  logs: string;
  heartbeat: string;
  heartbeatField: string;
  maxAgeSeconds: string;
  successLog: string;
  successContains: string;
};
type ProjectDraft = {
  id: string;
  name: string;
  path: string;
  stack: string;
  group: string;
  favorite: boolean;
  hidden: boolean;
  quiet: boolean;
  archived: boolean;
  source: NonNullable<ProjectConfig['source']>;
  services: ServiceDraft[];
};
type ServiceEditorProps = {
  service: Accessor<ServiceDraft>;
  pending: Accessor<boolean>;
  onRemove(): void;
  onChange<Key extends keyof ServiceDraft>(name: Key, value: ServiceDraft[Key]): void;
};

const slugPattern = '[a-z0-9][a-z0-9-]*';
const lines = (value: string) =>
  String(value || '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
let serviceKey = 0;

function Field(props: FieldProps) {
  return (
    <label class={`form-field${props.wide ? ' form-field-wide' : ''}`}>
      <span class="field-label">{props.label}</span>
      <Show
        when={props.multiline}
        fallback={
          <input
            name={props.name}
            type={props.type || 'text'}
            value={props.value ?? ''}
            onInput={(event) => props.onInput(event.currentTarget.value)}
            disabled={props.disabled}
            required={props.required}
            pattern={props.pattern}
            placeholder={props.placeholder}
            min={props.min}
            max={props.max}
            readonly={props.readOnly}
          />
        }
      >
        <textarea
          name={props.name}
          rows={props.rows || 3}
          value={props.value ?? ''}
          onInput={(event) => props.onInput(event.currentTarget.value)}
          disabled={props.disabled}
          required={props.required}
          placeholder={props.placeholder}
        />
      </Show>
      <Show when={props.hint}>
        <span class="field-hint">{props.hint}</span>
      </Show>
    </label>
  );
}

function Check(props: CheckProps) {
  return (
    <label class={`check-label ${props.class || ''}`}>
      <input
        name={props.name}
        type="checkbox"
        checked={Boolean(props.checked)}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

function serviceDraft(config: Partial<ServiceConfig> = {}): ServiceDraft {
  return {
    _key: ++serviceKey,
    id: config.id || '',
    name: config.name || '',
    kind: config.kind || '',
    runtime: config.runtime || '',
    launchd: config.launchd || '',
    port: config.port == null ? '' : String(config.port),
    url: config.url || '',
    probe: config.probe || '',
    expected: config.expected || 'running',
    control: Boolean(config.control),
    logs: (config.logs || []).join('\n'),
    heartbeat: config.activity?.heartbeat || '',
    heartbeatField: config.activity?.heartbeatField || '',
    maxAgeSeconds:
      config.activity?.maxAgeSeconds == null ? '' : String(config.activity.maxAgeSeconds),
    successLog: config.activity?.successLog || '',
    successContains: config.activity?.successContains || '',
  };
}

function ServiceEditor(props: ServiceEditorProps) {
  const field = <Key extends keyof ServiceDraft>(name: Key): ServiceDraft[Key] =>
    props.service()[name];
  return (
    <details class="service-editor" open>
      <summary class="service-editor-summary">{field('name') || 'Новый компонент'}</summary>
      <div class="service-editor-grid">
        <Field
          label="Название"
          name="name"
          value={field('name')}
          onInput={(value) => props.onChange('name', value)}
          disabled={props.pending()}
          required
          placeholder="Веб-приложение"
        />
        <Field
          label="ID компонента"
          name="id"
          value={field('id')}
          onInput={(value) => props.onChange('id', value)}
          disabled={props.pending()}
          required
          pattern={slugPattern}
          placeholder="web"
        />
        <Field
          label="Назначение"
          name="kind"
          value={field('kind')}
          onInput={(value) => props.onChange('kind', value)}
          disabled={props.pending()}
          required
          placeholder="web, api, worker, database"
        />
        <Field
          label="Среда выполнения"
          name="runtime"
          value={field('runtime')}
          onInput={(value) => props.onChange('runtime', value)}
          disabled={props.pending()}
          required
          placeholder="Bun, Python, PostgreSQL"
        />
        <Field
          label="LaunchAgent"
          name="launchd"
          value={field('launchd')}
          onInput={(value) => props.onChange('launchd', value)}
          disabled={props.pending()}
          placeholder="com.my-project.server"
        />
        <Field
          label="TCP-порт"
          name="port"
          type="number"
          min="1"
          max="65535"
          value={field('port')}
          onInput={(value) => props.onChange('port', value)}
          disabled={props.pending()}
          placeholder="3000"
        />
        <Field
          label="Адрес приложения"
          name="url"
          type="url"
          value={field('url')}
          onInput={(value) => props.onChange('url', value)}
          disabled={props.pending()}
          placeholder="http://127.0.0.1:3000"
        />
        <Field
          label="Адрес HTTP-проверки"
          name="probe"
          type="url"
          value={field('probe')}
          onInput={(value) => props.onChange('probe', value)}
          disabled={props.pending()}
          placeholder="http://127.0.0.1:3000/health"
        />
        <label class="form-field">
          <span class="field-label">Ожидаемое состояние</span>
          <select
            name="expected"
            value={field('expected')}
            disabled={props.pending()}
            onChange={(event) =>
              props.onChange('expected', event.currentTarget.value as ServiceDraft['expected'])
            }
          >
            <option value="running">Должен работать</option>
            <option value="stopped">Должен быть выключен</option>
            <option value="manual">Ручной режим</option>
          </select>
        </label>
        <Check
          label="Разрешить управление этим LaunchAgent"
          name="control"
          checked={field('control')}
          onChange={(value) => props.onChange('control', value)}
          disabled={props.pending()}
        />
        <Field
          label="Файлы логов"
          name="logs"
          value={field('logs')}
          onInput={(value) => props.onChange('logs', value)}
          disabled={props.pending()}
          multiline
          wide
          placeholder={'data/server.log\n.local/logs/worker.log'}
          hint="По одному пути в строке, относительно папки проекта."
        />
      </div>
      <fieldset class="activity-fields">
        <legend>Активность фонового процесса</legend>
        <div class="service-editor-grid">
          <Field
            label="Файл heartbeat"
            name="heartbeat"
            value={field('heartbeat')}
            onInput={(value) => props.onChange('heartbeat', value)}
            disabled={props.pending()}
            placeholder=".local/worker.health.json"
            hint="Относительный путь; допускается один * в имени файла."
          />
          <Field
            label="Поле времени heartbeat"
            name="heartbeatField"
            value={field('heartbeatField')}
            onInput={(value) => props.onChange('heartbeatField', value)}
            disabled={props.pending()}
            placeholder="updated_at"
          />
          <Field
            label="Допустимый возраст, секунд"
            name="maxAgeSeconds"
            type="number"
            min="1"
            value={field('maxAgeSeconds')}
            onInput={(value) => props.onChange('maxAgeSeconds', value)}
            disabled={props.pending()}
            placeholder="120"
          />
          <Field
            label="Лог успешных действий"
            name="successLog"
            value={field('successLog')}
            onInput={(value) => props.onChange('successLog', value)}
            disabled={props.pending()}
            placeholder=".local/logs/worker.log"
          />
          <Field
            label="Фраза успешного действия"
            name="successContains"
            value={field('successContains')}
            onInput={(value) => props.onChange('successContains', value)}
            disabled={props.pending()}
            wide
            placeholder="Job completed"
            hint="Время последнего успеха берётся из достоверного timestamp записи."
          />
        </div>
      </fieldset>
      <button
        type="button"
        class="button button-quiet remove-service"
        disabled={props.pending()}
        onClick={() => props.onRemove()}
      >
        Убрать компонент из настройки
      </button>
    </details>
  );
}

export function Settings(props: PanelProps) {
  const panel = props.panel;
  let dialog!: HTMLDialogElement;
  let form!: HTMLFormElement;
  let editorBody!: HTMLDivElement;
  let fields!: HTMLDivElement;
  const [pending, setPending] = createSignal(false),
    [catalogFilter, setCatalogFilter] = createSignal('current'),
    [message, setMessage] = createSignal(''),
    [messageError, setMessageError] = createSignal(false),
    [editorMessage, setEditorMessage] = createSignal(''),
    [editorError, setEditorError] = createSignal(false),
    [conflict, setConflict] = createSignal(false),
    [original, setOriginal] = createSignal<ProjectConfig | null>(null),
    [revision, setRevision] = createSignal<number | null>(null);
  const [draft, setDraft] = createStore<ProjectDraft>({
    id: '',
    name: '',
    path: '',
    stack: '',
    group: '',
    favorite: false,
    hidden: false,
    quiet: false,
    archived: false,
    source: 'configured',
    services: [],
  });
  const projects = createMemo(() =>
    (panel.registry()?.projects || [])
      .filter((project) => catalogFilter() === 'all' || !project.archived)
      .sort(
        (a, b) =>
          Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
          (a.group || '').localeCompare(b.group || '', 'ru') ||
          a.name.localeCompare(b.name, 'ru')
      )
  );
  function feedback(text: string, error = false, editor = false) {
    (editor ? setEditorMessage : setMessage)(text);
    (editor ? setEditorError : setMessageError)(error);
  }
  function fill(project: ProjectConfig | null = null) {
    const source = project ? structuredClone(unwrap(project)) : null;
    setOriginal(source);
    setRevision(panel.registry()?.revision ?? null);
    setConflict(false);
    feedback('', false, true);
    setDraft(
      reconcile(
        {
          id: source?.id || '',
          name: source?.name || '',
          path: source?.path || '',
          stack: (source?.stack || []).join(', '),
          group: source?.group || '',
          favorite: Boolean(source?.favorite),
          hidden: Boolean(source?.hidden),
          quiet: Boolean(source?.quiet),
          archived: Boolean(source?.archived),
          source: source?.source || 'configured',
          services: source
            ? source.services.map(serviceDraft)
            : [serviceDraft({ expected: 'manual' })],
        },
        { key: '_key' }
      )
    );
  }
  createEffect(
    on(
      () => panel.editor(),
      async (id) => {
        if (id === undefined) {
          if (dialog?.open) dialog.close();
          return;
        }
        try {
          const registry = panel.registry() || (await panel.refreshRegistry());
          if (panel.editor() !== id) return;
          const project = id ? registry.projects.find((item) => item.id === id) || null : null;
          if (id && !project) {
            feedback('Проекта уже нет в каталоге. Обновите список.', true);
            panel.closeEditor();
            return;
          }
          fill(project);
          if (!dialog.open) dialog.showModal();
          fields.querySelector('input')?.focus();
        } catch (error) {
          feedback(errorMessage(error, 'Не удалось загрузить настройки.'), true);
          panel.closeEditor();
        }
      }
    )
  );
  onCleanup(() => dialog?.close());
  async function reload() {
    feedback('');
    try {
      await panel.refreshRegistry();
    } catch (error) {
      feedback(errorMessage(error, 'Не удалось загрузить настройки.'), true);
    }
  }
  function readDraft(): ProjectConfig {
    const services = draft.services.map((service) => {
      const component: ServiceConfig = {
        id: service.id.trim(),
        name: service.name.trim(),
        kind: service.kind.trim(),
        runtime: service.runtime.trim(),
        expected: service.expected,
        control: service.control,
        logs: lines(service.logs),
      };
      for (const key of ['launchd', 'url', 'probe'] as const)
        if (service[key].trim()) component[key] = service[key].trim();
      if (service.port !== '') component.port = Number(service.port);
      const activity: NonNullable<ServiceConfig['activity']> = {};
      for (const key of ['heartbeat', 'heartbeatField', 'successLog', 'successContains'] as const)
        if (service[key].trim()) activity[key] = service[key].trim();
      if (service.maxAgeSeconds !== '') activity.maxAgeSeconds = Number(service.maxAgeSeconds);
      if (Object.keys(activity).length) component.activity = activity;
      return component;
    });
    return {
      id: draft.id.trim(),
      name: draft.name.trim(),
      path: draft.path.trim(),
      stack: draft.stack
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
      group: draft.group.trim(),
      favorite: draft.favorite,
      hidden: draft.hidden,
      quiet: draft.quiet,
      archived: draft.archived,
      source: draft.source,
      services,
    };
  }
  async function recoverConflict(editor: boolean, message: string) {
    try {
      await panel.refreshRegistry();
    } catch {
      /* Сохраняем сообщение о конфликте и введённые поля. */
    }
    if (editor) {
      setRevision(panel.registry()?.revision ?? null);
      setConflict(true);
    }
    feedback(message, true, editor);
  }
  async function saveProject(
    project: ProjectConfig,
    expectedRevision: number | null,
    editor: boolean,
    archiving = false
  ) {
    if (pending()) return;
    setPending(true);
    feedback('Сохраняем настройки…', false, editor);
    try {
      panel.acceptRegistry(
        await panel.api('/api/projects', {
          method: 'PUT',
          body: { revision: expectedRevision, project },
        })
      );
      if (editor) panel.closeEditor();
      feedback(
        archiving
          ? `Проект «${project.name}» ${project.archived ? 'перемещён в архив' : 'возвращён из архива'}. Файлы и службы не менялись.`
          : `Настройки «${project.name}» сохранены. Команды не выполнялись.`
      );
      void panel.refreshSnapshot();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        await recoverConflict(
          editor,
          editor
            ? 'Каталог изменился в другой вкладке. Введённые поля оставлены в форме, редакция каталога обновлена. Загрузите актуальную карточку или проверьте поля перед повторным сохранением своей версии.'
            : 'Каталог изменился в другой вкладке. Список обновлён; действие не повторялось.'
        );
      else feedback(errorMessage(error, 'Не удалось сохранить настройки.'), true, editor);
      if (editor) editorBody.scrollTop = 0;
    } finally {
      setPending(false);
    }
  }
  async function saveEditor(archiving = false) {
    if (pending()) return;
    const invalid = form.querySelector(':invalid');
    const section = invalid?.closest<HTMLDetailsElement>('details');
    if (section) section.open = true;
    if (!form.reportValidity()) return;
    const project = readDraft();
    if (archiving) project.archived = !project.archived;
    await saveProject(project, revision(), true, archiving);
  }
  async function removeProject(project: ProjectConfig | null, editor = false) {
    if (!project) return;
    const expectedRevision = editor ? revision() : (panel.registry()?.revision ?? null);
    if (
      pending() ||
      !(await panel.confirm({
        title: `Удалить настройку «${project.name}»?`,
        description:
          'Файлы и службы останутся на месте. Работающий процесс может появиться снова; чтобы исключить его из обзора, лучше скрыть проект.',
        confirmLabel: 'Удалить настройку',
        danger: true,
      }))
    )
      return;
    setPending(true);
    feedback('Удаляем проект из панели…', false, editor);
    try {
      panel.acceptRegistry(
        await panel.api(`/api/projects/${encodeURIComponent(project.id)}`, {
          method: 'DELETE',
          body: { revision: expectedRevision },
        })
      );
      if (editor) panel.closeEditor();
      feedback(`Настройка «${project.name}» удалена. Файлы проекта не изменялись.`);
      void panel.refreshSnapshot();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        await recoverConflict(
          editor,
          'Каталог изменился в другой вкладке. Список обновлён; удаление не повторялось.'
        );
      else feedback(errorMessage(error, 'Не удалось удалить настройку.'), true, editor);
      if (editor) editorBody.scrollTop = 0;
    } finally {
      setPending(false);
    }
  }
  async function reloadEditor() {
    if (
      pending() ||
      !(await panel.confirm({
        title: 'Загрузить актуальную карточку?',
        description: 'Несохранённые изменения формы будут заменены настройками из каталога.',
        confirmLabel: 'Загрузить карточку',
      }))
    )
      return;
    const id = original()?.id || draft.id;
    try {
      const registry = await panel.refreshRegistry();
      fill(registry.projects.find((project) => project.id === id) || null);
    } catch (error) {
      feedback(errorMessage(error), true, true);
    }
  }
  return (
    <>
      <div class="page-heading">
        <div>
          <h1>Настройки проектов</h1>
          <p class="page-description">
            Состав компонентов, проверки и источники активности. Сохранение не выполняет команды.
          </p>
        </div>
        <div class="settings-header-actions">
          <select
            aria-label="Проекты в настройках"
            value={catalogFilter()}
            disabled={pending()}
            onChange={(event) => setCatalogFilter(event.currentTarget.value)}
          >
            <option value="current">Без архивных</option>
            <option value="all">Все, включая архив</option>
          </select>
          <button type="button" class="button button-quiet" disabled={pending()} onClick={reload}>
            Обновить каталог
          </button>
          <button
            type="button"
            class="button button-link"
            disabled={pending() || !panel.registry()}
            onClick={() => panel.openEditor()}
          >
            <Icon name="plus" />
            Добавить проект
          </button>
        </div>
      </div>
      <Show when={message()}>
        <div
          class="notice action-notice"
          classList={{ 'notice-error': messageError() }}
          role="status"
        >
          {message()}
        </div>
      </Show>
      <div class="settings-list">
        <For
          each={projects()}
          fallback={
            <p class="settings-empty">
              {panel.registry()
                ? 'Нет проектов в этом фильтре. Выберите «Все, включая архив» или добавьте проект.'
                : 'Загружаем каталог…'}
            </p>
          }
        >
          {(project) => (
            <article class="settings-project" classList={{ 'is-hidden': project.hidden }}>
              <div class="settings-project-info">
                <h2>
                  {project.favorite ? '★ ' : ''}
                  {project.name}
                </h2>
                <p class="project-path">{project.path}</p>
                <div class="settings-project-meta">
                  {[
                    project.group,
                    project.archived ? 'В архиве' : '',
                    project.hidden ? 'Скрыт' : '',
                    project.quiet ? 'Без уведомлений' : '',
                    `Компонентов: ${project.services.length}`,
                  ]
                    .filter(Boolean)
                    .join(' / ')}
                </div>
              </div>
              <div class="settings-project-actions">
                <button
                  type="button"
                  class="button button-link"
                  disabled={pending()}
                  onClick={() => panel.openEditor(project.id)}
                >
                  Настроить
                </button>
                <button
                  type="button"
                  class="button button-quiet"
                  disabled={pending()}
                  onClick={() =>
                    saveProject(
                      { ...unwrap(project), archived: !project.archived },
                      panel.registry()?.revision ?? null,
                      false,
                      true
                    )
                  }
                >
                  {project.archived ? 'Из архива' : 'В архив'}
                </button>
                <button
                  type="button"
                  class="button button-quiet"
                  disabled={pending()}
                  onClick={() => removeProject(project)}
                >
                  Удалить настройку
                </button>
              </div>
            </article>
          )}
        </For>
      </div>
      <Portal>
        <dialog
          ref={dialog}
          class="project-editor"
          aria-labelledby="project-editor-heading"
          onCancel={(event) => {
            if (pending()) event.preventDefault();
          }}
          onClose={() => panel.closeEditor()}
        >
          <form
            ref={form}
            class="project-form"
            novalidate
            onSubmit={(event) => {
              event.preventDefault();
              saveEditor();
            }}
          >
            <div class="editor-header">
              <h2 id="project-editor-heading">
                {original() ? `Настроить ${original()?.name}` : 'Добавить проект'}
              </h2>
              <button
                type="button"
                class="button button-quiet"
                disabled={pending()}
                onClick={() => panel.closeEditor()}
              >
                Закрыть
              </button>
            </div>
            <div ref={editorBody} class="editor-body">
              <Show when={editorMessage()}>
                <div
                  class="notice action-notice"
                  classList={{ 'notice-error': editorError() }}
                  role="status"
                >
                  {editorMessage()}
                </div>
              </Show>
              <Show when={conflict()}>
                <button
                  type="button"
                  class="button button-quiet"
                  disabled={pending()}
                  onClick={reloadEditor}
                >
                  Загрузить актуальную карточку
                </button>
              </Show>
              <div ref={fields} class="project-fields">
                <div class="project-editor-grid">
                  <Field
                    label="Название проекта"
                    name="projectName"
                    value={draft.name}
                    onInput={(value) => setDraft('name', value)}
                    disabled={pending()}
                    required
                    placeholder="Мой проект"
                  />
                  <Field
                    label="ID проекта"
                    name="projectId"
                    value={draft.id}
                    onInput={(value) => setDraft('id', value)}
                    disabled={pending()}
                    required
                    pattern={slugPattern}
                    readOnly={Boolean(original())}
                    placeholder="my-project"
                  />
                  <Field
                    label="Папка проекта"
                    name="projectPath"
                    value={draft.path}
                    onInput={(value) => setDraft('path', value)}
                    disabled={pending()}
                    required
                    wide
                    placeholder="/Users/admin/projects/my-project"
                  />
                  <Field
                    label="Стек"
                    name="projectStack"
                    value={draft.stack}
                    onInput={(value) => setDraft('stack', value)}
                    disabled={pending()}
                    placeholder="Bun, TypeScript, Solid"
                    hint="Названия через запятую."
                  />
                  <Field
                    label="Группа"
                    name="projectGroup"
                    value={draft.group}
                    onInput={(value) => setDraft('group', value)}
                    disabled={pending()}
                    placeholder="Рабочие, личные…"
                  />
                </div>
                <div class="project-preferences">
                  <Check
                    label="Избранный"
                    name="projectFavorite"
                    checked={draft.favorite}
                    onChange={(value) => setDraft('favorite', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                  <Check
                    label="Скрыть из обзора"
                    name="projectHidden"
                    checked={draft.hidden}
                    onChange={(value) => setDraft('hidden', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                  <Check
                    label="Не присылать уведомления"
                    name="projectQuiet"
                    checked={draft.quiet}
                    onChange={(value) => setDraft('quiet', value)}
                    disabled={pending()}
                    class="settings-check"
                  />
                </div>
              </div>
              <div class="section-heading editor-services-heading">
                <h3>Компоненты</h3>
                <button
                  type="button"
                  class="button button-link"
                  disabled={pending()}
                  onClick={() =>
                    setDraft('services', (services) => [
                      ...services,
                      serviceDraft({ expected: 'manual' }),
                    ])
                  }
                >
                  Добавить компонент
                </button>
              </div>
              <div class="service-fields">
                <For each={draft.services}>
                  {(service) => (
                    <ServiceEditor
                      service={() => service}
                      pending={pending}
                      onChange={(name, value) =>
                        setDraft(
                          'services',
                          (item) => item._key === service._key,
                          (item) => ({ ...item, [name]: value })
                        )
                      }
                      onRemove={() =>
                        setDraft('services', (services) =>
                          services.filter((item) => item._key !== service._key)
                        )
                      }
                    />
                  )}
                </For>
              </div>
            </div>
            <div class="editor-footer">
              <span class="editor-save-hint">Меняются только настройки панели.</span>
              <div class="editor-footer-actions">
                <Show when={original()}>
                  <button
                    type="button"
                    class="button button-link"
                    disabled={pending()}
                    onClick={() => saveEditor(true)}
                  >
                    {draft.archived ? 'Из архива' : 'В архив'}
                  </button>
                  <button
                    type="button"
                    class="button button-danger"
                    disabled={pending()}
                    onClick={() => removeProject(original(), true)}
                  >
                    Удалить проект
                  </button>
                </Show>
                <button type="submit" class="button button-primary" disabled={pending()}>
                  Сохранить
                </button>
              </div>
            </div>
          </form>
        </dialog>
      </Portal>
    </>
  );
}
