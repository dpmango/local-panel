# Troubleshooting

| Symptom               | First check                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| Page does not open    | `bun run start` output; use `http://127.0.0.1:8480`; check the port owner  |
| Old/missing interface | `bun run build`, then reload; the server serves `dist/`                    |
| Swift build fails     | `xcode-select -p`; Xcode/Command Line Tools; macOS 13+ for the companion   |
| Project missing       | Current-user cwd under `~/projects`; Active/All/Archive; hidden settings   |
| Wrong service state   | PID, cwd, port, expected state, and probe; allow confirmation/warmup time  |
| Controls disabled     | Verify ownership of the user LaunchAgent and the reason shown              |
| Empty/truncated logs  | Registered source, relative path, filters, file existence, and tail limits |
| Chart dashes          | Fresh collection, API availability, recent Mac sleep                       |
| No notifications      | Bell, quiet/hidden/archive flags, expected state, macOS permission, Focus  |
| Slow version check    | Source coverage and last success; large NVD queues may take minutes        |
| Save conflict         | Reload the catalog before retrying                                         |

## Before retrying

- A listener proves an open port, not application correctness.
- Dashes mean missing evidence; zero is a measured value.
- A control request with an uncertain result must not be replayed blindly.
- The panel does not redirect pipes into log files or repair another project's startup.
- Do not bypass Host/Origin checks or enable system-service control to work around errors.

## Report a bug

Include macOS/Bun versions, steps, expected/actual behavior, and redacted errors or a cropped screenshot. Exclude SQLite, `.env`, personal seeds, full arguments, and raw secret-bearing logs.
