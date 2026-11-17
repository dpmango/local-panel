# Monitoring

## Project discovery

The panel finds current-user processes under its [project folder](./getting-started.md#install-and-run), including workers without ports. It groups descendants and deduplicates PIDs; stopped discoveries remain in the catalog.

| Measurement | Schedule |
| --- | --- |
| CPU/RSS | Every monitoring pass: 1, 2, 5, 10, or 30 seconds; default 5 |
| Process, port, cwd, LaunchAgent discovery | At most once per 10 seconds, on the next pass |
| Visible log tail | Every 2 seconds |
| Resource history | At most once per 30 seconds |

The monitoring choice is saved and needs no restart. `work/tasks`, shells, editors, coding agents, and portless system tools are excluded; explicit project settings remain valid.

## Resources and charts

- CPU uses `ps`; 100% means one core and totals can exceed it.
- RAM sums RSS, which may count shared pages more than once.
- The outer ring is CPU; the inner ring is RAM. A full ring represents one core or 1 GiB RSS. Numbers remain uncapped.
- Stale or missing readings show dashes, not zeroes.

History retains 30 days. Views of 1/6/24 hours use minute buckets; 7/30 days use hour buckets. Lines show averages, fills show peaks, and gaps remain visible. Group peaks need not sum to the overall peak. All-time records have independent timestamps.

## Health and activity

A new issue requires three bad observations spanning at least 10 seconds. After interrupted collection, a 15-second warmup avoids treating sleep as a fresh failure.

HTTP probes use direct loopback URLs without redirects. A response proves reachability, not business correctness. Heartbeats and success-log markers provide activity evidence; absent sources remain unknown.

State events retain 24 hours; configuration actions have no retention limit.

## Worker metrics

Queue metrics require a compatible local runtime adapter. The panel does not inspect arbitrary queue libraries or connect to worker databases. See [worker metrics](./worker-tasks.md) for attempts, progress, readiness, and freshness.
