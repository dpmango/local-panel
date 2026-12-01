# Interface

## Navigation and Overview

- The header opens **Overview**, **Projects**, **AI**, **Ports**, **History**, and **Versions & CVEs**. The active section is underlined along the bottom edge.
- Connection status, system notifications, settings, and language are on the right.
- The URL preserves the section, project, filters, log, and chart period.
- Hidden tabs pause browser requests; server monitoring continues.

On wide screens, Overview shows CPU, RAM, and Versions & CVEs in the top row. Hover over a segment to find its project in both charts and rankings. Select the segment or the project name to open its processes. Worker tasks, TCP listeners, and recent events appear below. Expand the attention count in recent events to see current issues and open the affected project.

Screenshots and video on this page use the [read-only demo workspace](./getting-started.md#try-the-demo).

![Overview with CPU, RAM, and CVEs above worker tasks, TCP ports, and recent events. The Needs attention row shows one issue.](../public/showcase/dashboard.jpg)

<details>
<summary>Overview demo</summary>

[Watch how to open a project with a failed health check from Recent events](../public/showcase/dashboard.mp4)

</details>

## AI

Open **AI** to see CPU, resident memory (RSS), and process counts for recognized local apps and command-line tools. ChatGPT / Codex separates browser, MCP, REPL, and core processes. Other tools show the groups that are running. DeepSeek Harness is recognized by its app helpers and the `dsh` CLI.

**Token usage** sits below the process charts. It reads the local codeburn installation and switches between the last 7, 30, 90, and 365 days. Today’s tokens are shown separately. The selected range shows the change from the preceding range of the same length. Each period includes the input/output/cache breakdown, the API-equivalent cost by tool, and the top three models with their share of all tokens. A daily calendar shows the last year and marks missing data with a dashed outline. Hover over or select a day to see its token count in compact form. On a narrow screen, the calendar opens at the latest weeks. The panel reads today from a live report and refreshes the local daily cache when it falls behind. The API equivalent is calculated from API rate cards, not from an actual invoice. codeburn 0.9.28 or newer is required for DeepSeek Harness v4 sessions; the panel warns when the installed version is older. Models without a codeburn price are counted but cost may be underestimated.

The top charts break down total AI usage by tool. Select a segment to open that tool’s process groups. The percentages next to CPU and RSS compare those totals with the Mac's CPU capacity and installed RAM. The smaller bars in each tool's table show which process groups contribute most to that tool's CPU and memory.

![AI token usage and resource tables showing ChatGPT / Codex, DeepSeek Harness, Claude, and Ollama with example values](../public/showcase/ai.jpg)

For web chats in a regular browser, use the browser's task manager. See [how CPU and RSS are counted](./monitoring.md#resources-and-charts).

## Projects

Start with Email Outreach in the demo. Its web app, API, worker, and databases contribute to the main process group. The discovered Next.js build appears in the background group. Use a chart's period buttons or focus the chart and press the left and right arrows to inspect individual buckets.

![Email Outreach with the five-project sidebar, CPU and RAM charts, runtime versions, and service checks](../public/showcase/projects.jpg)

| Filter  | Includes                                   |
| ------- | ------------------------------------------ |
| Active  | Non-archived projects with a component PID |
| All     | Active and stopped non-archived projects   |
| Archive | Archived projects                          |

Archive preserves settings and history without stopping processes. Hidden projects remain in Settings. Drag rows or use `Alt+↑/↓` to reorder.

| State            | Evidence                                 |
| ---------------- | ---------------------------------------- |
| HTTP responding  | Configured probe responded               |
| Port open        | Listener found; no HTTP probe configured |
| Process running  | Background process found                 |
| Stopped          | Matching process absent                  |
| HTTP unavailable | Process exists; probe failed             |
| Unknown          | Collection could not establish state     |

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

![Six hours of CPU and RAM history for Email Outreach, with project and service events](../public/showcase/history.jpg)

## Settings

The resource sampling and HTTP check intervals are above the project catalog. The CPU and RAM scales are beside the intervals under **Menu bar indicator**. The preview shows live project CPU on the upper arc and RAM on the lower arc. Try a scale to preview it, then select **Save** to apply it to the macOS menu. In **Projects**, **Configure** opens the editor and **Project actions** opens the archive and deletion controls.

Configure projects, components, expected state, probes, logs, and activity sources. Paths stay inside the project; `.env*` is rejected.

- **Should run**: sustained failures may become an issue.
- **Should be stopped**: deliberate shutdown is not an outage.
- **Manual**: observe without expecting a running process.

Saving executes no command. [Service controls](./macos.md#service-controls) require confirmation. On a revision conflict, reload before retrying.
