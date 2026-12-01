import type { Cvss } from './software-types.ts'

const numeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10
function withSeverity(value: Cvss): Cvss {
  if (
    value.score !== null &&
    ['2.0', '3.0', '3.1', '3.x', '4.0', '4.x'].includes(value.version ?? '')
  )
    value.severity =
      value.version === '2.0'
        ? value.score < 4
          ? 'low'
          : value.score < 7
            ? 'medium'
            : 'high'
        : value.score === 0
          ? 'none'
          : value.score < 4
            ? 'low'
            : value.score < 7
              ? 'medium'
              : value.score < 9
                ? 'high'
                : 'critical'
  return value
}

export function vectorCvss(
  value: unknown,
  source: string,
  fallbackVersion: string | null = null,
): Cvss | null {
  if (typeof value !== 'string' || value.length > 512) return null
  const vector = value.startsWith('3.') ? `CVSS:${value}` : value
  const version = vector.match(/^CVSS:(\d\.\d)\//)?.[1] ?? fallbackVersion
  if (!version) return null
  const result: Cvss = { score: null, version, vector, source }
  if (!['3.0', '3.1'].includes(version)) return result
  const fields = vector
    .split('/')
    .slice(1)
    .map((v) => v.split(':'))
  const metrics = Object.fromEntries(fields)
  const required = ['AV', 'AC', 'PR', 'UI', 'S', 'C', 'I', 'A']
  if (
    required.some((k) => fields.filter((v) => v[0] === k).length !== 1) ||
    !['U', 'C'].includes(metrics.S)
  )
    return result
  const weights: Record<string, Record<string, number>> = {
    AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
    AC: { L: 0.77, H: 0.44 },
    PR: { N: 0.85, L: metrics.S === 'C' ? 0.68 : 0.62, H: metrics.S === 'C' ? 0.5 : 0.27 },
    UI: { N: 0.85, R: 0.62 },
    C: { N: 0, L: 0.22, H: 0.56 },
    I: { N: 0, L: 0.22, H: 0.56 },
    A: { N: 0, L: 0.22, H: 0.56 },
  }
  const w = Object.fromEntries(
    Object.entries(weights).map(([k, values]) => [k, values[metrics[k]]]),
  )
  if (Object.values(w).some((v) => v === undefined)) return result
  const iss = 1 - (1 - w.C!) * (1 - w.I!) * (1 - w.A!)
  const impact = metrics.S === 'U' ? 6.42 * iss : 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15
  const exploitability = 8.22 * w.AV! * w.AC! * w.PR! * w.UI!
  const base =
    impact <= 0 ? 0 : Math.min((metrics.S === 'C' ? 1.08 : 1) * (impact + exploitability), 10)
  // FIRST требует целочисленного округления, чтобы 4.00000000001 не стало 4.1.
  const integer = Math.round(base * 100000)
  result.score = integer % 10000 === 0 ? integer / 100000 : (Math.floor(integer / 10000) + 1) / 10
  result.calculated = true
  return withSeverity(result)
}

export function highestCvss(values: (Cvss | null | undefined)[]): Cvss | null {
  return (
    values
      .filter((v): v is Cvss => Boolean(v))
      .sort(
        (a, b) =>
          (b.score ?? -1) - (a.score ?? -1) || String(b.version).localeCompare(String(a.version)),
      )[0] ?? null
  )
}

export function osvCvss(record: any, packageName?: string): Cvss | null {
  const affected = (record.affected ?? [])
    .filter((a: any) => !packageName || a.package?.name === packageName)
    .flatMap((a: any) => a.severity ?? [])
  const values = affected.length ? affected : (record.severity ?? [])
  return highestCvss(
    values
      .filter((v: any) => ['CVSS_V2', 'CVSS_V3', 'CVSS_V4'].includes(v.type))
      .map((v: any) => vectorCvss(v.score, 'OSV', v.type === 'CVSS_V2' ? '2.0' : null)),
  )
}

function directCvss(
  score: unknown,
  vector: unknown,
  source: string,
  version: string | null = null,
): Cvss | null {
  const value = vectorCvss(vector, source, version)
  if (numeric(score))
    return withSeverity({
      score,
      version: value?.version ?? version,
      vector: value?.vector ?? null,
      source,
    })
  return value
}
export function nodeCvss(record: any): Cvss | null {
  return directCvss(record.cvss_score, record.cvss, 'Node Security WG')
}

export function githubCvss(record: any): Cvss | null {
  let fallback: Cvss | null = null
  for (const [key, version] of [
    ['cvss_v4', '4.x'],
    ['cvss_v3', '3.x'],
  ]) {
    const entry = record.cvss_severities?.[key!]
    const result = directCvss(entry?.score, entry?.vector_string, 'GitHub Advisory', version!)
    if (result?.score != null) return result
    fallback ??= result
  }
  return directCvss(record.cvss?.score, record.cvss?.vector_string, 'GitHub Advisory') ?? fallback
}

export function nvdCvss(cve: any): Cvss | null {
  for (const key of ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2']) {
    const metrics = [...(cve.metrics?.[key] ?? [])].sort(
      (a: any, b: any) => Number(b.type === 'Primary') - Number(a.type === 'Primary'),
    )
    for (const metric of metrics) {
      const data = metric.cvssData
      if (numeric(data?.baseScore))
        return withSeverity({
          score: data.baseScore,
          version: data.version ?? null,
          vector: data.vectorString ?? null,
          source: 'NVD',
          ...(cve.id ? { cveId: cve.id } : {}),
        })
    }
  }
  return null
}
