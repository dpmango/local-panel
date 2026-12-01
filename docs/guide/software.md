# Versions & CVE

In the [demo workspace](./getting-started.md#try-the-demo), **Running runtimes with CVEs** shows Node.js used by Email Outreach. **Lockfile dependencies with CVEs** shows Next.js and Pillow. Expand **Other installed versions** to inspect PostgreSQL and NGINX as local installations with unconfirmed runtime usage.

![CVE matches for Node.js, Next.js, Pillow, PostgreSQL, and NGINX, grouped by how each version was found](../public/showcase/versions.jpg)

## Catalog and evidence

| Source                       | What it proves                              |
| ---------------------------- | ------------------------------------------- |
| Fresh process and executable | Current runtime use                         |
| Local installation           | A version exists on this Mac                |
| Lockfile                     | Dependency resolution, not installation     |
| CI/deployment file           | Configuration on disk, not a remote runtime |

The panel reads metadata without installing packages or executing project code. Select a package for sources, paths, dates, severity, and fixes. Current-branch updates and new branches are separate.

Open the `postgresql@17` row to see the Homebrew installation path, CVSS score, the conditions under which the vulnerability applies, and the first fix for the 17.x branch. The demo pairs simulated installations and check dates with historical advisories.

Demo updates reflect public releases checked on November 18, 2026. The Update column shows the newest release in the installed branch first, with the registry's latest release underneath if it belongs to another branch. The CVE card keeps the first fix for the affected branch.

![PostgreSQL advisory details showing the installation path, CVE, CVSS score, and a fix version](../public/showcase/advisory.jpg)

## Network and privacy

**Online checks start enabled on a fresh database.** Disable them in Versions & CVE; the setting persists. Only confirmed public package names and versions are sent to supported registries and vulnerability sources.

Private/unconfirmed dependencies are skipped. Code, paths, config, secrets, and application data are not sent. Disabling network interrupts the queue but retains saved results.

## Schedule and coverage

| Check                       | Schedule                                                    |
| --------------------------- | ----------------------------------------------------------- |
| Local inventory             | About every 5 minutes                                       |
| Online updates/CVE          | Daily, or explicit refresh                                  |
| Incomplete/stale indication | Errors, unsupported sources, or results older than 48 hours |

Incomplete package checks retry during local inventory runs without postponing the next full daily check. The full-check timestamp survives panel restarts; individual packages keep their own result timestamps.

Large checks may take minutes. Results save progressively; errors do not erase previous matches. Lockfiles supported: `package-lock.json`, text `bun.lock`, `uv.lock`, pinned `requirements*.txt`, and `go.sum`.

A CVE match needs applicability review. No matches describe only the displayed coverage; they do not certify safety. Unknown scores remain unknown; zero is a valid score. The panel never updates packages automatically.
