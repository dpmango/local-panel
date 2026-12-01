# Development

## Source map

| Path                  | Purpose                                                   |
| --------------------- | --------------------------------------------------------- |
| `src/`                | Bun API, discovery, settings, history, logs, and controls |
| `web/`                | SolidJS/Vite interface                                    |
| `native/`, `scripts/` | Swift helpers and builds                                  |
| `locales/`            | Application translations                                  |
| `docs/`, `docs-site/` | Markdown and static Fumadocs build                        |
| `test/`               | Contract and regression checks                            |

See [API](./api.md) and [worker metrics](./worker-tasks.md).

## Develop and validate

```sh
bun run verify
bun run build
```

`bun run dev` watches panel assets; `bun run start` serves them separately. Avoid duplicate servers on 8480. Use isolated data and a temporary user LaunchAgent for control tests.

Keep API state reactive with `reconcile`, cancel hidden-section requests, reuse server types, and keep navigation in the hash URL. Do not store raw logs in browser storage.

## Translation workflow

App locales: `en`, `de`, `fr`, `es`, `zh-CN`, `ja`, `ru`, `pt-BR`. Update all web/system catalogs and preserve numbered placeholders. Names, paths, and log text stay unchanged.

## Documentation

```sh
bun run docs:build
bun run docs:preview
```

- Pages and locale pairs: `docs-site/lib/pages.ts`; keep both translations and the same menu order.
- Texts: English in `docs/guide/`, Russian in `docs/ru/` plus root API/worker references.
- UI translations: `docs-site/components/provider.tsx`.
- Export: `docs-site/out/`, with browser search and no Next.js runtime server.

The build checks language parity, links, anchors, assets, and search. Recheck both languages and `DOCS_BASE` after changes. See [publishing](./publishing.md).
