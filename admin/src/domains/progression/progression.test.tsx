import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import ProgressionRules from './Rules';
import Correction from './Correction';
import ProgressionQueue from './Queue';
import { receiptSchema, overviewSchema, type Overview, type Player } from './contracts';
import { getCapabilitiesForRole } from '../../lib/permissions';
import { getAdminRouteMatch } from '../../lib/adminRoutes';
import { adminQueryClient } from '../../lib/queryClient';
import { useAdminAuthStore } from '../../stores/authStore';

const { rpc, confirm } = vi.hoisted(() => ({ rpc: vi.fn(), confirm: vi.fn() }));
vi.mock('../../lib/nakama', () => ({ default: { rpc }, adminNakama: { rpc, logout: vi.fn(), onAuthLoss: vi.fn() } }));
vi.mock('../../lib/confirm', () => ({ confirmAction: confirm }));
const text = { en: 'Explorer', uz: 'Izlanuvchi' };
const catalogue = { schemaVersion: 1 as const, version: 'identity-v1', rulesVersion: 'xp-v1', hash: 'hash', enabled: false, startsAt: null,
  rules: { attemptXp: 4, correctXp: 8, completionPerQuestion: 2, completionQuestionCap: 7, winXp: 5, dailyXp: 25, secondaryMultiplier: .75, dailyCap: 3000, secondaryDailyCap: 1000 },
  overallThresholds: [0, 100], topicThresholds: [0, 150], achievements: [], rewards: [{ id: 'title_explorer', kind: 'title' as const, name: text, description: text, requirement: text, asset: null }], milestones: [] };
const overview: Overview = { control: { epochId: 'launch', revision: 7, rulesVersion: 'xp-v1', catalogueVersion: 'identity-v1', captureEnabled: false, applyEnabled: false, uiEnabled: false, notificationsEnabled: false, cohortPercent: 0, startsAt: null }, catalogue,
  metrics: { players: 0, totalXp: 0, pending: 0, reviewRequired: 0, failedAttempts: 0, corrections24h: 0, oldestPendingSeconds: null, outboxPending: 0 }, modes: [], releases: [], drafts: [], diagnostics: { checkedAccounts: 0, nextCursor: null, mismatches: [], missingReceipts: 0, unsupportedVersions: 0, runner: null } };
const player: Player = { user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', username: 'learner', displayName: 'Learner' }, snapshot: { epochId: 'launch', revision: 2, status: 'ready', overall: { xp: 112, level: 2, nextLevelXp: 225, maxLevel: 100 }, pendingCount: 0, counters: {}, selections: { titleId: null, frameId: null, coverId: null, showcaseIds: [] } }, topics: [], achievements: [], rewards: [], receipts: { items: [], nextCursor: null } };
function wrapper(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { rpc.mockReset(); confirm.mockReset(); confirm.mockResolvedValue(true); });
it('admin permissions expose inspection to admins and reserve all progression mutations for super admins', () => {
  expect(getCapabilitiesForRole('admin')).toContain('progression.view');
  expect(getCapabilitiesForRole('admin')).not.toContain('progression.correct');
  expect(getCapabilitiesForRole('super_admin')).toEqual(expect.arrayContaining(['progression.configure', 'progression.correct', 'progression.reconcile']));
  expect(getAdminRouteMatch('/progression')?.requiredCapabilities).toEqual(['progression.view']);
});
it('response contracts reject unsafe XP integers and retain pending receipts without invented awards', () => {
  expect(receiptSchema.parse({ sourceId: null, matchId: 'm', status: 'pending' }).overall).toBeUndefined();
  expect(() => overviewSchema.parse({ ...overview, metrics: { ...overview.metrics, totalXp: 2 ** 54 } })).toThrow();
});
it('view-only rules hide write access through disabled controls', () => {
  wrapper(<ProgressionRules data={overview} canConfigure={false} />);
  expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).closest('fieldset')?.disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Publish previewed change' }) as HTMLButtonElement).disabled).toBe(true);
  expect(rpc).not.toHaveBeenCalled();
});
it('a late publication preview is discarded when the operator changes its inputs', async () => {
  let resolve!: (value: unknown) => void;
  rpc.mockImplementation(() => new Promise(r => { resolve = r; }));
  wrapper(<ProgressionRules data={overview} canConfigure />);
  fireEvent.change(screen.getByLabelText('Publication reason'), { target: { value: 'Evaluate launch values' } });
  fireEvent.click(screen.getByRole('button', { name: 'Validate and preview' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_progression_preview', expect.objectContaining({ expectedRevision: 7 })));
  fireEvent.change(screen.getByLabelText('Fresh attempt XP'), { target: { value: '6' } });
  await act(async () => resolve({ valid: true, expectedRevision: 7, examples: [] }));
  expect((screen.getByRole('button', { name: 'Publish previewed change' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('Validated at revision 7')).toBeNull();
});
it('correction requires a preview and retries transport failures with the same idempotency key', async () => {
  rpc.mockImplementation(async (name: string) => {
    if (name === 'admin_progression_preview') return { valid: true, expectedRevision: 2, previewHash: 'verified-impact', impact: { overallBefore: 112, overallAfter: 122, overallDelta: 10 } };
    throw new Error('Connection lost after submission');
  });
  wrapper(<Correction player={player} onClose={() => undefined} />);
  const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Apply previewed correction' });
  expect(apply.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Overall XP'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Private support reason'), { target: { value: 'Verified missing credit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview correction' }));
  await screen.findByText('Correction impact at revision 2');
  fireEvent.click(apply);
  await screen.findByRole('alert');
  fireEvent.click(apply);
  await waitFor(() => expect(rpc.mock.calls.filter(([name]) => name === 'admin_progression_correct')).toHaveLength(2));
  const submissions = rpc.mock.calls.filter(([name]) => name === 'admin_progression_correct');
  expect(submissions[0][1].requestId).toBe(submissions[1][1].requestId);
  expect(submissions[0][1]).toEqual(expect.objectContaining({ overallDelta: 10, previewHash: 'verified-impact', expectedRevision: 2 }));
});
it('recovery shows the blocking predecessor and prevents an ineffective later-source retry', async () => {
  rpc.mockResolvedValue({ items: [{ id: 's1', userId: player.user.id, status: 'pending', sourceKind: 'match_completed', mode: 'ranked', matchId: 'm1', sequence: 2, attempts: 1, completedAtMs: 1_000, nextAttemptAt: null, errorClass: 'application_failed', blockingSourceId: 's0', invalidated: false, receipt: null }], nextCursor: null });
  wrapper(<ProgressionQueue canRetry canCorrect={false} />);
  await screen.findByText(/Blocked by source s0/);
  fireEvent.change(screen.getByLabelText('Retry reason'), { target: { value: 'Review retry' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retry source', hidden: true }).disabled).toBe(true);
});

it('session changes discard all admin data, including personal preferences', () => {
  useAdminAuthStore.setState({ admin: { isAdmin: true, adminLevel: 'admin', roleKey: 'admin', userId: 'operator-one', telegramId: 42, displayName: 'Operator', capabilities: ['progression.view'], featureFlags: [] }, isAuthenticated: true });
  adminQueryClient.setQueryData(['admin', 'progression', 'player', 'private-player'], { xp: 42 });
  adminQueryClient.setQueryData(['admin', 'categories'], { items: [] });
  adminQueryClient.setQueryData(['admin', 'preferences', 'admin-a'], { privateView: 'A' });
  useAdminAuthStore.setState({ admin: null, isAuthenticated: false });
  expect(adminQueryClient.getQueryData(['admin', 'progression', 'player', 'private-player'])).toBeUndefined();
  expect(adminQueryClient.getQueryData(['admin', 'categories'])).toBeUndefined();
  expect(adminQueryClient.getQueryData(['admin', 'preferences', 'admin-a'])).toBeUndefined();
  adminQueryClient.clear();
});
