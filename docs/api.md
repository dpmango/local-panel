# Контракт браузерной панели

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
