import { vi } from 'vitest';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/rpc', () => ({ default: rpc }));
import { createImport, publishImport, uploadImportRows, type QuestionImport } from './workspaceApi';

beforeEach(() => { vi.useFakeTimers(); rpc.mockReset(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
const job: QuestionImport = { id: 'stable-import', name: 'Questions.json', source_hash: 'a'.repeat(64), status: 'ready',
  revision: 201, expected_rows: 5000, received_rows: 5000, valid_rows: 5000, invalid_rows: 0, imported_rows: 0, skipped_rows: 0, metadata: {}, created_at: '2026-09-30T00:00:00Z' };

it('retries lost create and batch responses using the same job and source rows', async () => {
  for (const write of [
    () => createImport({ id: job.id, name: job.name, sourceHash: job.source_hash, count: 5000, metadata: {} }),
    () => uploadImportRows(job.id, [{ row: 26, content: { questionText: 'Which planet?' } }]),
  ]) {
    rpc.mockReset().mockRejectedValueOnce('Request timed out.').mockResolvedValue({ data: job });
    const pending = write();
    await vi.advanceTimersByTimeAsync(400);
    expect(await pending).toEqual(job);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1]).toEqual(rpc.mock.calls[0][1]);
  }
});

it('recovers an already published job after its success response was lost', async () => {
  const published = { ...job, status: 'published', imported_rows: 5000, revision: 202 };
  rpc.mockRejectedValueOnce(new Error('Request timed out.')).mockResolvedValueOnce({ data: published });
  expect(await publishImport(job, false)).toEqual(published);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[0][3]).toBe(120000);
  expect(rpc.mock.calls[1][1]).toEqual({ action: 'get', id: job.id });
});

it('retries a publication only when the saved job has not completed', async () => {
  rpc.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce({ data: job })
    .mockResolvedValueOnce({ data: { ...job, status: 'published', imported_rows: 5000 } });
  const pending = publishImport(job, false);
  await vi.advanceTimersByTimeAsync(400);
  expect((await pending).imported_rows).toBe(5000);
  expect(rpc.mock.calls[2][1]).toEqual(rpc.mock.calls[0][1]);
});

it('validation, ownership and conflict errors fail immediately instead of being retried', async () => {
  for (const message of ['Invalid options', 'Import not found', 'Import changed. Reload the review before publishing']) {
    rpc.mockReset().mockRejectedValue(new Error(message));
    await expect(publishImport(job, false)).rejects.toThrow(message);
    expect(rpc).toHaveBeenCalledOnce();
  }
});

it('an offline connection has a bounded retry budget', async () => {
  rpc.mockRejectedValue(new Error('NetworkError'));
  const pending = uploadImportRows(job.id, [{ row: 1, content: {} }]).catch(error => error);
  await vi.advanceTimersByTimeAsync(1600);
  expect((await pending).message).toBe('NetworkError');
  expect(rpc).toHaveBeenCalledTimes(3);
});
