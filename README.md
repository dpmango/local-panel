[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

# Local Panel

A macOS dashboard for the projects running on your Mac. See which process owns a port, which worker is using CPU, and whether an API still answers its health check. Open a project to inspect its logs, resource history, and software versions.

[Documentation](https://dpmango.github.io/local-panel/) · [Getting started](docs/guide/getting-started.md) · [Interface guide](docs/guide/interface.md) · [Versions & CVEs](docs/guide/software.md) · [Русская документация](https://dpmango.github.io/local-panel/ru/)

For projects running in Docker, see [Docker Compose monitoring](docs/guide/monitoring.md#docker-compose).

## Quick start

You need macOS, [Bun](https://bun.sh/), [Node.js](https://nodejs.org/) 22.12 or later, and Apple's Command Line Tools. The optional menu bar app requires macOS 13 or later.

From the repository checkout, run:

```sh
bun install
bun run build
bun run start
```

Open [127.0.0.1:8480](http://127.0.0.1:8480) and keep the server running. Start a development process under `~/projects` or set another workspace with `bun run start --projects-root "$HOME/code"`. In **Settings → Projects**, open **Configure** for the project and select **Auto-configure monitoring** to fill in supported checks for running components. To open the optional menu bar app, run `open "data/Local Panel Menu.app"`.

Settings and history stay in a local SQLite database. Online version and CVE checks start enabled on a fresh database and send public package names and versions. You can disable them in **Versions & CVEs**. [Local data and network checks](docs/guide/software.md#network-and-privacy)

## Showcase

The screenshots show the development version of the panel with the read-only demo workspace. After building, run `bun run demo` and open [127.0.0.1:8481](http://127.0.0.1:8481) to explore the same five fictional projects interactively. The demo uses sample processes, logs, charts, and CVE results with no scanning or online checks.

**Overview.** Compare CPU and RAM across projects, then open a project, a failed check, or a CVE filter from the dashboard. [Video](docs/public/showcase/dashboard.mp4)

![Overview with five projects, CPU and RAM rankings, a failed health check, and worker and CVE summaries](docs/public/showcase/dashboard.jpg)

**AI.** Compare CPU, resident memory, and process counts for local apps and command-line tools, then read token usage and API-equivalent cost from codeburn. [AI view and screenshot](docs/guide/interface.md#ai)

**macOS menu bar.** See CPU and RAM at a glance and click for the project summary. [Screenshot and guide](docs/guide/macos.md#menu-bar-companion) · [Video](docs/public/showcase/menu-bar.mp4)

**Projects.** Inspect Email Outreach, its main and background processes, resource history, runtime versions, and health checks.

![Projects view with Email Outreach selected, CPU and RAM history, runtimes, and process status](docs/public/showcase/projects.jpg)

See [ports, logs, and history](docs/guide/interface.md) and [CVE details](docs/guide/software.md) for more screenshots and walkthroughs.

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [MIT License](LICENSE)
