import { expect, test } from 'bun:test';
import { buildResourceChart, retainResourcePeaks } from '../web/lib/charts.ts';

const from = '2026-11-12T00:00:00Z',
  to = '2026-11-12T01:00:00Z';
const live = (cpuPercent, memoryBytes) => ({ cpuPercent, memoryBytes, observedAt: from });

test('project live records survive lower readings, retain CPU/RAM independently and reset on project change', () => {
  const data = {
    from,
    to,
    series: [{ projectId: 'one', points: [], peaks: { cpuPercent: { value: 100, at: from } } }],
  };
  let seen = retainResourcePeaks(null, 'one', live(200, 500));
  seen = retainResourcePeaks(seen, 'one', live(20, 1500));
  const chart = buildResourceChart(
    data,
    'one',
    undefined,
    'cpuPercent',
    'maxCpuPercent',
    live(20, 1500),
    500,
    false,
    seen.peaks
  );
  expect(chart.peak.value).toBe(200);
  expect(seen.peaks.memoryBytes.value).toBe(1500);
  expect(data.series[0].peaks.cpuPercent.value).toBe(100);
  expect(retainResourcePeaks(seen, 'two', live(5, 20))).toEqual({
    projectId: 'two',
    peaks: { cpuPercent: { value: 5, at: from }, memoryBytes: { value: 20, at: from } },
  });
});

test('resource lines leave gaps in observation and ignore unknown readings', () => {
  const point = (minute, status = 'running') => ({
    at: new Date(Date.parse(from) + minute * 60000).toISOString(),
    status,
    cpuPercent: 10,
  });
  const data = {
    from,
    to,
    bucketMs: 60000,
    series: [{ projectId: 'one', points: [point(0), point(1), point(2, 'unknown'), point(4)] }],
  };
  const chart = buildResourceChart(
    data,
    'one',
    undefined,
    'cpuPercent',
    'maxCpuPercent',
    null,
    500
  );
  expect(chart.segments.map((segment) => segment.points.length)).toEqual([2, 1]);
  expect(chart.visible).toHaveLength(3);
});
