import type { SoftwareItem } from './software-types.ts'

export const PACKAGE_BRANCH_REVISION = 1

const version = (value: string) =>
  value
    .replace(/^v/, '')
    .match(/^(\d+(?:[._]\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\.post(\d+))?(?:\+[0-9A-Za-z.-]+)?$/)

export function versionBranch(
  p: Pick<SoftwareItem, 'version' | 'runtime' | 'name' | 'ecosystem'>,
  value = p.version,
): string | null {
  const length =
    p.runtime === 'python' ||
    p.runtime === 'go' ||
    (p.ecosystem === 'Homebrew' && p.name.startsWith('mongodb'))
      ? 2
      : 1
  return version(value)?.[1]?.split(/[._]/).slice(0, length).join('.') ?? null
}

export function compareSoftwareVersions(a: string, b: string): number | null {
  const av = version(a),
    bv = version(b)
  if (!av || !bv) return null
  const an = av[1]!.split(/[._]/).map(Number),
    bn = bv[1]!.split(/[._]/).map(Number)
  for (let i = 0; i < Math.max(an.length, bn.length); i++)
    if ((an[i] ?? 0) !== (bn[i] ?? 0)) return Math.sign((an[i] ?? 0) - (bn[i] ?? 0))
  if (av[2] === bv[2]) {
    if ((av[3] === undefined) !== (bv[3] === undefined)) return av[3] === undefined ? -1 : 1
    return Math.sign(Number(av[3] ?? 0) - Number(bv[3] ?? 0))
  }
  if (!av[2] || !bv[2]) return av[2] ? -1 : 1
  const ap = av[2].split('.'),
    bp = bv[2].split('.')
  for (let i = 0; i < Math.max(ap.length, bp.length); i++) {
    const x = ap[i],
      y = bp[i]
    if (x === y) continue
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    const xn = /^\d+$/.test(x),
      yn = /^\d+$/.test(y)
    return xn && yn ? Math.sign(Number(x) - Number(y)) : xn !== yn ? (xn ? -1 : 1) : x < y ? -1 : 1
  }
  return 0
}

export const hasPackageBranchSource = (p: Pick<SoftwareItem, 'ecosystem'>) =>
  ['npm', 'PyPI', 'Homebrew'].includes(p.ecosystem)
export const hasUpdateSource = (p: Pick<SoftwareItem, 'ecosystem'>) => p.ecosystem !== 'Go'
