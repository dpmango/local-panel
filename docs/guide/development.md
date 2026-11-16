# Development

## Source map

The server uses Bun/TypeScript, the browser SolidJS/Vite, and native helpers Swift. Existing CSS is used without a UI framework.

| Path | Responsibility |
| --- | --- |
| `src/server.ts` | Loopback API, request protections, static allowlist, lifecycle |
| `src/scanner.ts` | Process/listener discovery and snapshots |
| `src/store.ts` | SQLite catalog/history/events |
| `src/control.ts`, `src/logs.ts` | Verified LaunchAgents and confined masked logs |
| `src/software*.ts` | Inventory, requirements, public update/CVE checks |
| `web/main.tsx`, `web/App.tsx` | Entry and shell |
| `web/state.ts`, `web/router.ts` | Reactive state and hash navigation |
| `web/components/`, `web/lib/` | Views and view calculations |
| `native/`, `scripts/` | macOS helpers and builds |
| `locales/`, `src/i18n.ts`, `web/i18n.ts` | Catalogs, pure translation, reactive web locale |
| `test/`, `docs/` | Tests and documentation |

The detailed [API contract](../api.md) and [worker reference](../outreach-worker-tasks.md) are currently in Russian.

## Develop and validate

`bun run dev` watches/rebuilds browser assets. Run `bun run start` separately, avoiding a duplicate port-8480 server. Reload after rebuild.

```sh
bun run typecheck
bun test
bun run build
```

The build typechecks before browser/native compilation. Verify actual production assets in the browser. Test service controls only on a temporary user-owned LaunchAgent and use isolated data for mutating tests.

Solid components run once; reactive expressions/memos update. Keep API data in the shared store and use `reconcile` to preserve identities. Cancel section reads on hiding or route changes. Hash URLs hold navigation, component state holds unsaved forms/manual pause, and raw logs never go into URLs/localStorage. Reuse API types through `web/types.ts`.

## Translation workflow

Supported app locales: `en`, `ru`, `zh-CN`, `de`, `es`, `fr`, `ja`, `pt-BR`. Browser preferences select the first supported locale, with English fallback; `local-panel.language` persists an explicit web choice. Native follows macOS preferences independently.

`src/i18n.ts` provides pure `translate`/`resolveLocale`; `web/i18n.ts` exposes reactive `t`, `locale`, `setLocale`, and `localeTag`. Catalogs are `locales/web-<locale>.json` and `locales/system-<locale>.json`. Current keys are exact Russian source messages; interpolated values use numbered placeholders such as `{0}`.

Update every supported catalog and preserve placeholders. Include visible text, aria labels, tooltips, confirmations, errors, and empty states. Keep user names, IDs, paths, external diagnostics, and raw logs intact. Verify switching an already-open view, regional matching, persistence, fallback, and locale-aware numbers/dates. Use existing helpers instead of adding another translation mechanism.

## Documentation

English lives under `docs/guide/`; Russian under `docs/ru/`. VitePress navigation, locale selection, and local search are configured in `docs/.vitepress/config.ts`.

```sh
bun run docs:dev
bun run docs:build
bun run docs:preview
```

Search builds locally without a hosted account. Build production docs after editing links/config. Other language contributions should include navigation and an honest coverage statement. See [publishing](./publishing.md).

The documentation tool is pinned to VitePress `2.0.0-alpha.21` (prerelease), using the current Vite toolchain. Before changing it, check dependency advisories, rebuild the site, and verify search, language navigation, and the configured base path.
