# API

Local JSON API for observing projects and managing explicitly enabled services. Mutations require same-origin and a session CSRF token.

| Task                   | Route                                                                          |
| ---------------------- | ------------------------------------------------------------------------------ |
| Session and snapshot   | `GET /api/session`, `GET /api/snapshot`                                        |
| Project catalog        | `GET/PUT /api/projects`, `PUT /api/projects/order`, `DELETE /api/projects/:id` |
| Monitoring suggestions | `POST /api/projects/setup` with `{ projectId }`                                |
| History and logs       | `GET /api/history`, `GET /api/logs`                                            |
| Monitoring interval    | `GET/PUT /api/monitoring`                                                      |
| Menu bar scales        | `menuScale` in the snapshot, `PUT /api/menu-scale`                             |
| Service control        | `POST /api/control`                                                            |
| Tokens and cost        | `GET /api/ai-usage`                                                            |
| Versions and CVE       | `GET /api/software`, `POST /api/software/refresh`, `PUT /api/software/network` |
| Notifications          | `GET/PUT /api/notifications`, `POST /api/notifications/test`                   |
| Panel health           | `GET /health`                                                                  |

## External servers

`projects[].externalServers` in the snapshot and event stream contains observations with category `external`. Entries identify the server, SSH check status, observation time, and services with status, main PID, and cgroup memory. Optional `dashboardUrl` points to a local Grafana dashboard. When Prometheus is configured, `hostMetrics` includes the vCPU count, VPS CPU, and VPS RAM. Service entries can also contain `cpuPercent` and `workingSetBytes`. CPU percentages use total VPS capacity over five minutes. Connection settings stay server-side. See [external server setup](./external-servers.md).

## Overview

The dashboard reads existing snapshots, software reports, and events. It adds no mutation API and starts no external checks.

<details>
<summary>Fields and rules</summary>

- Visible tabs poll the snapshot at `intervalMs`, software reports while checking, and recent history. Hidden tabs cancel reads; server monitoring continues.
- CPU/RAM rankings cover visible projects independently. Unknown values are excluded rather than treated as zero.
- Runtime use requires a fresh matching service/PID. Lockfiles do not prove installation.
- History supports process groups `main` and `background`. Group peaks can occur at different times and need not sum to the total peak. Old/mixed history without group evidence omits `groups`; data is not reconstructed.
- The history hash parameter `actions=1` preserves the project-actions filter across navigation.
- The AI view reads `aiTools` from the same snapshot. Each entry has a tool `id` and `groups` with `id` (`browser`, `mcp`, `repl`, or `core`), `processCount`, `cpuPercent`, and `memoryBytes` (summed RSS). The field is absent before collection and empty when no recognized tools are running. The view hides stale readings.
- `GET /api/ai-usage?period=week|month|quarter|year` (default `month`) returns the cached codeburn report for the selected period: the last 7, 30, 90, or 365 days. The first read starts a background refresh; while `refreshing` or `status="loading"`, the client polls every 2 seconds, then once a minute. Each period has token totals, API-equivalent cost, calls, per-tool rows, and `models` with the top three models by tokens. `refreshedAt` reflects the selected period. Token totals include free models. `previousTokens` is the token count for the preceding range of the same length, or `null` while unavailable. `daily` contains known dates from the last 365 days. The panel refreshes the local cache when it falls behind and reads today from a live report. Missing dates have unknown usage. `costUSD` is a rate-card estimate, not an invoice. codeburn 0.9.28 or newer is required for DeepSeek Harness v4 sessions; older versions set `outdated`. Paths and session text are not returned.

</details>

## Worker metrics

`workerTasks` is present for a compatible adapter. Component history uses both `project` and `service`; stale metrics remain unknown.

<details>
<summary>Fields and rules</summary>

`GET /api/history?project=<id>&service=<qualified-id>&hours=1` returns component samples with `series[].serviceId`; `peaks` is `null`. Worker samples are separate from historical project totals and retain 30 days, sampled at most once per 30 seconds. Only the component's PIDs count.

`workerTasks.state` is `available`, `missing`, `stale`, or `unavailable`. Fields include `activeJobs`, `longestJobId`, `lastProgressAt`, and an independently timestamped `queue`. Verify PID and freshness; do not convert missing/stale data to zero. See [worker snapshot](./worker-tasks.md).

</details>

## Versions & CVE

The catalog separates installed versions, current processes, and lockfiles. Checks run asynchronously; failures retain previous matches.

<details>
<summary>Fields and rules</summary>

`GET /api/software` returns `SoftwareReport`: `scannedAt`, `checkedAt`, `checking`, `networkEnabled`, `error`, `local`, and `projects`.

- Local inventory runs about every 5 minutes; a full online check becomes due 24 hours after the previous full attempt. `checkedAt` records that full attempt; partial retries update individual package results without moving this deadline.
- `POST /api/software/refresh` with `{}` returns `202 SoftwareReport`. An ongoing check is reused.
- `PUT /api/software/network` with `{ enabled }` persists the choice. Disabling aborts requests; enabling starts a check.
- `SoftwareItem` identifies name/version/ecosystem/runtime, local location/source, public identity, requirements, and optional check results. A dependency ID is scoped to its project.
- Check timestamps separate attempts from last successful update/security results. `latest` is separate from `compatible`, the last release on the current branch. Missing branch results differ from incomplete checks.
- `ProjectSoftware` includes `facts`, `running`, `packages`, and `notes`. Local, CI, and deployment facts are separate; disk config does not prove a remote runtime. Go `minimum` and `toolchain` facts have different meanings.
- CVSS has `score`, `version`, `vector`, `source`, and optional provenance. Zero is valid; unknown stays unknown. Enrichment failures do not erase prior CVEs or change the underlying security-check result.
- Registry/advisory targets are fixed on the server. Only confirmed public names/versions and CVE IDs are sent, never code, paths, config, or secrets. Private/unconfirmed sources are skipped.
- Successful public metadata is cached for a day; errors are not. Results publish progressively and persist every 30 seconds and at completion. Offline/incomplete checks are not clean results.

Exact inventory/check DTOs are defined in `src/software-types.ts`.

</details>

## History and control

Mutations require JSON up to 64 KiB and `X-Panel-Token`. A revision/operation conflict returns 409; an invalid token returns 403. Never automatically replay an uncertain control POST.

<details>
<summary>Fields and rules</summary>

`GET /api/session` returns `{ csrfToken, version }`. POST/PUT/DELETE require the current panel Origin and `Content-Type: application/json`.

| Route                          | Request and behavior                                                                                                                                                                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects`            | `Registry { revision, projects, projectOrder }`; SQLite is authoritative after the initial seed                                                                                                                                                                              |
| `PUT /api/projects`            | `{ revision, project }`; create/update configuration without executing service commands. Optional `createOnly: true` rejects an existing ID. A stale revision returns 409 with `code: "revision_conflict"`                                                                   |
| `PUT /api/projects/order`      | `{ revision, projectOrder }`; every catalog ID exactly once, including hidden entries                                                                                                                                                                                        |
| `DELETE /api/projects/:id`     | `{ revision }`; removes a panel entry, not files; a running process can be rediscovered                                                                                                                                                                                      |
| `GET /api/history`             | Optional `project`, `service`, `actions=1`; `hours` is 1, 6, 24, 168, or 720; `service` requires `project`                                                                                                                                                                   |
| `GET /api/logs`                | Project stream or registered `source`, with optional `lines`; never an arbitrary path                                                                                                                                                                                        |
| `POST /api/control`            | `{ projectId, serviceId, action, operationId, expectedLabel }`; action is start/stop/restart                                                                                                                                                                                 |
| `GET/PUT /api/monitoring`      | `{ intervalMs, httpProbeIntervalMs }`. PUT accepts either or both. Resource options are 1000/2000/5000/10000/30000 (default 5000). HTTP options are 10000/15000/20000/30000/60000 (default 20000), the minimum per component across all projects. Invalid values return 400. |
| `PUT /api/menu-scale`          | `{ cpuPercent, memoryGiB }`; both must be finite numbers greater than zero. Defaults are 100 and 1. Returns the saved pair, which appears as `menuScale` in the next snapshot.                                                                                               |
| `GET/PUT /api/notifications`   | `{ enabled, available, lastSubmittedAt, error }`; PUT accepts `{ enabled }`                                                                                                                                                                                                  |
| `POST /api/notifications/test` | Fixed notification; 409 when disabled/cancelled, 503 on delivery-command error                                                                                                                                                                                               |

Project paths must be under `~/projects`; configured local service URLs use loopback without credentials. Component configuration uses local IDs such as `worker`; snapshots use qualified IDs such as `example-project:worker`.

Control operations are serialized and persisted by UUID before the first mutation. Repeating the ID returns its recorded result and does not rerun a command after a crash. A changed `expectedLabel` is rejected before control. The plist, loaded LaunchAgent, and live PID must belong to the project. Restart waits for prior processes; unrelated port owners are not killed.

History retains 30 days, with 60,000 ms buckets for 1/6/24 hours and 3,600,000 ms buckets for 7/30 days. Points expose average and maximum CPU/RSS. All-time `peaks` have independent timestamps and survive history pruning; missing intervals remain gaps. State events retain 24 hours; project actions have no retention limit. `actions=1` selects at most 200 events without changing charts.

Log tails preserve source, severity, multiline text, and trustworthy timestamps. Missing entry time stays null; file time is labeled separately. Limits are 500 records, 256 KiB/source, 1 MiB/project, and 24 sources. One `*` is allowed in a configured filename; the newest confined regular file is selected. `.env*` is rejected and secrets are masked. Copy/export remains local to the browser.

Services expose `expected`, `activity`, `issues`, and `control { available, label, reason }`. Availability does not authorize an action without user confirmation. Heartbeats and success-log markers supply evidence, not proof from a PID alone.

Notifications run through the fixed local macOS helper, independently of browser visibility. `available` means platform support, not permission to display a banner. Only new confirmed issues and new Critical CVE matches notify; quiet/hidden/archived and non-running expectations are excluded. Deduplication survives errors and restarts. Delivery failures are recorded, not automatically replayed. No command, path, title, or arbitrary message can be supplied through this API.

</details>

## Observation and compatibility

Snapshots keep existing fields. PIDs are deduplicated; unknown state and gaps remain explicit.

<details>
<summary>Fields and core DTOs</summary>

- Discovery includes portless processes, excludes temporary `work/tasks` environments, and preserves manual settings. Stable background IDs use cwd/executable without publishing command arguments.
- Owned database descendants are separated from parent components without double-counting resources. Unrelated processes are not claimed.
- `archived` defaults to false. Archive preserves configuration, discovery, and history without stopping processes; it excludes normal overview and notifications.
- CPU/RSS is sampled every pass; process/port/cwd/LaunchAgent discovery is cached for 10 seconds. Logs use a separate 2-second poll; history is sampled at most once per 30 seconds.
- A new issue requires three bad observations spanning at least 10 seconds, with warmup after interrupted collection.
- `GET /api/events` is a finite legacy SSE response: retry interval, one snapshot, then completion. New clients poll `/api/snapshot`.
- `host` reports logical CPU count and physical RAM. One full ring represents one core or 1 GiB RSS; numeric values remain uncapped. RSS can include shared pages more than once.
- HTTP responses prove reachability, not business correctness. States distinguish responding/listening/running/stopped/unavailable/unknown.

```ts
type Endpoint = { port: number; addresses: string[]; scope: 'local' | 'network' }
type LogSource = { id: string; label: string }
type Service = {
  id: string
  name: string
  kind: string
  runtime: string
  status: 'responding' | 'listening' | 'running' | 'stopped' | 'unavailable' | 'unknown'
  pids: number[]
  endpoints: Endpoint[]
  cpuPercent: number
  memoryBytes: number
  uptime: string | null
  url: string | null
  probe: { code: number | null; latencyMs: number | null; error: string | null } | null
  logs: LogSource[]
}
type Project = {
  id: string
  name: string
  path: string
  stack: string[]
  source: 'configured' | 'discovered'
  temporary: boolean
  status: 'running' | 'partial' | 'stopped' | 'unknown'
  cpuPercent: number
  memoryBytes: number
  services: Service[]
}
type Port = {
  id: string
  port: number
  addresses: string[]
  scope: 'local' | 'network'
  pids: number[]
  process: string
  projectId: string | null
  projectName: string | null
  serviceId: string | null
  category: 'project' | 'infrastructure' | 'system'
  temporary: boolean
}
type Snapshot = {
  scannedAt: string | null
  intervalMs: number
  scanning: boolean
  error: string | null
  menuScale?: { cpuPercent: number; memoryGiB: number }
  projects: Project[]
  ports: Port[]
  host?: { cpuCount: number; memoryBytes: number }
}
```

```ts
type LogTail = {
  source: string
  label: string
  lines: string[]
  truncated: boolean
  entries: LogEntry[]
  updatedAt: string
  missing: boolean
}
```

The full current types are in `src/types.ts`; these core shapes are extended by the fields described above.

</details>

## Response language

`Accept-Language` selects messages. Names, paths, IDs, versions, and log text remain unchanged.

<details>
<summary>Negotiation and compatibility</summary>

Supported locales: `en`, `ru`, `zh-CN`, `de`, `es`, `fr`, `ja`, `pt-BR`, including quality weights. An omitted header preserves Russian for API compatibility; an unsupported locale falls back to English. JSON and SSE include `Content-Language` and `Vary: Accept-Language`.

The panel browser requests source Russian messages and translates on display; the native companion requests the macOS language. A discovered component renamed by the user has `customName: true`; the server preserves this flag so the name is not translated.

</details>
