import { createMDX } from 'fumadocs-mdx/next';
import { basePath } from './base-path.mjs';

const withMDX = createMDX();

export default withMDX({
  output: 'export',
  basePath,
  env: { DOCS_BASE: basePath },
  images: { unoptimized: true },
  poweredByHeader: false,
});
