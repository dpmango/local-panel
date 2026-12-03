# Changelog

Dates below record local development. The first public GitHub release is pending.

## 0.7.0 — Unreleased

### 2026-12-03

- Attach Linux servers to local projects, view Prometheus readings and CPU rings in the menu, and open Grafana from the panel or macOS menu.

### 2026-12-01

- Project creation protects existing IDs. Concurrent edits preserve the other tab’s changes, and history links keep their project filter after deletion, and refreshing a selector preserves the active view.
- Resource collection survives disappearing listeners. History uses valid samples during gaps and retries rolled-back writes without skipping measurements.

- Preview the menu bar indicator against current project load while adjusting CPU and RAM scales in Settings.
- The macOS menu has a lighter system backdrop, grouped project filters, and a clearer selection highlight.
- See which AI usage panels are loading and how to install CodeBurn when it is missing.

### 2026-11-29

- Overview puts CPU, RAM, and CVEs in the top row. Expand the issue count in recent events to inspect affected projects.
- Adjust monitoring intervals and menu bar CPU and RAM scales together above the project catalog.
- The language menu starts with English, German, French, and Spanish. The demo banner follows the selected language.
- Dashboard shortcuts clear unrelated filters. Demo history respects the selected period and event type.
- The panel publishes project status, ordering, and log sources together. Collection errors now distinguish a timeout, an exit code, and a signal.

### 2026-11-27

- Set separate resource and HTTP check intervals across projects. PostgreSQL memory counts shared resident pages once.

### 2026-11-23

- Navigate all seven sections from one row of text tabs, with AI next to Projects. The owl identifies the panel in the header and browser tab.
- Keep navigation and the project list in view while scrolling. Inspect project and AI resource shares, compare token usage across periods, and explore the daily calendar.
- Adjust the CPU and RAM scales of the macOS menu indicator in Settings.

### 2026-11-22

- Preview automatic monitoring suggestions for running components, including roles, HTTP checks, and worker heartbeats. Discover Docker Compose services and their published ports.
- Choose a workspace at startup. Monitor builds and test runs separately from services.
- Use the web panel and macOS menu in eight languages.
- Compare AI tools by resource and token usage. Check project CPU and RAM in the menu bar, which redraws only when its display changes.
- Browse a large software catalog while resource updates continue. Failed package checks no longer postpone the full CVE scan.

## 0.6.0 — 2026-11-13

### 2026-11-18

- Explore the read-only demo with five fictional projects. The documentation site includes English and Russian guides, screenshots, and search. The README is available in English, Russian, and Simplified Chinese.

### 2026-11-13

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
