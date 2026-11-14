# Versions, updates, and CVE

## Catalog and evidence

The catalog separates **currently used runtimes**, other local installations, and **lockfile versions**. Current use needs a fresh process snapshot. Lockfiles establish dependency resolutions, not installation or code reachability.

Local sources include Homebrew, Node/nvm, Python/pyenv/uv, Go, and the panel's Bun. Metadata scanning does not run project code or install packages.

Project requirements separate the current executable, local config, CI, and Docker/deployment config. Recognized sources include package/runtime-version files, Python metadata, `go.mod`, GitHub Actions, Dockerfiles, and known deployment commands. Variables/matrices are not evaluated; a deployment config does not prove a remote version.

## Read the results

Summary filters select running runtimes with CVEs, lockfile dependencies with CVEs, updates, and incomplete checks. Search names, versions, CVEs, and projects. Counters count versions with matches, not total vulnerabilities; the same version may count in several projects. Incomplete includes unsupported/error results and checks older than 48 hours.

Select a package for paths, sources, timestamps, severity, and reported fixes. `Escape` closes its details and returns focus. Current-branch updates and new branches are separate; unavailable branch data is not proof of being up to date. Releases are not compatibility advice; the panel never updates packages automatically.

## Network and privacy

**Online checks start enabled on a fresh database.** Disable them in Versions & CVE; the setting persists. They send **confirmed public package names and versions** to supported sources, not code, local paths, config, `.env`, credentials, or application data.

Private registries and dependencies without confirmed public identities are skipped. Local editable/directory packages are not public dependencies. Private npm/Bun configuration can suppress affected external lookups.

Sources include npm, PyPI, Homebrew, official runtime releases, OSV, NVD, and supported official advisories. Coverage depends on provider availability and supported mappings. Disabling network interrupts the check queue but retains local inventory and saved results.

## Schedule and coverage

Local inventory refreshes about every five minutes; online checks normally run daily while the server runs, or on explicit refresh. Large catalogs can take many minutes due to provider latency/rate limits. Results save progressively; a failure does not erase earlier CVEs or the last-success timestamp.

Supported dependency sources include `package-lock.json`, text `bun.lock`, `uv.lock`, pinned `requirements*.txt`, and `go.sum`. Yarn/pnpm, binary `bun.lockb`, and arbitrary CI plugins are not silently marked covered. Lockfiles do not audit `node_modules` or virtual-environment contents.

CVE details show source, available CVSS score/version/vector, and known fixes. Numeric zero differs from unknown. A match needs applicability review for macOS, exposed code paths, and distributor backports. No matches only describe the shown source/format/version/date coverage; they do not certify safety.
