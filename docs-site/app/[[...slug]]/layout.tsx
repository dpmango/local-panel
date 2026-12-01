import type { ReactNode } from 'react'
import { DocsLayout } from 'fumadocs-ui/layouts/docs'

import { Provider } from '@/components/provider'

import { alternatePage, navigation } from '@/lib/navigation'
import { pageLocale } from '@/lib/source'

import '../global.css'

export default async function Layout({
  params,
  children,
}: {
  params: Promise<{ slug?: string[] }>
  children: ReactNode
}) {
  const { slug = [] } = await params
  const locale = pageLocale(slug)
  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <Provider locale={locale} alternate={alternatePage(slug, locale === 'en' ? 'ru' : 'en')}>
          <DocsLayout
            tree={navigation(locale)}
            nav={{ title: 'Local Panel', url: locale === 'ru' ? '/ru' : '/' }}
          >
            {children}
          </DocsLayout>
        </Provider>
      </body>
    </html>
  )
}
