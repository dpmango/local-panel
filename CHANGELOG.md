# Changelog

## 0.7.0 — Unreleased

- Auto-configure monitoring for running components, then review suggested roles, HTTP checks, and worker heartbeats before saving.
- Discover local Docker Compose services and see their state, health, and port ownership.
- Choose a workspace folder at startup and set separate intervals for resource sampling and HTTP checks across all projects.
- Browse the web panel and macOS menu in eight languages, with keyboard-friendly menus and localized dates and numbers.
- Read project CPU and RAM from a single menu bar icon with color-coded load and exact values on hover, and adjust both scales in Settings. The icon now redraws only when its display changes.
- Explore five sample projects in the read-only demo, with searchable English and Russian documentation.
- See builds and test runs separately from services, with CPU and memory split between main services and background processes. PostgreSQL memory accounts for shared pages once.
- Browse large version catalogs without slowing resource updates. Failed package checks no longer postpone a full CVE scan.
- Keep navigation and the project list in view while scrolling. Open project health, monitoring, and history from the dashboard, and select a project in History to view its charts.
- Hover over CPU and RAM segments to identify projects and AI tools, then select a segment for details. Compare token usage across periods, see top models, and explore the daily calendar with stable column widths during loading.
- Navigate all seven sections with a consistent layout for titles, filters and actions. Open explanations where they apply and browse port details on narrow screens.
- Navigate from a single row of text tabs, with AI next to Projects. Recognize the panel by its owl in the header and browser tab.

## 0.6.0 — 2026-11-13

- Start the macOS menu quietly at login and see resource levels, worker activity, and archived projects.
- See background databases and their logs without counting their resource use twice.
- Browse project changes in History and read log timestamps and error details from PostgreSQL.
- Distinguish routine package updates from major upgrades and minimum Go versions from recommended toolchains.
- Get critical-only CVE notifications and separate filters for running software and lockfile dependencies.
- Keep stale resource and version data out of current views after a connection loss.

## 0.5.1 — 2026-11-12

- Get system notifications about newly matched vulnerabilities without duplicate alerts after restarts.

## 0.5.0 — 2026-11-12

- Share links to selected projects, logs, filters, and chart periods.
- Keep project and log views responsive as data updates, including when several tabs are open.
- Show active projects by default and open archived projects from a separate filter.

## 0.4.6 — 2026-11-12

- Show actual CPU and memory use next to resource rings that reflect the Mac's capacity.

## 0.4.5 — 2026-11-12

- Get optional macOS notifications with the browser tab closed and send a test notification from the panel.

## 0.4.4 — 2026-11-12

- Show Homebrew advisories progressively, with coverage from upstream sources, NVD, and OSV.
- Archive and restore projects, or remove them from the panel while retaining their files.
- Keep your place in logs and jump to unread entries when ready.
- Choose a period for worker charts. Hidden browser tabs pause updates while the panel keeps recording.

## 0.4.3 — 2026-11-12

- Retry rate-limited NVD checks and show CVSS scores with their sources.
- Keep log scroll position when entries are unchanged.
- See CPU and memory use in the project sidebar and component list.

## 0.4.2 — 2026-11-12

- Extend Bun and Homebrew advisory coverage and improve Python package checks.
- Save hourly worker CPU and memory graphs across panel restarts.
- Sort listening ports into project, infrastructure, and system groups.

## 0.4.1 — 2026-11-12

- View seven days of CPU and memory history with hourly averages and peaks.

## 0.4.0 — 2026-11-12

- View 30 days of resource history and compare projects by CPU and memory.
- Open problems, advisories, worker activity, ports, and recent events from the dashboard.

## 0.3.2 — 2026-11-12

- Group automatically discovered processes without double-counting configured services.
- Inspect worker tasks, queue status, and reasons for waiting in one place.
- Filter software by running versions and advisory matches.
- Compare runtime requirements across local development, CI, and deployment.

## 0.3.1 — 2026-11-11

- Show worker attempts, confirmed progress, and the oldest ready job for a compatible worker.
- Distinguish scheduled pauses and stale snapshots from current queue activity.

## 0.3.0 — 2026-11-11

- View interactive CPU and memory charts with persistent peaks.
- Discover background processes without listening ports and retain them after they stop.
- Inspect installed versions, updates, and known vulnerabilities.
- Reorder projects and keep the order after restart.

## 0.2.0 — 2026-11-11

- Monitor heartbeats and successful tasks with optional alerts and configurable expected states.
- View resource history, state changes, and combined project logs.
- Organize projects with groups, favorites, and visibility settings.
- Start, stop, and restart verified user services with confirmation.

## 0.1.0 — 2026-11-11

- First local dashboard for macOS projects, TCP ports, process resources, and logs.
