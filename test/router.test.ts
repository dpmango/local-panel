import { expect, test } from 'bun:test';
import { formatRoute, parseRoute, routeDefaults } from '../web/router.ts';

test('URLs round-trip the selected project, service, log source, filters and chart periods', () => {
  const route = {
    ...routeDefaults,
    view: 'projects',
    projectId: 'проект / one',
    serviceId: 'one:worker',
    sourceId: 'one:worker:log',
    projectFilter: 'archive',
    hours: 168,
    workerHours: 24,
    logLevel: 'warning',
  };
  expect(parseRoute(formatRoute(route))).toEqual(route);
  expect(formatRoute(route)).not.toContain('проект / one');
});

test('history, software and ports restore their own parameters without carrying unrelated state', () => {
  const history = { ...routeDefaults, view: 'history', projectId: 'one', hours: 720, historyActions: true };
  expect(parseRoute(formatRoute(history))).toEqual(history);
  const software = {
    ...routeDefaults,
    view: 'software',
    scope: 'one',
    filter: 'risk',
    query: 'CVE-2026 + node',
  };
  expect(parseRoute(formatRoute(software))).toEqual(software);
  const ports = { ...routeDefaults, view: 'ports', portCategory: 'project', portQuery: '8480' };
  expect(parseRoute(formatRoute(ports))).toEqual(ports);
  expect(formatRoute(parseRoute('#/settings?section=monitoring'))).toBe('#/settings');
  const ai = { ...routeDefaults, view: 'ai', usagePeriod: 'year' };
  expect(parseRoute(formatRoute(ai))).toEqual(ai);
  expect(formatRoute(ai)).toBe('#/ai?usage=year');
  expect(parseRoute('#/ai').view).toBe('ai');
  expect(formatRoute({ ...routeDefaults, view: 'ai', query: 'ignored' })).toBe('#/ai');
  expect(formatRoute({ ...software, sourceId: 'private-log-id' })).not.toContain('private-log-id');
});

test('unknown routes and invalid enums or periods have safe defaults', () => {
  expect(parseRoute('#/missing').view).toBe('dashboard');
  expect(
    parseRoute('#/projects?hours=NaN&worker-hours=0&projects=missing&level=invalid')
  ).toMatchObject({ hours: 1, workerHours: 1, projectFilter: 'active', logLevel: 'all' });
  expect(parseRoute('#/software?filter=invalid').filter).toBe('all');
  expect(parseRoute('#/ai?usage=decade').usagePeriod).toBe('month');
  expect(parseRoute('#/history?actions=invalid').historyActions).toBe(false);
  expect(parseRoute('#/ports?category=invalid').portCategory).toBe('all');
  expect(formatRoute(routeDefaults)).toBe('#/dashboard');
});
