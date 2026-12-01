import { expect, test } from 'bun:test'

import { githubCvss, highestCvss, nodeCvss, nvdCvss, osvCvss, vectorCvss } from '../src/cvss.ts'
import { enrichCvss } from '../src/software-checks.ts'

test('CVSS v3 base scoring follows FIRST rounding for unchanged and changed scope, including zero impact', () => {
  for (const [vector, score] of [
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H', 7.5],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N', 4.3],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
    ['3.0/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N', 4.8],
  ] as const)
    expect(vectorCvss(vector, 'OSV')?.score).toBe(score)
  expect(vectorCvss('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H', 'OSV')?.score).toBeNull()
  expect(vectorCvss('CVSS:3.1/AV:Q/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'OSV')?.score).toBeNull()
  expect(
    vectorCvss('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 'OSV'),
  ).toMatchObject({ score: null, version: '4.0' })
})

test('OSV package-specific scoring overrides global severity and Node numeric zero remains a real score', () => {
  const record = {
    severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }],
    affected: [
      {
        package: { name: 'ours' },
        severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N' }],
      },
    ],
  }
  expect(osvCvss(record, 'ours')?.score).toBe(4.3)
  expect(osvCvss(record, 'other')?.score).toBe(9.8)
  expect(nodeCvss({ cvss_score: 0 })?.score).toBe(0)
  expect(nodeCvss({ cvss_score: null })).toBeNull()
  expect(nodeCvss({ cvss_score: 12 })).toBeNull()
  expect(
    githubCvss({
      cvss_severities: {
        cvss_v4: { score: 8.7, vector_string: 'CVSS:4.0/AV:N' },
        cvss_v3: { score: 9.8, vector_string: null },
      },
    }),
  ).toMatchObject({ score: 8.7, version: '4.0', severity: 'high' })
  expect(githubCvss({ cvss: { score: null, vector_string: null } })).toBeNull()
  expect(
    highestCvss([null, { score: 0, version: '3.1', source: 'NVD', vector: null }])?.score,
  ).toBe(0)
})

test('NVD scoring prefers the newest scale and its primary metric, rejecting invalid numeric data', () => {
  const cve = {
    id: 'CVE-2025-12345',
    metrics: {
      cvssMetricV31: [
        { type: 'Secondary', cvssData: { version: '3.1', baseScore: 9.8 } },
        { type: 'Primary', cvssData: { version: '3.1', baseScore: 7.5 } },
      ],
      cvssMetricV2: [{ cvssData: { version: '2.0', baseScore: 10 } }],
    },
  }
  expect(nvdCvss(cve)).toMatchObject({ score: 7.5, version: '3.1', cveId: cve.id, source: 'NVD' })
  cve.metrics.cvssMetricV31[1].cvssData.baseScore = NaN
  expect(nvdCvss(cve)?.score).toBe(9.8)
  expect(
    nvdCvss({
      metrics: {
        cvssMetricV40: [{ cvssData: { version: '4.0', baseScore: 8.7 } }],
        ...cve.metrics,
      },
    })?.version,
  ).toBe('4.0')
  expect(nvdCvss({})).toBeNull()
  expect(
    nvdCvss({ metrics: { cvssMetricV40: [{ cvssData: { version: '4.0', baseScore: 6 } }] } })
      ?.severity,
  ).toBe('medium')
  expect(
    nvdCvss({ metrics: { cvssMetricV2: [{ cvssData: { version: '2.0', baseScore: 9.8 } }] } })
      ?.severity,
  ).toBe('high')
})

test('score enrichment batches public CVE IDs, deduplicates aliases and leaves missing scores unknown', async () => {
  const original = globalThis.fetch,
    urls: string[] = []
  globalThis.fetch = (async (input) => {
    urls.push(String(input))
    return Response.json({
      totalResults: 1,
      vulnerabilities: [
        {
          cve: {
            id: 'CVE-2025-23456',
            metrics: {
              cvssMetricV31: [
                {
                  type: 'Primary',
                  cvssData: { version: '3.1', baseScore: 8.8, vectorString: 'fixture' },
                },
              ],
            },
          },
        },
      ],
    })
  }) as typeof fetch
  try {
    const first = {
      id: 'GHSA-fixture',
      aliases: ['CVE-2025-23456', 'CVE-2025-23456'],
      summary: '',
      severity: 'high',
      fixed: [],
      url: '',
      cvss: null,
    }
    const duplicate = { ...first, id: 'CVE-2025-23456' },
      noCve = { ...first, id: 'NO-CVE', aliases: [] }
    await enrichCvss([first, duplicate, noCve], new AbortController().signal)
    expect(urls.length).toBe(1)
    expect(new URL(urls[0]!).searchParams.get('cveIds')).toBe('CVE-2025-23456')
    expect((first.cvss as any)?.score).toBe(8.8)
    expect((duplicate.cvss as any)?.score).toBe(8.8)
    expect(noCve.cvss).toBeNull()
    const failed = { ...first, id: 'CVE-2025-34567', aliases: [], cvss: null }
    const cancelled = new AbortController()
    cancelled.abort()
    await enrichCvss([failed], cancelled.signal)
    expect(failed.cvss).toBeNull()
    expect((failed as any).cvssError).toContain('Не удалось')
  } finally {
    globalThis.fetch = original
  }
})
