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

The default project folder is `~/projects`. To monitor projects in another existing directory, start the panel with `bun run start --projects-root "$HOME/code"`. The panel checkout can live elsewhere.

## First use

1. Wait for the first snapshot, normally within 5 seconds.
2. Start a project within your workspace. Open its settings, select **Auto-configure monitoring**, review the suggestions, and save.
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

| Path                        | Purpose                       |
| --------------------------- | ----------------------------- |
| `data/panel.sqlite`         | Settings and history          |
| `projects.json`             | First-run seed only           |
| `projects.example.json`     | Generic configuration example |
| `dist/`                     | Generated panel assets        |
| `data/Local Panel Menu.app` | Optional menu bar companion   |

Do not share SQLite or personal configuration. Copy a stopped database or use SQLite backup tools. Archive preserves data without stopping processes; deleting an entry does not remove its directory.

## Optional persistent startup

<details>
<summary>Install the user LaunchAgent</summary>

Use the foreground server or the agent, not both on port 8480. The template contains placeholders; render your real Bun and checkout paths with XML escaping:

```sh
python3 - <<'PYSETUP'
from pathlib import Path
from shutil import which
from xml.sax.saxutils import escape
bun = which('bun')
if not bun:
    raise SystemExit('Bun is not on PATH')
root = Path.cwd().resolve()
(root / 'data').mkdir(exist_ok=True)
template = (root / 'deploy/local.local-panel.server.plist').read_text()
rendered = template.replace('__BUN_PATH__', escape(bun)).replace('__PROJECT_PATH__', escape(str(root)))
target = Path.home() / 'Library/LaunchAgents/local.local-panel.server.plist'
if target.exists():
    raise SystemExit(f'Review the existing file first: {target}')
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(rendered)
PYSETUP
plutil -lint "$HOME/Library/LaunchAgents/local.local-panel.server.plist"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/local.local-panel.server.plist"
```

Stop an installed agent with:

```sh
launchctl bootout "gui/$(id -u)/local.local-panel.server"
```

The companion's [login setting](./macos.md#start-at-login) does not start the server.

</details>
