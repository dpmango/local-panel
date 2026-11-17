import { docs } from '../.source/server';
import { loader } from 'fumadocs-core/source';

export const source = loader({ baseUrl: '/', source: docs.toFumadocsSource() });
export { pageLocale } from './pages';
