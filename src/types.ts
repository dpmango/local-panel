export type Endpoint = { port: number; addresses: string[]; scope: 'local' | 'network' };
export type LogSource = { id: string; label: string };
export type Probe = { code: number | null; latencyMs: number | null; error: string | null };
export type Service = {
  id: string; name: string; kind: string; runtime: string;
  status: 'responding' | 'listening' | 'running' | 'stopped' | 'unavailable' | 'unknown';
  pids: number[]; endpoints: Endpoint[]; cpuPercent: number; memoryBytes: number;
  uptime: string | null; url: string | null; probe: Probe | null; logs: LogSource[];
};
export type Project = {
  id: string; name: string; path: string; stack: string[];
  source: 'configured' | 'discovered'; temporary: boolean;
  status: 'running' | 'partial' | 'stopped' | 'unknown';
  cpuPercent: number; memoryBytes: number; services: Service[];
};
export type Port = Endpoint & {
  id: string; pids: number[]; process: string;
  projectId: string | null; projectName: string | null; serviceId: string | null;
  category: 'project' | 'infrastructure' | 'system'; temporary: boolean;
};
export type Snapshot = {
  scannedAt: string | null; intervalMs: number; scanning: boolean; error: string | null;
  projects: Project[]; ports: Port[];
};
export type ServiceConfig = {
  id: string; name: string; kind: string; runtime: string;
  launchd?: string; port?: number; url?: string; probe?: string; logs?: string[];
};
export type ProjectConfig = {
  id: string; name: string; path: string; stack: string[]; services: ServiceConfig[];
};
