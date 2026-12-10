import ManagerHrReviewStatus from '../../components/ManagerHrReviewStatus';
import { formatPrimaryHrReviewer, formatRequestApprovalStatus, getManagerHrReviewLabels } from '../../utils/approvalStatusDisplay';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import {
  FiCheck,
  FiCheckCircle,
  FiDownload,
  FiInfo,
  FiSearch,
  FiX,
} from 'react-icons/fi';
import { toast } from 'react-toastify';
import axios from '../../utils/axios';
import LoadingSpinner from '../../components/LoadingSpinner';
import { AtsPage } from '../../components/recruitment/atsUi';
import ApprovalDetailModal from './ApprovalDetailModal';
import useAuthPermissions from '../../Hooks/useAuthPermissions';
import { BOTH_EMPLOYEE_DOCUMENT_REQUEST_ENDPOINT } from '../../utils/constant';
import { getLeaveTypeDisplayName } from '../../constants/leaveConstants';

/** Category tabs for the pending approvals inbox. */
const TABS = [
  { id: 'all', label: 'All' },
  { id: 'leave', label: 'Leave' },
  { id: 'regularization', label: 'Regularization' },
  { id: 'wfh', label: 'WFH' },
  { id: 'documents', label: 'Documents' },
];

const categoryFromEntityType = (entityType) => {
  switch (entityType) {
    case 'Leave':
      return 'leave';
    case 'AttendanceRegularization':
      return 'regularization';
    case 'Document':
      return 'documents';
    default:
      return 'all';
  }
};

const humanizeEntity = (entityType) =>
  String(entityType || 'Request').replace(/([a-z])([A-Z])/g, '$1 $2');

const formatApprovalDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric' });
};

const leaveRequestCopy = (approval) => {
  const meta = approval?.metadata || {};
  const start = formatApprovalDate(meta.startDate);
  const end = formatApprovalDate(meta.endDate);
  const range = start && end && start !== end ? `${start} – ${end}` : start || end;
  const days = Number(meta.duration);
  const duration = Number.isFinite(days) && meta.duration != null && meta.duration !== ''
    ? days === 0.5 ? 'Half day' : `${days} day${days === 1 ? '' : 's'}`
    : '';
  return {
    title: getLeaveTypeDisplayName(meta.leaveType),
    details: [range, duration].filter(Boolean).join(' · '),
  };
};

const requesterNameOf = (person) => {
  if (!person) return 'Unknown requester';
  if (typeof person === 'string') return person;
  return (
    [
      person.name,
      person.fullName,
      [person.firstName, person.lastName].filter(Boolean).join(' '),
      [person.name, person.lastName].filter(Boolean).join(' '),
    ].find((value) => value && String(value).trim()) || 'Unknown requester'
  );
};

const initialsOf = (name) =>
  String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || '?';

const relativeSubmitted = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const isSlaBreached = (item) => {
  if (item.slaEscalated) return true;
  const due = item.currentPendingStep?.dueDate;
  if (!due) return false;
  const dueDate = new Date(due);
  return !Number.isNaN(dueDate.getTime()) && dueDate.getTime() < Date.now();
};

const normalizeWorkflow = (approval) => {
  const name = requesterNameOf(approval.requestedBy);
  const role =
    approval.requestedBy?.designation ||
    approval.requestedBy?.role ||
    approval.requestedBy?.jobTitle ||
    '';
  const department = approval.requestedBy?.department || '';
  const entityType = approval.entityType || 'Other';
  const category = categoryFromEntityType(entityType);
  if (!category) return null;
  const leaveCopy = entityType === 'Leave' ? leaveRequestCopy(approval) : null;
  const title = leaveCopy?.title || humanizeEntity(entityType);
  const details = leaveCopy
    ? leaveCopy.details
    : getManagerHrReviewLabels(approval) ? approval.metadata?.reason || '' : approval.currentPendingStep?.stepName || approval.priority || '';
  const stage = !getManagerHrReviewLabels(approval) && ['Leave', 'AttendanceRegularization'].includes(entityType)
    ? formatRequestApprovalStatus({ status: 'pending', workflowSummary: { hasWorkflow: true, pendingStep: approval.currentPendingStep } })
    : null;
  return {
    ...approval,
    rowId: `wf-${approval._id}`,
    source: 'workflow',
    category,
    displayName: name,
    displayRole: role,
    displayDepartment: department,
    displayTitle: title,
    displayDetails: [stage, leaveCopy ? details : null].filter(Boolean).join(' · ') || details,
    submittedAt: approval.createdAt || approval.currentPendingStep?.dueDate,
    slaBreached: isSlaBreached(approval),
  };
};

const normalizeWfh = (request) => {
  const employee = request.employeeId || {};
  const name = requesterNameOf(employee);
  const start = request.wfhDate
    ? new Date(request.wfhDate).toLocaleDateString()
    : '';
  const end = request.wfhDateTo ? new Date(request.wfhDateTo).toLocaleDateString() : '';
  return {
    ...request,
    rowId: `wfh-${request._id}`,
    source: 'wfh',
    category: 'wfh',
    entityType: 'WFH',
    displayName: name,
    displayRole: employee.designation || employee.role || '',
    displayDepartment: employee.department || '',
    displayTitle: 'WFH Request',
    displayDetails: [start && end ? `${start} – ${end}` : start || end, request.reason]
      .filter(Boolean)
      .join(' · '),
    submittedAt: request.createdAt || request.submittedAt,
    slaBreached: false,
    requestedBy: employee,
  };
};

const normalizeDirectRequest = (request, source, category, title) => {
  const employee = request.employeeId || request.employee || {};
  const leave = source === 'leave' ? leaveRequestCopy({ metadata: request }) : null;
  return {
    ...request,
    rowId: `${source}-${request._id}`,
    source,
    category,
    displayName: requesterNameOf(employee),
    displayDepartment: employee.department || '',
    displayTitle: leave?.title || title,
    displayDetails: leave?.details || request.reason || '',
    submittedAt: request.createdAt,
    requestedBy: employee,
  };
};

const loadPendingRequestRows = async (path, field = 'data') => {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const { data } = await axios.get(path, { params: { status: 'pending', page, limit: 100 } });
    rows.push(...(data[field] || []));
    const pages = data.pagination?.totalPages ?? data.pagination?.pages ??
      Math.ceil((data.total ?? rows.length) / (data.limit || 100));
    if (page >= pages || !data[field]?.length) return rows;
  }
};

const normalizeDocVerify = (doc) => {
  const employee = doc.employeeId || doc.uploadedBy || {};
  const name = requesterNameOf(employee);
  const fileLabel = doc.fileName || doc.originalName || '';
  const typeLabel = doc.documentType || doc.name || '';
  return {
    ...doc,
    rowId: `docv-${doc._id}`,
    source: 'doc_verify',
    category: 'documents',
    entityType: 'Document',
    displayName: name,
    displayRole: employee.designation || employee.role || '',
    displayDepartment: employee.department || '',
    displayTitle: fileLabel || typeLabel || 'Document verification',
    displayDetails: fileLabel && typeLabel && typeLabel !== fileLabel
      ? typeLabel
      : (fileLabel ? 'Document upload' : 'Pending HR verification'),
    submittedAt: doc.createdAt || doc.uploadedAt,
    slaBreached: false,
    requestedBy: employee,
  };
};

const normalizeDocRequest = (item) => {
  const employee = item.employeeId || item.requestedBy || {};
  const name = requesterNameOf(employee);
  return {
    ...item,
    rowId: `docr-${item._id}`,
    source: 'doc_request',
    category: 'documents',
    entityType: 'DocumentRequest',
    displayName: name,
    displayRole: employee.designation || employee.role || '',
    displayDepartment: employee.department || '',
    displayTitle: item.documentType || item.type || 'Document request',
    displayDetails: item.purpose || item.remarks || 'Employee document request',
    submittedAt: item.createdAt || item.requestedAt,
    slaBreached: false,
    requestedBy: employee,
  };
};

const emptyCatch = () => ({ data: { data: [] } });

const PendingApprovals = () => {
  const { isOrgOwner, isHrManager, isHrExecutive } = useAuthPermissions();
  const centralHrReview = isOrgOwner || isHrManager || isHrExecutive;
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('All Departments');
  const [urgency, setUrgency] = useState('All');
  const [escalatedOnly, setEscalatedOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectedApproval, setSelectedApproval] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  const [drawerItem, setDrawerItem] = useState(null);
  const [modal, setModal] = useState(null);
  const [actionTargets, setActionTargets] = useState([]);
  const [rejectReason, setRejectReason] = useState('');
  const [delegateToId, setDelegateToId] = useState('');
  const [delegateComment, setDelegateComment] = useState('');
  const [delegateOptions, setDelegateOptions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [searchParams] = useSearchParams();
  const [loadError, setLoadError] = useState(null);
  const linkedRequest = searchParams.get('request');
  const linkedWfhId = /^wfh-([a-f0-9]{24})$/i.exec(linkedRequest || '')?.[1];
  const openedLink = useRef(null);

  useEffect(() => {
    if (searchParams.get('category') === 'wfh') setTab('wfh');
    if (searchParams.get('escalated') === '1') {
      setEscalatedOnly(true);
    }
  }, [searchParams]);

  const fetchPendingApprovals = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [workflowRes, docRows, docReqRes, wfhRows, linkedWfhRes, leaves, regularizations, compOffs] = await Promise.all([
        axios.get('/v1/admin/approvals/my-pending'),
        loadPendingRequestRows('/v1/admin/documents/pending').catch(() => []),
        axios
          .get(`${BOTH_EMPLOYEE_DOCUMENT_REQUEST_ENDPOINT}/approvals`, { withCredentials: true })
          .catch(emptyCatch),
        loadPendingRequestRows('/v1/both/wfh-requests/all', 'requests').catch(() => []),
        linkedWfhId
          ? axios.get('/v1/both/wfh-requests/all', {
              params: { requestId: linkedWfhId, status: 'pendingHr', limit: 1 },
              withCredentials: true,
            }).catch(emptyCatch)
          : null,
        centralHrReview ? loadPendingRequestRows('/v1/admin/leave/get-all-leaves', 'leaves').catch(() => []) : [],
        centralHrReview ? loadPendingRequestRows('/v1/both/attendance-regularization/manager/requests').catch(() => []) : [],
        centralHrReview ? loadPendingRequestRows('/v1/admin/comp-off/requests').catch(() => []) : [],
      ]);

      const workflowApprovals = (workflowRes.data?.data || [])
        .map(normalizeWorkflow)
        .filter(item => item && (centralHrReview || item.category !== 'all'));

      const workflowDocIds = new Set(
        workflowApprovals
          .filter((a) => a.entityType === 'Document')
          .map((a) => String(a.entityId))
      );
      const pendingDocs = docRows
        .filter((doc) => doc?._id && !workflowDocIds.has(String(doc._id)))
        .map(normalizeDocVerify);

      const pendingDocRequests = (docReqRes.data?.data || [])
        .filter((item) => String(item.status || '').toLowerCase() === 'pending')
        .map(normalizeDocRequest);

      const wfhById = new Map(
        [...wfhRows, ...(linkedWfhRes?.data?.requests || [])]
          .filter((item) => item.canReview !== false &&
            ['pending', 'submitted'].includes(String(item.status || '').toLowerCase()))
          .map((item) => [String(item._id), normalizeWfh(item)])
      );

      const workflowEntities = new Set(workflowApprovals.map(row => String(row.entityId)));
      const directOnly = rows => rows.filter(row => !workflowEntities.has(String(row._id)) && row.canReview !== false);
      const merged = [
        ...workflowApprovals,
        ...pendingDocs,
        ...pendingDocRequests,
        ...wfhById.values(),
        ...directOnly(leaves).map(row => normalizeDirectRequest(row, 'leave', 'leave', 'Leave Request')),
        ...directOnly(regularizations).map(row => normalizeDirectRequest(row, 'regularization', 'regularization', 'Attendance Regularization')),
        ...compOffs.map(row => normalizeDirectRequest(row, 'compoff', 'all', 'Comp-Off Request')),
      ];
      setApprovals(merged);
      setSelectedIds([]);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, [linkedWfhId, centralHrReview]);

  useEffect(() => {
    fetchPendingApprovals();
  }, [fetchPendingApprovals]);

  useEffect(() => {
    if (!linkedRequest) {
      openedLink.current = null;
      return;
    }
    if (openedLink.current === linkedRequest) return;
    const approval = approvals.find((item) => item.rowId === linkedRequest);
    if (!approval) return;
    openedLink.current = linkedRequest;
    setTab(approval.category);
    if (approval.source === 'workflow') {
      setDrawerItem(null);
      setSelectedApproval(approval);
      setShowDetail(true);
    } else {
      setShowDetail(false);
      setDrawerItem(approval);
    }
  }, [approvals, linkedRequest]);

  const canDecideApproval = (approval) => isOrgOwner || !approval?.requiresAdminApproval;

  const departments = useMemo(() => {
    const set = new Set(
      approvals.map((item) => item.displayDepartment).filter((value) => value && String(value).trim())
    );
    return ['All Departments', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [approvals]);

  const tabCounts = useMemo(() => {
    const counts = Object.fromEntries(TABS.map((item) => [item.id, 0]));
    approvals.forEach((item) => {
      if (counts[item.category] != null) counts[item.category] += 1;
    });
    counts.all = approvals.length;
    return counts;
  }, [approvals]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return approvals.filter((item) => {
      if (tab !== 'all' && item.category !== tab) return false;
      if (escalatedOnly && !item.slaBreached) return false;
      if (department !== 'All Departments' && item.displayDepartment !== department) return false;
      if (urgency === 'Overdue' && !item.slaBreached) return false;
      if (urgency === 'On time' && item.slaBreached) return false;
      if (!q) return true;
      return [item.displayName, item.rowId, item.displayTitle, item.displayDetails, item._id]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    });
  }, [approvals, tab, escalatedOnly, department, urgency, search]);

  const byId = useMemo(() => {
    const map = new Map();
    approvals.forEach((item) => map.set(item.rowId, item));
    return map;
  }, [approvals]);

  const resolveTargets = (rowId) => {
    if (rowId) {
      const item = byId.get(rowId);
      return item ? [item] : [];
    }
    if (selectedIds.length) {
      return selectedIds.map((id) => byId.get(id)).filter(Boolean);
    }
    return [];
  };

  const processOne = async (approval, action, comments = '') => {
    if (!canDecideApproval(approval)) {
      throw new Error('This request can only be decided by an organization admin');
    }

    if (['leave', 'regularization', 'compoff'].includes(approval.source)) {
      const approve = action === 'Approve';
      const decision = approve ? 'approve' : 'reject';
      if (approval.source === 'leave') {
        const response = await axios.put(`/v1/admin/leave/update-leave-status/${approval._id}`, {
          status: approve ? 'approved' : 'rejected', rejectionReason: comments,
        });
        return response.data?.workflowStillInProgress === true;
      }
      if (approval.source === 'regularization') {
        const response = await axios.patch(`/v1/both/attendance-regularization/manager/${decision}/${approval._id}`, {
          rejectionReason: comments,
        });
        return response.data?.data?.status === 'pending';
      }
      await axios.put(`/v1/admin/comp-off/${decision}/${approval._id}`, { rejectionReason: comments });
      return;
    }

    if (approval.source === 'wfh') {
      const response = await axios.put(
        `/v1/both/wfh-requests/${approval._id}/review`,
        { action: action === 'Approve' ? 'approve' : 'reject', ...(comments ? { note: comments } : {}) },
        { withCredentials: true }
      );
      return response.data?.status === 'pending';
    }

    if (approval.source === 'doc_verify') {
      if (action === 'Approve') {
        await axios.post(`/v1/admin/documents/${approval._id}/approve`, {}, { withCredentials: true });
      } else {
        await axios.post(
          `/v1/admin/documents/${approval._id}/reject`,
          { rejectionReason: comments },
          { withCredentials: true }
        );
      }
      return;
    }

    if (approval.source === 'doc_request') {
      if (action === 'Approve') {
        await axios.patch(
          `${BOTH_EMPLOYEE_DOCUMENT_REQUEST_ENDPOINT}/${approval._id}/approve`,
          { remarks: comments },
          { withCredentials: true }
        );
      } else {
        await axios.patch(
          `${BOTH_EMPLOYEE_DOCUMENT_REQUEST_ENDPOINT}/${approval._id}/reject`,
          { reason: comments },
          { withCredentials: true }
        );
      }
      return;
    }

    const response = await axios.post(`/v1/admin/approvals/process/${approval._id}`, {
      stepNumber: approval.currentPendingStep?.stepNumber,
      action,
      comments,
      ...(approval.hrOverrideAvailable ? { hrOverride: true } : {}),
      ...(approval.timeoutEscalationAvailable && !approval.hrOverrideAvailable
        ? { timeoutEscalation: true }
        : {}),
    });
    return response.data?.data?.status === 'In Progress';
  };

  const runBatch = async (targets, action, comments = '') => {
    if (!targets.length) {
      toast.warning('Select at least one request');
      return;
    }
    setBusy(true);
    let ok = 0;
    let pending = 0;
    let fail = 0;
    for (const target of targets) {
      try {
        if (await processOne(target, action, comments)) pending += 1;
        else ok += 1;
      } catch (error) {
        fail += 1;
        if (error.response?.status === 409) {
          toast.warning(error.response?.data?.message || 'Request already processed');
        } else if (fail === 1) {
          toast.error(error.response?.data?.message || error.message || 'Failed to process approval');
        }
      }
    }
    setBusy(false);
    setModal(null);
    setRejectReason('');
    setActionTargets([]);
    setSelectedIds([]);
    setShowDetail(false);
    setDrawerItem(null);
    if (pending) toast.info(`${pending} request(s) moved to the next approval stage`);
    if (ok) toast.success(`${ok} request(s) ${action === 'Approve' ? 'approved' : 'processed'}`);
    await fetchPendingApprovals();
  };

  const openReject = (rowId) => {
    const targets = resolveTargets(rowId);
    if (!targets.length) {
      toast.warning('Select at least one request');
      return;
    }
    setActionTargets(targets);
    setRejectReason('');
    setModal('reject');
  };

  const openInfo = (rowId) => {
    const targets = resolveTargets(rowId);
    if (!targets.length) return;
    const first = targets[0];
    if (first.source === 'workflow') {
      setSelectedApproval(first);
      setShowDetail(true);
      return;
    }
    setDrawerItem(first);
  };

  const openDelegate = async (rowId) => {
    const targets = resolveTargets(rowId).filter((item) => item.source === 'workflow' && item._id);
    if (!targets.length) {
      toast.info('Delegation is only available for workflow approval steps');
      return;
    }
    setActionTargets(targets);
    setDelegateToId('');
    setDelegateComment('');
    setModal('delegate');
    try {
      const response = await axios.get('/v1/admin/employee', {
        params: { page: 1, limit: 100 },
        withCredentials: true,
      });
      const raw = response.data?.data ?? response.data?.employees ?? response.data;
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.employees)
          ? raw.employees
          : Array.isArray(raw?.data)
            ? raw.data
            : [];
      setDelegateOptions(list);
    } catch {
      setDelegateOptions([]);
    }
  };

  const confirmDelegate = async () => {
    if (!delegateToId) {
      toast.warning('Select a delegate');
      return;
    }
    setBusy(true);
    let ok = 0;
    for (const target of actionTargets) {
      try {
        await axios.post(`/v1/admin/approvals/delegate/${target._id}`, {
          stepNumber: target.currentPendingStep?.stepNumber,
          delegateToId,
          comments: delegateComment,
        });
        ok += 1;
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to delegate approval');
      }
    }
    setBusy(false);
    setModal(null);
    setActionTargets([]);
    if (ok) toast.success(`${ok} request(s) delegated`);
    await fetchPendingApprovals();
  };

  const toggleSelected = (rowId) => {
    setSelectedIds((prev) =>
      prev.includes(rowId) ? prev.filter((id) => id !== rowId) : [...prev, rowId]
    );
  };

  const toggleSelectAll = (checked) => {
    setSelectedIds(checked ? filtered.map((item) => item.rowId) : []);
  };

  const exportAuditLog = () => {
    const rows = [
      ['ID', 'Employee', 'Category', 'Request', 'Details', 'Submitted', 'Deadline', 'Type'],
      ...approvals.map((item) => [
        item.rowId,
        item.displayName,
        item.category,
        item.displayTitle,
        item.displayDetails,
        item.submittedAt ? new Date(item.submittedAt).toISOString() : '',
        item.slaBreached ? 'Overdue' : 'On time',
        item.entityType || '',
      ]),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pending-approvals-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('List exported');
  };

  const batchApproveAll = () => {
    const targets = filtered.filter((item) => canDecideApproval(item));
    if (!targets.length) {
      toast.info('No approvable requests in this view');
      return;
    }
    runBatch(targets, 'Approve');
  };

  if (loading) {
    return (
      <AtsPage>
        <div className="flex min-h-[50vh] items-center justify-center">
          <LoadingSpinner message="Loading pending approvals…" />
        </div>
      </AtsPage>
    );
  }

  if (loadError) {
    const status = loadError.response?.status;
    const requestId = loadError.response?.headers?.['x-request-id'];
    return (
      <AtsPage>
        <h1 className="ats-page-title">Pending Approvals</h1>
        <div role="alert">
          <p>{loadError.response?.data?.code === 'DEV_BACKEND_UNREACHABLE'
            ? 'The EMS backend is unreachable. Check that the server is running on the configured port.'
            : `Could not load pending approvals${status ? ` (HTTP ${status})` : ''}.`}</p>
          {requestId && <p className="mb-2 text-sm text-slate-600">Request ID {requestId}</p>}
          <button type="button" className="cm-btn cm-btn--secondary" onClick={fetchPendingApprovals}>Retry</button>
        </div>
      </AtsPage>
    );
  }

  return (
    <AtsPage className="ats-approvals-page ats-gov-suite">
      <div className="ats-gov-suite__inner">
        <header className="ats-gov-suite__header">
          <div className="ats-gov-suite__header-copy">
            <div className="ats-gov-suite__title-row">
              <h1 className="ats-gov-suite__title">Pending Approvals</h1>
              <span className="ats-gov-suite__pending-pill">
                <span className="ats-gov-suite__pending-dot" aria-hidden />
                {approvals.length} Pending
              </span>
            </div>
            <p className="ats-gov-suite__subtitle">
              Review and approve employee requests that are waiting for you.
            </p>
          </div>
          <div className="ats-gov-suite__header-actions">
            <button type="button" className="ats-gov-suite__btn ats-gov-suite__btn--ghost" onClick={exportAuditLog}>
              <FiDownload aria-hidden />
              Export list
            </button>
            <button
              type="button"
              className="ats-gov-suite__btn ats-gov-suite__btn--primary"
              disabled={busy}
              onClick={batchApproveAll}
            >
              <FiCheckCircle aria-hidden />
              Approve all
            </button>
          </div>
        </header>

        <div className="ats-gov-suite__tabs" role="tablist" aria-label="Approval categories">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`ats-gov-suite__tab ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => {
                setTab(item.id);
                setSelectedIds([]);
              }}
            >
              <span>{item.label}</span>
              <span className="ats-gov-suite__tab-count">{tabCounts[item.id] || 0}</span>
            </button>
          ))}
        </div>

        <div className="ats-gov-suite__filters">
          <div className="ats-gov-suite__filters-left">
            <div className="ats-gov-suite__search">
              <FiSearch aria-hidden />
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSelectedIds([]);
                }}
                placeholder="Search by name, ID, or request type..."
                aria-label="Search approvals"
              />
            </div>
            <select
              aria-label="Department filter"
              value={department}
              onChange={(event) => {
                setDepartment(event.target.value);
                setSelectedIds([]);
              }}
            >
              {departments.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <select
              aria-label="Deadline filter"
              value={urgency}
              onChange={(event) => {
                setUrgency(event.target.value);
                setSelectedIds([]);
              }}
            >
              <option>All</option>
              <option>Overdue</option>
              <option>On time</option>
            </select>
          </div>
          <p className="ats-gov-suite__showing">
            Showing {filtered.length} of {approvals.length} requests
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="ats-gov-suite__empty">
            <div className="ats-gov-suite__empty-icon" aria-hidden>
              <FiCheckCircle />
            </div>
            <h2>Nothing waiting for you</h2>
            <p>
              {tab === 'all'
                ? 'There are no pending requests right now.'
                : 'There are no pending requests in this category right now.'}
            </p>
            <button
              type="button"
              className="ats-gov-suite__btn ats-gov-suite__btn--primary"
              onClick={() => {
                setSearch('');
                setDepartment('All Departments');
                setUrgency('All');
                setEscalatedOnly(false);
                fetchPendingApprovals();
              }}
            >
              Refresh
            </button>
          </div>
        ) : (
          <section className="ats-gov-suite__table-wrap">
            <div className="ats-gov-suite__table">
              <div className="ats-gov-suite__thead">
                <div className="ats-gov-suite__th ats-gov-suite__th--check">
                  <input
                    type="checkbox"
                    aria-label="Select all approvals"
                    checked={filtered.length > 0 && filtered.every((row) => selectedIds.includes(row.rowId))}
                    onChange={(event) => toggleSelectAll(event.target.checked)}
                  />
                </div>
                <div className="ats-gov-suite__th">Employee</div>
                <div className="ats-gov-suite__th">Request</div>
                <div className="ats-gov-suite__th">Submitted</div>
                <div className="ats-gov-suite__th">Deadline</div>
                <div className="ats-gov-suite__th ats-gov-suite__th--actions">Actions</div>
              </div>
              {filtered.map((row) => {
                const reviewerGuidance = formatPrimaryHrReviewer(row, { showReviewPolicy: centralHrReview });
                const canAct = canDecideApproval(row);
                return (
                  <div key={row.rowId} className="ats-gov-suite__trow">
                    <div className="ats-gov-suite__td ats-gov-suite__td--check">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.rowId)}
                        onChange={() => toggleSelected(row.rowId)}
                        aria-label={`Select ${row.displayName}`}
                      />
                      <span className="ats-gov-suite__avatar" aria-hidden>
                        {initialsOf(row.displayName)}
                      </span>
                    </div>
                    <div className="ats-gov-suite__td">
                      <button
                        type="button"
                        className="ats-gov-suite__name"
                        onClick={() => openInfo(row.rowId)}
                      >
                        {row.displayName}
                      </button>
                      <p className="ats-gov-suite__meta">
                        {[row.displayRole, row.displayDepartment].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                    <div className="ats-gov-suite__td">
                      <p className="ats-gov-suite__req-title">{row.displayTitle}</p>
                      {row.displayDetails ? <p className="ats-gov-suite__meta">{row.displayDetails}</p> : null}
                      <ManagerHrReviewStatus request={row} fallback={<p className="ats-gov-suite__meta">{reviewerGuidance}</p>} />
                    </div>
                    <div className="ats-gov-suite__td ats-gov-suite__td--muted">
                      {relativeSubmitted(row.submittedAt)}
                    </div>
                    <div className="ats-gov-suite__td">
                      <span
                        className={`ats-gov-suite__sla ${row.slaBreached ? 'is-breached' : 'is-ok'}`}
                      >
                        {row.slaBreached ? 'Overdue' : 'On time'}
                      </span>
                    </div>
                    <div className="ats-gov-suite__td ats-gov-suite__td--actions">
                      {canAct ? (
                        <button
                          type="button"
                          className="ats-gov-suite__approve"
                          disabled={busy}
                          onClick={() => runBatch([row], 'Approve')}
                        >
                          Approve
                        </button>
                      ) : null}
                      {canAct ? (
                        <button
                          type="button"
                          className="ats-gov-suite__icon-btn is-reject"
                          aria-label={`Reject ${row.displayName}`}
                          disabled={busy}
                          onClick={() => openReject(row.rowId)}
                        >
                          <FiX />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ats-gov-suite__icon-btn"
                        aria-label={`View ${row.displayName}`}
                        onClick={() => openInfo(row.rowId)}
                      >
                        <FiInfo />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="ats-gov-suite__table-foot">Showing {filtered.length} requests</p>
          </section>
        )}
      </div>

      {selectedIds.length > 0 ? (
        <div className="ats-gov-suite__bulk">
          <div className="ats-gov-suite__bulk-count">
            <span>{selectedIds.length}</span>
            Items Selected
          </div>
          <div className="ats-gov-suite__bulk-actions">
            <button
              type="button"
              className="ats-gov-suite__btn ats-gov-suite__btn--primary"
              disabled={busy}
              onClick={() => runBatch(resolveTargets(), 'Approve')}
            >
              <FiCheck aria-hidden />
              Approve ({selectedIds.length})
            </button>
            <button
              type="button"
              className="ats-gov-suite__btn ats-gov-suite__btn--danger"
              disabled={busy}
              onClick={() => openReject()}
            >
              <FiX aria-hidden />
              Reject
            </button>
            <button
              type="button"
              className="ats-gov-suite__btn ats-gov-suite__btn--ghost-dark"
              onClick={() => setSelectedIds([])}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {drawerItem
        ? createPortal(
            <div
              className="cm-hrms ats-ui ats-gov-suite ats-gov-suite__drawer-overlay"
              role="presentation"
              onClick={() => setDrawerItem(null)}
            >
              <aside
                className="ats-gov-suite__drawer"
                role="dialog"
                aria-modal="true"
                aria-label="Request details"
                onClick={(event) => event.stopPropagation()}
              >
                <header className="ats-gov-suite__drawer-head">
                  <div className="ats-gov-suite__drawer-head-text">
                    <p className="ats-gov-suite__drawer-kicker">Request details</p>
                    <h3 title={drawerItem.displayTitle}>{drawerItem.displayTitle}</h3>
                  </div>
                  <button type="button" aria-label="Close" onClick={() => setDrawerItem(null)}>
                    <FiX />
                  </button>
                </header>

                <div className="ats-gov-suite__drawer-body">
                  <section className="ats-gov-suite__drawer-card">
                    <div className="ats-gov-suite__drawer-identity">
                      <span className="ats-gov-suite__drawer-avatar" aria-hidden>
                        {initialsOf(drawerItem.displayName)}
                      </span>
                      <div className="ats-gov-suite__drawer-head-text">
                        <h4 title={drawerItem.displayName}>{drawerItem.displayName}</h4>
                        <p className="text-xs text-slate-600">
                          {formatPrimaryHrReviewer(drawerItem, { showReviewPolicy: centralHrReview })}
                        </p>
                        <p className="ats-gov-suite__drawer-sub">
                          {[drawerItem.displayRole, drawerItem.displayDepartment]
                            .filter(Boolean)
                            .join(' · ') || 'Employee'}
                        </p>
                      </div>
                    </div>
                  </section>

                  <section className="ats-gov-suite__drawer-card ats-gov-suite__drawer-card--accent">
                    <p className="ats-gov-suite__drawer-label">Request</p>
                    <p className="ats-gov-suite__drawer-value">{drawerItem.displayTitle}</p>
                    {drawerItem.source === 'wfh' && (
                      <ManagerHrReviewStatus request={drawerItem} fallback={<p className="ats-gov-suite__drawer-meta">{formatRequestApprovalStatus(drawerItem)}</p>} />
                    )}
                    {drawerItem.source === 'wfh' && (drawerItem.wfhDate || drawerItem.wfhDateTo) ? (
                      <p className="ats-gov-suite__drawer-meta">
                        {[
                          drawerItem.wfhDate
                            ? new Date(drawerItem.wfhDate).toLocaleDateString()
                            : null,
                          drawerItem.wfhDateTo
                            ? new Date(drawerItem.wfhDateTo).toLocaleDateString()
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' – ')}
                      </p>
                    ) : null}
                    {drawerItem.source === 'wfh' && drawerItem.reason ? (
                      <p className="ats-gov-suite__drawer-meta">{drawerItem.reason}</p>
                    ) : null}
                    {drawerItem.source !== 'wfh'
                    && drawerItem.displayDetails
                    && drawerItem.displayDetails !== drawerItem.displayTitle ? (
                      <p className="ats-gov-suite__drawer-meta">{drawerItem.displayDetails}</p>
                    ) : null}
                  </section>

                  <section className="ats-gov-suite__drawer-card">
                    <div className="ats-gov-suite__drawer-row">
                      <div>
                        <p className="ats-gov-suite__drawer-label">Deadline</p>
                        <span
                          className={`ats-gov-suite__sla ${drawerItem.slaBreached ? 'is-breached' : 'is-ok'}`}
                        >
                          {drawerItem.slaBreached ? 'Overdue' : 'On time'}
                        </span>
                      </div>
                      <div>
                        <p className="ats-gov-suite__drawer-label">Submitted</p>
                        <p className="ats-gov-suite__drawer-value ats-gov-suite__drawer-value--sm">
                          {relativeSubmitted(drawerItem.submittedAt)}
                        </p>
                      </div>
                    </div>
                    {drawerItem.currentPendingStep?.stepName ? (
                      <div className="ats-gov-suite__drawer-step">
                        <p className="ats-gov-suite__drawer-label">Current step</p>
                        <p className="ats-gov-suite__drawer-value ats-gov-suite__drawer-value--sm">
                          {drawerItem.currentPendingStep.stepName}
                        </p>
                      </div>
                    ) : null}
                  </section>
                </div>

                {canDecideApproval(drawerItem) ? (
                  <footer className="ats-gov-suite__drawer-foot">
                    <button
                      type="button"
                      className="ats-gov-suite__btn ats-gov-suite__btn--ghost ats-gov-suite__drawer-action"
                      onClick={() => openReject(drawerItem.rowId)}
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      className="ats-gov-suite__btn ats-gov-suite__btn--primary ats-gov-suite__drawer-action"
                      disabled={busy}
                      onClick={() => runBatch([drawerItem], 'Approve')}
                    >
                      Approve
                    </button>
                  </footer>
                ) : null}
              </aside>
            </div>,
            document.body
          )
        : null}

      {modal === 'reject' ? createPortal(
        <div className="cm-hrms ats-ui ats-gov-suite">
        <div className="ats-gov-suite__modal-overlay ats-gov-suite__modal-overlay--front" role="presentation" onClick={() => setModal(null)}>
          <div
            className="ats-gov-suite__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="ats-gov-suite__modal-head">
              <h3 id="reject-modal-title">Reject request</h3>
              <button type="button" aria-label="Close" onClick={() => setModal(null)}>
                <FiX />
              </button>
            </div>
            <p className="ats-gov-suite__modal-copy">
              Please enter a reason for rejecting this request.
            </p>
            <label className="ats-gov-suite__field">
              <span>Reason *</span>
              <textarea
                rows={4}
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                placeholder="Why are you rejecting this?"
              />
            </label>
            <div className="ats-gov-suite__modal-actions">
              <button type="button" className="ats-gov-suite__btn ats-gov-suite__btn--ghost" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="ats-gov-suite__btn ats-gov-suite__btn--danger"
                disabled={busy || !rejectReason.trim()}
                onClick={() => runBatch(actionTargets, 'Reject', rejectReason.trim())}
              >
                Reject
              </button>
            </div>
          </div>
        </div>
        </div>,
        document.body
      ) : null}

      {modal === 'delegate' ? createPortal(
        <div className="cm-hrms ats-ui ats-gov-suite">
        <div className="ats-gov-suite__modal-overlay ats-gov-suite__modal-overlay--front" role="presentation" onClick={() => setModal(null)}>
          <div
            className="ats-gov-suite__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delegate-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="ats-gov-suite__modal-head">
              <h3 id="delegate-modal-title">Pass to someone else</h3>
              <button type="button" aria-label="Close" onClick={() => setModal(null)}>
                <FiX />
              </button>
            </div>
            <p className="ats-gov-suite__modal-copy">
              Choose another person to review this request (only if the workflow allows it).
            </p>
            <label className="ats-gov-suite__field">
              <span>Employee</span>
              <select value={delegateToId} onChange={(event) => setDelegateToId(event.target.value)}>
                <option value="">Choose employee…</option>
                {delegateOptions.map((emp) => {
                  const id = emp._id || emp.id;
                  const label = requesterNameOf(emp);
                  return (
                    <option key={id} value={id}>
                      {label}
                      {emp.department ? ` · ${emp.department}` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="ats-gov-suite__field">
              <span>Comment (optional)</span>
              <textarea
                rows={3}
                value={delegateComment}
                onChange={(event) => setDelegateComment(event.target.value)}
                placeholder="Optional note for the delegate"
              />
            </label>
            <div className="ats-gov-suite__modal-actions">
              <button type="button" className="ats-gov-suite__btn ats-gov-suite__btn--ghost" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="ats-gov-suite__btn ats-gov-suite__btn--primary"
                disabled={busy || !delegateToId}
                onClick={confirmDelegate}
              >
                Pass request
              </button>
            </div>
          </div>
        </div>
        </div>,
        document.body
      ) : null}

      {showDetail && selectedApproval ? (
        <ApprovalDetailModal
          approval={selectedApproval}
          canAct={canDecideApproval(selectedApproval)}
          reviewerGuidance={formatPrimaryHrReviewer(selectedApproval, { showReviewPolicy: centralHrReview })}
          onClose={() => {
            setShowDetail(false);
            setSelectedApproval(null);
          }}
          onAction={(_approvalId, _stepNumber, action, comments) =>
            runBatch([selectedApproval], action, comments)
          }
        />
      ) : null}
    </AtsPage>
  );
};

export default PendingApprovals;
