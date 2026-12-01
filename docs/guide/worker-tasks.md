# Worker metrics

Task metrics require a compatible runtime adapter. For example, a background worker in a sample project processes queued jobs and publishes a local snapshot. To enable queue metrics, create `data/worker-adapter.json` with the project ID and its user LaunchAgent, for example `{"projectId":"example-project","launchd":"org.example.worker"}`. The panel reads this local file at startup. When it is absent, process monitoring continues with queue metrics disabled.

## Reading the metrics

| Field                  | Meaning                                                                          |
| ---------------------- | -------------------------------------------------------------------------------- |
| In progress            | Current attempts, including planned pauses; not a process count                  |
| Ready                  | Jobs without known blockers                                                      |
| Waiting for conditions | Scheduled or limited jobs; a group deadline does not promise simultaneous starts |
| Kind, ID, attempt      | Job identity for matching logs                                                   |
| Attempt duration       | Age of the current attempt, not process uptime                                   |
| Last progress          | Confirmed handler step; heartbeat and lease renewal do not count                 |
| Planned pause          | Reason and deadline inside an active attempt                                     |
| Oldest ready           | Estimated wait since readiness was first observed                                |

Example: **0 active, 0 ready, 32 waiting until 10:00** can be normal scheduling. A growing ready queue without progress is a reason to inspect the component log.

## Data source

The adapter reads a local project snapshot, for example `.local/runtime/worker/worker.json`, and checks its PID. The panel does not connect to the worker database, private sessions, or external API.

## Freshness

- Task and queue snapshots have independent `sampledAt` values.
- Tasks become stale after 30 seconds; queues after 60 seconds.
- Wait time is measured at the queue snapshot time; it does not grow over an old reading.
- Readiness is estimated in 20-second steps. A known blocker resets the clock; a short pause between samples may be missed.
- Old/mismatching PIDs and missing data do not become zero load.
- Up to 8 active jobs are shown; the longest attempt is highlighted.

## Snapshot format

<details>
<summary>taskMetrics fields</summary>

The runtime protocol keeps its existing fields and adds:

```ts
{
  schemaVersion: 1,
  sampledAt: string, // ISO UTC
  activeJobs: [{
    id: string, kind: string, attempt: number,
    startedAt: string | null,
    lastProgressAt: string | null,
    progressKind: 'started' | 'rpc_complete' | 'finished' | null,
    pause: { reason: string, until: string } | null
  }],
  lastProgressAt: string | null,
  queue: {
    sampledAt: string,
    readyCount: number,
    oldestReady: { id: string, kind: string, readySince: string } | null,
    plannedCount: number,
    planned: [{ reason: string, count: number, until: string | null }]
  } | null
}
```

`activeJobs` describes attempts. Do not substitute a lease-heartbeat record timestamp for `startedAt`. `started` means a start without a later confirmed step. Queue readiness uses the handler's real constraints; time before observation is not invented.

Exclude job bodies, credentials, and raw payloads from the snapshot.

</details>
