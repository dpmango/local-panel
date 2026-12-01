import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { validateProject } from '../src/config.ts'
import type { ProjectConfig } from '../src/types.ts'

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'panel-config-'))
  folders.push(root)
  const path = join(root, 'app')
  await mkdir(path)
  const project: ProjectConfig = {
    id: 'app',
    name: 'Application',
    path,
    stack: ['Bun'],
    services: [
      {
        id: 'web',
        name: 'Web',
        kind: 'web',
        runtime: 'Bun',
        port: 8481,
        logs: ['missing/server.log'],
      },
    ],
  }
  return { root, path, project }
}

test('accepts a bounded local config with missing logs and heartbeat glob', async () => {
  const { root, project } = await fixture()
  project.services[0]!.url = 'http://127.0.0.1:8481/'
  project.services[0]!.probe = 'http://127.0.0.1:8481/health'
  project.services[0]!.activity = {
    heartbeat: '.local/logs/worker-*.health.json',
    heartbeatField: 'updated_at',
    maxAgeSeconds: 120,
    successLog: '.local/logs/worker-*.all.jsonl',
    successContains: 'JOB_DONE',
  }
  project.services[0]!.logs = ['.local/logs/worker-*.important.jsonl']
  const actual = await validateProject(project, root)
  expect(actual.services[0]!.activity?.heartbeat).toBe('.local/logs/worker-*.health.json')
  expect(actual.services[0]!.activity?.successLog).toBe('.local/logs/worker-*.all.jsonl')
  expect(actual.services[0]!.logs).toEqual(['.local/logs/worker-*.important.jsonl'])
  expect(actual.favorite).toBe(false)
})

test('rejects escaping, secret and symlinked sources without reading their content', async () => {
  const { root, path, project } = await fixture()
  await writeFile(join(path, '.env'), 'UNLABELLED_SECRET=private')
  await symlink(join(path, '.env'), join(path, 'server.log'))
  for (const log of ['../outside.log', '.env', 'dir/.ENV.production', 'server.log']) {
    const input = structuredClone(project)
    input.services[0]!.logs = [log]
    await expect(validateProject(input, root)).rejects.toThrow()
  }
  const outside = await mkdtemp(join(tmpdir(), 'panel-config-outside-'))
  folders.push(outside)
  await symlink(outside, join(path, 'logs'))
  project.services[0]!.logs = ['logs/missing.log']
  await expect(validateProject(project, root)).rejects.toThrow('за пределы')
  await expect(validateProject({ ...project, path: root }, root)).rejects.toThrow('внутри каталога')
  await expect(validateProject({ ...project, path: outside }, root)).rejects.toThrow(
    'внутри каталога',
  )
})

test('rejects nonlocal URLs, unsafe labels, duplicate IDs and invalid activity settings', async () => {
  const { root, project } = await fixture()
  for (const url of [
    'https://127.0.0.1:8481/',
    'http://example.com/',
    'http://user:private@127.0.0.1:8481/',
    'http://127.0.0.1:8481/?token=private',
  ]) {
    const input = structuredClone(project)
    input.services[0]!.probe = url
    await expect(validateProject(input, root)).rejects.toThrow()
  }
  for (const changes of [
    { launchd: 'bad/label' },
    { control: true },
    { activity: { heartbeat: 'dir*/worker.json' } },
    { activity: { heartbeat: 'worker.json', heartbeatField: 'a.b' } },
    { activity: { heartbeat: 'worker.json', maxAgeSeconds: 1 } },
    { activity: { successLog: 'dir*/worker.jsonl', successContains: 'JOB_DONE' } },
    { activity: { successLog: 'worker-**.jsonl', successContains: 'JOB_DONE' } },
    { logs: ['dir*/worker.jsonl'] },
    { logs: ['worker-**.jsonl'] },
    { logs: Array(25).fill('server.log') },
  ]) {
    const input = structuredClone(project)
    Object.assign(input.services[0]!, changes)
    await expect(validateProject(input, root)).rejects.toThrow()
  }
  project.services.push(structuredClone(project.services[0]!))
  await expect(validateProject(project, root)).rejects.toThrow('ID компонентов')
})
