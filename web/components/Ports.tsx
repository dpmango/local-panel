import type { PanelProps, Route } from '../types.ts';
import { createMemo, For, Show } from 'solid-js';
import { Icon } from './ui.tsx';

export function Ports(props: PanelProps) {
  const panel = props.panel;
  const ports = () => panel.snapshot()?.ports || [];
  const rows = createMemo(() => {
    const route = panel.route(),
      query = route.portQuery.toLocaleLowerCase('ru-RU');
    const order = { project: 0, infrastructure: 1, system: 2 };
    return ports()
      .filter(
        (port) =>
          (route.portCategory === 'all' || port.category === route.portCategory) &&
          `${port.port} ${port.process} ${port.projectName || ''} ${port.addresses.join(' ')} ${port.pids.join(' ')}`
            .toLocaleLowerCase('ru-RU')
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
      class="ports-view"
      aria-labelledby="ports-heading"
      hidden={panel.route().view !== 'ports'}
    >
      <div class="ports-heading">
        <div>
          <h1 id="ports-heading">Занятые порты</h1>
          <p>Слушающие TCP-порты и процессы, которым они принадлежат.</p>
        </div>
        <span id="port-result-count" class="section-context">
          {rows().length} из {ports().length}
        </span>
      </div>
      <div class="ports-controls">
        <label class="search-field">
          <Icon name="search" />
          <input
            id="port-search"
            type="search"
            placeholder="Порт, процесс или проект"
            aria-label="Найти порт"
            autocomplete="off"
            value={panel.route().portQuery}
            onInput={(event) =>
              panel.setRoute({ portQuery: event.currentTarget.value }, { replace: true })
            }
          />
        </label>
        <label>
          <span class="sr-only">Категория портов</span>
          <select
            id="port-category"
            aria-label="Категория портов"
            value={panel.route().portCategory}
            onChange={(event) =>
              panel.setRoute({ portCategory: event.currentTarget.value as Route['portCategory'] })
            }
          >
            <option value="all">Все процессы</option>
            <option value="project">Проекты</option>
            <option value="infrastructure">Инфраструктура</option>
            <option value="system">Система и приложения</option>
          </select>
        </label>
      </div>
      <div class="port-table-wrap">
        <table class="port-table">
          <thead>
            <tr>
              <th scope="col">Порт</th>
              <th scope="col">Процесс</th>
              <th scope="col">Проект</th>
              <th scope="col">Адреса</th>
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
                              ? `${owner()?.name} (скрыт)`
                              : port.category === 'infrastructure'
                                ? 'Инфраструктура'
                                : 'Система / приложение'}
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
                          <div class="port-scope">Временный проект</div>
                        </Show>
                      </Show>
                    </td>
                    <td class="port-address">
                      <div>{port.addresses.join(', ')}</div>
                      <div class="port-scope" classList={{ network: port.scope === 'network' }}>
                        {port.scope === 'network' ? 'Сетевой адрес' : 'Этот Mac'}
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
        Нет портов по выбранному фильтру.
      </p>
    </section>
  );
}
