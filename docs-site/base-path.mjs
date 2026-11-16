const base = process.env.DOCS_BASE || '/';
if (!base.startsWith('/') || !base.endsWith('/') || base.includes('..') || /[?#\\]/.test(base)) {
  throw new Error('DOCS_BASE must be an absolute URL path with a trailing slash');
}

export const basePath = base === '/' ? '' : base.slice(0, -1);
