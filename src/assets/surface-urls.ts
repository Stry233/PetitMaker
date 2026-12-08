import { byBasename } from './by-basename';

const modules = import.meta.glob('./surfaces/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const urls = byBasename(modules, '.png');

export const surfaceUrl = (name: string): string | undefined => urls.get(name);
