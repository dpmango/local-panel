import { createMemo, For, Show } from 'solid-js'

import { localeTag, t } from '../i18n.ts'
import type { PanelProps, Route } from '../types.ts'
import { SelectControl } from './SelectControl.tsx'
import { Icon, PageHeading } from './ui.tsx'

export function Ports(props: PanelProps) {
  const ports = () => props.panel.snapshot()?.ports || []
  const rows = createMemo(() => {
    const route = props.panel.route(),
      query = route.portQuery.toLocaleLowerCase(localeTag())
    const order = { project: 0, infrastructure: 1, system: 2 }
    return ports()
      .filter(
        (port) =>
          (route.portCategory === 'all' || port.category === route.portCategory) &&
          `${port.port} ${port.process} ${port.projectName || ''} ${port.addresses.join(' ')} ${port.pids.join(' ')}`
            .toLocaleLowerCase(localeTag())
            .includes(query),
      )
      .sort(
        (a, b) =>
          order[a.category] - order[b.category] ||
          a.port - b.port ||
          a.process.localeCompare(b.process),
      )
  })
  return (
    <section
      id="ports-view"
      class="page-view"
      aria-labelledby="ports-heading"
      hidden={props.panel.route().view !== 'ports'}
    >
      <PageHeading id="ports-heading" title={t('Занятые порты')} />
      <div class="filter-bar ports-controls">
        <label class="search-field">
          <Icon name="search" />
          <input
            id="port-search"
            type="search"
            placeholder={t('Порт, процесс или проект')}
            aria-label={t('Найти порт')}
            autocomplete="off"
            value={props.panel.route().portQuery}
            onInput={(event) =>
              props.panel.setRoute({ portQuery: event.currentTarget.value }, { replace: true })
            }
          />
        </label>
        <SelectControl
          id="port-category"
          label={t('Категория портов')}
          value={props.panel.route().portCategory}
          onChange={(value) =>
            props.panel.setRoute({ portCategory: value as Route['portCategory'] })
          }
          options={[
            { value: 'all', label: t('Все процессы') },
            { value: 'project', label: t('Проекты') },
            { value: 'infrastructure', label: t('Инфраструктура') },
            { value: 'system', label: t('Система и приложения') },
          ]}
        />
        <span id="port-result-count" class="filter-count">
          {rows().length}
          {t(' из ')}
          {ports().length}
        </span>
      </div>
      <div class="port-table-wrap">
        <table class="port-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">
                {t('Порт')}
              </th>
              <th scope="col" role="columnheader">
                {t('Процесс')}
              </th>
              <th scope="col" role="columnheader">
                {t('Проект')}
              </th>
              <th scope="col" role="columnheader">
                {t('Адреса')}
              </th>
              <th scope="col" role="columnheader">
                PID
              </th>
            </tr>
          </thead>
          <tbody id="port-table-body" role="rowgroup">
            <For each={rows()}>
              {(port) => {
                const owner = () =>
                  props.panel.snapshot()?.projects.find((project) => project.id === port.projectId)
                return (
                  <tr role="row">
                    <td class="port-number" role="cell" data-label={t('Порт')}>
                      :{port.port}
                    </td>
                    <td class="port-process" role="cell" data-label={t('Процесс')}>
                      {port.process}
                    </td>
                    <td role="cell" data-label={t('Проект')}>
                      <Show
                        when={owner() && !owner()?.hidden}
                        fallback={
                          <span class="port-category-label">
                            {owner()?.hidden
                              ? t('{0} (скрыт)', { '0': owner()?.name })
                              : port.category === 'infrastructure'
                                ? t('Инфраструктура')
                                : t('Система / приложение')}
                          </span>
                        }
                      >
                        <button
                          type="button"
                          class="port-project-button"
                          data-project-id={port.projectId}
                          onClick={() =>
                            props.panel.selectProject(port.projectId!, port.serviceId || '')
                          }
                        >
                          {port.projectName || port.projectId}
                        </button>
                        <Show when={port.temporary}>
                          <div class="port-scope">{t('Временный проект')}</div>
                        </Show>
                      </Show>
                    </td>
                    <td class="port-address" role="cell" data-label={t('Адреса')}>
                      <div>{port.addresses.join(', ')}</div>
                      <div class="port-scope" classList={{ network: port.scope === 'network' }}>
                        {port.scope === 'network' ? t('Сетевой адрес') : t('Этот Mac')}
                      </div>
                    </td>
                    <td class="port-pids" role="cell" data-label="PID">
                      {port.pids.join(', ')}
                    </td>
                  </tr>
                )
              }}
            </For>
          </tbody>
        </table>
      </div>
      <p id="ports-empty" class="ports-empty" hidden={Boolean(rows().length)}>
        {t('Нет портов по выбранному фильтру.')}
      </p>
    </section>
  )
}
