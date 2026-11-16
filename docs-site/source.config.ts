import { readFileSync } from 'node:fs';
import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { pageSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';

export const docs = defineDocs({
  dir: '../docs',
  docs: {
    files: ['**/*.md'],
    schema: ({ path }) => pageSchema.extend({
      title: z.string().default(readFileSync(path, 'utf8').match(/^# (.+)$/m)?.[1] ?? 'Local Panel'),
      hero: z.object({
        text: z.string(),
        tagline: z.string(),
        actions: z.array(z.object({ text: z.string(), link: z.string() })),
      }).optional(),
      features: z.array(z.object({ title: z.string(), details: z.string() })).optional(),
    }),
  },
});

export default defineConfig();
