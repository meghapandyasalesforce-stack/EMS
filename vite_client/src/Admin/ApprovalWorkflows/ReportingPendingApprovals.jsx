import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import axios from '../../utils/axios';
import { AtsBadge, AtsEmpty, AtsPage, AtsPageHeader } from '../../components/recruitment/atsUi';
import LoadingSpinner from '../../components/LoadingSpinner';
import { getLeaveTypeDisplayName } from '../../constants/leaveConstants';
import useReportingApprovals, { reportingApprovalsKey, reportingApprovalsUserId } from '../../Hooks/useReportingApprovals';

const sections = [
  { id: 'leave', title: 'Leave Requests' },
  { id: 'wfh', title: 'WFH Requests' },
  { id: 'regularization', title: 'Attendance Regularization Requests' },
];

const formatDay = (date) => date ? new Date(date).toLocaleDateString(undefined, { timeZone: 'UTC' }) : '';

function requestDetails(type, request) {
  if (type === 'leave') {
    return [getLeaveTypeDisplayName(request.leaveType), request.startDate, request.endDate];
  }
  if (type === 'wfh') {
    return [request.halfDayType || request.wfhType, request.wfhDate, request.wfhDateTo];
  }
  return [request.regularizationType, request.attendanceDate];
}

async function decide(type, id, action, reason) {
  if (type === 'leave') {
    return axios.put(`/v1/admin/leave/update-leave-status/${id}`, {
      status: action === 'approve' ? 'approved' : 'rejected', rejectionReason: reason,
    });
  }
  if (type === 'wfh') {
    return axios.put(`/v1/both/wfh-requests/${id}/review`, { action, note: reason });
  }
  return axios.patch(`/v1/both/attendance-regularization/manager/${action}/${id}`, {
    rejectionReason: reason,
  });
}

export default function ReportingPendingApprovals() {
  const user = useSelector((state) => state.auth.user);
  const userId = reportingApprovalsUserId(user);
  const queryClient = useQueryClient();
  const { data, isPending, isError, refetch } = useReportingApprovals(userId, true);
  const [tab, setTab] = useState('leave');
  const [busy, setBusy] = useState(false);
  const [rejectId, setRejectId] = useState(null);
  const [reason, setReason] = useState('');

  const submit = async (request, action) => {
    setBusy(true);
    try {
      const response = await decide(tab, request._id, action, reason.trim());
      toast.success(response.data?.message || 'Request reviewed');
      setRejectId(null);
      setReason('');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not review the request');
    } finally {
      await queryClient.invalidateQueries({ queryKey: reportingApprovalsKey(userId) });
      setBusy(false);
    }
  };

  const requests = data?.requests?.[tab] || [];
  return (
    <AtsPage>
      <AtsPageHeader title="Pending Approvals" />
      {isPending ? <LoadingSpinner message="Loading pending approvals…" /> : isError ? (
        <div role="alert">
          Could not load pending approvals. <button className="cm-btn cm-btn--secondary" onClick={() => refetch()}>Retry</button>
        </div>
      ) : !data?.hasDirectReports ? <AtsEmpty title="You have no active direct reports" /> : (
        <>
          <div className="mb-4 flex flex-wrap gap-2" aria-label="Request category">
            {sections.map(({ id, title }) => (
              <button key={id} type="button" aria-pressed={tab === id} disabled={busy}
                className={`cm-btn ${tab === id ? 'cm-btn--primary' : 'cm-btn--secondary'}`}
                onClick={() => { setTab(id); setRejectId(null); setReason(''); }}>
                {title} ({data.requests[id].length})
              </button>
            ))}
          </div>
          {requests.length === 0 ? <AtsEmpty title="No pending requests in this category" /> : (
            <ul className="grid gap-3">
              {requests.map((request) => {
                const [type, start, end] = requestDetails(tab, request);
                const range = end && formatDay(end) !== formatDay(start)
                  ? `${formatDay(start)} – ${formatDay(end)}` : formatDay(start);
                return (
                  <li key={request._id} className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-semibold">{[request.employee.name, request.employee.lastName].filter(Boolean).join(' ')}</h2>
                        <p>{request.employee.employeeId}</p>
                        <p className="capitalize">{type?.replaceAll('_', ' ')} · {range}</p>
                        <p>Submitted {formatDay(request.createdAt)}</p>
                      </div>
                      <AtsBadge tone="pending">{request.status === 'submitted' ? 'Submitted' : 'Pending'}</AtsBadge>
                    </div>
                    <details className="my-3">
                      <summary className="cursor-pointer font-medium">View Details</summary>
                      <p className="mt-2 whitespace-pre-wrap">{request.reason}</p>
                      {request.remarks && <p className="whitespace-pre-wrap">{request.remarks}</p>}
                      {request.requestedClockIn && <p>Requested clock-in {new Date(request.requestedClockIn).toLocaleString()}</p>}
                      {request.requestedClockOut && <p>Requested clock-out {new Date(request.requestedClockOut).toLocaleString()}</p>}
                    </details>
                    {rejectId === request._id ? (
                      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); submit(request, 'reject'); }}>
                        <label>Rejection reason
                          <textarea className="block rounded border border-slate-300 p-2" required maxLength={500}
                            value={reason} onChange={(event) => setReason(event.target.value)} />
                        </label>
                        <button className="cm-btn cm-btn--primary" disabled={busy || !reason.trim()}>Confirm rejection</button>
                        <button type="button" className="cm-btn cm-btn--secondary" disabled={busy}
                          onClick={() => { setRejectId(null); setReason(''); }}>Cancel</button>
                      </form>
                    ) : (
                      <div className="flex gap-2">
                        <button type="button" className="cm-btn cm-btn--primary" disabled={busy}
                          onClick={() => submit(request, 'approve')}>Approve</button>
                        <button type="button" className="cm-btn cm-btn--secondary" disabled={busy}
                          onClick={() => { setRejectId(request._id); setReason(''); }}>Reject</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </AtsPage>
  );
}
