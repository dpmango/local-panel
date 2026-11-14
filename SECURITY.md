# Security

Local Panel targets a single user's local macOS development environment. Keep it bound to loopback; do not expose it through a public tunnel/reverse proxy or treat it as a multi-user access boundary.

## Report a vulnerability

Do not publish credentials, private data, or sensitive exploit artifacts in an issue. If enabled, use GitHub **Security → Report a vulnerability**. If no private reporting route is available, open a minimal issue requesting one without exploit details or secrets.

Include the version/commit, macOS version, prerequisites, reproduction with synthetic data, expected security property, and impact. No response-time or supported-version guarantee is currently published.

## Preserve these properties

- Loopback-only HTTP, Host/Origin validation, and session CSRF tokens for mutations.
- Confined log/activity sources; no `.env*` or arbitrary API file paths.
- Untrusted logs masked server-side and rendered as text.
- Explicit, verified user LaunchAgent controls; no system services or arbitrary shell commands.
- Public checks send only confirmed public package names/versions, not code, paths, config, logs, or application data.

CVE results describe version matches and coverage, not a security certification. No matches do not prove a project safe.
