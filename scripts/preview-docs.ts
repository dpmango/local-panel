import { realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const root = await realpath(resolve(import.meta.dir, '../docs/.vitepress/dist'));
const base = process.env.DOCS_BASE || '/';
if (!base.startsWith('/') || !base.endsWith('/') || base.includes('..') || /[?#\\]/.test(base)) {
  throw new Error('DOCS_BASE must be an absolute URL path with a trailing slash');
}
const args = process.argv.slice(2);
const port = args.length ? (args.length === 2 && args[0] === '--port' ? Number(args[1]) : NaN) : 4173;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Usage: bun run docs:preview [--port 4173]');

const server = Bun.serve({
  hostname: '127.0.0.1', port,
  async fetch(request) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    const url = new URL(request.url);
    if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(request.headers.get('host') ?? '')) return new Response('Forbidden', { status: 403 });
    if (base !== '/' && url.pathname === base.slice(0, -1)) return Response.redirect(url.origin + base, 302);
    if (!url.pathname.startsWith(base)) return new Response('Not found', { status: 404 });
    let pathname: string;
    try { pathname = decodeURIComponent(url.pathname.slice(base.length)); }
    catch { return new Response('Invalid path', { status: 400 }); }
    if (!pathname || pathname.endsWith('/')) pathname += 'index.html';
    else if (!pathname.split('/').at(-1)!.includes('.')) pathname += '.html';
    const path = await realpath(resolve(root, pathname)).catch(() => null);
    if (!path || !path.startsWith(root + sep)) return new Response('Not found', { status: 404 });
    const file = Bun.file(path);
    return new Response(request.method === 'HEAD' ? null : file, { headers: { 'Content-Type': file.type } });
  },
});
console.log(`Documentation preview: ${server.url.origin}${base}`);
process.once('SIGTERM', () => { server.stop(true); process.exit(0); });
process.once('SIGINT', () => { server.stop(true); process.exit(0); });
