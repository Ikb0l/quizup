import { create } from 'zustand';
import nakama from '../shared/lib/nakama';

export type ReportTarget = { kind: 'question'; matchId: string; questionNumber: number; questionId: string; subject: string }
  | { kind: 'player'; targetUserId: string; matchId?: string; messageId?: string; subject: string }
  | { kind: 'community_post' | 'community_comment'; targetId: string; subject: string };
export type ReportStatus = 'pending' | 'reviewing' | 'resolved' | 'dismissed';
export interface ReportReason { code: string; labelEn: string; labelUz: string }
export interface PlayerReport {
  id: string; kind: ReportTarget['kind']; reasonCode: string; reasonLabels: { en: string; uz: string };
  note: string; status: ReportStatus; outcome: string; subject: string; createdAt: string; updatedAt: string;
  matchId: string | null; questionNumber: number | null; messageId?: string;
}
interface Receipt { report: PlayerReport; duplicate: boolean }
interface ReportPage { reports: PlayerReport[]; total: number; nextCursor: string | null }
interface PendingCommunityReport { requestId: string; reasonCode: string; note: string; targetType: 'post' | 'comment'; targetId: string }
const communityReportKey = (ownerId: string, target: ReportTarget) =>
  `pending-community-report:${ownerId}:${target.kind}:${'targetId' in target ? target.targetId : ''}`;
const readPendingCommunityReport = (ownerId: string, target: ReportTarget): PendingCommunityReport | null => {
  try {
    const stored = localStorage.getItem(communityReportKey(ownerId, target));
    if (!stored) return null;
    const pending = JSON.parse(stored) as PendingCommunityReport;
    return typeof pending.requestId === 'string' && typeof pending.reasonCode === 'string' &&
      typeof pending.note === 'string' && pending.note.length <= 1000 &&
      pending.targetId === ('targetId' in target ? target.targetId : '') &&
      pending.targetType === (target.kind === 'community_post' ? 'post' : 'comment') ? pending : null;
  } catch { return null; }
};
const savePendingCommunityReport = (ownerId: string, target: ReportTarget, pending: PendingCommunityReport | null) => {
  try {
    const key = communityReportKey(ownerId, target);
    if (pending) localStorage.setItem(key, JSON.stringify(pending));
    else localStorage.removeItem(key);
  } catch { /* Keep the in-memory retry intent when storage is unavailable. */ }
};
interface ReportState {
  ownerId: string | null;
  target: ReportTarget | null;
  requestId: string;
  reasons: ReportReason[];
  reasonsLoading: boolean;
  reasonsError: boolean;
  reasonCode: string;
  note: string;
  sending: boolean;
  sendError: string | null;
  receipt: Receipt | null;
  pendingCommunityIntent: PendingCommunityReport | null;
  reports: PlayerReport[];
  total: number;
  nextCursor: string | null;
  statusFilter: ReportStatus | '';
  loading: boolean;
  loadingMore: boolean;
  listError: 'initial' | 'more' | null;
  setOwner: (ownerId: string | null) => void;
  open: (target: ReportTarget) => Promise<void>;
  close: () => void;
  loadReasons: () => Promise<void>;
  edit: (draft: Partial<Pick<ReportState, 'reasonCode' | 'note'>>) => void;
  submit: () => Promise<void>;
  fetchReports: (append?: boolean) => Promise<void>;
  setStatusFilter: (status: ReportStatus | '') => Promise<void>;
}

const emptyForm = () => ({ target: null, requestId: '', reasons: [], reasonsLoading: false, reasonsError: false,
  reasonCode: '', note: '', sending: false, sendError: null, receipt: null, pendingCommunityIntent: null });
let formEpoch = 0, reasonsRequest = 0, listRequest = 0;

export const useReportStore = create<ReportState>((set, get) => ({
  ownerId: null, ...emptyForm(), reports: [], total: 0, nextCursor: null, statusFilter: '', loading: false, loadingMore: false, listError: null,
  setOwner: (ownerId) => {
    ++formEpoch; ++reasonsRequest; ++listRequest;
    set({ ownerId, ...emptyForm(), reports: [], total: 0, nextCursor: null, statusFilter: '', loading: false, loadingMore: false, listError: null });
  },
  open: async (target) => {
    if (!get().ownerId) return;
    ++formEpoch; ++reasonsRequest;
    const pending = target.kind === 'community_post' || target.kind === 'community_comment'
      ? readPendingCommunityReport(get().ownerId!, target) : null;
    set({ ...emptyForm(), target, requestId: pending?.requestId || crypto.randomUUID(),
      pendingCommunityIntent: pending, reasonCode: pending?.reasonCode || '', note: pending?.note || '' });
    await get().loadReasons();
  },
  close: () => { ++formEpoch; ++reasonsRequest; set(emptyForm()); },
  loadReasons: async () => {
    const target = get().target;
    if (!target || !get().ownerId) return;
    const request = ++reasonsRequest;
    set({ reasonsLoading: true, reasonsError: false });
    try {
      const response = await nakama.rpc<{ reasons: ReportReason[] }>('get_report_reasons', { kind: target.kind });
      if (request !== reasonsRequest) return;
      set({ reasons: response.reasons, reasonsLoading: false,
        reasonCode: get().pendingCommunityIntent?.reasonCode ||
          (response.reasons.some(reason => reason.code === get().reasonCode) ? get().reasonCode : '') });
    } catch {
      if (request === reasonsRequest) set({ reasonsLoading: false, reasonsError: true });
    }
  },
  edit: (draft) => { if (!get().sending && !get().receipt && !get().pendingCommunityIntent) set({ ...draft, sendError: null }); },
  submit: async () => {
    const state = get();
    if (!state.ownerId || !state.target || state.sending || state.receipt ||
        (!state.pendingCommunityIntent && (state.reasonsLoading || state.reasonsError))) return;
    if (!state.pendingCommunityIntent &&
        (!state.reasons.some(reason => reason.code === state.reasonCode) || state.note.length > 1000)) return;
    const epoch = formEpoch;
    const target = state.target;
    const context = target.kind === 'question'
      ? { kind: target.kind, matchId: target.matchId, questionNumber: target.questionNumber, questionId: target.questionId }
      : target.kind === 'player' ? { kind: target.kind, targetUserId: target.targetUserId, matchId: target.matchId, messageId: target.messageId } : { kind: target.kind, targetId: target.targetId };
    const communityIntent: PendingCommunityReport | null = target.kind === 'community_post' || target.kind === 'community_comment'
      ? state.pendingCommunityIntent || { requestId: state.requestId, reasonCode: state.reasonCode,
        note: state.note.trim(), targetType: target.kind === 'community_post' ? 'post' : 'comment', targetId: target.targetId }
      : null;
    if (communityIntent && !state.pendingCommunityIntent) {
      set({ pendingCommunityIntent: communityIntent });
      savePendingCommunityReport(state.ownerId, target, communityIntent);
    }
    set({ sending: true, sendError: null });
    try {
      const receipt = communityIntent
        ? await nakama.rpc<Receipt>('community_write', { operation: 'report', ...communityIntent })
        : await nakama.rpc<Receipt>('submit_report', { ...context, requestId: state.requestId, reasonCode: state.reasonCode, note: state.note.trim() });
      if (communityIntent) savePendingCommunityReport(state.ownerId, target, null);
      if (epoch === formEpoch) set({ receipt, sending: false, pendingCommunityIntent: null });
    } catch (error) {
      const message = String((error as Error)?.message || '');
      // These explicit server rejections roll back the write. Only uncertain
      // transport failures keep the immutable intent for an idempotent retry.
      // COMMUNITY_UNAVAILABLE also wraps unknown database/response failures,
      // so it cannot prove that the report was not committed.
      const rejected = !!communityIntent && /\bCOMMUNITY_(INVALID|RATE_LIMIT)\b/.test(message);
      if (rejected && readPendingCommunityReport(state.ownerId, target)?.requestId === communityIntent?.requestId)
        savePendingCommunityReport(state.ownerId, target, null);
      if (epoch !== formEpoch) return;
      const sendError = (message.includes('Report limit reached') || message.includes('COMMUNITY_RATE_LIMIT')) ? 'limitReached'
        : (message.includes('Report reason unavailable') || message.includes('COMMUNITY_INVALID')) ? 'reasonUnavailable'
        : (message.includes('Report target unavailable') || message.includes('COMMUNITY_UNAVAILABLE')) ? 'targetUnavailable'
        : message.includes('Report context unavailable') ? 'contextUnavailable'
        : message.includes('COMMUNITY_REQUEST_CONFLICT') ? 'requestConflict' : 'sendFailed';
      set({ sending: false, sendError, ...(rejected ? { pendingCommunityIntent: null, requestId: crypto.randomUUID() } : {}) });
      if (rejected && sendError === 'reasonUnavailable') await get().loadReasons();
    }
  },
  setStatusFilter: async (statusFilter) => { set({ statusFilter }); await get().fetchReports(); },
  fetchReports: async (append = false) => {
    const state = get();
    if (!state.ownerId || (append && (!state.nextCursor || state.loading || state.loadingMore))) return;
    const request = ++listRequest;
    set(append ? { loadingMore: true, listError: null } : { loading: true, loadingMore: false, listError: null, reports: [], nextCursor: null, total: 0 });
    try {
      const response = await nakama.rpc<ReportPage>('get_my_reports', { status: state.statusFilter, limit: 20,
        ...(append ? { cursor: state.nextCursor } : {}) });
      if (request !== listRequest) return;
      const reports = append ? get().reports.slice() : [];
      const known = new Set(reports.map(report => report.id));
      for (const report of response.reports) if (!known.has(report.id)) { reports.push(report); known.add(report.id); }
      set({ reports, total: response.total, nextCursor: response.nextCursor, loading: false, loadingMore: false });
    } catch {
      if (request === listRequest) set({ loading: false, loadingMore: false, listError: append ? 'more' : 'initial' });
    }
  },
}));
