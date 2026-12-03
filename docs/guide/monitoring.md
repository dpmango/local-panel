# Monitoring

## Project discovery

The panel finds current-user processes under its [project folder](./getting-started.md#install-and-run), including workers without ports. It groups descendants and deduplicates PIDs; stopped discoveries remain in the catalog.

### Auto-configure monitoring

In the project editor, select **Auto-configure monitoring**. The panel suggests roles for running components using process commands, package manifests, and supported server entry points. It checks declared HTTP health routes for web and API services on an observed loopback port and looks for recent worker heartbeat files in known locations. Review the evidence alongside each suggestion and select **Save** to apply it.

Existing roles and configured checks are preserved. An empty suggestion list means there were no new settings the panel could confirm. The editor also supports manual configuration.

| Measurement                               | Schedule                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| CPU/RSS                                   | Every monitoring pass: 1, 2, 5, 10, or 30 seconds; default 5                    |
| HTTP reachability                         | At least 10, 15, 20, 30, or 60 seconds between checks per component; default 20 |
| PostgreSQL memory                         | Grouped macOS measurement every 20 seconds while running                        |
| Process, port, cwd, LaunchAgent discovery | At most once per 10 seconds, on the next pass                                   |
| Visible log tail                          | Every 2 seconds                                                                 |
| Resource history                          | At most once per 30 seconds                                                     |

Both intervals are saved in **Settings**, above the project catalog, and apply immediately. The HTTP interval applies to all project components with a configured check. A due HTTP check starts on the next resource scan without delaying it. File heartbeats follow the resource scan. `work/tasks`, shells, editors, coding agents, and portless system tools are excluded; explicit project settings remain valid.

## External servers

The **External** section shows remote Linux servers attached to a local project. See [external server setup](./external-servers.md) for SSH, Prometheus, Grafana, and the VPS CPU scale.

## Docker Compose

Start your stack with Docker Compose from a project in the monitored directory (by default, `~/projects`). On the next discovery pass, open **Projects** and look for the **Docker Compose** section. It shows running and stopped containers, Docker health-check results when defined, and published TCP ports in host-to-container order. A worker appears even when it has no published port.

Discovery needs a Docker CLI and a reachable local Unix socket. It uses the Docker Desktop user socket, `/var/run/docker.sock`, or a local `unix://` address set in `DOCKER_HOST`. Container ownership comes from the Compose working-directory label. Standalone containers and remote Docker contexts are outside this scope.

When a matching Docker listener is present on the host, **Ports** shows the owning project next to the forwarding process.

Container observation is read-only. CPU, RAM, PID, log and heartbeat views represent host processes. Docker health reflects the check declared by the stack.

## Resources and charts

- CPU uses `ps`; 100% means one core and totals can exceed it.
- RAM normally sums RSS, which may count shared pages more than once. For PostgreSQL it uses the resident portion of the grouped macOS footprint, counting shared pages once and excluding compressed and swapped pages. If the measurement is unavailable, the panel uses the last successful reading for up to 60 seconds, then falls back to RSS. Saved history keeps the values recorded at the time.
- The outer ring is CPU; the inner ring is RAM. A full ring represents one core or 1 GiB. Numbers remain uncapped.
- Stale or missing readings show dashes, not zeroes.

The [AI view](./interface.md#ai) uses the same CPU and RSS snapshots for recognized local apps and CLI tools. It counts each PID once across tool groups. A separately launched project service and an ordinary browser's web chats are outside these groups. Token totals and API-equivalent costs are a separate read-only codeburn report; they do not affect CPU/RSS freshness.

History retains 30 days. Views of 1/6/24 hours use minute buckets; 7/30 days use hour buckets. Lines show averages, fills show peaks, and gaps remain visible. Group peaks need not sum to the overall peak. All-time records have independent timestamps.

## Health and activity

A new issue requires three bad observations spanning at least 10 seconds. After interrupted collection, a 15-second warmup avoids treating sleep as a fresh failure.

HTTP probes use direct loopback URLs without redirects. Resource snapshots reuse the last completed probe, and HTTP issues require three distinct failures. A response proves reachability, not business correctness. Heartbeats and success-log markers provide activity evidence; absent sources remain unknown.

State events retain 24 hours; configuration actions have no retention limit.

## Worker metrics

Queue metrics require a compatible local runtime adapter. The panel does not inspect arbitrary queue libraries or connect to worker databases. See [worker metrics](./worker-tasks.md) for attempts, progress, readiness, and freshness.
