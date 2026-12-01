export type Cvss = {
  score: number | null
  version: string | null
  vector: string | null
  source: string
  cveId?: string
  calculated?: boolean
  severity?: string
}
export type Advisory = {
  id: string
  aliases: string[]
  summary: string
  severity: string
  fixed: string[]
  url: string
  cvss?: Cvss | null
  cvssError?: string | null
}
export type SoftwareCheck = {
  at: string
  updateAt: string | null
  branchAt?: string | null
  branchRevision?: number
  securityAt: string | null
  latest: string | null
  compatible: string | null
  update: 'available' | 'current' | 'unknown'
  updateError: string | null
  security: 'clear' | 'risk' | 'unknown' | 'unsupported' | 'skipped'
  securityError: string | null
  securitySource?: string
  advisories: Advisory[]
}
export type SoftwareItem = {
  id: string
  name: string
  version: string
  ecosystem: 'Homebrew' | 'npm' | 'PyPI' | 'Go' | 'runtime'
  runtime: 'node' | 'python' | 'bun' | 'go' | null
  location: string
  source: string
  public: boolean
  requirement?: string
  check?: SoftwareCheck
}
export type VersionFact = {
  runtime: string
  version: string
  source: string
  context: 'local' | 'ci' | 'deploy'
  kind?: 'minimum' | 'toolchain'
}
export type ProjectSoftware = {
  projectId: string
  name: string
  facts: VersionFact[]
  running: { serviceId: string; pid: number; itemId: string | null; executable: string }[]
  packages: SoftwareItem[]
  notes: string[]
}
export type SoftwareReport = {
  scannedAt: string | null
  checkedAt: string | null
  checking: boolean
  networkEnabled: boolean
  error: string | null
  local: SoftwareItem[]
  projects: ProjectSoftware[]
}
