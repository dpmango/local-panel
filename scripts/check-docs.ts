import { readdir, readFile, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'

import { basePath } from '../docs-site/base-path.mjs'
import { alternatePage, pageLocale, pagePairs } from '../docs-site/lib/pages'

const root = resolve(import.meta.dir, '../docs-site/out')
const docs = resolve(import.meta.dir, '../docs')
const origin = 'https://docs.local'
const errors: string[] = []
const pages = new Map<string, { html: string; ids: Set<string> }>()

async function markdownFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries
      .filter(
        (entry) =>
          !entry.name.startsWith('.') && !(directory === docs && entry.name === 'internal'),
      )
      .map(async (entry) => {
        const path = resolve(directory, entry.name)
        return entry.isDirectory() ? markdownFiles(path) : entry.name.endsWith('.md') ? [path] : []
      }),
  )
  return files.flat()
}

for (const file of await markdownFiles(docs)) {
  const path = relative(docs, file)
    .replace(/\.md$/, '')
    .replace(/(^|\/)index$/, '')
  const url = `${basePath}/${path}`
  const output = resolve(root, path ? `${path.replace(/\/$/, '')}.html` : 'index.html')
  const html = await readFile(output, 'utf8')
  const markdown = await readFile(file, 'utf8')
  if (markdown.includes('<details>') && !html.includes('<details'))
    errors.push(`${url}: technical details were not rendered as disclosures`)
  const lang = pageLocale(path.replace(/\/$/, '').split('/').filter(Boolean))
  if (!html.includes(`<html lang="${lang}"`)) errors.push(`${url}: wrong HTML language`)
  if (!html.includes('id="nd-page"') || (html.match(/<h1\b/g) ?? []).length !== 1)
    errors.push(`${url}: missing prerendered document or unique title`)
  pages.set(url.replace(/\/$/, '') || '/', {
    html,
    ids: new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1])),
  })
}

const registered = new Set(pagePairs.flatMap((pair) => [pair.en, pair.ru]))
for (const pair of pagePairs) {
  for (const locale of ['en', 'ru'] as const) {
    const path = pair[locale]
    if (!pages.has(`${basePath}/${path}`.replace(/\/$/, '') || '/'))
      errors.push(`Missing ${locale} translation: ${path}`)
    const target = alternatePage(path.split('/').filter(Boolean), locale === 'en' ? 'ru' : 'en')
    if (target !== '/' + pair[locale === 'en' ? 'ru' : 'en'])
      errors.push(`Wrong translation target: ${path}`)
  }
}
for (const path of pages.keys()) {
  const relativePath = path.slice(basePath.length).replace(/^\//, '')
  if (!registered.has(relativePath)) errors.push(`Unpaired documentation page: ${relativePath}`)
}
if (pages.size !== registered.size)
  errors.push('Documentation languages must have matching page sets')

for (const [path, page] of pages) {
  for (const match of page.html.matchAll(
    /<(?:a|link|script|img|video)\b[^>]*\b(?:href|src)="([^"]+)"/g,
  )) {
    const href = match[1].replaceAll('&amp;', '&')
    const url = new URL(href, origin + path)
    if (url.origin !== origin) continue
    if (url.pathname !== basePath && !url.pathname.startsWith(basePath + '/')) {
      errors.push(`${path}: missing base path in ${href}`)
      continue
    }
    const target = url.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/'
    const targetPage = pages.get(target)
    if (targetPage) {
      const id = decodeURIComponent(url.hash.slice(1))
      if (id && !targetPage.ids.has(id)) errors.push(`${path}: missing anchor ${href}`)
    } else {
      const exists = await stat(
        resolve(root, decodeURIComponent(url.pathname.slice(basePath.length + 1))),
      ).catch(() => null)
      if (!exists?.isFile()) errors.push(`${path}: missing target ${href}`)
    }
  }
}

const index = JSON.parse(await readFile(resolve(root, 'search.json'), 'utf8'))
if (index.type !== 'advanced' || index.i18n !== true)
  errors.push('Search must export an advanced index with locale filtering')
if (await stat(resolve(root, 'internal')).catch(() => null))
  errors.push('Internal documentation reached the public export')
if (errors.length) throw new Error(errors.join('\n'))
console.log(
  `Static documentation verified: ${pages.size} pages, rendered HTML, locales, links, anchors, assets and search index (${basePath || '/'}).`,
)
