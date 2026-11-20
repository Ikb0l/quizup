import { errorText } from '../../../lib/uiFeedback';
import '../domains/operations/operations.css';
import { RankedConductPanel } from '../domains/users/RankedConductPanel';
import { useEffect, useState, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useRBAC } from '../hooks/useRBAC';
import { useCategories } from '../hooks/useCategories';
import {
  useBanUserMutation,
  useUnbanUserMutation,
  useUpdateUserMmrMutation,
  useUpdateUserTopicMmrMutation,
  useUserDetailQuery,
  repairUserMmrProjection,
  repairUserTopicMmrProjection,
} from '../domains/users/api';
import { useAdminAuthStore } from '../stores/authStore';
import { getErrorMessage } from '../lib/errors';
import { confirmAction } from '../lib/confirm';
import { toastError, toastSuccess } from '../lib/toast';
import Modal from '../components/Modal';

function formatDateTime(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString() : 'Unknown';
}

function formatDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleDateString() : 'Unknown';
}

type PendingMmrProjection = {
  key: string;
  id: string;
  scope: 'global' | 'topic';
  newMmr?: number;
  reason?: string;
  categoryId?: string;
  categoryKey?: string;
  categoryName?: string;
  mode?: 'adjust' | 'initialize';
};

type TopicMmrAdjustment = Omit<PendingMmrProjection, 'key' | 'id' | 'scope'> & {
  scope: 'topic';
};

export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { canPerform } = useRBAC();
  const adminId = useAdminAuthStore(state => state.admin?.userId);
  const { categories } = useCategories();
  const userQuery = useUserDetailQuery(id);
  const updateUserMmrMutation = useUpdateUserMmrMutation();
  const updateUserTopicMmrMutation = useUpdateUserTopicMmrMutation();
  const banUserMutation = useBanUserMutation();
  const unbanUserMutation = useUnbanUserMutation();
  const [showMmrModal, setShowMmrModal] = useState(false);
  const [showTopicMmrModal, setShowTopicMmrModal] = useState(false);
  const [showBanModal, setShowBanModal] = useState(false);
  const [newMmr, setNewMmr] = useState('');
  const [topicNewMmr, setTopicNewMmr] = useState('');
  const [topicCategoryId, setTopicCategoryId] = useState('');
  const [topicSearch, setTopicSearch] = useState('');
  const adjustmentAttempt = useRef<{ signature: string; id: string } | null>(null);
  const topicAdjustmentAttempt = useRef<{ signature: string; id: string } | null>(null);
  const [pendingProjection, setPendingProjection] = useState<PendingMmrProjection | null>(null);
  const [repairingProjection, setRepairingProjection] = useState(false);
  const [mmrReason, setMmrReason] = useState('');
  const [topicMmrReason, setTopicMmrReason] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState('permanent');

  const user = userQuery.data?.user || null;
  const pendingKey = adminId && id ? `admin:mmr-projection:${adminId}:${id}` : null;
  const pendingOperationId = pendingProjection?.key === pendingKey ? pendingProjection.id : null;
  const pendingAdjustment = pendingProjection?.key === pendingKey ? pendingProjection : null;
  useEffect(() => {
    if (!pendingKey) { setPendingProjection(null); return; }
    try {
      const saved = localStorage.getItem(pendingKey);
      if (!saved) { setPendingProjection(null); return; }
      const parsed = saved.startsWith('{') ? JSON.parse(saved) : { id: saved };
      setPendingProjection(typeof parsed.id === 'string' && parsed.id
        ? { key: pendingKey, id: parsed.id,
          scope: parsed.scope === 'topic' ? 'topic' : 'global',
          newMmr: typeof parsed.newMmr === 'number' ? parsed.newMmr : undefined,
          reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
          categoryId: typeof parsed.categoryId === 'string' ? parsed.categoryId : undefined,
          categoryKey: typeof parsed.categoryKey === 'string' ? parsed.categoryKey : undefined,
          categoryName: typeof parsed.categoryName === 'string' ? parsed.categoryName : undefined,
          mode: parsed.mode === 'initialize' ? 'initialize' : parsed.mode === 'adjust' ? 'adjust' : undefined }
        : null);
    } catch { setPendingProjection(null); }
  }, [pendingKey]);

  function rememberPendingProjection(operationId: string | null, adjustment?: TopicMmrAdjustment | {
    scope: 'global';
    newMmr: number;
    reason: string;
  }) {
    if (!pendingKey) return;
    setPendingProjection(operationId && adjustment ? { key: pendingKey, id: operationId, ...adjustment } : null);
    try {
      if (operationId && adjustment) localStorage.setItem(pendingKey, JSON.stringify({ id: operationId, ...adjustment }));
      else localStorage.removeItem(pendingKey);
    } catch { /* The current screen still retains the repair identity. */ }
  }

  function clearDefinitiveMmrError(error: unknown, scope: 'global' | 'topic'): boolean {
    const message = errorText(error);
    const prefixes = scope === 'topic'
      ? ['ADMIN_TOPIC_MMR_REJECTED: ', 'ADMIN_TOPIC_MMR_BUSY: ']
      : ['ADMIN_MMR_REJECTED: '];
    const prefix = prefixes.find((candidate) => message.includes(candidate));
    if (!prefix) return false;
    rememberPendingProjection(null);
    if (scope === 'topic') topicAdjustmentAttempt.current = null;
    else adjustmentAttempt.current = null;
    toastError(getErrorMessage(error, scope === 'topic' ? 'Topic rating update declined. Refresh the player and review the adjustment.' : 'Rating update declined. Refresh the player and review the adjustment.'));
    return true;
  }

  async function handleRepairProjection() {
    if (!id || !pendingOperationId || repairingProjection) return;
    setRepairingProjection(true);
    try {
      const result = pendingAdjustment?.scope === 'topic'
        ? await repairUserTopicMmrProjection(id, pendingOperationId)
        : await repairUserMmrProjection(id, pendingOperationId);
      if (!result.success || result.projectionPending) {
        toastError('MMR reporting is still pending. Retry when the service recovers.');
        return;
      }
      rememberPendingProjection(null);
      await userQuery.refetch();
      toastSuccess('MMR reporting repaired.');
    } catch (error) {
      toastError(getErrorMessage(error, "Couldn’t repair MMR reporting."));
    } finally { setRepairingProjection(false); }
  }

  async function retryPendingAdjustment() {
    if (!id || !pendingAdjustment || pendingAdjustment.newMmr === undefined || !pendingAdjustment.reason) return;
    try {
      const result = pendingAdjustment.scope === 'topic'
        ? await updateUserTopicMmrMutation.mutateAsync({
          userId: id,
          operationId: pendingAdjustment.id,
          categoryId: pendingAdjustment.categoryId || '',
          newMmr: pendingAdjustment.newMmr,
          reason: pendingAdjustment.reason,
          mode: pendingAdjustment.mode || 'adjust',
        })
        : await updateUserMmrMutation.mutateAsync({ userId: id,
          operationId: pendingAdjustment.id, newMmr: pendingAdjustment.newMmr, reason: pendingAdjustment.reason });
      if (!result.projectionPending) {
        rememberPendingProjection(null);
        toastSuccess('MMR adjustment and reporting verified.');
      } else toastError('MMR updated. Choose “Repair reporting” to finish.');
      await userQuery.refetch();
    } catch (retryError) {
      if (!clearDefinitiveMmrError(retryError, pendingAdjustment.scope)) {
        toastError('The adjustment is still unconfirmed. Check the player’s rating before retrying.');
      }
    }
  }
  const error = userQuery.error ? getErrorMessage(userQuery.error, "Couldn’t load the player profile. Refresh to try again.") : null;
  const categoryByKey = new Map(categories.map((category) => [category.categoryKey, category]));
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const categoryNameByKey = new Map(categories.map((category) => [category.categoryKey, category.name]));
  const categoryStatsEntries = Object.entries(user?.categoryStats || {}).sort(
    (left, right) => right[1].gamesPlayed - left[1].gamesPlayed,
  );
  const topicCategoryOptions = categories.filter((category) => category.isActive
    && (category.selectableAsTopic || Boolean(user?.categoryStats[category.categoryKey])))
    .sort((left, right) => left.name.localeCompare(right.name));
  const topicSearchValue = topicSearch.trim().toLowerCase();
  const filteredTopicCategoryOptions = topicCategoryOptions.filter((category) =>
    !topicSearchValue || category.name.toLowerCase().includes(topicSearchValue)
    || category.categoryKey.toLowerCase().includes(topicSearchValue));
  const selectedTopicNotInFilter = topicCategoryOptions.find((category) => category.id === topicCategoryId)
    && !filteredTopicCategoryOptions.some((category) => category.id === topicCategoryId)
    ? topicCategoryOptions.filter((category) => category.id === topicCategoryId)
    : [];
  const visibleTopicCategoryOptions = [...selectedTopicNotInFilter, ...filteredTopicCategoryOptions];
  const topicGroups = new Map<string, typeof visibleTopicCategoryOptions>();
  visibleTopicCategoryOptions.forEach((category) => {
    const groupName = category.parentId
      ? (categoryById.get(category.parentId)?.name || 'Subtopics')
      : 'Top-level topics';
    const group = topicGroups.get(groupName) || [];
    group.push(category);
    topicGroups.set(groupName, group);
  });
  const selectedTopicCategory = categoryById.get(topicCategoryId) || null;
  const selectedTopicRating = selectedTopicCategory
    ? user?.categoryStats[selectedTopicCategory.categoryKey] || null
    : null;
  const selectedTopicMode: 'adjust' | 'initialize' = selectedTopicRating ? 'adjust' : 'initialize';
  const activeBan = (user?.banHistory || []).find((entry) => entry.isActive) || null;

  async function handleMmrAdjust() {
    if (!id || !user) {
      return;
    }

    const mmrValue = Number(newMmr);
    if (!Number.isFinite(mmrValue)) {
      toastError('Enter a valid MMR value.');
      return;
    }

    const reason = mmrReason.trim();
    if (reason.length < 5) {
      toastError('Enter a reason of at least 5 characters.');
      return;
    }
    if (reason.length > 500) {
      toastError('Shorten the reason to 500 characters or fewer.');
      return;
    }

    try {
      const signature = JSON.stringify([id, mmrValue, reason]);
      if (adjustmentAttempt.current?.signature !== signature) adjustmentAttempt.current = { signature, id: crypto.randomUUID() };
      const operationId = adjustmentAttempt.current.id;
      rememberPendingProjection(operationId, { scope: 'global', newMmr: mmrValue, reason });
      const result = await updateUserMmrMutation.mutateAsync({
        userId: id,
        operationId,
        newMmr: mmrValue,
        reason,
      });
      adjustmentAttempt.current = null;
      setShowMmrModal(false);
      setNewMmr('');
      setMmrReason('');
      if (result.projectionPending) {
        rememberPendingProjection(operationId, { scope: 'global', newMmr: mmrValue, reason });
        toastError('MMR applied, but reporting is pending. Use Repair reporting when the service recovers.');
      } else {
        rememberPendingProjection(null);
        toastSuccess('MMR updated.');
      }
    } catch (mutationError) {
      if (!clearDefinitiveMmrError(mutationError, 'global')) {
        setShowMmrModal(false);
        toastError('Rating update unconfirmed. Retry the same adjustment or choose “Repair reporting”.');
      }
    }
  }

  function openTopicMmrModal(categoryId?: string) {
    const initialId = categoryId
      || (topicCategoryOptions.length === 1 ? topicCategoryOptions[0].id : '');
    setTopicCategoryId(initialId);
    const category = categoryById.get(initialId);
    const rating = category ? user?.categoryStats[category.categoryKey] : null;
    setTopicNewMmr(String(rating?.mmr ?? 1000));
    setTopicMmrReason('');
    setTopicSearch('');
    setShowTopicMmrModal(true);
  }

  async function handleTopicMmrAdjust() {
    if (!id || !user || !selectedTopicCategory) {
      toastError('Select a topic to adjust.');
      return;
    }
    const mmrValue = Number(topicNewMmr);
    if (!Number.isSafeInteger(mmrValue)) {
      toastError('Topic MMR must be a whole number.');
      return;
    }
    const reason = topicMmrReason.trim();
    if (reason.length < 5) {
      toastError('Enter a reason of at least 5 characters.');
      return;
    }
    if (reason.length > 500) {
      toastError('Shorten the reason to 500 characters or fewer.');
      return;
    }
    const mode = selectedTopicRating ? 'adjust' : 'initialize';
    const adjustment: TopicMmrAdjustment = {
      scope: 'topic',
      categoryId: selectedTopicCategory.id,
      categoryKey: selectedTopicCategory.categoryKey,
      categoryName: selectedTopicCategory.name,
      newMmr: mmrValue,
      reason,
      mode,
    };
    try {
      const signature = JSON.stringify([id, selectedTopicCategory.id, mmrValue, reason, mode]);
      if (topicAdjustmentAttempt.current?.signature !== signature) {
        topicAdjustmentAttempt.current = { signature, id: crypto.randomUUID() };
      }
      const operationId = topicAdjustmentAttempt.current.id;
      rememberPendingProjection(operationId, adjustment);
      const result = await updateUserTopicMmrMutation.mutateAsync({
        userId: id,
        operationId,
        categoryId: selectedTopicCategory.id,
        newMmr: mmrValue,
        reason,
        mode,
      });
      topicAdjustmentAttempt.current = null;
      setShowTopicMmrModal(false);
      setTopicCategoryId('');
      setTopicNewMmr('');
      setTopicMmrReason('');
      if (result.projectionPending) {
        rememberPendingProjection(operationId, adjustment);
        toastError('Topic MMR applied, but reporting is pending. Use Repair reporting when the service recovers.');
      } else {
        rememberPendingProjection(null);
        toastSuccess(mode === 'initialize' ? 'Topic MMR initialized.' : 'Topic MMR updated.');
      }
    } catch (mutationError) {
      if (!clearDefinitiveMmrError(mutationError, 'topic')) {
        setShowTopicMmrModal(false);
        toastError('Topic rating update unconfirmed. Retry the same adjustment or choose “Repair reporting”.');
      }
    }
  }

  async function handleBan() {
    if (!id) {
      return;
    }

    const reason = banReason.trim();
    if (!reason) {
      toastError('Enter a reason.');
      return;
    }

    try {
      await banUserMutation.mutateAsync({
        userId: id,
        reason,
        permanent: banDuration === 'permanent',
        duration: banDuration !== 'permanent' ? Number.parseInt(banDuration, 10) * 86400 : undefined,
      });
      setShowBanModal(false);
      setBanReason('');
      toastSuccess('User banned.');
    } catch (mutationError) {
      toastError(getErrorMessage(mutationError, "Couldn’t ban the player."));
    }
  }

  async function handleUnban() {
    if (!id) {
      return;
    }

    const confirmed = await confirmAction({
      title: 'Unban user?',
      message: 'Are you sure you want to unban this user?',
      confirmLabel: 'Unban',
      tone: 'danger',
    });

    if (!confirmed) {
      return;
    }

    try {
      await unbanUserMutation.mutateAsync(id);
      toastSuccess('User unbanned.');
    } catch (mutationError) {
      toastError(getErrorMessage(mutationError, "Couldn’t unban the player."));
    }
  }

  if (userQuery.isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="text-center py-12">
        <p className="text-slate-500">{error || 'User not found'}</p>
        <Link to="/users" className="text-primary-600 hover:text-primary-700 mt-2 inline-block">
          Back to Users
        </Link>
      </div>
    );
  }

  return (
    <div className="page-shell operations-page user-detail-page">
      <div className="flex flex-wrap items-center gap-4 admin-detail-header">
        <Link to="/users" aria-label="Back to users" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-slate-600 hover:text-slate-800">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
        </Link>
        <div className="operations-avatar" aria-hidden="true">{user.displayName?.[0]?.toUpperCase() || "?"}</div>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-slate-800">{user.displayName || 'Unknown User'}</h1>
          <p className="text-slate-600">
            {user.username ? `@${user.username}` : user.userId}
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {canPerform('adjust_mmr') && (
            <button
              disabled={!!pendingOperationId}
              onClick={() => {
                setNewMmr(String(user.mmr));
                setShowMmrModal(true);
              }}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Adjust global MMR
            </button>
          )}
          {canPerform('adjust_mmr') && (
            <button
              disabled={!!pendingOperationId || topicCategoryOptions.length === 0}
              onClick={() => openTopicMmrModal()}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Adjust topic MMR
            </button>
          )}
          {user.isBanned ? (
            canPerform('unban_user') && (
              <button
                onClick={() => void handleUnban()}
                disabled={unbanUserMutation.isPending}
                className="px-4 py-2 text-white bg-green-600 rounded-lg hover:bg-green-700 disabled:opacity-50"
              >
                {unbanUserMutation.isPending ? 'Unbanning...' : 'Unban User'}
              </button>
            )
          ) : (
            canPerform('ban_user') && (
              <button
                onClick={() => setShowBanModal(true)}
                className="btn btn-secondary text-red-700"
              >
                Ban User
              </button>
            )
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <p className="text-sm text-yellow-700">
            Showing previous results. {error}
          </p>
        </div>
      )}

      {pendingOperationId && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <span>
            The {pendingAdjustment?.scope === 'topic'
              ? `${pendingAdjustment.categoryName || pendingAdjustment.categoryKey || 'topic'} MMR`
              : 'global MMR'} adjustment outcome or reporting needs verification.
          </span>
          <div className="flex flex-wrap gap-2">
            {pendingAdjustment?.reason && <button type="button" onClick={() => void retryPendingAdjustment()}
              disabled={updateUserMmrMutation.isPending || updateUserTopicMmrMutation.isPending || repairingProjection}
              className="rounded-md border border-amber-500 px-3 py-2 font-medium disabled:opacity-50">
              Retry same adjustment
            </button>}
            <button type="button" onClick={() => void handleRepairProjection()}
              disabled={repairingProjection || updateUserMmrMutation.isPending || updateUserTopicMmrMutation.isPending}
              className="rounded-md border border-amber-500 px-3 py-2 font-medium disabled:opacity-50">
              {repairingProjection ? 'Repairing...' : 'Repair reporting'}
            </button>
          </div>
        </div>
      )}

      <div className="operations-metrics operations-metrics--five">
        <StatCard label="MMR" value={String(user.mmr)} detail={`Peak: ${user.peakMmr}`} />
        <StatCard label="Games" value={String(user.gamesPlayed)} detail={`${user.wins}W / ${user.losses}L`} />
        <StatCard label="Win Rate" value={`${(user.winRate ?? 0).toFixed(1)}%`} />
        <StatCard label="Best Streak" value={String(user.bestStreak)} detail={`Rank: ${user.rankTier || 'unranked'}`} />
        <StatCard label="Average Score" value={(user.averageScore ?? 0).toFixed(1)} detail={`Total score: ${user.totalScore || 0}`} />
      </div>

      <nav className="operations-anchor-nav" aria-label="Player profile sections"><a href="#player-account">Account</a><a href="#player-performance">Performance</a><a href="#player-matches">Matches</a><a href="#player-history">History</a></nav>

      <div id="player-account" className="operations-section">
        <h2 className="text-lg font-semibold text-slate-800 mb-4">Profile Information</h2>
        <dl className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <InfoRow label="Telegram ID" value={String(user.telegramId || 'n/a')} />
          <InfoRow label="Status" value={user.isBanned ? 'Banned' : 'Active'} badge={user.isBanned ? 'badge-error' : 'badge-success'} />
          <InfoRow label="Joined" value={formatDate(user.createdAt)} />
          <InfoRow label="Last Active" value={formatDateTime(user.lastActiveAt)} />
        </dl>
        {activeBan && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4">
            <p className="text-sm font-medium text-red-800">Current Ban</p>
            <p className="mt-1 text-sm text-red-700">{activeBan.reason}</p>
            <p className="mt-1 text-xs text-red-600">
              Issued by {activeBan.bannedByName || 'Unknown'} on {formatDateTime(activeBan.createdAt)}
              {activeBan.isPermanent ? ' • Permanent' : activeBan.expiresAt ? ` • Expires ${formatDateTime(activeBan.expiresAt)}` : ''}
            </p>
          </div>
        )}
      </div>

      <RankedConductPanel key={user.userId} userId={user.userId} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div id="player-performance" className="operations-table">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-800">Category Performance</h2>
          </div>
          {categoryStatsEntries.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No category-specific history yet.</p>
          ) : (
            <div className="user-history-table" role="region" aria-label="Scrollable history" tabIndex={0}><table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Category</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Policy</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">MMR</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Games</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Wins</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {categoryStatsEntries.map(([categoryKey, stats]) => {
                  const category = categoryByKey.get(categoryKey);
                  return (
                    <tr key={categoryKey}>
                      <td className="px-4 py-3 text-sm text-slate-800">
                        {categoryNameByKey.get(categoryKey) || categoryKey}
                        {!category && <span className="ml-2 text-xs text-slate-500">Archived</span>}
                      </td>
                      <td className="px-4 py-3 text-sm capitalize text-slate-600">
                        {category?.effectiveRatingPolicy || category?.ratingPolicy || 'Unavailable'}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-600">{stats.mmr}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">{stats.gamesPlayed}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">
                        {stats.wins} ({stats.gamesPlayed > 0 ? `${Math.round((stats.wins / stats.gamesPlayed) * 100)}%` : '0%'})
                      </td>
                      <td className="px-4 py-3 text-sm">
                        {canPerform('adjust_mmr') && category?.isActive ? (
                          <button type="button" onClick={() => openTopicMmrModal(category.id)}
                            disabled={!!pendingOperationId}
                            className="font-medium text-primary-700 hover:text-primary-800 disabled:opacity-50">
                            Adjust topic
                          </button>
                        ) : <span className="text-slate-400">Read only</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          )}
        </div>

        <div id="player-matches" className="operations-table">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-800">Recent Matches</h2>
          </div>
          {user.recentMatches.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No recent matches recorded.</p>
          ) : (
            <div className="user-history-table" role="region" aria-label="Scrollable history" tabIndex={0}><table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Match</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Score</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">When</th>
                  <th className="px-4 py-3 text-right text-xs font-medium uppercase text-slate-500">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {user.recentMatches.map((match) => (
                  <tr key={match.matchId}>
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-slate-800">
                        {match.player1Name} vs {match.player2Name}
                      </p>
                      <p className="text-xs text-slate-500 capitalize">{match.category.replace(/_/g, ' ')}</p>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">
                      {match.player1Score} - {match.player2Score}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">
                      {formatDateTime(match.completedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        to={`/matches/${match.matchId}`}
                        className="operations-row-link text-sm"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div id="player-history" className="operations-table">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-800">MMR Adjustment History</h2>
          </div>
          {user.mmrHistory.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No manual MMR adjustments have been recorded.</p>
          ) : (
            <div className="user-history-table" role="region" aria-label="Scrollable history" tabIndex={0}><table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">When</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Scope</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Change</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Admin</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {user.mmrHistory.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-3 text-sm text-slate-600">{formatDateTime(entry.createdAt)}</td>
                    <td className="px-4 py-3 text-sm text-slate-800">
                      {entry.ratingScope === 'topic'
                        ? (entry.categoryName || entry.categoryKey || 'Topic')
                        : 'Global'}
                      {entry.isInitialization && <span className="ml-1 text-xs text-slate-500">(initialized)</span>}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-800">
                      {entry.oldMmr} → {entry.newMmr}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">{entry.adjustedByName || 'Unknown'}</td>
                    <td className="px-4 py-3 text-sm text-slate-600">{entry.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>

        <div className="operations-table">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-800">Ban History</h2>
          </div>
          {user.banHistory.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No bans recorded for this user.</p>
          ) : (
            <div className="user-history-table" role="region" aria-label="Scrollable history" tabIndex={0}><table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Status</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Reason</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Issued</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Lifted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {user.banHistory.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-3">
                      <span className={`badge ${entry.isActive ? 'badge-error' : 'badge-success'}`}>
                        {entry.isActive ? 'Active' : 'Lifted'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">{entry.reason}</td>
                    <td className="px-4 py-3 text-sm text-slate-600">
                      {entry.bannedByName || 'System'}<br />
                      <span className="text-xs text-slate-500">{formatDateTime(entry.createdAt)}</span>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-600">
                      {entry.unbannedAt ? formatDateTime(entry.unbannedAt) : entry.isPermanent ? 'Permanent' : entry.expiresAt ? `Expires ${formatDateTime(entry.expiresAt)}` : 'n/a'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </div>

      <Modal open={showMmrModal} onClose={() => setShowMmrModal(false)} ariaLabel="Adjust global MMR">
        <div className="bg-white rounded-[clamp(12px,2.6vw,18px)] shadow-xl p-[clamp(16px,3vw,22px)] w-full max-w-[min(92vw,32rem)] md:max-w-md mx-4">
          <h3 className="text-lg font-semibold text-slate-800 mb-1">Adjust global MMR</h3>
          <p className="mb-4 text-sm text-slate-600">
            This changes only global MMR. Topic ratings and match counters stay unchanged.
          </p>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Current MMR: {user.mmr}</label>
              <input
                type="number"
                value={newMmr}
                onChange={(event) => setNewMmr(event.target.value)}
                placeholder="New MMR value"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Reason</label>
              <textarea
                value={mmrReason}
                onChange={(event) => setMmrReason(event.target.value)}
                placeholder="Why are you adjusting this user's MMR?"
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <button
              type="button"
              onClick={() => setShowMmrModal(false)}
              disabled={updateUserMmrMutation.isPending}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleMmrAdjust()}
              disabled={updateUserMmrMutation.isPending}
              className="px-4 py-2 text-white bg-primary-600 rounded-lg disabled:opacity-50"
            >
              {updateUserMmrMutation.isPending ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showTopicMmrModal} onClose={() => {
        if (!updateUserTopicMmrMutation.isPending) setShowTopicMmrModal(false);
      }} ariaLabel="Adjust topic MMR">
        <div className="bg-white rounded-[clamp(12px,2.6vw,18px)] shadow-xl p-[clamp(16px,3vw,22px)] w-full max-w-[min(92vw,34rem)] md:max-w-lg mx-4">
          <h3 className="text-lg font-semibold text-slate-800 mb-1">
            {selectedTopicMode === 'initialize' ? 'Initialize topic MMR' : 'Adjust topic MMR'}
          </h3>
          <p className="mb-4 text-sm text-slate-600">
            This changes only the selected topic. Global MMR, match counters, and other topics stay unchanged.
          </p>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="topic-mmr-category">
                Topic
              </label>
              <input
                type="search"
                value={topicSearch}
                onChange={(event) => setTopicSearch(event.target.value)}
                placeholder="Search topics"
                aria-label="Search topics"
                className="mb-2 w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
              <select
                id="topic-mmr-category"
                value={topicCategoryId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  const nextCategory = categoryById.get(nextId);
                  const nextRating = nextCategory ? user.categoryStats[nextCategory.categoryKey] : null;
                  setTopicCategoryId(nextId);
                  setTopicNewMmr(String(nextRating?.mmr ?? 1000));
                  setTopicMmrReason('');
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              >
                <option value="">Select a topic</option>
                {[...topicGroups.entries()].map(([groupName, groupCategories]) => (
                  <optgroup key={groupName} label={groupName}>
                    {groupCategories.map((category) => {
                      const rating = user.categoryStats[category.categoryKey];
                      return (
                        <option key={category.id} value={category.id}>
                          {category.name} ({category.categoryKey}) · {rating ? `MMR ${rating.mmr}` : 'Unrated'}
                        </option>
                      );
                    })}
                  </optgroup>
                ))}
              </select>
            </div>
            {selectedTopicCategory && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                <p>
                  <span className="font-medium">Current:</span>{' '}
                  {selectedTopicRating ? selectedTopicRating.mmr : 'No stored rating'}
                  {' · '}
                  <span className="font-medium">Policy:</span>{' '}
                  {selectedTopicCategory.effectiveRatingPolicy || selectedTopicCategory.ratingPolicy || 'inherited'}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {selectedTopicMode === 'initialize'
                    ? 'Initialization creates zero-game rating state. It does not copy global MMR.'
                    : 'A topic adjustment can change by at most 1000 MMR.'}
                </p>
                {selectedTopicCategory.effectiveRatingPolicy === 'learning' && (
                  <p className="mt-1 text-xs text-amber-800">
                    This topic currently uses learning mode, so this rating will not affect matchmaking until its policy changes.
                  </p>
                )}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="topic-mmr-value">
                New topic MMR
              </label>
              <input
                id="topic-mmr-value"
                type="number"
                step="1"
                value={topicNewMmr}
                onChange={(event) => setTopicNewMmr(event.target.value)}
                placeholder="New topic MMR value"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="topic-mmr-reason">
                Reason
              </label>
              <textarea
                id="topic-mmr-reason"
                value={topicMmrReason}
                onChange={(event) => setTopicMmrReason(event.target.value)}
                placeholder="Why are you changing this topic's MMR?"
                rows={3}
                maxLength={500}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <button
              type="button"
              onClick={() => setShowTopicMmrModal(false)}
              disabled={updateUserTopicMmrMutation.isPending}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleTopicMmrAdjust()}
              disabled={updateUserTopicMmrMutation.isPending || !selectedTopicCategory}
              className="px-4 py-2 text-white bg-primary-600 rounded-lg disabled:opacity-50"
            >
              {updateUserTopicMmrMutation.isPending
                ? 'Saving...'
                : selectedTopicMode === 'initialize' ? 'Initialize topic MMR' : 'Save topic MMR'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showBanModal} onClose={() => setShowBanModal(false)} ariaLabel="Ban user">
        <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-md mx-4">
          <h3 className="text-lg font-semibold text-slate-800 mb-4">Ban User</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Duration</label>
              <select
                value={banDuration}
                onChange={(event) => setBanDuration(event.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              >
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="permanent">Permanent</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Reason</label>
              <textarea
                value={banReason}
                onChange={(event) => setBanReason(event.target.value)}
                placeholder="Why are you banning this user?"
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <button
              type="button"
              onClick={() => setShowBanModal(false)}
              disabled={banUserMutation.isPending}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleBan()}
              disabled={banUserMutation.isPending}
              className="px-4 py-2 text-white bg-red-600 rounded-lg disabled:opacity-50"
            >
              {banUserMutation.isPending ? 'Banning...' : 'Ban User'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function StatCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="operations-metric">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="text-2xl font-bold text-slate-800">{value}</p>
      {detail ? <p className="text-xs text-slate-500">{detail}</p> : null}
    </div>
  );
}

function InfoRow({
  label,
  value,
  badge,
}: {
  label: string;
  value: string;
  badge?: string;
}) {
  return (
    <div>
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className={badge ? undefined : 'text-sm font-medium text-slate-800'}>
        {badge ? <span className={`badge ${badge}`}>{value}</span> : value}
      </dd>
    </div>
  );
}
