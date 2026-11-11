# Контракт браузерной панели

## Версия 0.2: история, настройки, активность и управление

Существующие snapshot/ports/services/log-tail поля сохраняются. Полные новые типы — `src/types.ts`. Все POST/PUT/DELETE требуют `Origin` текущей панели, `Content-Type: application/json` и заголовок `X-Panel-Token` из `GET /api/session` → `{ csrfToken: string, version: "0.2.0" }`. Неверный token —403, конфликт редакций/занятая служба —409. Тело ≤64KiB. Никогда не повторять управляющий POST автоматически после сетевой ошибки.

- `GET /api/projects` → `Registry { revision:number, projects:ProjectConfig[] }`. Это конфигурация, не snapshot. Источник истины после первого запуска — SQLite, `projects.json` только seed.
- `PUT /api/projects` с `{ revision:number, project:ProjectConfig }` → новый Registry. Создание и изменение одним маршрутом; id короткий ASCII slug, пути только под `/Users/admin/projects`, адреса только `http://127.0.0.1:<port>` без credentials. Сервисы имеют локальные id (`web`, `worker`), runtime snapshot содержит квалифицированный id (`example-project:web`). `favorite`, `hidden`, `group`, `quiet` — поля проекта. `expected`: `running` / `stopped` / `manual`; `control:true` разрешает кнопки только при совпадении реального LaunchAgent с проектом. Не выполнять команды при сохранении настроек.
- `DELETE /api/projects/:id` с `{ revision }` → Registry. Удаляет настройку панели, а не файлы проекта; обнаруженный работающий процесс может снова появиться, для исключения использовать `hidden`.
- `GET /api/history?project=<id>&hours=24` → History. Допустимы1/6/24 часа. CPU/RSS сохраняются раз в30с и отдаются с минутным шагом, события и метрики хранятся24ч. История до установки не выдумывается, `since` указывает начало наблюдения. При отсутствии project — события всех проектов; графики можно запросить для выбранного проекта.
- `GET /api/logs?project=<id>&lines=200` → ProjectLog: общий журнал проекта. `source=<id>` сохраняет прежний LogTail-ответ. У entry есть источник, компонент, уровень и многострочный `text`; `at:null` означает, что в исходном логе нет достоверного времени, рядом можно показывать `fileUpdatedAt` именно как время файла. Поиск/уровень относятся к загруженному хвосту, явно показывать ограничение. Копирование/экспорт — локально в браузере.
- `POST /api/control` с `{ projectId, serviceId:<qualified id>, action:"start"|"stop"|"restart", operationId:<UUID> }` → ControlResult. Требуется явное подтверждение в интерфейсе с именем проекта/компонента; все кнопки этой службы блокируются до результата. Повтор того же operationId возвращает прежний результат. Отдельный новый POST во время операции —409. Ошибка сети означает «результат неизвестен», проверить snapshot/history; не запускать повтор автоматически.

UI также передаёт `expectedLabel`, захваченный до открытия диалога. Если привязка службы успела измениться, сервер отвечает409 до команды. Claim операции записывается до первой мутации; после аварийного завершения панели повтор незавершённого или неуспешного UUID не выполняет команду заново. Рабочие папки LaunchAgent на диске, загруженного определения и живого PID должны принадлежать проекту. Перезапуск сначала дожидается завершения предыдущих процессов.

Службы имеют `activity { state, heartbeatAt, lastSuccessAt, detail }` и `issues[]`. `expected` задаёт ожидаемое состояние: намеренная остановка/ручной режим не создаёт аварийного уведомления. Службы без настроенного источника активности показывают «нет данных», не «работа выполняется». Для heartbeat можно указать относительный путь или один `*` в имени файла (`.local/logs/application/worker-*.health.json`), поле времени (`updated_at`) и допустимый возраст. Last success читается из настроенного log-tail по `successContains` и достоверному timestamp; отсутствие совпадения —unknown.

Snapshot дополняется: `issues[]`, `historySince`, `resumedAt`; в проекте — favorite/hidden/group/quiet/issues/lastSeenAt; в службе — expected/activity/issues/control. `control { available,label,reason }` не означает, что операцию уже разрешено выполнять без явного клика. Не показывать активные кнопки, если available=false.

Браузер: группировка/избранное/скрытые проекты, добавление и редактирование проекта и его компонентов; история/графики/события; компактный режим (localStorage); счётчик проблем в title/favicon; локальные уведомления только при появлении новых проблем после первого snapshot, только если пользователь сам включил их и разрешил браузеру. Quiet/hidden проекты не уведомляют. После перерыва наблюдения действует период ожидания свежих сигналов, чтобы сон Mac не создавал ложных аварий.

## Совместимость с первой версией

Все запросы GET, same-origin. API возвращает JSON, ошибки `{ "error": "текст" }`.

`GET /api/snapshot` — текущий снимок. `GET /api/events` — SSE: событие `snapshot` с тем же JSON, `EventSource` переподключается штатно. Сборщик обновляет состояние каждые 5 секунд независимо от вкладки.

```ts
type Endpoint = { port: number; addresses: string[]; scope: 'local' | 'network' };
type LogSource = { id: string; label: string };
type Service = {
  id: string; name: string; kind: string; runtime: string;
  status: 'responding' | 'listening' | 'running' | 'stopped' | 'unavailable' | 'unknown';
  pids: number[]; endpoints: Endpoint[]; cpuPercent: number; memoryBytes: number;
  uptime: string | null; url: string | null;
  probe: { code: number | null; latencyMs: number | null; error: string | null } | null;
  logs: LogSource[];
};
type Project = {
  id: string; name: string; path: string; stack: string[];
  source: 'configured' | 'discovered'; temporary: boolean;
  status: 'running' | 'partial' | 'stopped' | 'unknown';
  cpuPercent: number; memoryBytes: number; services: Service[];
};
type Port = {
  id: string; port: number; addresses: string[]; scope: 'local' | 'network';
  pids: number[]; process: string;
  projectId: string | null; projectName: string | null; serviceId: string | null;
  category: 'project' | 'infrastructure' | 'system'; temporary: boolean;
};
type Snapshot = {
  scannedAt: string | null; intervalMs: number; scanning: boolean; error: string | null;
  projects: Project[]; ports: Port[];
};
```

`GET /api/logs?source=<id>&lines=200` — только source из выбранного сервиса. Ответ:

```ts
type LogTail = {
  source: string; label: string; lines: string[]; truncated: boolean;
  updatedAt: string; missing: boolean;
};
```

Фронтенд обновляет открытый лог раз в 2 секунды. Максимум 500 строк и 256 KiB чтения за запрос. Ротация учитывается новым открытием файла. Не сохранять текст логов в localStorage. Поиск и фильтр уровня — локально по полученным строкам. Ошибки источника показывать рядом с журналом, не выдавать пустой результат за отсутствие ошибок.

`GET /health` — здоровье самой панели. Статика: `/`, `/app.js`, `/style.css`, `/favicon.svg`.

Статусы: `responding` — ответил HTTP; `listening` — открыт порт без настроенной HTTP-проверки; `running` — найден фоновый процесс; `stopped` — не работает; `unavailable` — процесс есть, HTTP-проверка не прошла; `unknown` — ошибка сбора. HTTP-доступность не доказывает бизнес-исправность. Процессы API с общим наследуемым сокетом не дублировать.
