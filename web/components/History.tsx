import { createMemo, For, Show } from 'solid-js'

import { t, tEvent } from '../i18n.ts'
import { createHistoryData, resourcePeriods } from '../lib/charts.ts'
import { formatMoment } from '../lib/format.ts'
import type { PanelProps, Period } from '../types.ts'
import { ResourceCharts } from './ResourceCharts.tsx'
import { SelectControl } from './SelectControl.tsx'
import { Icon, InfoTip, PageHeading } from './ui.tsx'

export function History(props: PanelProps) {
  const projects = () => props.panel.snapshot()?.projects || []
  const projectId = () => props.panel.route().projectId
  const hours = () => props.panel.route().hours
  const projectActions = () => props.panel.route().historyActions
  const history = createHistoryData(
    () => props.panel,
    () => ({
      hours: String(hours()),
      ...(projectId() ? { project: projectId() } : {}),
      ...(projectActions() ? { actions: '1' } : {}),
    }),
    () => props.panel.visible() && props.panel.route().view === 'history',
  )
  const series = () => history.data()?.series.find((item) => item.projectId === projectId())
  const events = () => history.data()?.events || []
  const names = createMemo(() => new Map(projects().map((project) => [project.id, project.name])))
  return (
    <section
      id="history-view"
      class="page-view"
      aria-labelledby="history-heading"
      hidden={props.panel.route().view !== 'history'}
    >
      <PageHeading id="history-heading" title={t('История')}>
        <button
          type="button"
          class="button button-outline"
          disabled={history.loading()}
          onClick={history.refresh}
        >
          <Icon name="refresh" />
          {t('Обновить')}
        </button>
      </PageHeading>
      <div class="filter-bar history-selectors">
        <SelectControl
          label={t('Проект для истории')}
          value={projectId()}
          onChange={(value) =>
            props.panel.setRoute({
              projectId: value,
              serviceId: '',
              sourceId: '',
            })
          }
          options={[
            { value: '', label: t('Все проекты: события') },
            ...(projectId() && !names().has(projectId())
              ? [{ value: projectId(), label: series()?.name || projectId() }]
              : []),
            ...projects().map((project) => ({
              value: project.id,
              label:
                project.name +
                (project.archived ? t(' (в архиве)') : '') +
                (project.hidden ? t(' (скрыт)') : ''),
            })),
          ]}
        />
        <SelectControl
          label={t('Период истории')}
          value={String(hours())}
          onChange={(value) => props.panel.setRoute({ hours: Number(value) as Period })}
          options={resourcePeriods.map((period) => ({
            value: String(period[0]),
            label: period[0] === 1 ? t('За час') : t('За {0}', { '0': t(period[1]) }),
          }))}
        />
        <SelectControl
          label={t('Тип событий')}
          value={projectActions() ? 'actions' : 'all'}
          onChange={(value) => props.panel.setRoute({ historyActions: value === 'actions' })}
          options={[
            { value: 'all', label: t('Все события') },
            { value: 'actions', label: t('Действия с проектами') },
          ]}
        />
      </div>
      <div class="notice notice-error" role="status" hidden={!history.error()}>
        {t(history.error())}
      </div>
      <Show
        when={projectId()}
        fallback={
          <p class="history-chart-hint">{t('Выберите проект, чтобы посмотреть ресурсы.')}</p>
        }
      >
        <div class="history-resource-section">
          <div class="section-heading">
            <div class="heading-title">
              <h2>{t('Потребление')}</h2>
              <Show when={history.data()?.since}>
                <InfoTip topic={t('Потребление')}>
                  <p>
                    {t(
                      'Наблюдение с {0}. {1}Линия — среднее за {2}, полоса — сохранённые пики. Основные — службы проекта; фоновые — автоматически обнаруженные команды, тесты и сборки. Разделение доступно только для новых замеров; серый график и рекорд — общая нагрузка. История нагрузки — 30 дней. Время московское.',
                      {
                        '0': formatMoment(series()?.peaks?.since || history.data()?.since),
                        '1': series()?.peaks ? t('Рекорды сохраняются за всё время. ') : '',
                        '2': hours() > 24 ? t('час') : t('минуту'),
                      },
                    )}
                  </p>
                </InfoTip>
              </Show>
            </div>
          </div>
          <ResourceCharts
            class="history-charts resource-charts"
            data={history.data}
            projectId={projectId}
          />
        </div>
      </Show>
      <div class="section-heading">
        <div class="heading-title">
          <h2>{projectActions() ? t('Действия с проектами') : t('События')}</h2>
          <InfoTip topic={t('События')}>
            <p>
              {t(
                'Действия с проектами сохраняются без ограничения срока, остальные события — сутки. В списке до 200 последних записей за выбранный период.',
              )}
            </p>
          </InfoTip>
        </div>
        <span class="section-context">
          {events().length}
          {events().length === 200 ? t(' последних') : ''} {t(' за выбранный период')}
        </span>
      </div>
      <div class="event-list">
        <For
          each={events()}
          fallback={
            <p class="history-empty">
              {history.loading() ? t('Загружаем события…') : t('Событий за этот период нет.')}
            </p>
          }
        >
          {(event) => (
            <article class={`event-row event-${event.level}`}>
              <time class="event-time" dateTime={event.at}>
                {formatMoment(event.at)}
              </time>
              <div class="event-body">
                <p class="event-message">{tEvent(event)}</p>
                <span class="event-context">
                  {[
                    names().get(event.projectId || '') || event.projectId || t('Панель'),
                    event.serviceId,
                  ]
                    .filter(Boolean)
                    .join(' / ')}
                </span>
              </div>
            </article>
          )}
        </For>
      </div>
    </section>
  )
}
