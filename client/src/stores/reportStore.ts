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
  reasonCode: '', note: '', sending: false, sendError: null, receipt: null });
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
    set({ ...emptyForm(), target, requestId: crypto.randomUUID() });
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
        reasonCode: response.reasons.some(reason => reason.code === get().reasonCode) ? get().reasonCode : '' });
    } catch {
      if (request === reasonsRequest) set({ reasonsLoading: false, reasonsError: true });
    }
  },
  edit: (draft) => { if (!get().sending && !get().receipt) set({ ...draft, sendError: null }); },
  submit: async () => {
    const state = get();
    if (!state.ownerId || !state.target || state.sending || state.receipt || state.reasonsLoading || state.reasonsError) return;
    if (!state.reasons.some(reason => reason.code === state.reasonCode) || state.note.length > 1000) return;
    const epoch = formEpoch;
    const target = state.target;
    const context = target.kind === 'question'
      ? { kind: target.kind, matchId: target.matchId, questionNumber: target.questionNumber, questionId: target.questionId }
      : target.kind === 'player' ? { kind: target.kind, targetUserId: target.targetUserId, matchId: target.matchId, messageId: target.messageId } : { kind: target.kind, targetId: target.targetId };
    set({ sending: true, sendError: null });
    try {
      const receipt = target.kind === 'community_post' || target.kind === 'community_comment'
        ? await nakama.rpc<Receipt>('community_write', { operation: 'report', targetType: target.kind === 'community_post' ? 'post' : 'comment', targetId: target.targetId, requestId: state.requestId, reasonCode: state.reasonCode, note: state.note.trim() })
        : await nakama.rpc<Receipt>('submit_report', { ...context, requestId: state.requestId, reasonCode: state.reasonCode, note: state.note.trim() });
      if (epoch === formEpoch) set({ receipt, sending: false });
    } catch (error) {
      if (epoch !== formEpoch) return;
      const message = String((error as Error)?.message || '');
      const sendError = (message.includes('Report limit reached') || message.includes('COMMUNITY_RATE_LIMIT')) ? 'limitReached'
        : message.includes('Report reason unavailable') ? 'reasonUnavailable'
        : (message.includes('Report target unavailable') || message.includes('COMMUNITY_UNAVAILABLE')) ? 'targetUnavailable'
        : message.includes('Report context unavailable') ? 'contextUnavailable' : 'sendFailed';
      set({ sending: false, sendError });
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
