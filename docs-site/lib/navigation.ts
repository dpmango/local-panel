import type { Root } from 'fumadocs-core/page-tree';
import { source } from './source';

const english = ['guide/getting-started', 'guide/interface', 'guide/monitoring', 'guide/macos', 'guide/software', 'guide/troubleshooting'];
const russian = ['ru/getting-started', 'ru/guide', 'api', 'outreach-worker-tasks'];

export function navigation(locale: 'en' | 'ru'): Root {
  const pages = (paths: string[]) => paths.map(path => {
    const page = source.getPage(path.split('/'))!;
    return { type: 'page' as const, name: page.data.title, url: page.url };
  });
  return {
    name: 'Local Panel',
    children: [
      { type: 'separator', name: locale === 'ru' ? 'Руководство' : 'User guide' },
      ...pages(locale === 'ru' ? russian : english),
      ...(locale === 'en' ? [
        { type: 'separator' as const, name: 'Contributors' },
        ...pages(['guide/development', 'guide/publishing']),
      ] : []),
    ],
  };
}

export function alternatePage(slugs: string[], locale: 'en' | 'ru'): string {
  const path = slugs.join('/');
  if (locale === 'ru') {
    if (!path) return '/ru';
    return path === 'guide/getting-started' ? '/ru/getting-started' : '/ru/guide';
  }
  if (path === 'ru' || !path) return '/';
  return path === 'ru/getting-started' ? '/guide/getting-started' : '/guide/interface';
}
