import { randomUUID } from 'node:crypto';
import { posix, resolve } from 'node:path';
import type { OutputBundle, OutputChunk } from 'rollup';
import type { Plugin } from 'vite';

const components = {
  player: 'PlayerProfileScreen',
  friends: 'FriendsScreen',
  leaderboard: 'LeaderboardScreen',
  settings: 'SettingsScreen',
  profile: 'ProfileScreen',
  activity: 'community/CommunityScreen',
  tournaments: 'TournamentsScreen',
};

/** Static code and its styles only; dynamic destinations remain on demand. */
export function collectScreenAssets(bundle: OutputBundle, entry: string): string[] {
  const assets = new Set<string>();
  const visit = (file: string) => {
    if (assets.has(file)) return;
    const chunk = bundle[file];
    if (chunk?.type !== 'chunk') return;
    assets.add(file);
    const css = (chunk as OutputChunk & { viteMetadata?: { importedCss: Set<string> } }).viteMetadata?.importedCss;
    css?.forEach(style => assets.add(style));
    chunk.imports.forEach(visit);
  };
  visit(entry);
  return [...assets];
}

/** Expose asset URLs without importing or evaluating speculative screen modules. */
export function screenUrls(): Plugin {
  const id = 'virtual:quizup-screen-urls';
  let root = '', base = '/', production = false;
  let manifestReference: string | undefined;
  let manifestFile = '';
  const screenReferences = new Map<string, string>();
  return {
    name: 'quizup-screen-urls',
    configResolved(config) { root = config.root; base = config.base; production = config.command === 'build'; },
    buildStart() {
      screenReferences.clear();
      if (production) {
        manifestFile = 'assets/screen-prefetch-' + randomUUID() + '.json';
        manifestReference = this.emitFile({ type: 'asset', fileName: manifestFile });
      }
    },
    resolveId(source) { if (source === id) return '\0' + id; },
    load(source) {
      if (source !== '\0' + id) return;
      const entries = Object.entries(components).map(([screen, component]) => {
        const path = 'src/components/' + component + '.tsx';
        if (!production) return JSON.stringify(screen) + ':' + JSON.stringify(base + path);
        const reference = this.emitFile({ type: 'chunk', id: resolve(root, path),
          name: component.split('/').at(-1), preserveSignature: 'exports-only' });
        screenReferences.set(screen, reference);
        return JSON.stringify(screen) + ':import.meta.ROLLUP_FILE_URL_' + reference;
      });
      return 'export const manifestUrl = ' + (manifestReference ? 'import.meta.ROLLUP_FILE_URL_' + manifestReference : 'null')
        + '; export default {' + entries.join(',') + '};';
    },
    generateBundle: {
      // Vite first folds CSS-only chunks into their importers and removes the
      // empty JS files. Record that final graph so warmups never request them.
      order: 'post',
      handler(_options, bundle) {
        if (!manifestReference) return;
        const manifest = Object.fromEntries([...screenReferences].map(([screen, reference]) => [screen,
          collectScreenAssets(bundle, this.getFileName(reference)).map(file => posix.relative(posix.dirname(manifestFile), file)),
        ]));
        this.setAssetSource(manifestReference, JSON.stringify(manifest));
      },
    },
  };
}
