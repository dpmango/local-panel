# Monitoring and history

## Project discovery

The panel examines current-user processes and TCP listeners. For working directories under `~/projects`, it finds the nearest Git root or supported manifest. Portless workers can also be components.

Discovered entries remain after processes stop. Background processes with the same executable/working directory are grouped with stable IDs independent of PID. Descendants stay with their configured service; totals deduplicate PIDs.

Shells, editors, coding agents, MCP tools, and system utilities without ports are excluded. `~/projects/work/tasks` and descendants are excluded temporary task environments; similarly named neighbors are not. Explicit configured projects are kept. Processes under `~/projects/work` can be marked temporary. The panel observes its own resources too.

Command arguments are used locally for classification and are not published in the catalog or HTTP DTOs.

### Development tasks

Common Bun/npm/pnpm/Yarn commands and known JavaScript/TypeScript, Python, Go, and Cargo tools are recognized as tests, lint, type checks, or builds. Wrappers/children of one purpose are grouped; separate categories stay distinct without double-counting. Arbitrary script names are not guessed. `tsc` without `--noEmit` is a build; classification does not read tsconfig. A short command can finish between five-second polls, and a running command does not prove success.

## Resources and charts

CPU is `%CPU` from `ps`; memory sums process RSS. CPU can exceed 100% across cores/processes. Shared pages may count more than once, so RSS is not exact unique physical memory.

The outer compact ring is CPU (full = one core/100%); the inner is RAM (full = 1 GiB RSS). Numbers can exceed the scales. Color accounts for the Mac's CPU count/memory. Stale values are blank rather than current zeroes.

History samples every 30 seconds and retains 30 days. The 1/6/24-hour views use minute buckets; 7/30 days use hour buckets. Lines show averages, fills show peaks, and missing collection stays a gap. Main/background group maxima can occur at different times and need not sum to the total maximum. Old data without groups stays ungrouped.

All-time CPU/RAM records are independent and updated on successful scans. Their timestamps can differ. Observation start is displayed; earlier data is not invented.

## Health and activity

HTTP checks use direct `127.0.0.1` HTTP URLs, a short timeout, and no redirects. A 401/403 response proves an answer but not authorization or complete application correctness.

Expected-running components need three bad observations for a new confirmed issue. After interrupted collection, a 15-second warmup avoids treating Mac sleep as a fresh outage. Existing issues survive restart.

Optional JSON heartbeats indicate activity. A configured success-log marker identifies last completed work. Neither a heartbeat nor a process PID alone proves useful progress. Missing sources are labeled unknown.

State-change events retain 24 hours. Configuration-action events have no retention limit; the UI selects a period up to 30 days.

## Worker metrics

An optional adapter reads a compatible local runtime snapshot. It does not connect to the worker database or messaging sessions. This is a specific integration, not generic introspection of every queue library.

It separates active attempts, ready jobs, and jobs waiting for conditions. Compare attempt duration, confirmed progress, planned pause, oldest ready job, and the independent task/queue timestamps. Heartbeats and lease renewal do not count as task progress. Ready waiting time is an estimate from observations rather than creation time; stale counts are unknown, not zero.

The detailed [worker reference](../outreach-worker-tasks.md) is currently in Russian.
