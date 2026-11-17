# Getting started

## Requirements

macOS, Bun, Node.js 22.12+, and Xcode Command Line Tools. The menu bar companion needs macOS 13+. Other operating systems are not supported.

## Install and run

From the downloaded checkout:

```sh
bun install
bun run build
bun run start
```

Open [127.0.0.1:8480](http://127.0.0.1:8480). Keep the server terminal open. `Ctrl+C` stops only the panel. If Swift fails, check `xcode-select -p` and install Apple's tools with `xcode-select --install`.

## First use

1. Wait for the first snapshot, normally within 5 seconds.
2. Start a project under `~/projects` and open Settings to configure components, logs, and health checks.
3. Review [network checks](./software.md#network-and-privacy), which start enabled and send only public names/versions.
4. Enable the bell and allow macOS notifications if wanted; they start disabled.

The application follows browser/macOS language preferences, with English fallback. Names, paths, and logs are not translated.

## Try the demo

From the built checkout, run `bun run demo` and open [127.0.0.1:8481](http://127.0.0.1:8481). The read-only workspace runs separately from your panel and serves sample data without accessing the project folders, SQLite database, or online registries. Press `Ctrl+C` in the demo terminal to stop it.

- **Email Outreach** shows a Next.js campaign dashboard, a campaign API, a delivery queue, PostgreSQL, Redis, and a background build.
- **Game Asset Pipeline** shows CPU-heavy texture processing in Python.
- **Delivery Routing** shows a Go API alongside a NATS message broker.
- **Team Notes** shows a Rails service with a failed health check and a running Sidekiq worker.
- **Invoice Reconciliation** shows a Rust reconciliation API with a network listener and a stopped statement importer.

Try [reading the dashboard, charts, and ports](./interface.md) or [inspecting a CVE match](./software.md).

## Files and data

| Path | Purpose |
| --- | --- |
| `data/panel.sqlite` | Settings and history |
| `projects.json` | First-run seed only |
| `dist/` | Generated panel assets |
| `data/Local Panel Menu.app` | Optional menu bar companion |

Do not share SQLite or personal configuration. Copy a stopped database or use SQLite backup tools. Archive preserves data without stopping processes; deleting an entry does not remove its directory.
