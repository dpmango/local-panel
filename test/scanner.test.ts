import { expect, test } from 'bun:test';
import { descendants, parseListeners, parseProcesses } from '../src/scanner.ts';

test('inherited socket preserves both PIDs but removes duplicate lsof records', () => {
  const sockets = parseListeners('p100\ncpython\nn127.0.0.1:8048\nn127.0.0.1:8048\np101\ncpython\nn127.0.0.1:8048\n');
  expect(sockets.map(s => s.pid)).toEqual([100, 101]);
  const ps = parseProcesses('100 1 0.0 1000 01:00 /bin/python\n101 100 2.0 2000 00:30 /bin/python\n102 1 0.0 500 00:20 /bin/bun');
  expect(descendants(100, ps)).toEqual([100, 101]);
  expect(descendants(999, ps)).toEqual([]);
});
