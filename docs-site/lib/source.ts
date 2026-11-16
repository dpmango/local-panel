import { docs } from '../.source/server';
import { loader } from 'fumadocs-core/source';

export const source = loader({ baseUrl: '/', source: docs.toFumadocsSource() });

export function pageLocale(slugs: string[] = []): 'en' | 'ru' {
  return slugs[0] === 'ru' || ['api', 'outreach-worker-tasks'].includes(slugs[0]) ? 'ru' : 'en';
}
