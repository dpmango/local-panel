# Publishing documentation

Markdown guides work directly in the repository. Fumadocs adds navigation, local search, English/Russian selection, and responsive pages. Next.js exports the entire site at build time; hosting requires only static file serving.

## Build and preview

```sh
bun run docs:build
bun run docs:preview
```

Output is `docs-site/out`. The build also runs `docs:check` to verify prerendered HTML, both languages, links, anchors, assets, and the static search index. Verify search and language navigation in the production preview.

`docs:preview` runs the loopback-only Bun static file server, not `next start`. Search loads `search.json` and runs entirely in the browser. There are no runtime search API, external search account, or Next.js server requirements. Public documentation images remain in `docs/public/`.

## Public base path

The default `/` supports local preview or a custom domain. For project Pages at `https://OWNER.github.io/REPOSITORY/`:

```sh
DOCS_BASE=/REPOSITORY/ bun run docs:build
DOCS_BASE=/REPOSITORY/ bun run docs:preview
```

Use the same base for build and preview, then open `http://127.0.0.1:4173/REPOSITORY/`. Preview binds only to `127.0.0.1`; use `--port 4178` to choose another port. Replace the name with the actual repository; an account site uses `/`. No repository owner, active hosted release, or public URL is assumed.

## GitHub Pages

After publishing the repository, configure a Pages workflow to run `bun install --frozen-lockfile`, build with the correct `DOCS_BASE`, and upload only `docs-site/out` with GitHub Pages actions. Select **GitHub Actions** as the Pages source, limit deployment permissions to the job, and use the `github-pages` environment. No deployment workflow or published site is configured by this migration.

Do not publish `data/`, SQLite, project config, logs, helper apps, or process snapshots. Hosting documentation is separate from running Local Panel.

The official [Fumadocs static build guide](https://www.fumadocs.dev/docs/next/deploying/static) describes the export mode. `docs-site/next.config.mjs` sets `output: 'export'`; search is exported during the build and uses a static client. Server-only features such as runtime authentication, middleware, and AI chat are not part of this static site. Keep the pinned stable dependencies in `docs-site/package.json` and validate builds before upgrades.

## Release checklist

Verify first-run behavior with a new database, supported interface languages, build/tests, docs links/search, and native compilation. Confirm license and absence of private machine data. Preparing local sources does not publish a GitHub release.
