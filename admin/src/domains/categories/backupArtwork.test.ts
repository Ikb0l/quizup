import { afterEach, expect, it, vi } from 'vitest';
const upload = vi.hoisted(() => vi.fn());
vi.mock('./artwork', () => ({ uploadArtwork: upload }));
import { prepareBackupTopics } from './backupArtwork';
afterEach(() => { vi.useRealTimers(); upload.mockReset(); });
it('deduplicates artwork and replaces foreign IDs without sending binary data in the manifest', async () => {
  upload.mockResolvedValue({ id: 'local-image' });
  const topics = [{ name: 'A', artworkId: 'foreign-id', artwork: { dataUrl: 'pixels' } }, { name: 'B', artwork: { dataUrl: 'pixels' } }, { name: 'URL topic', iconUrl: 'https://example.com/a.jpg' }];
  const result = await prepareBackupTopics(topics, () => false, vi.fn());
  expect(upload).toHaveBeenCalledTimes(1);
  expect(result?.map(topic => topic.artworkId)).toEqual(['local-image', 'local-image', null]);
  expect(result?.every(topic => topic.artwork === undefined)).toBe(true);
  expect(result?.[2].iconUrl).toBe('https://example.com/a.jpg');
});
it('waits and retries quota responses, but allows a paused import to stop', async () => {
  vi.useFakeTimers();
  upload.mockRejectedValueOnce(new Error('Rate limit exceeded. Please try again in 1 seconds.')).mockResolvedValue({ id: 'new-id' });
  const first = prepareBackupTopics([{ artwork: { dataUrl: 'pixels' } }], () => false, vi.fn());
  await vi.advanceTimersByTimeAsync(2100);
  expect((await first)?.[0].artworkId).toBe('new-id');
  upload.mockRejectedValueOnce(new Error('Rate limit exceeded. Please try again in 60 seconds.'));
  let paused = false;
  const second = prepareBackupTopics([{ artwork: { dataUrl: 'pixels' } }], () => paused, vi.fn());
  await vi.advanceTimersByTimeAsync(10); paused = true; await vi.advanceTimersByTimeAsync(500);
  expect(await second).toBeNull();
});
