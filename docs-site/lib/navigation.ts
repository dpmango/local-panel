import type { Root } from 'fumadocs-core/page-tree'

import { pageGroups, type Locale } from './pages'
import { source } from './source'

export { alternatePage } from './pages'

export function navigation(locale: Locale): Root {
  const pages = (paths: string[]) =>
    paths.map((path) => {
      const page = source.getPage(path.split('/'))!
      return { type: 'page' as const, name: page.data.title, url: page.url }
    })
  return {
    name: 'Local Panel',
    children: pageGroups.flatMap((group) => [
      { type: 'separator' as const, name: group.title[locale] },
      ...pages(group.pages.map((page) => page[locale])),
    ]),
  }
}
