import { t, tEvent } from "../i18n.ts";
import { createMemo, For, Show } from 'solid-js';
import { formatMoment } from '../lib/format.ts';
import { createHistoryData, resourcePeriods } from '../lib/charts.ts';
import { ResourceCharts } from './ResourceCharts.tsx';
import type { PanelProps, Period } from '../types.ts';

export function History(props: PanelProps) {
  const projects = () => props.panel.snapshot()?.projects || [];
  const projectId = () => props.panel.route().projectId;
  const hours = () => props.panel.route().hours;
  const projectActions = () => props.panel.route().historyActions;
  const history = createHistoryData(
    props.panel,
    () => ({ hours: String(hours()), ...(projectId() ? { project: projectId() } : {}), ...(projectActions() ? { actions: '1' } : {}) }),
    () => props.panel.visible() && props.panel.route().view === 'history'
  );
  const series = () => history.data()?.series.find((item) => item.projectId === projectId());
  const events = () => history.data()?.events || [];
  const names = createMemo(() => new Map(projects().map((project) => [project.id, project.name])));
  return (
    <section
      id="history-view"
      class="history-view"
      aria-label={t("История наблюдения")}
      hidden={props.panel.route().view !== 'history'}
    >
      <div class="page-heading">
        <div>
          <h1>{t("История")}</h1>
          <p class="page-description">{t("Ресурсы и события за время работы панели.")}</p>
        </div>
        <div class="history-selectors">
          <select
            aria-label={t("Проект для истории")}
            value={projectId()}
            onChange={(event) =>
              props.panel.setRoute({
                projectId: event.currentTarget.value,
                serviceId: '',
                sourceId: '',
              })
            }
          >
            <option value="" selected={!projectId()}>
              {t("Все проекты: события")}</option>
            <For each={projects()}>
              {(project) => (
                <option value={project.id} selected={projectId() === project.id}>
                  {project.name}
                  {project.archived ? t(" (в архиве)") : ''}
                  {project.hidden ? t(" (скрыт)") : ''}
                </option>
              )}
            </For>
          </select>
          <select
            aria-label={t("Период истории")}
            value={hours()}
            onChange={(event) =>
              props.panel.setRoute({ hours: Number(event.currentTarget.value) as Period })
            }
          >
            <For each={resourcePeriods}>
              {(period) => (
                <option value={period[0]}>{period[0] === 1 ? t("За час") : t("За {0}", {"0": t(period[1])})}</option>
              )}
            </For>
          </select>
          <select
            aria-label={t("Тип событий")}
            value={projectActions() ? 'actions' : 'all'}
            onChange={(event) => props.panel.setRoute({ historyActions: event.currentTarget.value === 'actions' })}
          >
            <option value="all">{t("Все события")}</option>
            <option value="actions">{t("Действия с проектами")}</option>
          </select>
          <button
            type="button"
            class="button button-link"
            disabled={history.loading()}
            onClick={history.refresh}
          >
            {t("Обновить")}</button>
        </div>
      </div>
      <p class="history-since">
        {history.data()?.since
          ? t("Наблюдение с {0}. {1}Линия — среднее за {2}, полоса — сохранённые пики. Основные — службы проекта; фоновые — автоматически обнаруженные команды, тесты и сборки. Разделение доступно только для новых замеров; серый график и рекорд — общая нагрузка. История нагрузки — 30 дней. Время московское.", {"0": formatMoment(series()?.peaks?.since || history.data()?.since), "1": series()?.peaks ? t("Рекорды сохраняются за всё время. ") : '', "2": hours() > 24 ? t("час") : t("минуту")})
          : history.loading()
            ? t("Загружаем историю наблюдения…")
            : t("История появится после начала наблюдения.")}
      </p>
      <div class="notice notice-error" role="status" hidden={!history.error()}>
        {t(history.error())}
      </div>
      <ResourceCharts
        class="history-charts resource-charts"
        data={history.data}
        projectId={projectId}
      />
      <div class="section-heading">
        <h2>{projectActions() ? t("Действия с проектами") : t("События")}</h2>
        <span class="section-context">
          {events().length}{events().length === 200 ? t(" последних") : ''} {t(" за выбранный период")}</span>
      </div>
      <p class="history-since">{t("Действия с проектами сохраняются без ограничения срока, остальные события — сутки. В списке до 200 последних записей за выбранный период.")}</p>
      <div class="event-list">
        <For
          each={events()}
          fallback={
            <p class="history-empty">
              {history.loading() ? t("Загружаем события…") : t("Событий за этот период нет.")}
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
                    names().get(event.projectId || '') || event.projectId || t("Панель"),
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
  );
}
