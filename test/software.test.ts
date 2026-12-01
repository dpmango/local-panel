import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'

import {
  checkSoftware,
  githubAdvisories,
  hasSecuritySource,
  nodeAdvisories,
  publicJson,
  softwareCheckBudget,
} from '../src/software-checks.ts'
import {
  item,
  parseFacts,
  parseGoPackages,
  parsePackages,
  readProjectFile,
} from '../src/software-inventory.ts'

test('public and private copies at the same lock path retain independent check results', async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, options: any) =>
    Response.json(
      String(input).endsWith('/querybatch')
        ? { results: JSON.parse(options.body).queries.map(() => ({})) }
        : { 'dist-tags': { latest: '1.2.3' }, versions: { '1.2.3': {} } },
    )) as typeof fetch
  try {
    const publicPackage = item({
      name: 'public-private-fixture',
      version: '1.2.3',
      ecosystem: 'npm',
      runtime: null,
      location: 'bun.lock',
      source: 'lock',
      public: true,
    })
    const privatePackage = item({ ...publicPackage, public: false })
    for (const packages of [
      [publicPackage, privatePackage],
      [privatePackage, publicPackage],
    ]) {
      const results = await checkSoftware(packages, new AbortController().signal)
      expect(results.size).toBe(2)
      expect(results.get(publicPackage.id)).toMatchObject({ security: 'clear', update: 'current' })
      expect(results.get(privatePackage.id)).toMatchObject({
        security: 'skipped',
        update: 'unknown',
        updateAt: null,
      })
    }
  } finally {
    globalThis.fetch = original
  }
})

test('package registries resolve current branches independently of latest tags and dependency ranges', async () => {
  const original = globalThis.fetch
  const requests: { url: string; accept: string }[] = []
  globalThis.fetch = (async (input: any, options: any) => {
    const url = String(input)
    requests.push({ url, accept: options.headers.Accept })
    if (url.endsWith('/querybatch'))
      return Response.json({ results: JSON.parse(options.body).queries.map(() => ({})) })
    if (url.includes('registry.npmjs.org'))
      return Response.json({
        'dist-tags': { latest: '4.6.7' },
        versions: { '4.6.7': {}, '3.9.9': {}, '3.25.80': {}, '3.26.0-beta.1': {}, '2.0.0': {} },
      })
    if (url.includes('pypi.org'))
      return Response.json({
        info: { version: '2.0.0' },
        releases: {
          '1.9.9': [{ yanked: true }],
          '1.8.5.post2': [{ yanked: false }],
          '1.8.5': [{ yanked: false }],
          '1.9.8': [],
          '1.10.0rc1': [{ yanked: false }],
          '2.0.0': [{ yanked: false }],
        },
      })
    return Response.json(
      url.includes('%401')
        ? { versions: { stable: '1.8.0' }, revision: 2 }
        : { versions: { stable: '2.0.0' }, versioned_formulae: ['branch-fixture@1.8'] },
    )
  }) as typeof fetch
  try {
    const npm = item({
      name: '@fixture/current-branch',
      version: '3.25.76',
      ecosystem: 'npm',
      runtime: null,
      location: 'one',
      source: 'lock',
      public: true,
      requirement: '^3 || ^4',
    })
    const other = item({ ...npm, location: 'two', requirement: '^3.0.0' })
    const preview = item({ ...npm, version: '2.0.0-beta.2', location: 'preview' })
    const python = item({
      ...npm,
      name: 'current-branch-fixture',
      version: '1.2.0',
      ecosystem: 'PyPI',
    })
    const brew = item({ ...npm, name: 'branch-fixture', version: '1.0.0', ecosystem: 'Homebrew' })
    const results = await checkSoftware(
      [npm, other, preview, python, brew],
      new AbortController().signal,
    )
    for (const p of [npm, other])
      expect(results.get(p.id)).toMatchObject({
        latest: '4.6.7',
        compatible: '3.25.80',
        updateError: null,
      })
    expect(results.get(preview.id)).toMatchObject({ compatible: '2.0.0', update: 'available' })
    expect(results.get(python.id)).toMatchObject({
      latest: '2.0.0',
      compatible: '1.8.5.post2',
      updateError: null,
    })
    expect(results.get(brew.id)).toMatchObject({
      latest: '2.0.0',
      compatible: '1.8.0_2',
      updateError: null,
    })
    for (const p of [npm, other, preview, python, brew])
      expect(results.get(p.id)?.branchAt).toBeTruthy()
    const npmRequests = requests.filter((r) => r.url.includes('registry.npmjs.org'))
    expect(npmRequests).toHaveLength(1)
    expect(npmRequests[0]).toEqual({
      url: 'https://registry.npmjs.org/%40fixture%2Fcurrent-branch',
      accept: 'application/vnd.npm.install-v1+json',
    })
  } finally {
    globalThis.fetch = original
  }
})

test('branch absence and incomplete metadata stay distinct while incremental updates retain successful CVEs', async () => {
  const original = globalThis.fetch,
    urls: string[] = [],
    at = new Date().toISOString()
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    urls.push(url)
    return Response.json(
      url.includes('formulae.brew.sh')
        ? { versions: { stable: '4.0.0' }, versioned_formulae: [] }
        : { 'dist-tags': { latest: '2.0.0' } },
    )
  }) as typeof fetch
  try {
    const check = {
      at,
      updateAt: at,
      securityAt: at,
      latest: '3.0.0',
      compatible: null,
      update: 'current' as const,
      updateError: null,
      security: 'risk' as const,
      securityError: null,
      securitySource: 'NVD',
      advisories: [
        {
          id: 'CVE-fixture',
          aliases: [],
          summary: '',
          severity: 'high',
          fixed: [],
          url: '',
          cvss: { score: 7.5, version: '3.1', vector: null, source: 'NVD' },
        },
      ],
    }
    const brew = item({
      name: 'openssl',
      version: '3.0.0',
      ecosystem: 'Homebrew',
      runtime: null,
      location: 'fixture',
      source: 'fixture',
      public: true,
      check,
    })
    const broken = item({ ...brew, name: 'incomplete-branch-fixture', ecosystem: 'npm' })
    const results = await checkSoftware(
      [brew, broken],
      new AbortController().signal,
      undefined,
      true,
    )
    expect(results.get(brew.id)).toMatchObject({
      latest: '4.0.0',
      compatible: null,
      updateError: null,
      branchAt: at,
      security: 'risk',
      securityAt: at,
      advisories: check.advisories,
    })
    expect(results.get(broken.id)).toMatchObject({
      updateAt: null,
      updateError: 'Источник не вернул список выпусков пакета',
      security: 'risk',
      securityAt: at,
    })
    expect(results.get(broken.id)?.branchAt).toBeUndefined()
    expect(urls).toHaveLength(2)
    expect(
      urls.every((url) => url.includes('formulae.brew.sh') || url.includes('registry.npmjs.org')),
    ).toBe(true)
  } finally {
    globalThis.fetch = original
  }
})

test('package versions complete while all runtime security workers wait for their source', async () => {
  const source = new URL('../src/software-checks.ts', import.meta.url).pathname
  const script = `
    import assert from 'node:assert/strict';
    import { checkSoftware } from ${JSON.stringify(source)};
    let release, started;
    const gate = new Promise(r => release = r), waiting = new Promise(r => started = r);
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url.includes('security-wg')) { started(); await gate; return Response.json({}); }
      if (url.includes('nodejs.org')) return Response.json([{ version: 'v24.22.3' }]);
      if (url.endsWith('/querybatch')) return Response.json({ results: JSON.parse(options.body).queries.map(() => ({})) });
      return Response.json({ 'dist-tags': { latest: '2.0.0' }, versions: { '2.0.0': {} } });
    };
    const base = { name: 'Node.js', version: '24.22.2', ecosystem: 'runtime', runtime: 'node', public: true };
    const items = Array.from({ length: 4 }, (_, i) => ({ ...base, id: 'runtime-' + i, version: '24.22.' + i }));
    items.push({ ...base, id: 'dependency', name: 'version-progress-fixture', ecosystem: 'npm', runtime: null });
    let dependency;
    const work = checkSoftware(items, new AbortController().signal, (ids, check) => { if (ids.includes('dependency')) dependency = { ...check }; });
    try {
      await waiting;
      for (let i = 0; i < 30 && !dependency?.updateAt; i++) await new Promise(r => setImmediate(r));
      assert.equal(dependency?.latest, '2.0.0');
      assert.ok(dependency?.updateAt);
    } finally { release(); await work; }
    console.log('ok');
  `
  const child = Bun.spawn([process.execPath, '--eval', script], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ stdout: stdout.trim(), stderr, code }).toEqual({ stdout: 'ok', stderr: '', code: 0 })
})

test('inventory reads pinned transitive versions and excludes private, local and git sources from network queries', () => {
  const packages = parsePackages(
    'bun.lock',
    '{"packages":{"first":["first@1.2.3","",{}],"scope":["@types/test@2.0.0","",{}],"private":["private@1.0.0","https://private.example/",{}],"workspace":["workspace:*"],},}',
    'frontend/bun.lock',
  )
  expect(packages.map((p) => [p.name, p.version, p.public])).toEqual([
    ['first', '1.2.3', true],
    ['@types/test', '2.0.0', true],
    ['private', '1.0.0', false],
  ])
  expect(
    parsePackages('bun.lock', '{"packages":{"first":["first@1.2.3","",{}]}}', 'bun.lock', false)[0]!
      .public,
  ).toBe(false)
  const uv = parsePackages(
    'uv.lock',
    '[[package]]\nname="public"\nversion="1.2.0"\nsource={registry="https://pypi.org/simple"}\n[[package]]\nname="internal"\nversion="2.0.0"\nsource={editable="."}',
    'uv.lock',
  )
  expect(uv.map((p) => p.public)).toEqual([true])
  expect(
    parsePackages(
      'uv.lock',
      ['virtual', 'editable', 'directory']
        .map((source) => `[[package]]\nname="project"\nversion="1.0.0"\nsource={${source}="."}`)
        .join('\n'),
      'uv.lock',
    ),
  ).toEqual([])
  expect(
    parsePackages(
      'uv.lock',
      '[[package]]\nname="public"\nversion="1.2.0"\nsource={registry="https://pypi.org/simple"}',
      'uv.lock',
      false,
    )[0]!.public,
  ).toBe(true)
  const npm = parsePackages(
    'package-lock.json',
    JSON.stringify({
      packages: {
        '': { version: '1.0.0' },
        'node_modules/foo': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/foo/-/foo-1.0.0.tgz',
        },
        'node_modules/bar': { version: '2.0.0', resolved: 'file:../bar' },
      },
    }),
    'package-lock.json',
  )
  expect(npm.map((p) => p.public)).toEqual([true, false])
})

test('Go modules require matching public archive checksums and stay inside the supported set', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'panel-go-sumdb-'))
  const name = 'github.com/jackc/pgservicefile',
    version = '0.0.0-20240606120523-5a60cdf6a761'
  const prefix = `${name} v${version}`,
    checksum = `${prefix} h1:archive`
  const outsideScope = 'github.com/outside-scope/module v1.0.0 h1:outside'
  try {
    await mkdir(join(cache, 'github.com/jackc'), { recursive: true })
    await mkdir(join(cache, 'github.com/outside-scope'), { recursive: true })
    await writeFile(
      join(cache, `${name}@v${version}`),
      `123\n${checksum}\n${prefix}/go.mod h1:manifest\n\n`,
    )
    await writeFile(join(cache, 'github.com/outside-scope/module@v1.0.0'), outsideScope)
    const packages = await parseGoPackages(
      [checksum, outsideScope, `${name} v1.0.0 h1:missing`].join('\n'),
      'go.sum',
      cache,
    )
    expect(packages.map((p) => [p.version, p.public])).toEqual([
      [version, true],
      ['1.0.0', false],
      ['1.0.0', false],
    ])
    expect(
      (
        await parseGoPackages(`${prefix} h1:foreign\n${prefix}/go.mod h1:manifest`, 'go.sum', cache)
      )[0]!.public,
    ).toBe(false)
  } finally {
    await rm(cache, { recursive: true, force: true })
  }
})

test('version evidence distinguishes configured local, CI and deployment values without executing project code', () => {
  expect(
    parseFacts(
      '.github/workflows/test.yml',
      'node-version: "24"\npython-version: "3.13"\nrun: curl SECRET=value',
    ).map((f) => [f.context, f.runtime, f.version]),
  ).toEqual([
    ['ci', 'node', '24'],
    ['ci', 'python', '3.13'],
  ])
  expect(
    parseFacts('Dockerfile', 'FROM node:24.22.2-alpine AS build\nFROM python:3.13.18-slim').map(
      (f) => [f.context, f.runtime, f.version],
    ),
  ).toEqual([
    ['deploy', 'node', '24.22.2-alpine'],
    ['deploy', 'python', '3.13.18-slim'],
  ])
  expect(parseFacts('compose.yml', '  image: "python:3.13.18-slim"')[0]).toEqual({
    context: 'deploy',
    runtime: 'python',
    version: '3.13.18-slim',
    source: 'compose.yml',
  })
  expect(
    parseFacts('backend/pyproject.toml', '[project]\nrequires-python=">=3.13.18,<3.14"')[0]!
      .context,
  ).toBe('local')
  expect(parseFacts('.nvmrc', '24.22.2\n')[0]!.version).toBe('24.22.2')
})

test('Go module evidence separates the minimum Go version from the suggested toolchain', () => {
  const facts = parseFacts(
    'backend/go.mod',
    'module example.test/app\n\n  go 1.26.11 // minimum\n\ntoolchain go1.27.4\n',
  )
  expect(facts).toEqual([
    {
      runtime: 'go',
      version: '1.26.11',
      source: 'backend/go.mod',
      context: 'local',
      kind: 'minimum',
    },
    {
      runtime: 'go',
      version: '1.27.4',
      source: 'backend/go.mod',
      context: 'local',
      kind: 'toolchain',
    },
  ])
  expect(parseFacts('go.mod', 'go 1.26.11\ntoolchain default\n')).toHaveLength(1)
})

test('project file reads reject environment files and escaping symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'panel-software-'))
  try {
    await mkdir(join(root, 'project'))
    await writeFile(join(root, 'secret'), 'private')
    await writeFile(join(root, 'project', '.env'), 'private')
    await symlink(join(root, 'secret'), join(root, 'project', 'package.json'))
    await symlink(join(root, 'project', '.env'), join(root, 'project', 'uv.lock'))
    expect(await readProjectFile(join(root, 'project'), 'package.json')).toBeNull()
    expect(await readProjectFile(join(root, 'project'), '.env')).toBeNull()
    expect(await readProjectFile(join(root, 'project'), 'uv.lock')).toBeNull()
    expect(await readProjectFile(join(root, 'project'), '../secret')).toBeNull()
  } finally {
    await rm(root, { recursive: true })
  }
})

test('Node CVEs apply vulnerable ranges and exclude patched versions', () => {
  const records = {
    a: {
      cve: ['CVE-test'],
      vulnerable: '24.x',
      patched: '^24.2.0',
      severity: 'high',
      ref: 'https://nodejs.org/en/blog/vulnerability/test',
    },
  }
  expect(nodeAdvisories('24.1.0', records).length).toBe(1)
  expect(nodeAdvisories('24.2.0', records).length).toBe(0)
})

test('online checks paginate OSV, preserve per-package results and never send paths or private names', async () => {
  const original = globalThis.fetch,
    requests: { url: string; body: any }[] = []
  globalThis.fetch = (async (input: any, options: any) => {
    const url = String(input),
      body = options?.body ? JSON.parse(options.body) : null
    requests.push({ url, body })
    if (url.includes('registry.npmjs.org'))
      return Response.json({
        'dist-tags': { latest: '2.0.0' },
        versions: { '1.0.0': {}, '2.0.0': {} },
      })
    if (url.endsWith('/querybatch'))
      return Response.json({
        results: body.queries.map((q: any) =>
          q.page_token
            ? { vulns: [{ id: 'GHSA-fixture-2' }] }
            : { vulns: [{ id: 'GHSA-fixture-1' }], next_page_token: 'page-two' },
        ),
      })
    return Response.json({
      id: url.split('/').at(-1),
      aliases: ['CVE-fixture'],
      summary: 'Fixture vulnerability',
      affected: [
        {
          package: { name: 'fixture-pagination' },
          ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.2.3' }] }],
        },
      ],
    })
  }) as typeof fetch
  try {
    const publicPackage = item({
      name: 'fixture-pagination',
      version: '1.0.0',
      ecosystem: 'npm',
      runtime: null,
      location: '/private/project/bun.lock',
      source: 'bun.lock',
      public: true,
    })
    const privatePackage = item({ ...publicPackage, name: 'private-fixture', public: false })
    const results = await checkSoftware(
      [publicPackage, privatePackage],
      new AbortController().signal,
    )
    expect(results.get(publicPackage.id)!.security).toBe('risk')
    expect(results.get(publicPackage.id)!.advisories.length).toBe(2)
    expect(results.get(publicPackage.id)!.advisories[0]!.fixed).toEqual(['1.2.3'])
    expect(results.get(privatePackage.id)).toMatchObject({
      security: 'skipped',
      securityError: null,
      updateError: null,
      securityAt: null,
      updateAt: null,
    })
    expect(JSON.stringify(requests)).not.toContain('/private/project')
    expect(JSON.stringify(requests)).not.toContain('private-fixture')
  } finally {
    globalThis.fetch = original
  }
})

test('an incomplete OSV response cannot become a clean result; external URLs are bounded to fixed public hosts', async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any) =>
    Response.json(
      String(input).includes('registry.npmjs.org')
        ? { 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} } }
        : { results: [] },
    )) as typeof fetch
  try {
    const p = item({
      name: 'fixture-incomplete',
      version: '1.0.0',
      ecosystem: 'npm',
      runtime: null,
      location: 'bun.lock',
      source: 'bun.lock',
      public: true,
    })
    const result = (await checkSoftware([p], new AbortController().signal)).get(p.id)!
    expect(result.security).toBe('unknown')
    expect(result.securityError).toContain('Неполный')
    await expect(
      publicJson('http://127.0.0.1/private', new AbortController().signal),
    ).rejects.toThrow('Недопустимый источник')
    await expect(
      publicJson('https://evil.example/private', new AbortController().signal),
    ).rejects.toThrow('Недопустимый источник')
  } finally {
    globalThis.fetch = original
  }
})

test('Bun advisories distinguish affected, patched, withdrawn and unreadable ranges', () => {
  const record = {
    ghsa_id: 'GHSA-fixture-bun',
    cve_id: 'CVE-fixture',
    vulnerabilities: [
      {
        package: { name: 'bun', ecosystem: 'npm' },
        vulnerable_version_range: '>= 1.3.14, < 1.4.4',
        patched_versions: '1.4.4',
      },
    ],
  }
  expect(githubAdvisories('1.4.3', [record], 'oven-sh/bun', ['bun'])[0]).toMatchObject({
    id: record.ghsa_id,
    fixed: ['1.4.4'],
  })
  expect(githubAdvisories('1.4.4', [record], 'oven-sh/bun', ['bun'])).toEqual([])
  expect(
    githubAdvisories('1.4.3', [{ ...record, withdrawn_at: '2026-01-01' }], 'oven-sh/bun', ['bun']),
  ).toEqual([])
  expect(() =>
    githubAdvisories('1.4.3', { message: 'rate limited' }, 'oven-sh/bun', ['bun']),
  ).toThrow('Неполный')
  expect(() =>
    githubAdvisories(
      '1.4.3',
      [
        {
          ...record,
          vulnerabilities: [{ package: { name: 'bun' }, vulnerable_version_range: 'unknown' }],
        },
      ],
      'oven-sh/bun',
      ['bun'],
    ),
  ).toThrow('диапазон')
})

test('online checks connect official Bun advisories and map verified Homebrew packages without leaking local metadata', async () => {
  const original = globalThis.fetch,
    requests: { url: string; body: any }[] = []
  globalThis.fetch = (async (input: any, options: any) => {
    const url = String(input),
      body = options?.body ? JSON.parse(options.body) : null
    requests.push({ url, body })
    if (url.includes('/releases/latest')) return Response.json({ tag_name: 'bun-v1.4.4' })
    if (url.includes('/security-advisories'))
      return Response.json([
        {
          ghsa_id: 'GHSA-bun-online',
          vulnerabilities: [
            {
              package: { name: 'bun' },
              vulnerable_version_range: '< 1.4.4',
              patched_versions: '1.4.4',
            },
          ],
        },
      ])
    if (url.endsWith('/querybatch'))
      return Response.json({
        results: body.queries.map((q: any) =>
          q.package.name === 'packaging' ? { vulns: [{ id: 'GHSA-packaging-fixture' }] } : {},
        ),
      })
    if (url.includes('/vulns/'))
      return Response.json({
        id: 'GHSA-packaging-fixture',
        affected: [
          {
            package: { name: 'packaging' },
            ranges: [{ type: 'SEMVER', events: [{ fixed: '25.0' }] }],
          },
        ],
      })
    return Response.json({ versions: { stable: '99.0.0' } })
  }) as typeof fetch
  try {
    const bun = item({
      name: 'Bun',
      version: '1.4.3',
      ecosystem: 'runtime',
      runtime: 'bun',
      location: '/private/bun',
      source: 'local',
      public: true,
    })
    const packaging = item({
      name: 'python-packaging',
      version: '24.2_1',
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/private/cellar',
      source: 'receipt',
      public: true,
    })
    const gem = item({ ...packaging, name: 'cocoapods', version: '1.16.2_1' })
    const results = await checkSoftware([bun, packaging, gem], new AbortController().signal)
    expect(results.get(bun.id)).toMatchObject({
      security: 'risk',
      securitySource: 'GitHub · oven-sh/bun',
      securityError: null,
    })
    expect(results.get(packaging.id)!.advisories[0]!.fixed).toEqual(['25.0'])
    expect(results.get(gem.id)).toMatchObject({
      security: 'clear',
      securitySource: 'OSV · RubyGems/cocoapods',
    })
    expect(requests.find((r) => r.body)?.body.queries).toContainEqual({
      package: { name: 'packaging', ecosystem: 'PyPI' },
      version: '24.2',
    })
    expect(JSON.stringify(requests)).not.toContain('/private/')
  } finally {
    globalThis.fetch = original
  }
})

test('Python uses stable official tags and versioned Homebrew formulas have exact NVD identities', async () => {
  const original = globalThis.fetch,
    urls: string[] = []
  globalThis.fetch = (async (input: any) => {
    const url = String(input)
    urls.push(url)
    if (url.includes('/python/cpython/tags'))
      return Response.json([{ name: 'v3.15.0a1' }, { name: 'v3.14.10' }, { name: 'v3.13.18' }])
    if (url.includes('cpeName=')) return Response.json({ vulnerabilities: [], totalResults: 0 })
    return Response.json({ versions: { stable: '16.15' } })
  }) as typeof fetch
  try {
    const python = item({
      name: 'Python',
      version: '3.13.5',
      ecosystem: 'runtime',
      runtime: 'python',
      location: '/python',
      source: 'local',
      public: true,
    })
    const postgres = item({
      name: 'postgresql@16',
      version: '16.13_1',
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/postgres',
      source: 'receipt',
      public: true,
    })
    const results = await checkSoftware([python, postgres], new AbortController().signal)
    expect(results.get(python.id)).toMatchObject({
      latest: '3.14.10',
      compatible: '3.13.18',
      updateError: null,
    })
    expect(results.get(postgres.id)).toMatchObject({
      security: 'clear',
      securitySource: 'NVD',
      securityError: null,
    })
    expect(
      urls
        .map(decodeURIComponent)
        .some((url) => url.includes('cpe:2.3:a:postgresql:postgresql:16.13:')),
    ).toBe(true)
    expect(urls.some((url) => url.includes('/formula/python.json'))).toBe(false)
  } finally {
    globalThis.fetch = original
  }
}, 30_000)

test('MongoDB Database Tools uses its official tap instead of Homebrew Core', async () => {
  const original = globalThis.fetch,
    urls: string[] = []
  globalThis.fetch = (async (input: any) => {
    urls.push(String(input))
    return Response.json(
      String(input).includes('cpeName=')
        ? { vulnerabilities: [], totalResults: 0 }
        : {
            encoding: 'base64',
            content: Buffer.from(
              'url "https://fastdl.mongodb.org/tools/db/mongodb-database-tools-macos-arm64-100.16.1.zip"',
            ).toString('base64'),
          },
    )
  }) as typeof fetch
  try {
    const p = item({
      name: 'mongodb-database-tools',
      version: '100.9.5',
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/private/tools',
      source: 'receipt',
      public: true,
    })
    const result = (await checkSoftware([p], new AbortController().signal)).get(p.id)!
    expect(result).toMatchObject({
      latest: '100.16.1',
      update: 'available',
      updateError: null,
      security: 'clear',
      securitySource: 'NVD',
    })
    expect(urls[0]).toBe(
      'https://api.github.com/repos/mongodb/homebrew-brew/contents/Formula/mongodb-database-tools.rb',
    )
    expect(decodeURIComponent(urls[1]!)).toContain('cpe:2.3:a:mongodb:database_tools:100.9.5:')
  } finally {
    globalThis.fetch = original
  }
}, 20_000)

function fastNvdClock() {
  const originalTimeout = globalThis.setTimeout,
    originalNow = Date.now
  const waits: number[] = []
  let now = originalNow()
  Date.now = () => now
  globalThis.setTimeout = ((callback: any, delay: number, ...args: any[]) => {
    if (delay >= 1000) {
      waits.push(delay)
      now += delay
      return originalTimeout(callback, 0, ...args)
    }
    return originalTimeout(callback, delay, ...args)
  }) as typeof setTimeout
  return {
    waits,
    restore() {
      globalThis.setTimeout = originalTimeout
      Date.now = originalNow
    },
  }
}

test('NVD shares in-flight version checks and retries a rate limit after a queued cooldown', async () => {
  const originalFetch = globalThis.fetch,
    clock = fastNvdClock()
  let calls = 0
  globalThis.fetch = (async (input: any) => {
    if (!String(input).includes('cpeName=')) return Response.json({ versions: { stable: '16.99' } })
    calls++
    return calls === 1
      ? new Response('', { status: 429 })
      : Response.json({ vulnerabilities: [], totalResults: 0 })
  }) as typeof fetch
  try {
    const first = item({
      name: 'postgresql@16',
      version: '16.99_1',
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/first',
      source: 'receipt',
      public: true,
    })
    const second = item({ ...first, version: '16.99_2', location: '/second' })
    const results = await checkSoftware([first, second], new AbortController().signal)
    expect(calls).toBe(2)
    expect(clock.waits).toContain(31_000)
    for (const p of [first, second])
      expect(results.get(p.id)).toMatchObject({ security: 'clear', securityError: null })
  } finally {
    globalThis.fetch = originalFetch
    clock.restore()
  }
})

test('expanded sources keep exact identities, publish partial progress and preserve risk when a CPE alias fails', async () => {
  const originalFetch = globalThis.fetch,
    clock = fastNvdClock(),
    requests: { url: string; body: any }[] = []
  let release!: () => void,
    ready!: () => void,
    completed = false
  const gate = new Promise<void>((resolve) => {
      release = resolve
    }),
    progress = new Promise<void>((resolve) => {
      ready = resolve
    })
  globalThis.fetch = (async (input: any, options: any) => {
    const url = String(input),
      body = options?.body ? JSON.parse(options.body) : null
    requests.push({ url, body })
    if (url.includes('cpeName=')) {
      await gate
      const cpe = new URL(url).searchParams.get('cpeName')!
      if (cpe.includes(':daniel_stenberg:')) return new Response('', { status: 503 })
      return Response.json({
        vulnerabilities: cpe.includes(':c-ares:')
          ? [
              {
                cve: {
                  id: 'CVE-alias-fixture',
                  metrics: { cvssMetricV31: [{ cvssData: { baseScore: 7.5, version: '3.1' } }] },
                },
              },
            ]
          : [],
        totalResults: cpe.includes(':c-ares:') ? 1 : 0,
      })
    }
    if (url.endsWith('/querybatch')) return Response.json({ results: body.queries.map(() => ({})) })
    if (url.includes('/ngtcp2/nghttp3/security-advisories'))
      return Response.json([
        {
          ghsa_id: 'GHSA-nghttp3-fixture',
          vulnerabilities: [
            {
              package: { name: 'nghttp3' },
              vulnerable_version_range: '< 1.16.0',
              patched_versions: '1.16.0',
            },
          ],
        },
      ])
    if (url.includes('/security-advisories'))
      return Response.json([
        {
          ghsa_id: 'GHSA-deno-fixture',
          vulnerabilities: [
            {
              package: { name: 'Deno' },
              vulnerable_version_range: '<= 2.8.0',
              patched_versions: '2.8.1',
            },
          ],
        },
      ])
    return Response.json({ versions: { stable: '99.0.0' } })
  }) as typeof fetch
  const pkg = (name: string, version: string) =>
    item({
      name,
      version,
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/private/' + name,
      source: 'receipt',
      public: true,
    })
  const gh = pkg('gh', '2.86.0_1'),
    care = pkg('c-ares', '1.34.6'),
    pcre = pkg('pcre2', '10.49_1'),
    deno = pkg('deno', '2.7.14'),
    kubectl = pkg('kubernetes-cli', '1.33.0'),
    nu = pkg('nushell', '0.108.0'),
    unknown = pkg('ca-certificates', '2026-10-20')
  const nghttp3 = pkg('libnghttp3', '1.15.0'),
    scrcpy = pkg('scrcpy', '5.0.1'),
    simdjson = pkg('simdjson', '5.1.1_1'),
    whisper = pkg('whisper.cpp', '1.9.5')
  const go = item({
    name: 'github.com/jackc/pgservicefile',
    version: '0.0.0-20240606120523-5a60cdf6a761',
    ecosystem: 'Go',
    runtime: null,
    location: 'go.sum',
    source: 'go.sum',
    public: true,
  })
  try {
    const pending = checkSoftware(
      [care, pcre, deno, gh, kubectl, nu, unknown, nghttp3, scrcpy, simdjson, whisper, go],
      new AbortController().signal,
      (ids, check) => {
        if (ids.includes(gh.id) && check.securityAt) ready()
      },
    ).then((result) => {
      completed = true
      return result
    })
    await progress
    expect(completed).toBe(false)
    release()
    const results = await pending
    expect(results.get(care.id)).toMatchObject({
      security: 'risk',
      securityAt: null,
      securityError: 'services.nvd.nist.gov: HTTP 503',
    })
    expect(results.get(care.id)!.advisories.length).toBe(1)
    expect(results.get(deno.id)).toMatchObject({
      security: 'risk',
      securitySource: 'GitHub · denoland/deno',
    })
    expect(results.get(nghttp3.id)).toMatchObject({
      security: 'risk',
      securitySource: 'GitHub · ngtcp2/nghttp3',
    })
    expect(results.get(go.id)).toMatchObject({
      security: 'clear',
      updateAt: null,
      updateError: null,
      securitySource: 'OSV · Go/github.com/jackc/pgservicefile',
    })
    expect(results.get(unknown.id)!.security).toBe('unsupported')
    expect(hasSecuritySource(unknown)).toBe(false)
    expect(
      requests
        .map((r) => decodeURIComponent(r.url))
        .some((url) => url.includes('cpe:2.3:a:pcre:pcre2:10.49:')),
    ).toBe(true)
    expect(
      requests.some((r) =>
        new URL(r.url).searchParams
          .get('cpeName')
          ?.startsWith('cpe:2.3:a:genymotion:scrcpy:5.0.1:'),
      ),
    ).toBe(true)
    const queries = requests.filter((r) => r.body).flatMap((r) => r.body.queries)
    expect(queries).toContainEqual({
      package: { ecosystem: 'Go', name: 'github.com/cli/cli/v2' },
      version: 'v2.86.0',
    })
    expect(queries).toContainEqual({
      package: { ecosystem: 'Go', name: 'k8s.io/kubectl' },
      version: 'v0.33.0',
    })
    expect(queries).toContainEqual({
      package: { ecosystem: 'crates.io', name: 'nu' },
      version: '0.108.0',
    })
    expect(queries).toContainEqual({
      package: { ecosystem: 'Go', name: go.name },
      version: `v${go.version}`,
    })
    expect(queries).toContainEqual({
      package: { ecosystem: 'GIT', name: 'https://github.com/simdjson/simdjson.git' },
      version: 'v5.1.1',
    })
    expect(queries).toContainEqual({
      package: { ecosystem: 'GIT', name: 'https://github.com/ggml-org/whisper.cpp.git' },
      version: 'v1.9.5',
    })
    expect(JSON.stringify(requests)).not.toContain('/private/')
    const many = Array.from({ length: 50 }, (_, i) => pkg('libtiff', `4.7.${i}`))
    expect(softwareCheckBudget(many)).toBeGreaterThan(360_000)
    expect(softwareCheckBudget([...many, ...many])).toBe(softwareCheckBudget(many))
  } finally {
    release()
    globalThis.fetch = originalFetch
    clock.restore()
  }
})

test('a transient NVD timeout is retried once without turning an incomplete request into a clean result', async () => {
  const originalFetch = globalThis.fetch,
    clock = fastNvdClock()
  let calls = 0
  globalThis.fetch = (async (input: any) => {
    if (!String(input).includes('cpeName='))
      return Response.json({ versions: { stable: '1.0.99' } })
    if (++calls === 1) throw new DOMException('The operation timed out.', 'TimeoutError')
    return Response.json({ vulnerabilities: [], totalResults: 0 })
  }) as typeof fetch
  try {
    const p = item({
      name: 'libusb',
      version: '1.0.99',
      ecosystem: 'Homebrew',
      runtime: null,
      location: '/libusb',
      source: 'receipt',
      public: true,
    })
    const result = (await checkSoftware([p], new AbortController().signal)).get(p.id)!
    expect(calls).toBe(2)
    expect(result).toMatchObject({ security: 'clear', securityError: null })
    expect(result.securityAt).not.toBeNull()
  } finally {
    globalThis.fetch = originalFetch
    clock.restore()
  }
})

test('large npm and PyPI metadata is accepted while response limits remain bounded for every source', async () => {
  const original = globalThis.fetch
  let bytes = 9 * 1024 * 1024
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ padding: 'x'.repeat(bytes) }))) as typeof fetch
  try {
    const signal = new AbortController().signal
    expect(
      (await publicJson('https://pypi.org/pypi/fixture-large/json', signal)).padding.length,
    ).toBe(bytes)
    expect(
      (await publicJson('https://registry.npmjs.org/fixture-large', signal)).padding.length,
    ).toBe(bytes)
    await expect(publicJson('https://api.github.com/fixture-large', signal)).rejects.toThrow(
      '8 МиБ',
    )
    bytes = 33 * 1024 * 1024
    await expect(publicJson('https://pypi.org/pypi/fixture-large/json', signal)).rejects.toThrow(
      '32 МиБ',
    )
    await expect(publicJson('https://registry.npmjs.org/fixture-large', signal)).rejects.toThrow(
      '32 МиБ',
    )
  } finally {
    globalThis.fetch = original
  }
})
