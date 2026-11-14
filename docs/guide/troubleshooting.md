# Troubleshooting

## The page does not open

Read `bun run start` output. The address is [http://127.0.0.1:8480](http://127.0.0.1:8480), not a LAN IP. Check whether another foreground process or LaunchAgent already owns the port before starting a duplicate.

Unexpected Host/Origin and cross-site mutation requests are intentionally rejected. Do not expose the panel through a public reverse proxy to bypass this.

## The interface is missing or old

Run `bun run build`, then reload: the server serves `dist/`. Editing TSX alone does not change it. `bun run dev` rebuilds browser assets but does not start the server.

## Native compilation fails

Check `xcode-select -p` and Swift availability. Install/select Apple's tools rather than unrelated packages. The menu app requires macOS 13 or later.

## A project is missing

Its current-user process needs a working directory under `~/projects`. Discovery uses the nearest recognized root. `work/tasks`, shells, editors, agents, and portless system utilities are excluded. Check Active/All/Archive and hidden settings. Add explicit config where discovery is insufficient.

## A service state looks wrong

Inspect PID, working directory, port, expected mode, and probe URL. A listener proves a port, not a working application; a configured failing probe can mark a live process unavailable. Sleep warmup and confirmation thresholds intentionally delay new incidents.

## Controls are disabled

Enable control only for a verified user LaunchAgent belonging to the project. The UI shows why ownership checks fail. System/unrelated services and the panel itself stay excluded; do not broaden shell access to work around this.

## Logs are empty or truncated

Check source, relative path, search/severity filters, and tail limits. Sources must be confined regular files, excluding `.env*`. Some processes write only to pipes or terminals; the panel does not redirect their output. Configure a real log file in the application's own startup arrangement if needed.

## Charts or menu indicators show dashes

Dashes mean missing/stale evidence. Check collection error/time, server availability, and recent sleep. History keeps gaps. The companion reads the existing snapshot and cannot repair a stopped server.

## Notifications do not appear

Check the bell, project quiet/hidden/archive flags, expected state, macOS notification permission, and Focus. Existing incidents and seen CVEs are not replayed; only new Critical CVE matches notify. The server and an awake Mac are required.

## A version check is slow/incomplete

Inspect source, coverage, and last success. Large NVD-backed checks can take many minutes. Offline/unsupported/private/provider-error states differ from no matches. Previous results remain after failed refresh.

## A save conflicts

Reload the catalog and review current values before retrying. Revisions protect another tab's changes. For an uncertain service operation, inspect history/current state rather than blindly replaying a POST.

## Report a bug

Include macOS/Bun versions, reproduction steps, expected/actual behavior, and redacted errors or cropped screenshots. Do not attach SQLite, `.env`, personal project seeds, full process arguments, or raw secret-bearing logs.
