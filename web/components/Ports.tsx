import { t, localeTag } from "../i18n.ts";
import type { PanelProps, Route } from '../types.ts';
import { createMemo, For, Show } from 'solid-js';
import { Icon } from './ui.tsx';
import { SelectControl } from './SelectControl.tsx';

export function Ports(props: PanelProps) {
  const panel = props.panel;
  const ports = () => panel.snapshot()?.ports || [];
  const rows = createMemo(() => {
    const route = panel.route(),
      query = route.portQuery.toLocaleLowerCase(localeTag());
    const order = { project: 0, infrastructure: 1, system: 2 };
    return ports()
      .filter(
        (port) =>
          (route.portCategory === 'all' || port.category === route.portCategory) &&
          `${port.port} ${port.process} ${port.projectName || ''} ${port.addresses.join(' ')} ${port.pids.join(' ')}`
            .toLocaleLowerCase(localeTag())
            .includes(query)
      )
      .sort(
        (a, b) =>
          order[a.category] - order[b.category] ||
          a.port - b.port ||
          a.process.localeCompare(b.process)
      );
  });
  return (
    <section
      id="ports-view"
      class="page-view"
      aria-labelledby="ports-heading"
      hidden={panel.route().view !== 'ports'}
    >
      <header class="page-heading">
        <div>
          <h1 id="ports-heading">{t("Занятые порты")}</h1>
          <p class="page-description">{t("Слушающие TCP-порты и процессы, которым они принадлежат.")}</p>
        </div>
        <span id="port-result-count" class="section-context">
          {rows().length} {t(" из ")}{ports().length}
        </span>
      </header>
      <div class="ports-controls">
        <label class="search-field">
          <Icon name="search" />
          <input
            id="port-search"
            type="search"
            placeholder={t("Порт, процесс или проект")}
            aria-label={t("Найти порт")}
            autocomplete="off"
            value={panel.route().portQuery}
            onInput={(event) =>
              panel.setRoute({ portQuery: event.currentTarget.value }, { replace: true })
            }
          />
        </label>
        <label>
          <span class="sr-only">{t("Категория портов")}</span>
          <SelectControl
            id="port-category"
            label={t("Категория портов")}
            value={panel.route().portCategory}
            onChange={(value) => panel.setRoute({ portCategory: value as Route['portCategory'] })}
            options={[
              { value: 'all', label: t("Все процессы") },
              { value: 'project', label: t("Проекты") },
              { value: 'infrastructure', label: t("Инфраструктура") },
              { value: 'system', label: t("Система и приложения") },
            ]}
          />
        </label>
      </div>
      <div class="port-table-wrap">
        <table class="port-table">
          <thead>
            <tr>
              <th scope="col">{t("Порт")}</th>
              <th scope="col">{t("Процесс")}</th>
              <th scope="col">{t("Проект")}</th>
              <th scope="col">{t("Адреса")}</th>
              <th scope="col">PID</th>
            </tr>
          </thead>
          <tbody id="port-table-body">
            <For each={rows()}>
              {(port) => {
                const owner = () =>
                  panel.snapshot()?.projects.find((project) => project.id === port.projectId);
                return (
                  <tr>
                    <td class="port-number">:{port.port}</td>
                    <td class="port-process">{port.process}</td>
                    <td>
                      <Show
                        when={owner() && !owner()?.hidden}
                        fallback={
                          <span class="port-category-label">
                            {owner()?.hidden
                              ? t("{0} (скрыт)", {"0": owner()?.name})
                              : port.category === 'infrastructure'
                                ? t("Инфраструктура")
                                : t("Система / приложение")}
                          </span>
                        }
                      >
                        <button
                          type="button"
                          class="port-project-button"
                          data-project-id={port.projectId}
                          onClick={() => panel.selectProject(port.projectId!, port.serviceId || '')}
                        >
                          {port.projectName || port.projectId}
                        </button>
                        <Show when={port.temporary}>
                          <div class="port-scope">{t("Временный проект")}</div>
                        </Show>
                      </Show>
                    </td>
                    <td class="port-address">
                      <div>{port.addresses.join(', ')}</div>
                      <div class="port-scope" classList={{ network: port.scope === 'network' }}>
                        {port.scope === 'network' ? t("Сетевой адрес") : t("Этот Mac")}
                      </div>
                    </td>
                    <td class="port-pids">{port.pids.join(', ')}</td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
      <p id="ports-empty" class="ports-empty" hidden={Boolean(rows().length)}>
        {t("Нет портов по выбранному фильтру.")}</p>
    </section>
  );
}
