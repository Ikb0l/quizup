import { uploadArtwork } from './artwork';

/** Restore bounded media requests before creating the durable question manifest.
 * Identical crops are uploaded once. Large libraries respect the server quota;
 * pause/unmount remains responsive even while waiting for a fresh quota window.
 */
export async function prepareBackupTopics(
  topics: Record<string, unknown>[],
  stopped: () => boolean,
  progress: (message: string) => void,
): Promise<Record<string, unknown>[] | null> {
  const assets = new Map<string, string>();
  const result: Record<string, unknown>[] = [];
  for (const topic of topics) {
    if (stopped()) return null;
    const artwork = topic.artwork as { dataUrl?: string; name?: string } | undefined;
    let id: string | null = null;
    if (artwork?.dataUrl) {
      id = assets.get(artwork.dataUrl) || null;
      while (!id) {
        if (stopped()) return null;
        progress(`Preparing topic images ${result.length + 1}/${topics.length}…`);
        try {
          id = (await uploadArtwork(artwork.dataUrl, artwork.name || String(topic.name || 'Topic image'))).id;
          assets.set(artwork.dataUrl, id);
        } catch (error) {
          const match = (error instanceof Error ? error.message : '').match(/Rate limit exceeded.*try again in (\d+) seconds/i);
          if (!match) throw error;
          const seconds = Math.min(65, Math.max(1, Number(match[1]) + 1));
          progress(`Preparing topic images · continuing in ${seconds}s…`);
          const until = Date.now() + seconds * 1000;
          while (!stopped() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, Math.min(500, until - Date.now())));
        }
      }
    }
    result.push({ ...topic, artworkId: id, artwork: undefined });
  }
  return stopped() ? null : result;
}
