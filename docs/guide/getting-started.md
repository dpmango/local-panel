# Getting started

Local Panel runs a Bun server and serves a built SolidJS interface. Normal use needs no separate frontend server.

## Requirements

- **macOS.** Discovery uses `ps`, `lsof`, and user `launchd`; other operating systems are not supported.
- **Bun**, from the [official installation guide](https://bun.sh/docs/installation).
- **Node.js 22.12+** for Vite and Next.js build commands; the panel server itself runs on Bun.
- **Xcode Command Line Tools** or Xcode for Swift. Check `xcode-select -p`; install missing tools with `xcode-select --install`.
- **macOS 13 or later** for the menu bar companion.

The build also uses the standard macOS tools `sips`, `iconutil`, and `codesign`. It creates locally signed native helper apps, rather than downloading a prebuilt application.

## Install and run

Clone or download the repository into `~/projects/local-panel` using its actual repository URL:

```sh
cd ~/projects/local-panel
bun install
bun run build
bun run start
```

Open [http://127.0.0.1:8480](http://127.0.0.1:8480). Keep the terminal running; `Ctrl+C` stops the foreground panel without stopping observed projects.

The build writes browser assets to `dist/` and native apps to `data/`. Do not edit generated assets.

## First use

1. Wait for the first snapshot in **Overview**, collected approximately every five seconds by default. Change the monitoring interval in **Settings** if needed.
2. Run another development process under `~/projects`; discovery associates its working directory and ports with a project.
3. Use **Settings** to add or edit components, expected states, checks, and log sources.
4. Review **Versions & CVE**: public network checks start enabled. [See what is sent](./software.md#network-and-privacy) and disable them there if needed.
5. Enable the bell and allow Local Panel in macOS Notifications if you want alerts. Notifications start disabled.

On first use, the browser chooses a supported locale from its language preferences, with English fallback. The language selector in the header saves an explicit choice in this browser. Project names, paths, identifiers, and raw log content remain as written. The native companion follows macOS language preferences independently.

## Files and data

| Location | Purpose |
| --- | --- |
| `data/panel.sqlite` | Catalog, order, history, saved software checks, notification settings |
| `projects.json` | Seed for a new database; an existing catalog is not overwritten |
| `projects.example.json` | Generic example configuration to adapt before first use |
| `dist/` | Generated browser assets |
| `data/Local Panel.app` | Notification helper |
| `data/Local Panel Menu.app` | Optional menu bar companion |
| `deploy/local.local-panel.server.plist` | Persistent-startup template |

Keep `data/` out of Git and bug reports: it can contain local names and paths. Stop the panel before copying SQLite for a consistent backup, or use SQLite backup facilities; a live database can have WAL sidecars.

Deleting a project entry does not delete its directory. Discovery can find it again while its process is running. **Archive** keeps settings/history outside the normal list without stopping processes.

## Optional persistent startup

The foreground server is enough to use the panel. For login startup, render the supplied LaunchAgent template with your actual absolute Bun and checkout paths. Its `__BUN_PATH__` and `__PROJECT_PATH__` values are placeholders, not runnable paths. XML-escape replacements if your paths contain special characters.

For example, from the checkout:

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

Stop a previously installed agent with:

```sh
launchctl bootout "gui/$(id -u)/local.local-panel.server"
```

Use either the foreground server or this agent on port 8480. The companion's separate [login setting](./macos.md#start-at-login) does not start the server.
