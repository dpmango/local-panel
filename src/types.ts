export type Endpoint = { port: number; addresses: string[]; scope: 'local' | 'network' };
export type LogSource = { id: string; label: string };
export type Probe = { code: number | null; latencyMs: number | null; error: string | null };
export type Expected = 'running' | 'stopped' | 'manual';
export type Issue = { id: string; projectId: string; serviceId: string; level: 'warning' | 'error'; message: string; since: string };
export type Activity = { state: 'ok' | 'stale' | 'unknown' | 'not-configured'; heartbeatAt: string | null; lastSuccessAt: string | null; detail: string };
export type ActivityConfig = { heartbeat?: string; heartbeatField?: string; maxAgeSeconds?: number; successLog?: string; successContains?: string };
export type Service = {
  id: string; name: string; kind: string; runtime: string;
  status: 'responding' | 'listening' | 'running' | 'stopped' | 'unavailable' | 'unknown';
  pids: number[]; endpoints: Endpoint[]; cpuPercent: number; memoryBytes: number;
  uptime: string | null; url: string | null; probe: Probe | null; logs: LogSource[];
  expected?: Expected; activity?: Activity; issues?: Issue[];
  control?: { available: boolean; label: string | null; reason: string | null };
};
export type Project = {
  id: string; name: string; path: string; stack: string[];
  source: 'configured' | 'discovered'; temporary: boolean;
  status: 'running' | 'partial' | 'stopped' | 'unknown';
  cpuPercent: number; memoryBytes: number; services: Service[];
  favorite?: boolean; hidden?: boolean; group?: string; quiet?: boolean; issues?: Issue[]; lastSeenAt?: string | null;
};
export type Port = Endpoint & {
  id: string; pids: number[]; process: string;
  projectId: string | null; projectName: string | null; serviceId: string | null;
  category: 'project' | 'infrastructure' | 'system'; temporary: boolean;
};
export type Snapshot = {
  scannedAt: string | null; intervalMs: number; scanning: boolean; error: string | null;
  projects: Project[]; ports: Port[];
  issues?: Issue[]; resumedAt?: string | null; historySince?: string | null;
};
export type ServiceConfig = {
  id: string; name: string; kind: string; runtime: string;
  launchd?: string; port?: number; url?: string; probe?: string; logs?: string[];
  expected?: Expected; control?: boolean; activity?: ActivityConfig;
};
export type ProjectConfig = {
  id: string; name: string; path: string; stack: string[]; services: ServiceConfig[];
  source?: 'configured' | 'discovered'; favorite?: boolean; hidden?: boolean; group?: string; quiet?: boolean;
};
export type Registry = { revision: number; projects: ProjectConfig[] };
export type PanelEvent = { id: number; at: string; projectId: string | null; serviceId: string | null; kind: string; level: 'info' | 'warning' | 'error'; message: string };
export type HistoryPoint = { at: string; cpuPercent: number; memoryBytes: number; status: string };
export type History = { since: string | null; from: string; to: string; series: { projectId: string; name: string; points: HistoryPoint[] }[]; events: PanelEvent[] };
export type LogEntry = { id: string; source: string; label: string; serviceId: string; serviceName: string; at: string | null; fileUpdatedAt: string; level: 'info' | 'warn' | 'error' | 'unknown'; text: string };
export type ProjectLog = { projectId: string; entries: LogEntry[]; truncated: boolean; updatedAt: string; errors: { source: string; error: string }[] };
export type ControlResult = { operationId: string; action: 'start' | 'stop' | 'restart'; status: 'done'; message: string; projectId: string; serviceId: string; expected: Expected; expectedLabel?: string };
export type ControlOutcome = ControlResult | { operationId: string; action: 'start' | 'stop' | 'restart'; status: 'pending' | 'failed'; message: string; statusCode: number; projectId: string; serviceId: string; expectedLabel?: string };
