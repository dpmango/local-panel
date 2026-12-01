# Publishing

## Build and preview

```sh
bun run docs:build
bun run docs:preview
```

Publish only `docs-site/out/`. It contains HTML/CSS/JS and `search.json`; Bun preview serves files on `127.0.0.1:4173`. No Next.js or search server is needed. `--port 4178` selects another preview port.

## Public base path

For a project site under `/REPOSITORY/`, use the same base for build and preview:

```sh
DOCS_BASE=/REPOSITORY/ bun run docs:build
DOCS_BASE=/REPOSITORY/ bun run docs:preview
```

Open `http://127.0.0.1:4173/REPOSITORY/`. The default `/` is for a custom domain or root site.

## GitHub Pages

In **Settings → Pages**, set the source to **GitHub Actions**. The **Documentation Pages** workflow builds the site with the base path from Pages and publishes `docs-site/out/` on pushes to `main`. You can also run it from the **Actions** tab on `main`.

Never upload `data/`, SQLite, personal config, logs, apps, or process snapshots. Server-only features such as runtime authentication, middleware, and AI chat are not part of the static export.

## Continuous integration

GitHub Actions runs the application build, tests, and documentation export on macOS for pull requests and pushes to `main`. Publishing the release and deploying the site are separate steps.

## Release checklist

Check both language menus, page switching, search, links, and the chosen base. For an application release, also check first-run behavior, tests, and native builds. Preparing files does not publish a release.
