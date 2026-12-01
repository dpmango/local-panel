import type {
  Advisory,
  ProjectSoftware,
  SoftwareItem,
  SoftwareReport,
} from '../../src/software-types.ts'
import { compareSoftwareVersions } from '../../src/software-versions.ts'
import { snapshot } from './fixtures.ts'

const nextAdvisory: Advisory = {
  id: 'CVE-2025-29927',
  aliases: ['GHSA-f82v-jwr5-mffw'],
  summary:
    'Applies when an affected Next.js server enforces authorization in Middleware. Vercel-hosted deployments were protected.',
  severity: 'critical',
  fixed: ['14.2.25'],
  url: 'https://github.com/vercel/next.js/security/advisories/GHSA-f82v-jwr5-mffw',
  cvss: { score: 9.1, version: '3.1', vector: null, source: 'GitHub Advisory Database' },
}
const pillowAdvisory: Advisory = {
  id: 'CVE-2024-28219',
  aliases: [],
  summary:
    'Buffer overflow in ImageCms. Applicability depends on reaching the affected LittleCMS-based color profile code.',
  severity: 'medium',
  fixed: ['10.3.0'],
  url: 'https://github.com/python-pillow/Pillow/releases/tag/10.3.0',
  cvss: { score: 6.7, version: '3.1', vector: null, source: 'MITRE (CNA)' },
}
const nodeAdvisory: Advisory = {
  id: 'CVE-2025-23083',
  aliases: [],
  summary: 'Applies to processes that enable the Node.js Permission Model (--permission).',
  severity: 'high',
  fixed: ['22.13.1'],
  url: 'https://nodejs.org/en/blog/vulnerability/january-2025-security-releases',
}
const postgresAdvisory: Advisory = {
  id: 'CVE-2025-8714',
  aliases: [],
  summary:
    'Applies when restoring plain SQL from a dump produced from a server with an untrusted PostgreSQL superuser.',
  severity: 'high',
  fixed: ['17.6'],
  url: 'https://nvd.nist.gov/vuln/detail/CVE-2025-8714',
  cvss: { score: 8.8, version: '3.0', vector: null, source: 'PostgreSQL Project' },
}
const nginxAdvisory: Advisory = {
  id: 'CVE-2025-23419',
  aliases: [],
  summary:
    'Applies to OpenSSL builds with TLS 1.3 and session resumption enabled, in certain virtual-host configurations with client-certificate authentication.',
  severity: 'medium',
  fixed: ['1.26.3'],
  url: 'https://nvd.nist.gov/vuln/detail/CVE-2025-23419',
}

type CheckFixture = Omit<SoftwareItem, 'check' | 'public'> & {
  latest: string
  compatible?: string
  advisory?: Advisory
  securityChecked?: false
}

const local: CheckFixture[] = [
  {
    id: 'node-22',
    name: 'node',
    version: '22.13.0',
    runtime: 'node',
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/bin/node',
    latest: '26.13.1_2',
    compatible: '22.23.5_1',
    advisory: nodeAdvisory,
  },
  {
    id: 'python-313',
    name: 'python@3.13',
    version: '3.13.9',
    runtime: 'python',
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/bin/python3.13',
    latest: '3.13.18',
  },
  {
    id: 'go-125',
    name: 'go',
    version: '1.25.3',
    runtime: 'go',
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/bin/go',
    latest: '1.27.4',
    compatible: '1.25.14',
  },
  {
    id: 'postgresql',
    name: 'postgresql@17',
    version: '17.5',
    runtime: null,
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/opt/postgresql@17',
    latest: '17.12',
    advisory: postgresAdvisory,
  },
  {
    id: 'nginx',
    name: 'nginx',
    version: '1.26.2',
    runtime: null,
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/opt/nginx',
    latest: '1.31.8',
    advisory: nginxAdvisory,
  },
  {
    id: 'redis',
    name: 'redis',
    version: '8.2.2',
    runtime: null,
    ecosystem: 'Homebrew',
    source: 'Homebrew formula',
    location: '/opt/homebrew/bin/redis-server',
    latest: '8.10.3',
    securityChecked: false,
  },
]

const packages: Record<string, Omit<CheckFixture, 'location'>[]> = {
  'email-outreach': [
    {
      id: 'outreach-next',
      name: 'next',
      version: '14.2.24',
      ecosystem: 'npm',
      runtime: null,
      source: 'package-lock.json',
      latest: '16.4.6',
      compatible: '14.2.35',
      advisory: nextAdvisory,
    },
    {
      id: 'outreach-zod',
      name: 'zod',
      version: '4.1.12',
      ecosystem: 'npm',
      runtime: null,
      source: 'package-lock.json',
      latest: '4.6.7',
    },
  ],
  'game-asset-pipeline': [
    {
      id: 'assets-pillow',
      name: 'pillow',
      version: '10.2.0',
      ecosystem: 'PyPI',
      runtime: null,
      source: 'uv.lock',
      latest: '13.0.0',
      compatible: '10.4.0',
      advisory: pillowAdvisory,
    },
    {
      id: 'assets-fastapi',
      name: 'fastapi',
      version: '0.120.0',
      ecosystem: 'PyPI',
      runtime: null,
      source: 'uv.lock',
      latest: '0.163.2',
    },
  ],
  'delivery-routing': [
    {
      id: 'routing-chi',
      name: 'github.com/go-chi/chi/v5',
      version: '5.2.3',
      ecosystem: 'Go',
      runtime: null,
      source: 'go.sum',
      latest: '5.5.0',
    },
  ],
}

export function software(): SoftwareReport {
  const at = new Date().toISOString()
  const item = ({
    latest,
    compatible,
    advisory,
    securityChecked,
    ...rest
  }: CheckFixture): SoftwareItem => ({
    ...rest,
    public: true,
    check: {
      at,
      updateAt: at,
      securityAt: securityChecked === false ? null : at,
      latest,
      compatible: compatible ?? null,
      update: (compareSoftwareVersions(latest, rest.version) ?? 0) > 0 ? 'available' : 'current',
      updateError: null,
      security: advisory ? 'risk' : securityChecked === false ? 'unknown' : 'clear',
      securityError: null,
      advisories: advisory ? [advisory] : [],
    },
  })
  const instances = local.map(item)
  const projectSoftware: ProjectSoftware[] = snapshot().projects.map((project) => ({
    projectId: project.id,
    name: project.name,
    notes: [],
    packages: (packages[project.id] ?? []).map((pkg) =>
      item({ ...pkg, location: `${project.path}/${pkg.source}` }),
    ),
    facts:
      project.id === 'email-outreach'
        ? [
            { runtime: 'node', version: '22', source: '.nvmrc', context: 'local' },
            {
              runtime: 'node',
              version: '22',
              source: '.github/workflows/build.yml',
              context: 'ci',
            },
          ]
        : project.id === 'delivery-routing'
          ? [
              {
                runtime: 'go',
                version: '1.25.0',
                source: 'go.mod',
                context: 'local',
                kind: 'minimum',
              },
            ]
          : [],
    running: project.services.flatMap((service) => {
      const installation = instances.find(
        (value) =>
          value.runtime &&
          {
            node: 'Node.js',
            python: 'Python',
            bun: 'Bun',
            go: 'Go',
          }[value.runtime] === service.runtime,
      )
      return installation && service.pids.length
        ? [
            {
              serviceId: service.id,
              pid: service.pids[0],
              itemId: installation.id,
              executable: installation.location,
            },
          ]
        : []
    }),
  }))
  return {
    scannedAt: at,
    checkedAt: at,
    checking: false,
    networkEnabled: false,
    error: null,
    local: instances,
    projects: projectSoftware,
  }
}
