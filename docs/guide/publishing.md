# Publishing documentation

Markdown guides work directly in the repository. VitePress adds navigation, local search, English/Russian selection, and responsive static pages.

## Build and preview

```sh
bun run docs:build
bun run docs:preview
```

Output is `docs/.vitepress/dist`. Verify links, search, and language navigation in the production preview.

## Public base path

The default `/` supports local preview or a custom domain. For project Pages at `https://OWNER.github.io/REPOSITORY/`:

```sh
DOCS_BASE=/REPOSITORY/ bun run docs:build
DOCS_BASE=/REPOSITORY/ bun run docs:preview
```

Use the same base for build and preview, then open `http://127.0.0.1:4173/REPOSITORY/`. Preview binds only to `127.0.0.1`; use `--port 4178` to choose another port. Replace the name with the actual repository; an account site uses `/`. No repository owner, active hosted release, or public URL is assumed.

## GitHub Pages

After publishing the repository, select **GitHub Actions** as the Pages source. A docs deployment builds with the correct base and uploads only `docs/.vitepress/dist` through GitHub Pages actions. Limit deployment permissions to the job and use the `github-pages` environment.

Do not publish `data/`, SQLite, project config, logs, helper apps, or process snapshots. Hosting documentation is separate from running Local Panel.

The official [VitePress deployment guide](https://vitepress.dev/guide/deploy) covers supported hosts. The project pins VitePress `2.0.0-alpha.21` because the stable 1.x line brings an older Vite/esbuild dependency chain. This is a prerelease documentation tool: keep its exact version and validate both build and search before upgrades.

## Release checklist

Verify first-run behavior with a new database, supported interface languages, build/tests, docs links/search, and native compilation. Confirm license and absence of private machine data. Preparing local sources does not publish a GitHub release.
