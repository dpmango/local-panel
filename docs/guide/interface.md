# Interface

## Navigation and Overview

- The header opens Overview, Projects, Ports, History, and Versions & CVE.
- The gear opens Settings; the bell controls system notifications.
- The URL preserves the section, project, filters, log, and chart period.
- Hidden tabs pause browser requests; server monitoring continues.

Overview shows separate rankings for CPU and RAM, confirmed issues, versions, worker metrics, TCP listeners, and recent events. Select a project name in a ranking to open its processes, or select a summary to open the matching filter.

Screenshots on this page use the [read-only demo workspace](./getting-started.md#try-the-demo).

![Overview showing CPU and RAM rankings for five projects, a failed health check, CVEs, worker tasks, ports, and events](../public/showcase/dashboard.jpg)

## Projects

Start with Email Outreach in the demo. Its web app, API, worker, and databases contribute to the main process group. The discovered Next.js build appears in the background group. Use a chart's period buttons or focus the chart and press the left and right arrows to inspect individual buckets.

![Email Outreach with the five-project sidebar, CPU and RAM charts, runtime versions, and service checks](../public/showcase/projects.jpg)

| Filter | Includes |
| --- | --- |
| Active | Non-archived projects with a component PID |
| All | Active and stopped non-archived projects |
| Archive | Archived projects |

Archive preserves settings and history without stopping processes. Hidden projects remain in Settings. Drag rows or use `Alt+↑/↓` to reorder.

| State | Evidence |
| --- | --- |
| HTTP responding | Configured probe responded |
| Port open | Listener found; no HTTP probe configured |
| Process running | Background process found |
| Stopped | Matching process absent |
| HTTP unavailable | Process exists; probe failed |
| Unknown | Collection could not establish state |

## Ports

The list covers TCP listeners across the Mac. Loopback is local; network listeners may be reachable from other machines. The panel does not kill an unexpected port owner.

![TCP listeners by port, process, project, address, and PID, including loopback and network listeners](../public/showcase/ports.jpg)

## Logs

Open a component log or the combined project stream. Search, severity, pause, autoscroll, copy, and export apply to the loaded tail. Missing timestamps are labeled; rotation and multiline errors are preserved.

<details>
<summary>Limits and privacy</summary>

Reads run about every 2 seconds while visible: up to 256 KiB per source, 1 MiB per project, 500 records, and 24 sources. Truncation is marked. Manual pause survives tab changes. Logs render as text, common secrets are masked on the server, and raw logs are not stored in the browser. Review exports before sharing.

</details>

## History

Choose a project or all projects and 1/6/24 hours or 7/30 days. The project-actions filter shows up to 200 actions in the period, including deleted entries. Missing measurements remain gaps.

![Six hours of Email Outreach resource history with an inspected CPU sample and a recent service event](../public/showcase/history.jpg)

## Settings

Configure projects, components, expected state, probes, logs, and activity sources. Paths stay inside the project; `.env*` is rejected.

- **Should run**: sustained failures may become an issue.
- **Should be stopped**: deliberate shutdown is not an outage.
- **Manual**: observe without expecting a running process.

Saving executes no command. [Service controls](./macos.md#service-controls) require confirmation. On a revision conflict, reload before retrying.
