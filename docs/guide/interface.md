# Using the interface

## Navigation and Overview

The header opens **Overview**, **Projects**, **Ports**, **History**, and **Versions & CVE**. The gear opens **Settings**; the bell controls macOS notifications. The language selector works across sections.

Navigation uses the URL hash. Direct links, reload, and Back/Forward restore the section, project, log source, filters, and chart period. Hiding the tab pauses browser reads; server monitoring and history continue. Returning refreshes the current section.

Overview is the first page. Independent CPU/RAM rankings show each visible project's usage and share among projects. Initially each shows five projects; expand for the rest. Other widgets summarize confirmed issues, versions/CVE coverage, updates, supported worker queues, listeners, and recent events. Select a widget to inspect its evidence.

## Projects

Select a project for components, PIDs, ports, runtime, activity, logs, charts, and environment requirements.

| Filter | Includes |
| --- | --- |
| Active | Non-archived projects with a component PID |
| All | Active and stopped non-archived projects |
| Archive | Archived projects |

Hidden projects stay available in Settings. Archiving preserves settings/history, excludes normal overview and project notifications, and does not stop processes. Drag rows to reorder, or use `Alt+↑/↓` on a focused row. Saved order takes priority over grouping.

Automatic background processes have a separate expandable list. Recognized test/lint/typecheck/build processes include their tool; their presence does not report successful completion.

| Component state | Evidence |
| --- | --- |
| HTTP responding | A configured local probe responded |
| Port open | Listener found without an HTTP check |
| Process running | Background process found |
| Stopped | Matching process absent |
| HTTP unavailable | Process exists but configured probe failed |
| Unknown | Collection could not establish state |

Green/yellow/red/gray markers summarize running/partial/stopped/unknown projects. Read the state text as well as the color.

## Ports

Inspect TCP listeners across the Mac, including infrastructure/system processes. Search and filters separate project and temporary listeners. Loopback listeners are local; network listeners may be reachable from other machines depending on interface/firewall settings. The panel does not kill an unexpected port owner.

## Logs

Open a component log or combined project stream. Sources are labeled and multiline exceptions preserved. A reliable entry timestamp is used where available; otherwise the file's update time is labeled separately.

Search, severity filtering, pause, autoscroll, copy, and local `.txt` export apply to the loaded tail. Rotation is detected. Limits are 256 KiB per source, 1 MiB per project, 500 records, and 24 sources; truncation is marked. Reads run about every two seconds while visible. Manual pause survives tab visibility changes.

Logs are rendered as text and common secrets are masked server-side. Unusual secret formats may need additional rules: review exports before sharing. Raw logs are not saved to browser storage.

## History

Choose a project or all projects and 1/6/24 hours or 7/30 days. Charts show measurements/gaps, and events show state changes. The project-actions filter covers discovery, setting changes, archive/restore, favorite, notifications, hide, and delete actions. Up to 200 actions appear in the selected period, including actions for deleted entries.

## Settings

A project has a lowercase Latin/digit/hyphen ID, name, absolute directory under `~/projects`, stack, group, and preferences. A component can have runtime, port, local URL, HTTP probe, expected state, user LaunchAgent, log sources, and activity sources.

Log/heartbeat paths are relative to the project. Paths outside it and `.env*` files are rejected. Expected state means:

- **Should run**: sustained missing/unhealthy observations can become an issue.
- **Should be stopped**: deliberate shutdown is not an outage.
- **Manual**: observation without assuming a running process.

Saving settings executes no service command. Explicit [controls](./macos.md#service-controls) still need ownership checks and confirmation. Catalog revisions reject stale edits from another tab; reload and review the latest values before retrying.
