import ManagerHrReviewStatus from '../../components/ManagerHrReviewStatus';
import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { useQueryClient } from '@tanstack/react-query';
import { FiCalendar, FiCheck, FiChevronRight, FiClock, FiHome, FiInbox, FiX } from 'react-icons/fi';
import { toast } from 'react-toastify';
import axios from '../../utils/axios';
import { AtsEmpty, AtsPage, AtsPageHeader } from '../../components/recruitment/atsUi';
import LoadingSpinner from '../../components/LoadingSpinner';
import { getLeaveTypeDisplayName } from '../../constants/leaveConstants';
import { formatRequestApprovalStatus, getManagerHrReviewLabels } from '../../utils/approvalStatusDisplay';
import useReportingApprovals, { reportingApprovalsKey, reportingApprovalsUserId, useReportingApprovalHistory } from '../../Hooks/useReportingApprovals';

import './ReportingPendingApprovals.css';

const sections = [
  { id: 'leave', title: 'Leave Requests', Icon: FiCalendar },
  { id: 'wfh', title: 'WFH Requests', Icon: FiHome },
  { id: 'regularization', title: 'Attendance Regularization', Icon: FiClock },
];

const formatDay = (date) => date ? new Date(date).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : '';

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
  const { data, error, isPending, isError, isFetching, refetch } = useReportingApprovals(userId, true);
  const [tab, setTab] = useState('leave');
  const [view, setView] = useState('pending');
  const [page, setPage] = useState(1);
  const isHistory = view === 'history';
  const history = useReportingApprovalHistory(userId, isHistory ? tab : null, page);
  const [busy, setBusy] = useState(false);
  const [rejectId, setRejectId] = useState(null);
  const [reason, setReason] = useState('');

  const submit = async (request, action) => {
    if (isHistory) return;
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

  const requests = (isHistory ? history.data?.data : data?.requests?.[tab]) || [];
  const pagination = history.data?.pagination;
  const changeView = (nextView, nextTab = tab) => {
    setView(nextView);
    setTab(nextTab);
    setPage(1);
    setRejectId(null);
    setReason('');
  };
  const backendUnreachable = error?.response?.data?.code === 'DEV_BACKEND_UNREACHABLE';
  const failedStatus = error?.response?.status;
  const requestId = error?.response?.headers?.['x-request-id'];
  return (
    <AtsPage className="reporting-approvals">
      <AtsPageHeader title="Pending Approvals" />
      {isPending ? <LoadingSpinner message="Loading pending approvals…" /> : isError ? (
        <div role="alert">
          <p>{backendUnreachable
            ? 'The EMS backend is unreachable. Check that the server is running on the configured port.'
            : `Could not load pending approvals${failedStatus ? ` (HTTP ${failedStatus})` : ''}.`}</p>
          {requestId && <p className="mb-2 text-sm text-slate-600">Request ID {requestId}</p>}
          <button type="button" className="cm-btn cm-btn--secondary" disabled={isFetching} onClick={() => refetch()}>
            {isFetching ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      ) : !data?.hasDirectReports ? <AtsEmpty title="You have no direct reports" /> : (
        <>
          <div className="reporting-approvals__categories" role="group" aria-label="Approval view">
            <button type="button" className="reporting-approvals__category" aria-pressed={!isHistory}
              disabled={busy} onClick={() => changeView('pending')}>Pending</button>
            <button type="button" className="reporting-approvals__category" aria-pressed={isHistory}
              disabled={busy} onClick={() => changeView('history')}>History</button>
          </div>
          <div className="reporting-approvals__categories" role="group" aria-label="Request category">
            {sections.map(({ id, title, Icon }) => (
              <button key={id} type="button" aria-pressed={tab === id} disabled={busy}
                className="reporting-approvals__category"
                onClick={() => changeView(view, id)}>
                <Icon aria-hidden="true" />
                {title}
                {!isHistory && <span>{data.requests[id].length}</span>}
              </button>
            ))}
          </div>
          {isHistory && history.isPending ? <LoadingSpinner message="Loading approval history…" /> :
            isHistory && history.isError ? (
              <div role="alert">
                <p>Could not load approval history.</p>
                <button type="button" className="cm-btn cm-btn--secondary" disabled={history.isFetching}
                  onClick={() => history.refetch()}>Retry</button>
              </div>
            ) : requests.length === 0 ? (
              <AtsEmpty icon={FiInbox} title={isHistory ? 'No reviewed requests in this category' : 'No pending requests in this category'} />
            ) : (
            <ul className="reporting-approvals__list">
              {requests.map((request) => {
                const [type, start, end] = requestDetails(tab, request);
                const range = end && formatDay(end) !== formatDay(start)
                  ? `${formatDay(start)} – ${formatDay(end)}` : formatDay(start);
                return (
                  <li key={request._id} className="reporting-approvals__card">
                    <div className="reporting-approvals__row">
                      <div className="reporting-approvals__employee">
                        <span className="reporting-approvals__avatar" aria-hidden="true">
                          {[request.employee.name, request.employee.lastName].filter(Boolean).map((name) => name.trim().charAt(0)).join('').toUpperCase() || '—'}
                        </span>
                        <div>
                          <h2>{[request.employee.name, request.employee.lastName].filter(Boolean).join(' ')}</h2>
                          <p>{request.employee.employeeId}</p>
                        </div>
                      </div>
                      <ManagerHrReviewStatus request={request} fallback={<span className="reporting-approvals__status">{request.approvalStage || formatRequestApprovalStatus(request)}</span>} />
                    </div>
                    <div className="reporting-approvals__metadata">
                      <div className="reporting-approvals__request">
                        <p>{type?.replaceAll('_', ' ')}</p>
                        <p><FiCalendar aria-hidden="true" /> {range}</p>
                      </div>
                      <div className="reporting-approvals__submitted">
                        <p>Submitted</p>
                        <p>{formatDay(request.createdAt)}</p>
                      </div>
                    </div>
                    <div className="reporting-approvals__footer">
                      <details className="reporting-approvals__details">
                        <summary><FiChevronRight aria-hidden="true" /> View Details</summary>
                        <div className="reporting-approvals__reason">
                          <p>{request.reason}</p>
                          {request.remarks && <p>{request.remarks}</p>}
                          {isHistory && request.managerReview && (
                            <>
                              {!getManagerHrReviewLabels(request) ? (
                                <p>Your decision: {formatRequestApprovalStatus(request.managerReview)}
                                  {request.managerReview.at ? ` · ${formatDay(request.managerReview.at)}` : ''}</p>
                              ) : null}
                              {request.managerReview.note && <p>{request.managerReview.note}</p>}
                            </>
                          )}
                          {request.requestedClockIn && <p>Requested clock-in {new Date(request.requestedClockIn).toLocaleString()}</p>}
                          {request.requestedClockOut && <p>Requested clock-out {new Date(request.requestedClockOut).toLocaleString()}</p>}
                        </div>
                      </details>
                      {!isHistory && (rejectId === request._id ? (
                        <form className="reporting-approvals__reject-form" onSubmit={(event) => { event.preventDefault(); submit(request, 'reject'); }}>
                          <label>Rejection reason
                            <textarea required maxLength={500}
                              value={reason} onChange={(event) => setReason(event.target.value)} />
                          </label>
                          <button className="cm-btn cm-btn--primary" disabled={busy || !reason.trim()}>Confirm rejection</button>
                          <button type="button" className="cm-btn cm-btn--secondary" disabled={busy}
                            onClick={() => { setRejectId(null); setReason(''); }}>Cancel</button>
                        </form>
                      ) : (
                        <div className="reporting-approvals__actions">
                          <button type="button" className="cm-btn cm-btn--primary" disabled={busy}
                            onClick={() => submit(request, 'approve')}><FiCheck aria-hidden="true" /> Approve</button>
                          <button type="button" className="cm-btn cm-btn--secondary reporting-approvals__reject" disabled={busy}
                            onClick={() => { setRejectId(request._id); setReason(''); }}><FiX aria-hidden="true" /> Reject</button>
                        </div>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {isHistory && pagination?.pages > 1 && (
            <nav className="reporting-approvals__categories" aria-label="History pages">
              <button type="button" className="cm-btn cm-btn--secondary" disabled={!pagination.hasPrev}
                onClick={() => setPage((current) => current - 1)}>Previous</button>
              <span>Page {pagination.page} of {pagination.pages}</span>
              <button type="button" className="cm-btn cm-btn--secondary" disabled={!pagination.hasNext}
                onClick={() => setPage((current) => current + 1)}>Next</button>
            </nav>
          )}
        </>
      )}
    </AtsPage>
  );
}
