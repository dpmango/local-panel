# External servers

The **External** section of a local project lists its Linux servers and configured systemd services. It appears in **Projects** and in the expanded project in the macOS menu. Local Panel checks each server via SSH every 30 seconds and displays the service status and main PID. Port lists, resource history, and the Mac resource summary cover local processes.

## Connect a server

Start with a project already registered in Local Panel. Set up non-interactive SSH key authentication for the account running the panel. Verify the server's host key and add it to the standard OpenSSH known-hosts file for that account. The remote SSH user needs permission to run `systemctl show` for the selected units. Configure the hostname, username, port, and key explicitly because the panel uses its own SSH options.

Save settings like these to a local file.

```json
{
  "id": "example-vps",
  "projectId": "my-local-project",
  "name": "Example VPS",
  "host": "vps.example.com",
  "user": "monitor",
  "units": [{ "id": "my-app.service", "name": "Application" }]
}
```

From the Local Panel directory, run `bun src/external-config.ts set < server.json`. Set `port` for SSH ports other than 22, and set `identityFile` to an absolute path to select a key. The panel stores the registration in its local database. Reapply the full configuration with the same `id` to update it. Run `bun src/external-config.ts remove example-vps` to remove it. Changes appear on the next check.

## Prometheus and Grafana

To show host metrics, add `"prometheus": { "instance": "example-vps" }`, using the actual `instance` label of the Node Exporter target in the `node` job. The panel queries Prometheus on the server's loopback interface over the same SSH connection. The server needs `curl`. The default Prometheus port is 9090 and can be overridden inside the `prometheus` object.

For service metrics, set `prometheus.servicePrefix` to the collector's metric prefix and set each unit's `prometheusLabel` to its exported `service` label.

<details>
<summary>Service metrics expected from the exporter</summary>

The prefix is followed by `_service_cpu_seconds_total` for cumulative CPU time in seconds, `_service_working_set_bytes` for working set, and `_metrics_last_run_timestamp_seconds` for the collector's Unix timestamp. The service metrics use the `service` label. The timestamp applies to the target and must be less than 75 seconds old.

</details>

Set `dashboardUrl` to the dashboard's address on the Mac through your existing tunnel, for example `http://127.0.0.1:3300/d/example/example`. The **Grafana** link appears in the External section.

## Read the measurements

- VPS CPU is averaged over five minutes and uses all available vCPUs as 100%. On a 4-vCPU server, 25% is equivalent to one fully used vCPU. The macOS menu displays one CPU ring for the VPS and for each service with a current CPU reading.
- Host RAM in use is total memory minus available memory. A service's working set excludes inactive file cache and can include active file cache. The cgroup RAM fallback includes inactive file cache.
- **SSH data unavailable** means the check returned no observations. After an SSH user or key changes, reapply the registration with the new `user` or `identityFile` under the same ID. A successful SSH check can still show missing Prometheus readings when that source is down.
