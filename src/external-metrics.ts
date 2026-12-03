import type { ExternalPrometheusConfig } from './types.ts'

export const METRICS_SEPARATOR = '\n__local_panel_prometheus__\n'

export function prometheusCommand(config: ExternalPrometheusConfig) {
  const selector = `{job="node",instance=${JSON.stringify(config.instance)}`
  const hostLabels = selector + '}'
  const coreCount = `count(node_cpu_seconds_total${selector},mode="idle"})`
  const idle = `avg(rate(node_cpu_seconds_total${selector},mode="idle"}[5m]))`
  const iowait = `avg(rate(node_cpu_seconds_total${selector},mode="iowait"}[5m]))`
  const memoryTotal = `node_memory_MemTotal_bytes${hostLabels}`
  const measure = (name: string, expression: string) =>
    `label_replace((${expression}), "measure", "${name}", "__name__", ".*")`
  const terms = [
    measure('cpu_count', coreCount),
    measure('cpu', `100 * (1 - ${idle} - ${iowait})`),
    measure('ram_used', `${memoryTotal} - node_memory_MemAvailable_bytes${hostLabels}`),
    measure('ram_total', memoryTotal),
  ]
  if (config.servicePrefix) {
    const prefix = config.servicePrefix
    const fresh = `on(instance, job) (time() - ${prefix}_metrics_last_run_timestamp_seconds${hostLabels} < 75)`
    terms.push(
      measure('unit_ram', `${prefix}_service_working_set_bytes${hostLabels} and ${fresh}`),
      measure(
        'unit_cpu',
        `(100 * rate(${prefix}_service_cpu_seconds_total${hostLabels}[5m]) / scalar(${coreCount})) and ${fresh}`,
      ),
    )
  }
  const query = `(${terms.join(' or ')}) and on() (up${hostLabels} == 1)`
  const params = new URLSearchParams({ query, lookback_delta: '75s', timeout: '1s', limit: '100' })
  return `/usr/bin/curl -qfs --noproxy '*' --max-time 2 'http://127.0.0.1:${config.port}/api/v1/query?${params}'`
}

export function parsePrometheusMetrics(output: string) {
  const values = new Map<string, number>()
  if (output) {
    try {
      const { status, data } = JSON.parse(output)
      if (status === 'success' && data?.resultType === 'vector' && Array.isArray(data.result)) {
        for (const sample of data.result) {
          const measure = sample?.metric?.measure
          const label = sample?.metric?.service
          const reading = sample?.value?.[1]
          const value = typeof reading === 'string' && reading ? Number(reading) : NaN
          if (typeof measure === 'string' && Number.isFinite(value))
            values.set(
              typeof label === 'string' ? `${measure}:${label}` : measure,
              Math.max(0, value),
            )
        }
      }
    } catch {}
  }
  return {
    host: {
      cpuCount: values.get('cpu_count') ?? null,
      cpuPercent: values.get('cpu') ?? null,
      usedMemoryBytes: values.get('ram_used') ?? null,
      totalMemoryBytes: values.get('ram_total') ?? null,
    },
    unit(label: string) {
      return {
        workingSetBytes: values.get(`unit_ram:${label}`),
        cpuPercent: values.get(`unit_cpu:${label}`),
      }
    },
  }
}
