import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Monitor } from './scanner.ts';
import { LogError, tailLog } from './logs.ts';
import type { ProjectConfig } from './types.ts';

const ROOT = resolve(import.meta.dir, '..');
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
export function allowedRequest(request: Request, port: number) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(request.headers.get('host') ?? new URL(request.url).host)) return false;
  if (!new URL(request.url).pathname.startsWith('/api/')) return true;
  const origin = request.headers.get('origin');
  return (!origin || hosts.some(h => origin === `http://${h}`)) && request.headers.get('sec-fetch-site') !== 'cross-site';
}
function json(data: unknown, status = 200) { return Response.json(data, { status, headers: SECURITY_HEADERS }); }

export async function startServer(port = 8480) {
  const config = JSON.parse(await readFile(resolve(ROOT, 'projects.json'), 'utf8')) as ProjectConfig[];
  const monitor = new Monitor(config);
  const server = Bun.serve({
    hostname: '127.0.0.1', port, idleTimeout: 30,
    async fetch(request, server) {
      if (!allowedRequest(request, server.port)) return json({ error: 'Доступ разрешён только из локальной панели' }, 403);
      if (request.method !== 'GET') return json({ error: 'Доступно только чтение' }, 405);
      const url = new URL(request.url);
      if (url.pathname === '/health') return json({ ok: true, name: 'Local Panel', version: '0.1.0' });
      if (url.pathname === '/api/snapshot') return json(monitor.snapshot);
      if (url.pathname === '/api/logs') {
        const source = monitor.logFiles.get(url.searchParams.get('source') ?? '');
        if (!source) return json({ error: 'Источник логов не найден. Выбери его в карточке проекта.' }, 404);
        try { return json(await tailLog(source, Number(url.searchParams.get('lines') ?? 200))); }
        catch (error) { return json({ error: error instanceof LogError ? error.message : 'Не удалось прочитать лог' }, error instanceof LogError ? error.status : 500); }
      }
      if (url.pathname === '/api/events') {
        server.timeout(request, 0);
        let publish: ((value: typeof monitor.snapshot) => void) | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            const cleanup = () => { if (publish) monitor.subscribers.delete(publish); };
            publish = value => {
              if (request.signal.aborted) { cleanup(); return; }
              if ((controller.desiredSize ?? 0) <= 0) return;
              try { controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(value)}\n\n`)); }
              catch { cleanup(); }
            };
            monitor.subscribers.add(publish);
            request.signal.addEventListener('abort', () => { cleanup(); try { controller.close(); } catch {} }, { once: true });
            publish(monitor.snapshot);
          },
          cancel() { if (publish) monitor.subscribers.delete(publish); },
        });
        return new Response(stream, { headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' } });
      }
      const staticFiles: Record<string, [string, string]> = {
        '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
        '/style.css': ['style.css', 'text/css; charset=utf-8'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
      };
      const file = staticFiles[url.pathname];
      if (file) return new Response(Bun.file(resolve(ROOT, 'public', file[0])), { headers: { ...SECURITY_HEADERS, 'Content-Type': file[1] } });
      return json({ error: 'Не найдено' }, 404);
    },
    error() { return json({ error: 'Внутренняя ошибка панели' }, 500); },
  });
  monitor.start();
  const stop = () => { monitor.stop(); server.stop(true); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  console.log(`Local Panel: http://127.0.0.1:${server.port}`);
  return { server, monitor, stop };
}

if (import.meta.main) await startServer();
