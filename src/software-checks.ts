import { githubCvss, highestCvss, nodeCvss, nvdCvss, osvCvss } from './cvss.ts'
import type { Advisory, SoftwareCheck, SoftwareItem } from './software-types.ts'
import {
  compareSoftwareVersions,
  hasPackageBranchSource,
  hasUpdateSource,
  PACKAGE_BRANCH_REVISION,
  versionBranch,
} from './software-versions.ts'

const HOSTS = new Set([
  'registry.npmjs.org',
  'pypi.org',
  'formulae.brew.sh',
  'nodejs.org',
  'go.dev',
  'api.github.com',
  'raw.githubusercontent.com',
  'api.osv.dev',
  'services.nvd.nist.gov',
])
const cache = new Map<string, Promise<any>>()
const DAY = 86_400_000
let cacheAt = 0
let nextNvd = 0
let nvdQueue = Promise.resolve()

export async function publicJson(url: string, signal: AbortSignal, body?: unknown): Promise<any> {
  const target = new URL(url)
  if (
    target.protocol !== 'https:' ||
    !HOSTS.has(target.hostname) ||
    target.username ||
    target.password ||
    target.port
  )
    throw new Error('Недопустимый источник')
  const response = await fetch(target, {
    method: body ? 'POST' : 'GET',
    headers: body
      ? { 'Content-Type': 'application/json', Accept: 'application/json' }
      : {
          Accept:
            target.hostname === 'registry.npmjs.org'
              ? 'application/vnd.npm.install-v1+json'
              : 'application/json',
        },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(target.hostname === 'services.nvd.nist.gov' ? 30_000 : 12_000),
    ]),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`${target.hostname}: HTTP ${response.status}`)
  }
  const reader = response.body!.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  const limit = ['pypi.org', 'registry.npmjs.org'].includes(target.hostname) ? 32 : 8
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit * 1024 * 1024) throw new Error(`Ответ источника превышает ${limit} МиБ`)
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function cached(url: string, signal: AbortSignal, read = () => publicJson(url, signal)) {
  if (Date.now() - cacheAt > DAY) {
    cache.clear()
    cacheAt = Date.now()
  }
  if (!cache.has(url))
    cache.set(
      url,
      read().catch((error) => {
        cache.delete(url)
        throw error
      }),
    )
  return cache.get(url)!
}
export function newer(latest: string, installed: string): boolean | null {
  const compared = compareSoftwareVersions(latest, installed)
  return compared === null ? null : compared > 0
}
export function normalizeAdvisory(v: any, packageName?: string): Advisory {
  const fixed = (v.affected ?? [])
    .filter((a: any) => !packageName || a.package?.name === packageName)
    .flatMap((a: any) =>
      (a.ranges ?? [])
        .filter((r: any) => r.type !== 'GIT')
        .flatMap((r: any) => (r.events ?? []).map((e: any) => e.fixed).filter(Boolean)),
    )
  return {
    id: String(v.id),
    aliases: (v.aliases ?? []).filter((a: any) => typeof a === 'string'),
    summary: String(v.summary ?? 'Известная уязвимость'),
    severity: String(
      v.database_specific?.severity ?? v.ecosystem_specific?.severity ?? 'unknown',
    ).toLowerCase(),
    fixed: [...new Set(fixed)] as string[],
    url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
    cvss: osvCvss(v, packageName),
  }
}
async function latestVersions(
  p: SoftwareItem,
  signal: AbortSignal,
): Promise<{ latest: string; compatible: string | null }> {
  let latest: string | undefined,
    compatible: string | null = null
  if (p.ecosystem === 'npm' || p.ecosystem === 'PyPI') {
    const url =
      p.ecosystem === 'npm'
        ? `https://registry.npmjs.org/${encodeURIComponent(p.name)}`
        : `https://pypi.org/pypi/${encodeURIComponent(p.name)}/json`
    const metadata = await cached(url, signal, async () => {
      const data = await publicJson(url, signal),
        releases = p.ecosystem === 'npm' ? data.versions : data.releases
      if (!releases || typeof releases !== 'object' || Array.isArray(releases))
        throw new Error('Источник не вернул список выпусков пакета')
      return {
        latest: p.ecosystem === 'npm' ? data['dist-tags']?.latest : data.info?.version,
        versions: Object.keys(releases).filter(
          (v) =>
            p.ecosystem === 'npm' ||
            (Array.isArray(releases[v]) && releases[v].some((file: any) => !file.yanked)),
        ),
      }
    })
    latest = metadata.latest
    compatible =
      metadata.versions
        .filter(
          (v: string) =>
            versionBranch(p) !== null &&
            versionBranch(p, v) === versionBranch(p) &&
            (p.version.includes('-') || !v.includes('-')),
        )
        .sort((a: string, b: string) => compareSoftwareVersions(b, a) ?? 0)[0] ?? null
  } else if (p.name.startsWith('mongodb-community')) {
    const tags = await cached(
      'https://api.github.com/repos/mongodb/mongo/tags?per_page=100',
      signal,
    )
    const versions = tags
      .map((t: any) => t.name?.replace(/^r/, ''))
      .filter((v: any) => /^\d+\.\d+\.\d+$/.test(v))
    versions.sort((a: string, b: string) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))
    latest = versions[0]
    compatible =
      versions.find(
        (v: string) =>
          v.split('.').slice(0, 2).join('.') === p.version.split('.').slice(0, 2).join('.'),
      ) ?? null
  } else if (p.ecosystem === 'Homebrew' && p.name === 'mongodb-database-tools') {
    const formula = await cached(
      'https://api.github.com/repos/mongodb/homebrew-brew/contents/Formula/mongodb-database-tools.rb',
      signal,
    )
    if (formula.encoding !== 'base64' || typeof formula.content !== 'string')
      throw new Error('Не удалось прочитать официальный tap MongoDB')
    latest = Buffer.from(formula.content, 'base64')
      .toString('utf8')
      .match(/mongodb-database-tools-macos-(?:arm64|x86_64)-(\d+\.\d+\.\d+)\.zip/)?.[1]
  } else if (p.ecosystem === 'Homebrew') {
    const formula = await cached(
      `https://formulae.brew.sh/api/formula/${encodeURIComponent(p.name)}.json`,
      signal,
    )
    latest = formula.versions?.stable
    if (latest && formula.revision > 0) latest += `_${formula.revision}`
    const versions = latest ? [latest] : []
    if (latest && versionBranch(p, latest) !== versionBranch(p)) {
      if (!Array.isArray(formula.versioned_formulae))
        throw new Error('Источник не вернул список версионных формул')
      for (const name of formula.versioned_formulae.filter(
        (name: string) =>
          typeof name === 'string' &&
          versionBranch(p, name.split('@')[1] ?? '') === versionBranch(p),
      )) {
        const branch = await cached(
          `https://formulae.brew.sh/api/formula/${encodeURIComponent(name)}.json`,
          signal,
        )
        if (!branch.versions?.stable)
          throw new Error('Не удалось прочитать версию формулы текущей ветки')
        versions.push(branch.versions.stable + (branch.revision > 0 ? `_${branch.revision}` : ''))
      }
    }
    compatible =
      versions
        .filter((v) => versionBranch(p) !== null && versionBranch(p, v) === versionBranch(p))
        .sort((a, b) => compareSoftwareVersions(b, a) ?? 0)[0] ?? null
  } else if (p.runtime === 'node') {
    const releases = (await cached('https://nodejs.org/dist/index.json', signal)).filter((r: any) =>
      /^v\d+\.\d+\.\d+$/.test(r.version),
    )
    latest = releases[0]?.version.slice(1)
    compatible =
      releases
        .find((r: any) => r.version.split('.')[0] === `v${p.version.split('.')[0]}`)
        ?.version.slice(1) ?? null
  } else if (p.runtime === 'python') {
    const versions = (
      await cached('https://api.github.com/repos/python/cpython/tags?per_page=100', signal)
    )
      .map((t: any) => t.name?.replace(/^v/, ''))
      .filter((v: any) => /^\d+\.\d+\.\d+$/.test(v))
    versions.sort((a: string, b: string) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))
    latest = versions[0]
    const branch = p.version.split('.').slice(0, 2).join('.')
    compatible =
      versions.find((v: string) => v.startsWith(branch + '.')) ??
      (await cached(`https://formulae.brew.sh/api/formula/python@${branch}.json`, signal)).versions
        ?.stable ??
      null
  } else if (p.runtime === 'bun')
    latest = (
      await cached('https://api.github.com/repos/oven-sh/bun/releases/latest', signal)
    ).tag_name?.replace(/^bun-v/, '')
  else if (p.runtime === 'go')
    latest = (await cached('https://go.dev/dl/?mode=json', signal))
      .find((r: any) => r.stable)
      ?.version.replace(/^go/, '')
  if (!latest || typeof latest !== 'string')
    throw new Error('Источник обновлений не поддержан или не вернул версию')
  return { latest, compatible }
}

export function nodeAdvisories(version: string, records: any): Advisory[] {
  return Object.values(records)
    .filter(
      (v: any) =>
        typeof v.vulnerable === 'string' &&
        typeof v.patched === 'string' &&
        Bun.semver.satisfies(version, v.vulnerable) &&
        !Bun.semver.satisfies(version, v.patched),
    )
    .map((v: any) => ({
      id: v.cve?.[0] ?? 'Node.js advisory',
      aliases: v.cve ?? [],
      summary: v.description ?? 'Уязвимость Node.js',
      severity: v.severity ?? 'unknown',
      fixed: [v.patched],
      url: /^https:\/\/(?:nodejs\.org|github\.com)\//.test(v.ref ?? '')
        ? v.ref
        : 'https://nodejs.org/en/blog/vulnerability',
      cvss: nodeCvss(v),
    }))
}
const GITHUB_VERSION =
  '(?:v?\\d+(?:\\.(?:\\d+|[xX*])){0,2}(?:-[a-zA-Z0-9.-]+)?(?:\\+[a-zA-Z0-9.-]+)?|\\*)'
const GITHUB_RANGE = new RegExp(
  `^\\s*(?:[<>]=?|[=~^])?\\s*${GITHUB_VERSION}(?:\\s+(?:[<>]=?|[=~^])?\\s*${GITHUB_VERSION})*\\s*$`,
)
const GITHUB_HYPHEN = new RegExp(`^\\s*${GITHUB_VERSION}\\s+-\\s+${GITHUB_VERSION}\\s*$`)
export function githubAdvisories(
  version: string,
  records: any,
  repository: string,
  packageNames: string[],
): Advisory[] {
  if (!Array.isArray(records)) throw new Error('Неполный ответ бюллетеней GitHub')
  const advisories: Advisory[] = []
  for (const v of records) {
    if (v.withdrawn_at) continue
    if (!Array.isArray(v.vulnerabilities))
      throw new Error('В бюллетене GitHub отсутствуют диапазоны версий')
    for (const a of v.vulnerabilities.filter((a: any) =>
      packageNames.includes(String(a.package?.name).toLowerCase()),
    )) {
      const range = a.vulnerable_version_range?.replace(/,/g, ' ')
      if (
        !range ||
        range.length > 500 ||
        !range.split('||').every((r: string) => GITHUB_RANGE.test(r) || GITHUB_HYPHEN.test(r))
      )
        throw new Error('Не удалось распознать диапазон версий GitHub')
      if (!Bun.semver.satisfies(version, range)) continue
      if (!/^GHSA-[a-z0-9-]+$/.test(v.ghsa_id)) throw new Error('Некорректный ID бюллетеня GitHub')
      advisories.push({
        id: v.ghsa_id,
        aliases: v.cve_id ? [v.cve_id] : [],
        summary: v.summary ?? 'Уязвимость пакета',
        severity: String(v.severity ?? 'unknown').toLowerCase(),
        fixed: a.patched_versions ? [a.patched_versions] : [],
        url: `https://github.com/${repository}/security/advisories/${v.ghsa_id}`,
        cvss: githubCvss(v),
      })
      break
    }
  }
  return advisories
}
const CPE: Record<string, [string, string][]> = {
  z3: [['microsoft', 'z3']],
  nspr: [['mozilla', 'netscape_portable_runtime']],
  capstone: [['capstone-engine', 'capstone']],
  'mongodb-database-tools': [['mongodb', 'database_tools']],
  pandoc: [['pandoc', 'pandoc']],
  aom: [['aomedia', 'aomedia']],
  brotli: [['google', 'brotli']],
  'c-ares': [
    ['c-ares', 'c-ares'],
    ['c-ares_project', 'c-ares'],
    ['daniel_stenberg', 'c-ares'],
  ],
  cairo: [['cairographics', 'cairo']],
  cjson: [['davegamble', 'cjson']],
  dav1d: [['videolan', 'dav1d']],
  dtc: [['dtc', 'dtc']],
  ffmpeg: [['ffmpeg', 'ffmpeg']],
  flac: [
    ['flac', 'libflac'],
    ['flac_project', 'flac'],
    ['flac', 'flac'],
  ],
  fmt: [['fmt', 'fmt']],
  fontconfig: [
    ['fontconfig', 'fontconfig'],
    ['fontconfig_project', 'fontconfig'],
  ],
  freetype: [['freetype', 'freetype']],
  fribidi: [['gnu', 'fribidi']],
  gettext: [['gnu', 'gettext']],
  giflib: [
    ['giflib', 'giflib'],
    ['giflib_project', 'giflib'],
  ],
  glib: [['gnome', 'glib']],
  gmp: [['gmplib', 'gmp']],
  gnupg: [['gnupg', 'gnupg']],
  gnutls: [['gnu', 'gnutls']],
  gpgme: [['gnu', 'gpgme']],
  graphite2: [['sil', 'graphite2']],
  harfbuzz: [
    ['harfbuzz_project', 'harfbuzz'],
    ['harfbuzz', 'harfbuzz'],
  ],
  icu4c: [
    ['icu-project', 'international_components_for_unicode'],
    ['unicode', 'international_components_for_unicode'],
  ],
  'jpeg-turbo': [
    ['d.r.commander', 'libjpeg-turbo'],
    ['libjpeg-turbo', 'libjpeg-turbo'],
  ],
  'json-c': [
    ['json-c', 'json-c'],
    ['json-c_project', 'json-c'],
  ],
  krb5: [['mit', 'kerberos_5']],
  lame: [['lame', 'lame']],
  leptonica: [['leptonica', 'leptonica']],
  libarchive: [['libarchive', 'libarchive']],
  libass: [
    ['libass_project', 'libass'],
    ['libass', 'libass'],
  ],
  libbluray: [['videolan', 'libbluray']],
  libevent: [
    ['libevent_project', 'libevent'],
    ['niels_provos', 'libevent'],
    ['libevent', 'libevent'],
  ],
  libffi: [
    ['libffi', 'libffi'],
    ['libffi_project', 'libffi'],
  ],
  libgcrypt: [['gnupg', 'libgcrypt']],
  libgit2: [
    ['libgit2', 'libgit2'],
    ['libgit2_project', 'libgit2'],
  ],
  'libgpg-error': [['gnupg', 'libgpg-error']],
  libidn2: [['gnu', 'libidn2']],
  libksba: [['gnupg', 'libksba']],
  libmicrohttpd: [['gnu', 'libmicrohttpd']],
  libnghttp2: [['nghttp2', 'nghttp2']],
  libpng: [
    ['greg_roelofs', 'libpng'],
    ['libpng', 'libpng'],
  ],
  libsamplerate: [
    ['libsamplerate_project', 'libsamplerate'],
    ['libsamplerate', 'libsamplerate'],
  ],
  libslirp: [['libslirp_project', 'libslirp']],
  libsndfile: [
    ['libsndfile_project', 'libsndfile'],
    ['mega-nerd', 'libsndfile'],
    ['libsndfile', 'libsndfile'],
  ],
  libssh: [['libssh', 'libssh']],
  libssh2: [['libssh2', 'libssh2']],
  libtasn1: [
    ['free_software_foundation_inc.', 'libtasn1'],
    ['gnu', 'libtasn1'],
  ],
  libtiff: [['libtiff', 'libtiff']],
  libunistring: [['gnu', 'libunistring']],
  libusb: [['libusb', 'libusb']],
  libuv: [
    ['libuv_project', 'libuv'],
    ['libuv', 'libuv'],
  ],
  libvorbis: [['xiph.org', 'libvorbis']],
  libvpx: [['webmproject', 'libvpx']],
  libx11: [['x.org', 'libx11']],
  libxcb: [['x', 'libxcb']],
  libxdmcp: [['x.org', 'libxdmcp']],
  libxext: [['x', 'libxext']],
  libxrender: [['x.org', 'libxrender']],
  libyaml: [['pyyaml', 'libyaml']],
  'little-cms2': [['littlecms', 'little_cms']],
  llhttp: [['llhttp', 'llhttp']],
  llvm: [['llvm', 'llvm']],
  lz4: [
    ['lz4_project', 'lz4'],
    ['yann_collet', 'lz4'],
    ['lz4', 'lz4'],
  ],
  lzo: [
    ['oberhumer', 'lzo2'],
    ['lzo', 'lzo'],
  ],
  m4: [['gnu', 'm4']],
  mbedtls: [
    ['arm', 'mbed_tls'],
    ['trustedfirmware', 'mbed_tls'],
  ],
  'mongodb-community': [['mongodb', 'mongodb']],
  mpg123: [['mpg123', 'mpg123']],
  ncurses: [['gnu', 'ncurses']],
  nettle: [
    ['nettle_project', 'nettle'],
    ['nettle', 'nettle'],
  ],
  nginx: [['nginx', 'nginx']],
  nss: [
    ['mozilla', 'nss'],
    ['mozilla', 'network_security_services'],
  ],
  openexr: [['openexr', 'openexr']],
  openjdk: [['oracle', 'openjdk']],
  openjpeg: [['uclouvain', 'openjpeg']],
  openssl: [['openssl', 'openssl']],
  opus: [['opus-codec', 'opus']],
  'p11-kit': [
    ['p11-kit', 'p11-kit'],
    ['p11-kit_project', 'p11-kit'],
  ],
  pango: [
    ['gnome', 'pango'],
    ['pango', 'pango'],
  ],
  pcre2: [['pcre', 'pcre2']],
  php: [['php', 'php']],
  pixman: [['pixman', 'pixman']],
  pkgconf: [['pkgconf', 'pkgconf']],
  poppler: [
    ['poppler', 'poppler'],
    ['freedesktop', 'poppler'],
  ],
  postgresql: [['postgresql', 'postgresql']],
  python: [['python', 'python']],
  qemu: [['qemu', 'qemu']],
  readline: [['gnu', 'readline']],
  redis: [['redis', 'redis']],
  ruby: [['ruby-lang', 'ruby']],
  rust: [['rust-lang', 'rust']],
  scrcpy: [['genymotion', 'scrcpy']],
  sdl3: [['libsdl', 'simple_directmedia_layer']],
  snappy: [['google', 'snappy']],
  speex: [['xiph', 'speex']],
  sqlite: [['sqlite', 'sqlite']],
  tesseract: [
    ['tesseract_project', 'tesseract'],
    ['tesseract_ocr_project', 'tesseract_ocr'],
  ],
  theora: [['xiph', 'theora']],
  unbound: [
    ['nlnetlabs', 'unbound'],
    ['unbound', 'unbound'],
  ],
  webp: [['webmproject', 'libwebp']],
  x265: [['multicorewareinc', 'x265']],
  xz: [['tukaani', 'xz']],
  zeromq: [['zeromq', 'libzmq']],
  zstd: [['facebook', 'zstandard']],
}
const GITHUB: Record<string, [string, string[]]> = {
  bun: ['oven-sh/bun', ['bun']],
  deno: ['denoland/deno', ['deno', 'denoland/deno']],
  'jpeg-xl': ['libjxl/libjxl', ['libjxl']],
  libnghttp3: ['ngtcp2/nghttp3', ['nghttp3', 'libnghttp3', 'ngtcp2/nghttp3']],
  libngtcp2: ['ngtcp2/ngtcp2', ['ngtcp2']],
  pyenv: ['pyenv/pyenv', ['pyenv']],
  simdutf: ['simdutf/simdutf', ['simdutf']],
  srt: ['Haivision/srt', ['haivision/srt']],
}
const HOMEBREW_OSV: Record<string, [string, string]> = {
  certifi: ['PyPI', 'certifi'],
  locust: ['PyPI', 'locust'],
  'python-packaging': ['PyPI', 'packaging'],
  'yt-dlp': ['PyPI', 'yt-dlp'],
  'gemini-cli': ['npm', '@google/gemini-cli'],
  fastlane: ['RubyGems', 'fastlane'],
  cocoapods: ['RubyGems', 'cocoapods'],
  gh: ['Go', 'github.com/cli/cli/v2'],
  minikube: ['Go', 'k8s.io/minikube'],
  mkcert: ['Go', 'filippo.io/mkcert'],
  'kubernetes-cli': ['Go', 'k8s.io/kubectl'],
  nushell: ['crates.io', 'nu'],
  rav1e: ['crates.io', 'rav1e'],
  simdjson: ['GIT', 'https://github.com/simdjson/simdjson.git'],
  'whisper.cpp': ['GIT', 'https://github.com/ggml-org/whisper.cpp.git'],
}
function githubSource(p: SoftwareItem) {
  return p.runtime === 'bun' ? GITHUB.bun : p.ecosystem === 'Homebrew' ? GITHUB[p.name] : undefined
}
function cpeNames(p: SoftwareItem): string[] {
  if ((p.ecosystem !== 'Homebrew' && p.runtime !== 'python') || githubSource(p)) return []
  const pairs = CPE[p.runtime === 'python' ? 'python' : p.name.replace(/@\d+(?:\.\d+)*$/, '')] ?? []
  return pairs.map(
    ([vendor, product]) =>
      `cpe:2.3:a:${vendor}:${product}:${p.version.split('_')[0]}:*:*:*:*:*:*:*`,
  )
}
export function hasSecuritySource(p: SoftwareItem) {
  return Boolean(
    osvPackage(p) ||
    githubSource(p) ||
    p.runtime === 'node' ||
    p.runtime === 'go' ||
    cpeNames(p).length,
  )
}
export function softwareCheckBudget(items: SoftwareItem[]) {
  return Math.max(
    360_000,
    new Set(items.filter((p) => p.public).flatMap(cpeNames)).size * 10_000 + 120_000,
  )
}
function osvPackage(p: SoftwareItem) {
  if (['npm', 'PyPI', 'Go'].includes(p.ecosystem))
    return {
      package: { name: p.name, ecosystem: p.ecosystem },
      version: p.ecosystem === 'Go' ? `v${p.version}` : p.version,
    }
  const mapped = p.ecosystem === 'Homebrew' ? HOMEBREW_OSV[p.name] : null
  if (!mapped) return null
  let version = p.version.split('_')[0]!
  if (p.name === 'kubernetes-cli') {
    if (!version.startsWith('1.')) return null
    version = version.replace(/^1\./, '0.')
  }
  return {
    package: { ecosystem: mapped[0], name: mapped[1] },
    version: ['Go', 'GIT'].includes(mapped[0]) ? `v${version}` : version,
  }
}
async function nvdJson(url: string, signal: AbortSignal) {
  return cached(url, signal, () => {
    const work = nvdQueue.then(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const delay = Math.max(0, nextNvd - Date.now())
        if (delay)
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(() => {
              signal.removeEventListener('abort', abort)
              resolve()
            }, delay)
            const abort = () => {
              clearTimeout(t)
              reject(new Error('Проверка остановлена'))
            }
            signal.addEventListener('abort', abort, { once: true })
            if (signal.aborted) abort()
          })
        nextNvd = Date.now() + 6500
        try {
          return await publicJson(url, signal)
        } catch (error) {
          const limited =
            error instanceof Error && error.message === 'services.nvd.nist.gov: HTTP 429'
          const transient =
            error instanceof Error &&
            (error.name === 'TimeoutError' ||
              /^services\.nvd\.nist\.gov: HTTP 5\d\d$/.test(error.message))
          if (attempt || signal.aborted || (!limited && !transient)) throw error
          nextNvd = Date.now() + (limited ? 31_000 : 6500)
        }
      }
    })
    nvdQueue = work.then(
      () => {},
      () => {},
    )
    return work
  })
}
export async function enrichCvss(advisories: Advisory[], signal: AbortSignal) {
  const missing = advisories.filter((a) => a.cvss?.score == null),
    idsFor = (a: Advisory) => [
      ...new Set([a.id, ...a.aliases].filter((id) => /^CVE-\d{4}-\d{4,}$/.test(id))),
    ]
  const ids = [...new Set(missing.flatMap(idsFor))].sort()
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100),
      related = missing.filter((a) => idsFor(a).some((id) => batch.includes(id)))
    try {
      const data = await nvdJson(
        `https://services.nvd.nist.gov/rest/json/cves/2.0?cveIds=${encodeURIComponent(batch.join(','))}&resultsPerPage=2000`,
        signal,
      )
      if (!Array.isArray(data.vulnerabilities) || data.totalResults > data.vulnerabilities.length)
        throw new Error('Неполный ответ NVD')
      const scores = new Map(data.vulnerabilities.map(({ cve }: any) => [cve.id, nvdCvss(cve)]))
      for (const a of related) {
        a.cvss = highestCvss([a.cvss, ...idsFor(a).map((id) => scores.get(id) as any)])
        a.cvssError = null
      }
    } catch {
      for (const a of related) a.cvssError = 'Не удалось получить балл CVSS из NVD'
    }
  }
}
async function runtimeSecurity(
  p: SoftwareItem,
  signal: AbortSignal,
  advisories: Advisory[],
): Promise<Advisory[] | null> {
  if (p.runtime === 'node')
    return nodeAdvisories(
      p.version.split('_')[0]!,
      await cached(
        'https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json',
        signal,
      ),
    )
  const github = githubSource(p)
  if (github) {
    for (let page = 1; page <= 10; page++) {
      const records = await cached(
        `https://api.github.com/repos/${github[0]}/security-advisories?per_page=100&page=${page}`,
        signal,
      )
      advisories.push(...githubAdvisories(p.version.split('_')[0]!, records, github[0], github[1]))
      if (records.length < 100) return advisories
    }
    throw new Error('Неполная проверка бюллетеней GitHub')
  }
  if (p.runtime === 'go') {
    let pageToken: string | undefined
    for (let page = 0; page < 10; page++) {
      const data = await publicJson('https://api.osv.dev/v1/query', signal, {
        package: { name: 'stdlib', ecosystem: 'Go' },
        version: p.version,
        ...(pageToken ? { page_token: pageToken } : {}),
      })
      for (const v of data.vulns ?? [])
        if (!v.withdrawn) advisories.push(normalizeAdvisory(v, 'stdlib'))
      pageToken = data.next_page_token
      if (!pageToken) return advisories
    }
    throw new Error('Неполная проверка стандартной библиотеки Go')
  }
  const names = cpeNames(p)
  if (!names.length) return null
  for (const cpeName of names) {
    const data = await nvdJson(
      `https://services.nvd.nist.gov/rest/json/cves/2.0?cpeName=${encodeURIComponent(cpeName)}&isVulnerable&resultsPerPage=2000`,
      signal,
    )
    if (!Array.isArray(data.vulnerabilities) || data.totalResults > data.vulnerabilities.length)
      throw new Error('Неполный ответ NVD')
    for (const { cve } of data.vulnerabilities)
      if (cve?.vulnStatus !== 'Rejected' && !advisories.some((a) => a.id === cve.id))
        advisories.push({
          id: cve.id,
          aliases: [],
          summary: cve.descriptions?.find((d: any) => d.lang === 'en')?.value ?? cve.id,
          severity: (
            cve.metrics?.cvssMetricV31?.[0]?.cvssData?.baseSeverity ??
            cve.metrics?.cvssMetricV40?.[0]?.cvssData?.baseSeverity ??
            'unknown'
          ).toLowerCase(),
          fixed: [],
          url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve.id)}`,
          cvss: nvdCvss(cve),
        })
  }
  return advisories
}
async function pool<T>(values: T[], work: (value: T) => Promise<void>, concurrency = 4) {
  let index = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) await work(values[index++]!)
    }),
  )
}

export async function checkSoftware(
  items: SoftwareItem[],
  signal: AbortSignal,
  onResult?: (ids: string[], check: SoftwareCheck) => void,
  reuseSecurity = false,
): Promise<Map<string, SoftwareCheck>> {
  const byKey = new Map<string, SoftwareItem[]>()
  const key = (p: SoftwareItem) =>
    JSON.stringify([p.ecosystem, p.name, p.version, p.runtime, p.public])
  for (const p of items) {
    const k = key(p)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k)!.push(p)
  }
  const results = new Map<string, SoftwareCheck>()
  const values = [...byKey.values()].map((v) => v[0]!)
  const at = new Date().toISOString()
  for (const p of values)
    results.set(key(p), {
      at,
      updateAt: null,
      securityAt: null,
      latest: null,
      compatible: null,
      update: 'unknown',
      updateError: null,
      security: 'unknown',
      securityError: null,
      advisories: [],
    })
  const securityValues = values.filter((p) => {
    const previous = p.check
    if (
      !reuseSecurity ||
      !p.public ||
      !previous?.securityAt ||
      previous.securityError ||
      previous.advisories.some((a) => a.cvssError)
    )
      return true
    Object.assign(results.get(key(p))!, {
      security: previous.security,
      securityAt: previous.securityAt,
      securityError: previous.securityError,
      securitySource: previous.securitySource,
      advisories: previous.advisories,
    })
    return false
  })
  const publish = (p: SoftwareItem) =>
    onResult?.([...new Set(byKey.get(key(p))!.map((p) => p.id))], results.get(key(p))!)
  const updateChecks = pool(values, async (p) => {
    const result = results.get(key(p))!
    try {
      if (!p.public || !hasUpdateSource(p)) return
      if (signal.aborted) {
        result.updateError = 'Превышено время проверки'
        return
      }
      try {
        Object.assign(result, await latestVersions(p, signal))
        result.updateAt = at
        if (hasPackageBranchSource(p)) {
          result.branchAt = at
          result.branchRevision = PACKAGE_BRANCH_REVISION
        }
        const changed = newer(result.latest!, p.version)
        result.update = changed === null ? 'unknown' : changed ? 'available' : 'current'
      } catch (e) {
        result.updateError = e instanceof Error ? e.message : 'Ошибка источника обновлений'
      }
    } finally {
      publish(p)
    }
  })
  const runtimeChecks = pool(securityValues, async (p) => {
    const result = results.get(key(p))!
    try {
      if (!p.public) {
        result.security = 'skipped'
        return
      }
      if (signal.aborted) {
        result.securityError = 'Превышено время проверки'
        return
      }
      if (osvPackage(p)) return
      result.securitySource =
        p.runtime === 'node'
          ? 'Node Security WG'
          : githubSource(p)
            ? `GitHub · ${githubSource(p)![0]}`
            : p.runtime === 'go'
              ? 'OSV · Go/stdlib'
              : cpeNames(p).length
                ? 'NVD'
                : undefined
      try {
        const advisories = await runtimeSecurity(p, signal, result.advisories)
        result.advisories = advisories ?? []
        result.security = advisories === null ? 'unsupported' : advisories.length ? 'risk' : 'clear'
        if (advisories === null)
          result.securityError =
            'Не подтверждено точное сопоставление пакета и версии с источником CVE'
        else result.securityAt = at
      } catch (e) {
        result.security = result.advisories.length ? 'risk' : 'unknown'
        result.securityError = e instanceof Error ? e.message : 'Источник CVE недоступен'
      }
    } finally {
      publish(p)
    }
  })
  const dependencies = securityValues.filter((p) => p.public && osvPackage(p))
  for (let offset = 0; offset < dependencies.length; offset += 100) {
    const batch = dependencies.slice(offset, offset + 100)
    try {
      for (const p of batch) {
        const source = osvPackage(p)!
        results.get(key(p))!.securitySource =
          `OSV · ${source.package.ecosystem}/${source.package.name}`
      }
      const collected = batch.map(() => new Set<string>())
      let pending = batch.map((p, index) => ({ index, query: osvPackage(p)! as any }))
      for (let page = 0; pending.length; page++) {
        if (page >= 10) throw new Error('Достигнут предел страниц OSV; проверка неполная')
        const data = await publicJson('https://api.osv.dev/v1/querybatch', signal, {
          queries: pending.map((p) => p.query),
        })
        if (!Array.isArray(data.results) || data.results.length !== pending.length)
          throw new Error('Неполный ответ OSV')
        pending = pending.flatMap((entry, index) => {
          const r = data.results[index]
          if (r.error) throw new Error('Ошибка пакета OSV')
          for (const v of r.vulns ?? []) collected[entry.index]!.add(v.id)
          return r.next_page_token
            ? [{ ...entry, query: { ...entry.query, page_token: r.next_page_token } }]
            : []
        })
      }
      await pool(batch, async (p) => {
        const result = results.get(key(p))!,
          ids = collected[batch.indexOf(p)]!
        try {
          for (const id of ids) {
            if (!/^[a-zA-Z0-9._-]+$/.test(id)) throw new Error('Некорректный ID OSV')
            const v = await cached(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, signal)
            if (!v.withdrawn)
              result.advisories.push(normalizeAdvisory(v, osvPackage(p)!.package.name))
          }
          result.security = result.advisories.length ? 'risk' : 'clear'
          result.securityAt = at
        } catch {
          result.security = result.advisories.length ? 'risk' : 'unknown'
          result.securityError = 'Не удалось загрузить полные сведения OSV'
        }
        publish(p)
      })
    } catch (e) {
      for (const p of batch) {
        results.get(key(p))!.securityError = e instanceof Error ? e.message : 'OSV недоступен'
        publish(p)
      }
    }
  }
  await Promise.all([updateChecks, runtimeChecks])
  await enrichCvss(
    [...results.values()].flatMap((r) => r.advisories),
    signal,
  )
  const byId = new Map<string, SoftwareCheck>()
  for (const [k, group] of byKey) for (const p of group) byId.set(p.id, { ...results.get(k)! })
  return byId
}
