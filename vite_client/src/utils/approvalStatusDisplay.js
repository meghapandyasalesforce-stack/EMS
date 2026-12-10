/**
 * Presentation-only helpers for approval / leave workflow status.
 * Strips internal flags (SLA breach, HR override availability, escalation) from user-visible text.
 * Backend fields (slaEscalated, hrOverrideAvailable, etc.) are unchanged — only UI labels.
 */

import { formatStatusLabel } from './textFormat.js';

const INTERNAL_NOTE_RE = /sla\s*breach|hr\s*override\s*available|\bescalated\b|override\s*available/i;

/** Remove internal workflow wording from any status string returned by the API. */
export function sanitizeApprovalStatusText(raw) {
  if (raw == null) return '';
  let s = String(raw).trim();
  if (!s) return '';

  s = s.replace(/\s*[·•]\s*SLA\s+Breached\s*\(\s*HR\s+Override\s+Available\s*\)/gi, '');
  s = s.replace(/\s*[·•]\s*SLA\s+Breached/gi, '');
  s = s.replace(/\s*[·•]\s*Timed\s+out\s*\(\s*next\s+step\s+can\s+act\s*\)/gi, '');
  s = s.replace(/\s*[·•]\s*Timed\s+out/gi, '');
  s = s.replace(/\s*\(\s*HR\s+Override\s+Available\s*\)/gi, '');
  s = s.replace(/\s*[·•]\s*Escalated/gi, '');
  s = s.replace(/\bSLA\s+Breached\b/gi, '');
  s = s.replace(/\bHR\s+Override\s+Available\b/gi, '');
  s = s.replace(/\bSLA\s+breached\b/gi, '');
  s = s.replace(/\bTimed\s+out\b/gi, '');

  s = s.replace(/^(?:Pending Manager(?: Approval)?(?: \([^)]*\))?|Waiting for Manager)$/i, 'Pending Manager Approval');
  s = s.replace(/^(?:Awaiting HR approval|Waiting for HR|Pending HR Verification)$/i, 'Pending HR Verification');

  s = s.replace(/\s{2,}/g, ' ').replace(/\s*[·•]\s*$/g, '').trim();
  return s;
}

const APPROVER_TYPE_WAITING = {
  Manager: 'Pending Manager Approval',
  HR: 'Pending HR Verification',
  Executive: 'Waiting for executive',
  Finance: 'Waiting for finance',
};

/** Pending-step label from workflowSummary (ignores slaEscalated / hrOverride flags). */
export function getWorkflowWaitingLabel(workflowSummary) {
  const pending = workflowSummary?.pendingStep;
  if (!workflowSummary?.hasWorkflow || !pending) return null;
  return (
    APPROVER_TYPE_WAITING[pending.approverType] ||
    `Waiting: ${pending.stepName || `step ${pending.stepNumber}`}`
  );
}

export function formatHrOverrideOutcome(workflowSummary, status) {
  const st = (status || '').toLowerCase();
  if (!workflowSummary?.hrOverrideUsed) return null;
  if (st === 'approved') {
    return workflowSummary.hrOverrideByName
      ? `Approved by ${workflowSummary.hrOverrideByName}`
      : 'Approved by HR Manager';
  }
  if (st === 'rejected') {
    return workflowSummary.hrOverrideByName
      ? `Rejected by ${workflowSummary.hrOverrideByName}`
      : 'Rejected by HR Executive';
  }
  return null;
}

/** Leave list / drawer / employee views — maps API approvalStage + workflow to business-friendly text. */
export function formatLeaveApprovalStageDisplay(leave = {}) {
  const status = (leave?.status || '').toLowerCase();
  const hrLine = formatHrOverrideOutcome(leave?.workflowSummary, status);

  if (status === 'approved') return 'Approved';
  if (status === 'rejected') return hrLine || 'Rejected';
  if (status === 'cancelled') return 'Cancelled';

  if (status === 'pending') {
    const fromWorkflow = getWorkflowWaitingLabel(leave?.workflowSummary);
    if (fromWorkflow) return fromWorkflow;
    const cleaned = sanitizeApprovalStatusText(leave?.approvalStage);
    return !cleaned || /^pending$/i.test(cleaned) ? 'Pending Manager Approval' : cleaned;
  }

  return sanitizeApprovalStatusText(leave?.approvalStage || leave?.status || '—') || '—';
}

/** Describe the primary HR contact and the shared review policy. */
export function formatPrimaryHrReviewer(request, { showReviewPolicy = true } = {}) {
  const name = request.assignedHr?.name?.trim();
  const primary = name ? `Primary HR: ${name}.` : 'No primary HR assigned.';
  if (!showReviewPolicy) return primary;
  if (request.requiresAdminApproval) {
    return `${primary} Another eligible HR reviewer or an organization admin can review.`;
  }
  return `${primary} Any eligible HR can review.`;
}

/** Explain who can act on a leave request waiting for HR. */
export function formatLeaveHrReviewer(leave) {
  if (formatLeaveApprovalStageDisplay(leave) !== APPROVER_TYPE_WAITING.HR) return null;
  if (leave.requiresAdminApproval) {
    return 'Another eligible HR reviewer or an organization admin can review.';
  }
  return formatPrimaryHrReviewer(leave);
}

/** WFH records use a manager timestamp; leave and regularization have workflow steps. */
export function formatRequestApprovalStatus(request = {}) {
  const status = String(request.status || 'pending').toLowerCase();
  if (['pending', 'submitted'].includes(status)) {
    return request.managerApprovedAt
      ? APPROVER_TYPE_WAITING.HR
      : getWorkflowWaitingLabel(request.workflowSummary) || APPROVER_TYPE_WAITING.Manager;
  }
  return formatStatusLabel(status);
}

/** Read the current step and completed manager decisions without inferring approval from the stage. */
export function getManagerHrReviewLabels(request = {}) {
  const status = String(request.status || '').toLowerCase();
  if (!['pending', 'submitted', 'in progress'].includes(status)) return null;

  const summary = request.workflowSummary;
  const step = request.currentPendingStep || summary?.pendingStep;
  const steps = summary?.steps || request.steps || [];
  const managerApproved = Boolean(request.managerApprovedAt) || request.managerReview?.status === 'approved' ||
    steps.some(({ approverType, stepNumber, status: stepStatus }) => {
      const type = approverType || request.workflowId?.steps?.find(step => step.stepNumber === stepNumber)?.approverType;
      return type === 'Manager' && stepStatus === 'Approved';
    });
  const stage = sanitizeApprovalStatusText(request.approvalStage);
  const primaryHr = request.assignedHr?.name?.trim() || 'Unassigned';

  if (step?.approverType === 'HR' || (!step && (request.managerApprovedAt || stage === APPROVER_TYPE_WAITING.HR))) {
    return [
      ...(managerApproved ? ['Manager: Approved'] : []),
      'HR: Pending review',
      `Primary HR: ${primaryHr}`,
    ];
  }

  if (step?.approverType === 'Manager' || (!step && (request.wfhDate || stage === APPROVER_TYPE_WAITING.Manager))) {
    return ['Manager: Pending approval', `Primary HR: ${primaryHr}`];
  }
  return null;
}

export function formatCapitalRequestStatus(status) {
  return formatStatusLabel(status);
}

/**
 * Audit timeline — returns null to omit internal-only events from the UI.
 */
export function formatAuditTimelineEvent(event) {
  const action = event?.action || '';
  switch (action) {
    case 'request_submitted':
    case 'submitted':
      return 'Request submitted';
    case 'sla_timer_started': {
      const hoursMatch = String(event.note || '').match(/\((\d+\s*hours?)\)/i);
      return hoursMatch ? `Timer started (${hoursMatch[1]})` : 'Approval timer started';
    }
    case 'manager_notified':
    case 'approver_notified':
      if (
        event.note === 'Manager Notified' ||
        event.actorRole === 'Manager' ||
        /manager/i.test(event.note || '')
      ) {
        return 'Manager notified';
      }
      return sanitizeApprovalStatusText(event.note) || 'Approver notified';
    case 'sla_escalated':
    case 'hr_escalation_opened':
    case 'manager_step_skipped':
    case 'push_notifications_sent':
      return null;
    case 'hr_override_approved':
      return event.actorName ? `Approved by ${event.actorName}` : 'Approved by HR Manager';
    case 'hr_override_rejected':
      return event.actorName ? `Rejected by ${event.actorName}` : 'Rejected by HR Executive';
    case 'admin_bypass_approved':
      return 'Approved by Admin';
    default: {
      const note = String(event.note || '');
      if (INTERNAL_NOTE_RE.test(note)) return null;
      const label = sanitizeApprovalStatusText(note || action || 'Update');
      return label || null;
    }
  }
}

/** @deprecated alias for ApprovalDetailModal import name */
export const auditActionLabel = (event) => {
  const label = formatAuditTimelineEvent(event);
  if (label) return label;
  if (event?.action === 'submitted') return 'Submitted by Employee';
  return null;
};
