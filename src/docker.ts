import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import { runCommand } from './system.ts'
import type { ComposeContainer } from './types.ts'

export type ComposeObservation = ComposeContainer & { workingDirectory: string }

const LABEL = 'com.docker.compose.'
const FIELDS = [
  '.ID',
  '.Names',
  '.State',
  '.Status',
  '.Ports',
  ...['project', 'service', 'project.working_dir', 'oneoff'].map(
    (label) => `.Label "${LABEL}${label}"`,
  ),
]
const FORMAT = FIELDS.map((field) => `{{json (${field})}}`).join('\t')
const DIRECTORY = LABEL + 'project.working_dir'
const IDENTIFIER = /^[\w.-]+$/
const PUBLISHED_TCP = /^(\[[\da-f:]+\]|[\da-f:.]*):(\d+)(?:-(\d+))?->\d+(?:-\d+)?\/tcp$/i

export function matchesPublishedTcp(binding: string, address: string, port: number): boolean {
  const match = binding.match(PUBLISHED_TCP)
  if (!match) return false
  const publishedAddress = match[1]?.toLowerCase() || '*'
  const listenerAddress = address.toLowerCase().replace(/^\[(.*)\]$/, '$1')
  const hostAddress = publishedAddress.replace(/^\[(.*)\]$/, '$1')
  return (
    port >= Number(match[2]) &&
    port <= Number(match[3] ?? match[2]) &&
    (listenerAddress === hostAddress ||
      (listenerAddress === '*' && ['0.0.0.0', '::'].includes(hostAddress)))
  )
}

export function parseComposeContainers(output: string): ComposeObservation[] {
  const containers: ComposeObservation[] = []
  for (const line of output.trim().split('\n')) {
    if (!line) continue
    let fields: unknown[]
    try {
      fields = line.split('\t').map((value) => JSON.parse(value))
    } catch {
      continue
    }
    if (
      fields.length !== FIELDS.length ||
      !fields.every((field): field is string => typeof field === 'string')
    )
      continue
    const [id, name, state, status, ports, composeProject, service, workingDirectory, oneoff] =
      fields as [string, string, string, string, string, string, string, string, string]
    if (
      !/^[a-f0-9]{64}$/.test(id) ||
      ![name, composeProject, service].every((value) => IDENTIFIER.test(value)) ||
      !isAbsolute(workingDirectory) ||
      oneoff.toLowerCase() === 'true'
    )
      continue
    const health = status.match(/\((?:health: )?(starting|healthy|unhealthy)\)$/)?.[1]
    containers.push({
      id,
      name,
      composeProject,
      service,
      workingDirectory,
      state:
        state === 'running' || state === 'paused' || state === 'restarting'
          ? state
          : ['exited', 'created', 'dead'].includes(state)
            ? 'stopped'
            : 'unknown',
      health:
        health === 'healthy' || health === 'unhealthy' || health === 'starting' ? health : null,
      publishedTcp: ports.split(', ').filter((published) => PUBLISHED_TCP.test(published)),
    })
  }
  return containers
}

export async function collectComposeContainers(): Promise<ComposeObservation[] | null> {
  const home = homedir()
  const candidates = [
    Bun.which('docker', { PATH: process.env.PATH }),
    resolve(home, '.docker/bin/docker'),
    '/opt/homebrew/bin/docker',
    '/usr/local/bin/docker',
    '/Applications/Docker.app/Contents/Resources/bin/docker',
  ]
  const paths = await Promise.all(
    candidates.map(async (path) =>
      path && (await stat(path).catch(() => null))?.isFile() ? path : null,
    ),
  )
  const docker = paths.find((path) => path !== null)
  if (!docker) return null
  const configuredHost = process.env.DOCKER_HOST
  const sockets = configuredHost?.startsWith('unix:///')
    ? [configuredHost.slice('unix://'.length)]
    : [resolve(home, '.docker/run/docker.sock'), '/var/run/docker.sock']
  for (const socket of sockets) {
    if (!(await stat(socket).catch(() => null))?.isSocket()) continue
    try {
      // A clean environment and empty CLI config keep remote contexts and registry auth out of local discovery.
      const output = await runCommand(
        [
          '/usr/bin/env',
          '-i',
          docker,
          '--config',
          '/var/empty',
          '--host',
          `unix://${socket}`,
          'container',
          'ls',
          '--all',
          '--no-trunc',
          '--filter',
          `label=${DIRECTORY}`,
          '--format',
          FORMAT,
        ],
        [0],
        1200,
      )
      return parseComposeContainers(output)
    } catch {
      /* Allow another local socket when the first one is stale. */
    }
  }
  return null
}
