import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page'
import defaultComponents, { createRelativeLink } from 'fumadocs-ui/mdx'

import { source } from '@/lib/source'

export const dynamicParams = false
export function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug?: string[] }>
}): Promise<Metadata> {
  const { slug = [] } = await params
  const page = source.getPage(slug)
  return {
    title:
      page && page.data.title !== 'Local Panel'
        ? `${page.data.title} | Local Panel`
        : 'Local Panel',
    description: page?.data.hero?.tagline ?? page?.data.description,
  }
}

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params
  const page = source.getPage(slug)
  if (!page) notFound()
  const Content = page.data.body
  const DocLink = createRelativeLink(source, page, ({ href, children, ...props }) => {
    if (href?.startsWith('../public/showcase/') && href.endsWith('.mp4')) {
      const src = `${process.env.DOCS_BASE}/${href.slice('../public/'.length)}`
      const overview = href.endsWith('/dashboard.mp4')
      return (
        <video
          controls
          playsInline
          preload="metadata"
          width={overview ? 960 : 480}
          className="max-w-full rounded-lg"
          src={src}
          poster={overview ? `${process.env.DOCS_BASE}/showcase/dashboard.jpg` : undefined}
          aria-label={typeof children === 'string' ? children : undefined}
        >
          <a href={src}>{children}</a>
        </video>
      )
    }
    return (
      <defaultComponents.a href={href} {...props}>
        {children}
      </defaultComponents.a>
    )
  })
  const hero = page.data.hero
  const titleAnchor = page.data.toc.find((item) => item.depth === 1)?.url.slice(1)
  return (
    <DocsPage toc={page.data.toc.filter((item) => item.depth > 1)}>
      <DocsTitle id={titleAnchor ? decodeURIComponent(titleAnchor) : undefined}>
        {hero?.text ?? page.data.title}
      </DocsTitle>
      <DocsDescription>{hero?.tagline ?? page.data.description}</DocsDescription>
      {hero && (
        <div className="mb-8 flex flex-wrap gap-3">
          {hero.actions.map((action, index) => (
            <Link
              key={action.link}
              href={action.link}
              className={
                index === 0
                  ? 'bg-fd-primary text-fd-primary-foreground rounded-lg px-5 py-3 text-sm font-medium'
                  : 'rounded-lg border px-5 py-3 text-sm font-medium'
              }
            >
              {action.text}
            </Link>
          ))}
        </div>
      )}
      {page.data.features && (
        <div className="mb-8 grid gap-4 md:grid-cols-3">
          {page.data.features.map((feature) => (
            <div key={feature.title} className="rounded-xl border p-5">
              <h2 className="mb-2 font-semibold">{feature.title}</h2>
              <p className="text-fd-muted-foreground text-sm">{feature.details}</p>
            </div>
          ))}
        </div>
      )}
      <DocsBody>
        <Content components={{ ...defaultComponents, h1: () => null, a: DocLink }} />
      </DocsBody>
    </DocsPage>
  )
}
