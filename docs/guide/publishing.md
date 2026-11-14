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
```

Replace the name with the actual repository; an account site uses `/`. No repository owner, active hosted release, or public URL is assumed.

## GitHub Pages

After publishing the repository, select **GitHub Actions** as the Pages source. A docs deployment builds with the correct base and uploads only `docs/.vitepress/dist` through GitHub Pages actions. Limit deployment permissions to the job and use the `github-pages` environment.

Do not publish `data/`, SQLite, project config, logs, helper apps, or process snapshots. Hosting documentation is separate from running Local Panel.

The official [VitePress deployment guide](https://vitepress.dev/guide/deploy) covers supported hosts. Use features compatible with the installed version; upstream default docs may describe a prerelease.

## Release checklist

Verify first-run behavior with a new database, supported interface languages, build/tests, docs links/search, and native compilation. Confirm license and absence of private machine data. Preparing local sources does not publish a GitHub release.
