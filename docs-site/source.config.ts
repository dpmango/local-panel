import { readFileSync } from 'node:fs'
import { pageSchema } from 'fumadocs-core/source/schema'
import { defineConfig, defineDocs } from 'fumadocs-mdx/config'
import { z } from 'zod'

import { remarkDetails } from './lib/remark-details'

export const docs = defineDocs({
  dir: '../docs',
  docs: {
    files: ['index.md', 'api.md', 'worker-tasks.md', 'guide/**/*.md', 'ru/**/*.md'],
    schema: ({ path }) =>
      pageSchema.extend({
        title: z
          .string()
          .default(readFileSync(path, 'utf8').match(/^# (.+)$/m)?.[1] ?? 'Local Panel'),
        hero: z
          .object({
            text: z.string(),
            tagline: z.string(),
            actions: z.array(z.object({ text: z.string(), link: z.string() })),
          })
          .optional(),
        features: z.array(z.object({ title: z.string(), details: z.string() })).optional(),
      }),
  },
})

export default defineConfig({ mdxOptions: { remarkPlugins: [remarkDetails] } })
