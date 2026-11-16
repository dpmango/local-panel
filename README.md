# Local Panel

**See what your local projects are doing, without a terminal for every service.**

Local Panel is a macOS dashboard for development projects, processes, TCP ports, logs, and resource history. It runs on your Mac, opens in your browser, and includes a native menu bar companion.

[Get started](docs/guide/getting-started.md) · [User guide](docs/guide/interface.md) · [Русское руководство](docs/ru/guide.md) · [Contributing](CONTRIBUTING.md)

![Local Panel overview with sample data](docs/public/preview.jpg)

*Demo with sample data.*

## What you can do

- Discover projects and background workers under `~/projects`, including processes without a listening port.
- Inspect CPU, RSS memory, HTTP health checks, resource history, and changes in service state.
- Read combined logs with search, severity filters, secret masking, copy, and local export.
- Inspect TCP listeners and distinguish local listeners from ports exposed to your network.
- Compare installed runtimes and lockfile versions with public update and vulnerability sources.
- Keep a native summary in the macOS menu bar and receive optional system notifications.
- Start, stop, or restart explicitly configured, verified user LaunchAgents with confirmation.

The interface supports English, Russian, Simplified Chinese, German, Spanish, French, Japanese, and Brazilian Portuguese. It detects your browser language on first use and remembers your manual selection. Documentation is available in English and Russian.

## Quick start

You need macOS, [Bun](https://bun.sh/), [Node.js](https://nodejs.org/) 22.12+ for the build tools, and Apple's Command Line Tools for the native helpers. The menu bar app requires macOS 13 or later. Linux and Windows are not supported: discovery and service management use macOS tools.

Clone or download this repository into `~/projects/local-panel`, then run:

```sh
cd ~/projects/local-panel
bun install
bun run build
bun run start
```

Open [http://127.0.0.1:8480](http://127.0.0.1:8480). Keep the server running. Start a development process in another folder under `~/projects`, or add a project in **Settings**.

For the optional menu bar companion:

```sh
open "data/Local Panel Menu.app"
```

See [installation](docs/guide/getting-started.md) for prerequisites, local data, and first-run troubleshooting.

## Local data and network access

The server listens only on `127.0.0.1`. Settings and history stay in `data/panel.sqlite`; logs are read locally and rendered as text. The panel does not read `.env` files, install project packages, or update your software.

**Public package/version checks use the network and start enabled.** They send public package names and versions to supported registries and vulnerability databases. Source code, paths, config, and application data are not sent. You can disable these checks in **Versions & CVE**; read [privacy and coverage](docs/guide/software.md) before relying on the results.

Monitoring does not change processes. Controls require explicitly enabled, verified user LaunchAgents. The menu bar companion only observes.

## Documentation

| Topic | Read |
| --- | --- |
| Installation and local data | [Getting started](docs/guide/getting-started.md) |
| Dashboard, projects, settings, ports, and logs | [Using the interface](docs/guide/interface.md) |
| Discovery, charts, health, and history | [Monitoring](docs/guide/monitoring.md) |
| Menu bar, notifications, and controls | [macOS integration](docs/guide/macos.md) |
| Runtime versions, updates, and CVE | [Versions & CVE](docs/guide/software.md) |
| Common problems | [Troubleshooting](docs/guide/troubleshooting.md) |
| Code map, checks, translations, and docs | [Development](docs/guide/development.md) |

Markdown documentation also builds as a searchable [Fumadocs](https://www.fumadocs.dev/) site with English and Russian navigation. Its static export needs no Next.js server. See [hosting setup](docs/guide/publishing.md).

## Limits

- CPU and RSS are observations, not whole-Mac utilization. CPU can exceed 100%; RSS can count shared pages more than once.
- An open port or HTTP response does not prove application correctness. A running test process does not prove its tests passed.
- Polling can miss short processes. Gaps remain gaps instead of invented measurements.
- A CVE match needs applicability review. No matches, an unsupported package, or a lockfile alone do not establish safety or installation.
- Collection and notifications need a running panel and an awake Mac.

## Contributing and license

Bug reports, translations, and focused improvements are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for validation commands, [SECURITY.md](SECURITY.md) for sensitive reports, and [CHANGELOG.md](CHANGELOG.md) for changes.

Released under the [MIT License](LICENSE).
