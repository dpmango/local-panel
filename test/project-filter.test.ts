import { expect, test } from 'bun:test'

import { filterProjects } from '../web/lib/format.ts'

test('project filters distinguish running processes, stopped projects and the archive without reordering', () => {
  const project = (id, pids, extra = {}) => ({ id, services: [{ pids }], ...extra })
  const projects = [
    project('stopped', []),
    project('running', [10]),
    project('partial', [20], { status: 'partial' }),
    project('external', [], { externalServers: [{ status: 'unavailable' }] }),
    project('archived', [30], { archived: true }),
    project('archived-stopped', [], { archived: true }),
    project('hidden', [40], { hidden: true }),
  ]
  const ids = (mode) => filterProjects(projects, mode).map((project) => project.id)
  expect(ids('active')).toEqual(['running', 'partial', 'external'])
  expect(ids('all')).toEqual(['stopped', 'running', 'partial', 'external'])
  expect(ids('archive')).toEqual(['archived', 'archived-stopped'])
  expect(filterProjects(projects)).toEqual(filterProjects(projects, 'all'))
  expect(projects).toHaveLength(7)
})
