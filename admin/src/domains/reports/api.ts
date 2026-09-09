import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import rpcWithSchema from '../../lib/rpc';
import { useAdminAuthStore } from '../../stores/authStore';
import { reportDetailSchema, reportReasonsSchema, reportsPageSchema, reportSavedSchema, type ReportReason, type ReportStatus } from './contracts';

export const REPORTS_KEY = ['admin', 'reports'] as const;
function useReportScope() {
  return useAdminAuthStore(state => state.isAuthenticated && state.admin
    ? state.admin.userId + ':' + state.admin.capabilities.join(',') : null);
}
export function useReportsQuery(kind: string, status: string) {
  const scope = useReportScope();
  return useInfiniteQuery({ queryKey: [...REPORTS_KEY, scope, 'list', kind, status], enabled: !!scope,
    initialPageParam: '', queryFn: ({ pageParam }) => rpcWithSchema('admin_list_reports', { kind, status, limit: 20, ...(pageParam ? { cursor: pageParam } : {}) }, reportsPageSchema),
    getNextPageParam: page => page.nextCursor || undefined });
}
export function useReportQuery(id: string) {
  const scope = useReportScope();
  return useQuery({ queryKey: [...REPORTS_KEY, scope, 'detail', id], enabled: !!scope && !!id,
    queryFn: () => rpcWithSchema('admin_get_report', { id }, reportDetailSchema) });
}
export function useReviewReportMutation() {
  const scope = useReportScope();
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (input: { id: string; version: number; status: ReportStatus; outcome: string; internalNote: string }) =>
    rpcWithSchema('admin_review_report', input, reportDetailSchema),
  onSuccess: report => {
    queryClient.setQueryData([...REPORTS_KEY, scope, 'detail', report.id], report);
    void queryClient.invalidateQueries({ queryKey: [...REPORTS_KEY, scope, 'list'] });
  } });
}
export function useReportReasonsQuery() {
  const scope = useReportScope();
  return useQuery({ queryKey: [...REPORTS_KEY, scope, 'reasons'], enabled: !!scope,
    queryFn: () => rpcWithSchema('admin_list_report_reasons', {}, reportReasonsSchema) });
}
export function useSaveReportReasonMutation() {
  const scope = useReportScope();
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (reason: ReportReason) => rpcWithSchema('admin_save_report_reason', reason, reportSavedSchema),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...REPORTS_KEY, scope, 'reasons'] }) });
}
