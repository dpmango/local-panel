import { createSearchAPI } from 'fumadocs-core/search/server'

import { pageLocale, source } from '@/lib/source'

export const dynamic = 'force-static'

export const { staticGET: GET } = createSearchAPI('advanced', {
  localeFilter: true,
  indexes: source.getPages().map((page) => ({
    id: page.url,
    url: page.url,
    title: page.data.title,
    description: page.data.description,
    structuredData: page.data.structuredData,
    locale: pageLocale(page.slugs),
  })),
})
