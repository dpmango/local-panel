# Overview

Local Panel shows local projects, processes, ports, logs, and resource history on macOS.

| Task                                               | Page                                    |
| -------------------------------------------------- | --------------------------------------- |
| Install the panel                                  | [Getting started](./getting-started.md) |
| Find a service, port, or log                       | [Interface](./interface.md)             |
| See CPU, memory, and token cost for local AI tools | [AI](./interface.md#ai)                 |
| Understand charts and health                       | [Monitoring](./monitoring.md)           |
| Set up the menu bar and notifications              | [macOS](./macos.md)                     |
| Check installed versions                           | [Versions & CVE](./software.md)         |
| Diagnose a problem                                 | [Troubleshooting](./troubleshooting.md) |

The panel observes processes. Saving settings does not start or stop services. Explicit service controls require a verified user LaunchAgent.

Worker queue metrics require a [compatible adapter](./worker-tasks.md). A PID or heartbeat alone does not prove useful progress.
