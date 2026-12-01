import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { Store } from '../src/store.ts'
import type { ProjectConfig } from '../src/types.ts'

const folders: string[] = [],
  stores: Store[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'panel-order-'))
  folders.push(root)
  const projects: ProjectConfig[] = []
  for (const id of ['one', 'two', 'hidden']) {
    const path = join(root, id)
    await mkdir(path)
    projects.push({ id, name: id, path, stack: [], services: [], hidden: id === 'hidden' })
  }
  const dbPath = join(root, 'panel.sqlite')
  const store = new Store(dbPath, projects, { projectsRoot: root })
  stores.push(store)
  return { root, projects, dbPath, store }
}

test('manual order persists independently of project edits, deletion and new projects', async () => {
  const { root, projects, dbPath, store } = await fixture()
  expect(store.getRegistry().projectOrder).toEqual([])
  const before = store.getRegistry()
  const saved = store.reorderProjects(['two', 'hidden', 'one'], before.revision)
  expect(saved.revision).toBe(before.revision + 1)
  expect(saved.projects).toEqual(before.projects)
  store.close()
  const reopened = new Store(dbPath, projects, { projectsRoot: root })
  stores.push(reopened)
  expect(reopened.getRegistry().projectOrder).toEqual(['two', 'hidden', 'one'])
  await reopened.saveProject({ ...projects[0], name: 'Renamed' }, reopened.getRegistry().revision)
  expect(reopened.getProjectOrder()).toEqual(['two', 'hidden', 'one'])
  reopened.deleteProject('hidden', reopened.getRegistry().revision)
  expect(reopened.getProjectOrder()).toEqual(['two', 'one'])
  const path = join(root, 'new')
  await mkdir(path)
  await reopened.saveProject({ ...projects[0], id: 'new', path }, reopened.getRegistry().revision)
  expect(reopened.getProjectOrder()).toEqual(['two', 'one'])
  expect(reopened.getConfigs().map((project) => project.id)).toContain('new')
})

test('reordering rejects stale revisions and malformed lists without changing the registry', async () => {
  const { store } = await fixture()
  const before = store.getRegistry()
  for (const input of [
    null,
    'one',
    ['one', 'two'],
    ['one', 'one', 'two'],
    ['one', 'two', 'missing'],
    ['one', 'two', 3],
  ]) {
    expect(() => store.reorderProjects(input, before.revision)).toThrow('полный список')
    expect(store.getRegistry()).toEqual(before)
  }
  store.reorderProjects(['two', 'one', 'hidden'], before.revision)
  expect(() => store.reorderProjects(['one', 'two', 'hidden'], before.revision)).toThrow(
    'уже изменились',
  )
  await expect(
    store.saveProject({ ...before.projects[0], name: 'Stale edit' }, before.revision),
  ).rejects.toThrow('уже изменились')
  expect(store.getProjectOrder()).toEqual(['two', 'one', 'hidden'])
})
