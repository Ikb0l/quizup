import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

type Tree = { [key: string]: string | number | boolean | null | Tree | unknown[] };
const object = (value: unknown): value is Tree => !!value && typeof value === 'object' && !Array.isArray(value);
/** Include only missing keys from the other language, preserving i18next's lookup order. */
export function missingResources(source: Tree, available: Tree): Tree {
  const result: Tree = {};
  for (const key of Object.keys(source)) {
    if (!(key in available)) result[key] = source[key];
    else if (object(source[key]) && object(available[key])) {
      const missing = missingResources(source[key], available[key]);
      if (Object.keys(missing).length) result[key] = missing;
    }
  }
  return result;
}
export function readLocale(directory: string, language: 'en' | 'uz'): Tree {
  const read = (name: string) => JSON.parse(readFileSync(join(directory, name + '.json'), 'utf8')) as Tree;
  return { ...read(language), season: read('season-' + language), championship: read('championship-' + language), tournamentOps: read('tournament-ops-' + language) };
}
export function localeResources(directory: string): Plugin {
  let base = '/';
  let development = false;
  const prefix = 'virtual:quizup-locale/';
  return {
    name: 'quizup-locale-resources',
    configResolved(config) { base = config.base; development = config.command === 'serve'; },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        const language = (['en', 'uz'] as const).find(language => pathname === base + '@quizup-locales/' + language + '.json');
        if (!language) return next();
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-cache');
        response.end(JSON.stringify(readLocale(directory, language)));
      });
    },
    handleHotUpdate(context) {
      if (context.file.startsWith(directory + '/')) {
        context.server.ws.send({ type: 'full-reload' });
        return [];
      }
    },
    resolveId(id: string) { if (id.startsWith(prefix)) return '\0' + id; },
    load(id: string) {
      if (!id.startsWith('\0' + prefix)) return;
      for (const language of ['en', 'uz']) for (const section of ['', 'season-', 'championship-', 'tournament-ops-']) this.addWatchFile(join(directory, section + language + '.json'));
      const en = readLocale(directory, 'en'), uz = readLocale(directory, 'uz');
      const name = id.slice(prefix.length + 1);
      if (name === 'bootstrap') return 'export default ' + JSON.stringify({
        bootstrap: { en: { common: en.common, appRecovery: en.appRecovery }, uz: { common: uz.common, appRecovery: uz.appRecovery } },
        fallbacks: { en: missingResources(en, uz), uz: missingResources(uz, en) },
      });
      if (name === 'urls') {
        if (development) return 'export default ' + JSON.stringify({ en: base + '@quizup-locales/en.json', uz: base + '@quizup-locales/uz.json' });
        const enFile = this.emitFile({ type: 'asset', name: 'locale-en.json', source: JSON.stringify(en) });
        const uzFile = this.emitFile({ type: 'asset', name: 'locale-uz.json', source: JSON.stringify(uz) });
        return `export default { en: import.meta.ROLLUP_FILE_URL_${enFile}, uz: import.meta.ROLLUP_FILE_URL_${uzFile} };`;
      }
      if (name !== 'en' && name !== 'uz') throw new Error('Unsupported locale: ' + name);
      return 'export default ' + JSON.stringify(name === 'en' ? en : uz);
    },
  };
}
