# macOS

## Menu bar companion

```sh
open "data/Local Panel Menu.app"
```

The companion shows a menu bar icon and reads the existing panel snapshot. It does not start the server, perform a second scan, control services, or send notifications. It follows the macOS language.

The top half of the circle shows project CPU and the bottom half shows project RAM (RSS). By default, the outer arcs fill at 100% of one logical core and 1 GiB of RAM. In **Settings → Menu bar indicator**, choose a preset or enter your own value for each scale, then save. Above the chosen scale, the inner arc grows and the half turns green, yellow at 37.5%, or red at 75% of the corresponding Mac resource. Hover over the icon to see the chosen scales, exact load, and its share of the Mac's resources. A dash in the circle means the current load is unknown.

![Local Panel menu bar icon on light and dark macOS backgrounds](../public/showcase/menu-bar.png)

The video shows the indicator changing with demo data. Click the icon for the project summary shown below.

[Watch the menu bar indicator change with project load](../public/showcase/menu-bar.mp4)

![Native Local Panel popover with five demo projects and CPU and RAM totals](../public/showcase/menu-panel.png)

Expand a project for components and worker metrics. Supported local web URLs open from port links; unknown or stale ports remain text. Hidden/archived projects are excluded from the summary totals.

## Start at login

```sh
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --enable-login
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --login-status
"data/Local Panel Menu.app/Contents/MacOS/local-panel-menu" --disable-login
```

`requiresApproval` means approval is needed in **System Settings → General → Login Items**. Keep the app at its registered path. Quitting does not remove registration; normal launches do not re-enable disabled login items. Server startup is separate.

## Notifications

Enable the bell and allow Local Panel in macOS Notifications. Fresh databases start with notifications disabled. To request permission after building:

```sh
"./data/Local Panel.app/Contents/MacOS/notify" --authorize
```

- Delivery needs the server and an awake Mac; the browser may be closed.
- Hidden, archived, quiet, and deliberately stopped components do not alert.
- Existing incidents are not replayed. CVE alerts cover only new Critical matches.
- Alerts trigger no extra network checks. Clicking a banner does not yet open a project.

## Service controls

Only verified **user LaunchAgents** can be explicitly enabled for start/stop/restart. Saving settings executes no command; each control action asks for confirmation.

Operations are serialized and deduplicated by ID. After a network error, inspect history and state before retrying. Restart waits for the previous process; unrelated port owners are not killed. System services, unrelated projects, and the panel itself are excluded.
