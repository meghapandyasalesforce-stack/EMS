import { useQuery } from '@tanstack/react-query';
import axios from '../utils/axios';

export const reportingApprovalsKey = (userId) => ['reportingApprovals', userId];
export function reportingApprovalsUserId(user) {
  const id = user?._id || user?.id || user?.email;
  const organizationId = user?.organizationId?._id || user?.organizationId;
  return id ? `${organizationId || ''}:${id}` : null;
}

export default function useReportingApprovals(userId, includeDetails = false) {
  return useQuery({
    queryKey: [...reportingApprovalsKey(userId), includeDetails ? 'requests' : 'counts'],
    queryFn: async ({ signal }) => {
      const endpoint = '/v1/employee/pending-approvals';
      const { data } = await axios.get(includeDetails ? endpoint : `${endpoint}/counts`, { signal });
      return data;
    },
    enabled: Boolean(userId),
    refetchInterval: 30000,
    retry: false,
  });
}

export function useReportingApprovalHistory(userId, type, page) {
  return useQuery({
    queryKey: [...reportingApprovalsKey(userId), 'history', type, page],
    queryFn: async ({ signal }) => {
      const { data } = await axios.get('/v1/employee/pending-approvals/history', {
        params: { type, page }, signal,
      });
      return data;
    },
    enabled: Boolean(userId && type),
    refetchInterval: 30000,
    retry: false,
  });
}
