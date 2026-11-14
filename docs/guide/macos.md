# macOS integration

## Menu bar companion

After building on macOS:

```sh
open "data/Local Panel Menu.app"
```

The app starts with a menu bar icon, without a Dock icon or open window. Selecting the icon opens its summary; reopening the app activates the existing instance. It follows macOS language preferences independently of the browser selection, with English fallback.

It reads the existing snapshot from `127.0.0.1:8480` every five seconds. It does not perform a second inventory, control services, or send notifications. Quitting the companion leaves the server running.

CPU/RAM indicators summarize visible, non-archived projects independently of the popover filters. `?` means incomplete resource coverage; dashes/neutral charts mean stale or absent data. Known zero remains valid zero.

Header controls show running projects, all including archive, or favorites. Hidden projects are excluded. Expand a project for components and supported worker metrics. Configured matching local HTTP/HTTPS URLs open from port links; database/unknown/stale ports remain text.

macOS 26 uses Liquid Glass; earlier supported versions use native materials. Reduced transparency is respected. macOS can hide icons when menu bar space is limited.

## Start at login

The app uses macOS login items:

```sh
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --enable-login
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --login-status
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --disable-login
```

`enabled` means registered. `requiresApproval` needs approval in **System Settings → General → Login Items**, where you can also disable it. Normal launches do not re-enable disabled registration. Keep the bundle at the registered path. Quitting does not remove registration.

Server startup is separate; the companion reconnects if the API is not yet available.

## Notifications

The server uses `data/Local Panel.app` for optional system notifications. The bell saves the global setting; fresh databases start disabled. Allow Local Panel in **System Settings → Notifications**, and check Focus if no banner appears.

To request permission after building:

```sh
"./data/Local Panel.app/Contents/MacOS/notify" --authorize
```

Delivery works with the browser closed while the server runs and the Mac is awake. No Web Push or external delivery service is used. Clicking a banner does not yet open a project.

New confirmed issues for expected-running components can notify. Hidden, archived, and quiet projects are excluded. Existing problems are not replayed on enabling or restart. CVE notifications are limited to **new Critical matches**, deduplicated by package/ecosystem/version across restarts; unknown/other severities do not notify. Alerts do not start extra network checks.

## Service controls

Explicitly enabled components can start/stop/restart only verified **user LaunchAgents**. The panel checks the plist, loaded definition, and working directories against the project. System services, unrelated projects, and the panel itself are unavailable through these controls.

Saving settings executes no commands. Review the separate confirmation. Project operations are serialized; persisted IDs prevent repeating a command after a disconnected request. Uncertain control POSTs are not automatically retried.

Restart waits for previous processes to exit. An unrelated port owner is not killed. If a result is unclear, inspect history and current state before another operation.
