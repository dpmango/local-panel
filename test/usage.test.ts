import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, setSystemTime, test } from 'bun:test'

import { demoHandler } from '../scripts/demo/server.ts'
import { AI_USAGE_PERIOD_DAYS, AI_USAGE_PERIODS, type AiUsageReport } from '../src/types.ts'
import {
  AiUsage,
  summarizeCodeburnDaily,
  summarizeCodeburnModels,
  versionAtLeast,
} from '../src/usage.ts'

test('summarizes codeburn models by tool with token and cost totals', () => {
  const period = summarizeCodeburnModels([
    {
      provider: 'codex',
      providerDisplayName: 'Codex',
      model: 'gpt-6-astra',
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheWriteTokens: 5,
      totalTokens: 155,
      calls: 2,
      costUSD: 1.23456789,
      savingsUSD: 0,
    },
    {
      provider: 'dsh',
      providerDisplayName: 'DeepSeek Harness',
      model: 'deepseek-flash',
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 20,
      calls: 3,
      costUSD: 0.5,
      savingsUSD: 0.25,
    },
    {
      provider: 'local',
      model: 'llama3.1',
      inputTokens: 40,
      outputTokens: 10,
      totalTokens: 50,
      calls: 1,
      costUSD: 0,
    },
    {
      provider: 'dsh',
      model: 'empty',
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      calls: 0,
      costUSD: 0,
    },
    {
      provider: 'codex',
      model: 'invalid',
      inputTokens: -1,
      totalTokens: 3.5,
      calls: -2,
      costUSD: 'nope',
    },
    null,
  ])
  expect(period.tokens).toEqual({
    input: 150,
    output: 35,
    cacheRead: 50,
    cacheWrite: 5,
    total: 240,
  })
  expect(period.costUSD).toBe(1.734568)
  expect(period.savingsUSD).toBe(0.25)
  expect(period.calls).toBe(6)
  expect(period.tools.map((tool) => tool.id)).toEqual(['codex', 'dsh', 'local'])
  expect(period.tools.find((tool) => tool.id === 'dsh')).toEqual({
    id: 'dsh',
    name: 'DeepSeek Harness',
    tokens: 35,
    costUSD: 0.5,
    savingsUSD: 0.25,
    calls: 3,
  })
  expect(period.models.map((model) => [model.name, model.tokens])).toEqual([
    ['gpt-6-astra', 155],
    ['llama3.1', 50],
    ['deepseek-flash', 35],
  ])
})

test('keeps only the top three models and merges the same model across providers', () => {
  const rows = [
    {
      provider: 'codex',
      model: 'shared',
      modelDisplayName: 'Shared',
      totalTokens: 60,
      costUSD: 2,
      calls: 1,
    },
    {
      provider: 'claude',
      model: 'shared',
      modelDisplayName: 'Shared',
      totalTokens: 40,
      costUSD: 1,
      calls: 2,
    },
    { provider: 'dsh', model: 'second', totalTokens: 50, costUSD: 1, calls: 1 },
    { provider: 'local', model: 'third', totalTokens: 30, costUSD: 0, calls: 1 },
    { provider: 'local', model: 'fourth', totalTokens: 10, costUSD: 0, calls: 1 },
  ]
  const period = summarizeCodeburnModels(rows)
  expect(period.models.map((model) => [model.name, model.tokens, model.calls])).toEqual([
    ['Shared', 100, 3],
    ['second', 50, 1],
    ['third', 30, 1],
  ])
})

test('reads per-day tokens from the codeburn daily cache', () => {
  const days = summarizeCodeburnDaily([
    {
      date: '2026-11-20',
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 2,
      cacheWriteTokens: 1,
      cost: 0.1234567,
      calls: 3,
    },
    {
      date: '2026-11-21',
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cost: 1,
    },
    { date: 'bad', inputTokens: 10 },
    null,
  ])
  expect(days).toEqual([
    { date: '2026-11-20', tokens: 18, costUSD: 0.123457, calls: 3 },
    { date: '2026-11-21', tokens: 0, costUSD: 1, calls: 0 },
  ])
  expect(summarizeCodeburnDaily(null)).toEqual([])
})

test('rejects unexpected codeburn output instead of reporting zero usage', () => {
  expect(() => summarizeCodeburnModels(null)).toThrow()
  expect(() => summarizeCodeburnModels({})).toThrow()
})

test('compares codeburn versions for DSH v4 support', () => {
  expect(versionAtLeast('0.9.28', '0.9.28')).toBe(true)
  expect(versionAtLeast('0.9.28-beta', '0.9.28')).toBe(true)
  expect(versionAtLeast('0.9.27', '0.9.28')).toBe(false)
  expect(versionAtLeast('0.10.0', '0.9.28')).toBe(true)
  expect(versionAtLeast('1.0.0', '0.9.28')).toBe(true)
  expect(versionAtLeast(null, '0.9.28')).toBe(false)
})

test('reads full model reports for exact calendar ranges and invalidates yesterday’s today report', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panel-usage-'))
  const cli = join(dir, 'codeburn')
  const env = {
    CODEBURN_BIN: process.env.CODEBURN_BIN,
    CODEBURN_CACHE_DIR: process.env.CODEBURN_CACHE_DIR,
  }
  const usage = new AiUsage()
  try {
    await writeFile(
      cli,
      `#!/bin/sh
printf '%s\n' "$*" >> "$CODEBURN_CACHE_DIR/commands"
case "$*" in
  'status --format json')
    printf '%s\n' '{"complete":true,"lastComputedDate":"2026-11-20","days":[{"date":"2026-11-20","inputTokens":400}]}' > "$CODEBURN_CACHE_DIR/daily-cache.json"
    ;;
  'models --from 2026-11-22 --to 2026-11-22 --min-cost 0 --format json') printf '[]\n' ;;
  'models --from 2026-11-08 --to 2026-11-14 --min-cost 0 --format json') printf '[{"totalTokens":125}]\n' ;;
  'models --from 2026-09-24 --to 2026-10-23 --min-cost 0 --format json') exit 1 ;;
  'models --from '*" --min-cost 0 --format json") printf '[{"model":"Free","totalTokens":500,"costUSD":0}]\n' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 },
    )
    process.env.CODEBURN_BIN = cli
    process.env.CODEBURN_CACHE_DIR = dir
    setSystemTime(new Date(2026, 10, 21, 23, 57))
    await usage.refresh('week')
    const week = usage.reportValue('week')
    expect(week.usage?.models[0]?.tokens).toBe(500)
    expect(week.previousTokens).toBe(125)
    expect(week.daily.map((day) => [day.date, day.tokens])).toEqual([
      ['2026-11-20', 400],
      ['2026-11-21', 500],
    ])

    setSystemTime(new Date(2026, 10, 21, 23, 58))
    await usage.refresh('year')
    expect(usage.reportValue('week').refreshedAt).toBe(week.refreshedAt)
    expect(usage.reportValue('year').refreshedAt).not.toBe(week.refreshedAt)
    await usage.refresh('week')

    setSystemTime(new Date(2026, 10, 22, 0, 1))
    const rollover = usage.reportValue('week')
    expect(rollover.today).toBeNull()
    expect(rollover.previousTokens).toBeNull()
    expect(rollover.daily.some((day) => day.date >= '2026-11-21')).toBe(false)
    await usage.refresh('week')
    expect(usage.reportValue('week').today?.tokens.total).toBe(0)
    expect(usage.reportValue('week').daily.at(-1)).toEqual({
      date: '2026-11-22',
      tokens: 0,
      costUSD: 0,
      calls: 0,
    })
    await usage.refresh('month')
    expect(usage.reportValue('month')).toMatchObject({
      status: 'ready',
      errorCode: null,
      previousTokens: null,
    })
    await usage.refresh('quarter')

    const commands = (await readFile(join(dir, 'commands'), 'utf8')).trim().split('\n')
    expect(commands.filter((command) => command.startsWith('status'))).toHaveLength(2)
    expect(
      commands.filter((command) => command.includes('--from 2026-11-08 --to 2026-11-14')),
    ).toHaveLength(1)
    expect(commands).toEqual(
      expect.arrayContaining([
        'models --from 2026-11-15 --to 2026-11-21 --min-cost 0 --format json',
        'models --from 2025-11-22 --to 2026-11-21 --min-cost 0 --format json',
        'models --from 2024-11-22 --to 2025-11-21 --min-cost 0 --format json',
        'models --from 2026-10-24 --to 2026-11-22 --min-cost 0 --format json',
        'models --from 2026-08-25 --to 2026-11-22 --min-cost 0 --format json',
      ]),
    )
  } finally {
    usage.stop()
    setSystemTime()
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  }
})

test('demo returns a complete usage report for every period', async () => {
  const handler = await demoHandler(join(import.meta.dir, '../web'))
  const request = (query: string) =>
    handler(
      new Request(`http://127.0.0.1:8481/api/ai-usage${query}`, {
        headers: { Host: '127.0.0.1:8481' },
      }),
    )
  for (const period of AI_USAGE_PERIODS) {
    const response = request(`?period=${period}`)
    expect(response.status).toBe(200)
    const report = (await response.json()) as AiUsageReport
    expect(report.period).toBe(period)
    expect(report.usage?.models).toHaveLength(3)
    expect(report.previousTokens).toBeGreaterThan(0)
    expect(report.daily).toHaveLength(365)
    expect(report.daily.some((day) => day.tokens === 0)).toBe(true)
    expect(report.usage?.tokens.total).toBe(
      report.daily
        .slice(-AI_USAGE_PERIOD_DAYS[period])
        .reduce((total, day) => total + day.tokens, 0),
    )
    expect(report.today?.tokens.total).toBe(report.daily.at(-1)?.tokens)
  }
  expect(((await request('').json()) as AiUsageReport).period).toBe('month')
  expect(request('?period=today').status).toBe(400)
})
