import { resolve } from 'node:path';
import { history, intervalMs, logs, registry, snapshot, usage } from './fixtures.ts';
import { software } from './software.ts';
import { DEFAULT_HTTP_PROBE_INTERVAL_MS, type NotificationReport } from '../../src/types.ts';
import { isAiUsagePeriod } from '../../src/usage.ts';

const root = resolve(import.meta.dir, '../..');
const port = 8481;
const host = `127.0.0.1:${port}`;
const notification: NotificationReport = { available: false, enabled: false, lastSubmittedAt: null, error: null };

export async function demoHandler(dist = resolve(root, 'dist')) {
  const entry = Bun.file(resolve(dist, 'index.html'));
  if (!await entry.exists()) throw new Error('Build Local Panel first with bun run build.');
  const banner = '<div class="demo-banner">Demo workspace · Sample data · Read only</div>';
  const html = (await entry.text()).replace('<body>', `<body>${banner}`);
  const css = (await Bun.file(resolve(root, 'public/style.css')).text()) +
    '\n.demo-banner{padding:5px 16px;text-align:center;background:#29394e;color:#cdddf2;font-size:12px}';
  const assets = new Map([
    ['/favicon.svg', Bun.file(resolve(root, 'public/favicon.svg'))],
    ['/app.js', Bun.file(resolve(dist, 'app.js'))],
  ]);

  return (request: Request): Response => {
    const origin = request.headers.get('origin');
    if (request.headers.get('host') !== host || (origin && origin !== `http://${host}`)) {
      return new Response(null, { status: 403 });
    }
    if (request.method !== 'GET') return Response.json({ error: 'The demo is read only.' }, { status: 405 });
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/') return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (pathname === '/style.css') return new Response(css, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
    const asset = assets.get(pathname);
    if (asset) return new Response(asset);
    switch (pathname) {
      case '/api/session': return Response.json({ csrfToken: '' });
      case '/api/notifications': return Response.json(notification);
      case '/api/monitoring': return Response.json({ intervalMs, httpProbeIntervalMs: DEFAULT_HTTP_PROBE_INTERVAL_MS });
      case '/api/snapshot': return Response.json(snapshot());
      case '/api/projects': return Response.json(registry());
      case '/api/history': return Response.json(history(searchParams));
      case '/api/logs': return Response.json(logs(searchParams));
      case '/api/software': return Response.json(software());
      case '/api/ai-usage': {
        const period = searchParams.get('period') ?? 'month';
        if (!isAiUsagePeriod(period)) return Response.json({ error: 'Expected week, month, quarter or year.' }, { status: 400 });
        return Response.json(usage(period));
      }
    }
    if (pathname.startsWith('/demo/health/')) {
      const id = pathname.slice('/demo/health/'.length);
      const probe = snapshot().projects.flatMap(project => project.services).find(service => service.id === id)?.probe;
      if (probe) return Response.json({ demo: true, ...probe }, { status: probe.error ? 503 : 200 });
    }
    return new Response('Not found', { status: 404 });
  };
}

if (import.meta.main) {
  const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: await demoHandler() });
  console.log(`Local Panel demo: ${server.url.origin}`);
}
