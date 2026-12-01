# Contributing

Focused bug reports, translations, documentation, and improvements that preserve local behavior are welcome.

Read [AGENTS.md](AGENTS.md) for invariants and the [development guide](docs/guide/development.md) for the source map. Discuss a large change or new dependency first. Explain the concrete workflow your change improves.

## Validate

Use macOS with Bun, Node.js 22.12 or later, and Apple's Command Line Tools.

```sh
bun install
bun run verify
bun run lint
bun run build
```

Run `bun run format:check` to check formatting or `bunx --no-install prettier --write <file>` to format selected files.

Inspect changed behavior using `bun run start` at `http://127.0.0.1:8480`. The watcher `bun run dev` rebuilds assets but does not start the server. Docs changes need `bun run docs:build` and production preview.

Choose tests for public behavior and regressions. Test controls only on temporary user-owned LaunchAgents, never system/unrelated services. Use isolated data for mutating tests.

## Privacy and security

Do not commit `data/`, databases, logs, credentials, `.env`, machine paths, or personal seeds. Use synthetic examples/screenshots. External checks may receive only confirmed public package identities/versions.

Preserve loopback, Host/Origin checks, CSRF, path confinement, log masking/text rendering, and service ownership verification.

## Translations

Use the existing helpers and update all supported catalogs, preserving interpolation placeholders. Include aria text, tooltips, confirmations, errors, and empty states. Keep user text and logs intact. Verify live switching, regional language matching, persistence, English fallback, and number/date formatting. Details are in the [translation workflow](docs/guide/development.md#translation-workflow).

Documentation currently covers English and Russian. New locales should include working navigation and an accurate coverage statement.

## Submit

Describe the problem, resulting behavior, relevant checks, and meaningful limitations. Include screenshots for visual changes where useful. Update docs and the pending changelog for user-visible behavior; do not rewrite released history or bump for every edit. Sensitive vulnerabilities follow [SECURITY.md](SECURITY.md).
