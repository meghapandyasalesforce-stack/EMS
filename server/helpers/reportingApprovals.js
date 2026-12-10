import mongoose from 'mongoose';
import Employee from '../models/employee.model.js';
import Leave from '../models/leave.model.js';
import WfhRequest from '../models/wfhRequest.model.js';
import AttendanceRegularization from '../models/attendanceRegularization.model.js';
import { ApprovalInstance } from '../models/approvalWorkflow.model.js';
import { getCurrentPendingStep } from './regularizationWorkflowActionHelper.js';
import { HR_ROLE_SELECT, resolveHrApplicantIds } from './functionalRolesHelper.js';
import { attachAssignedHr } from './hrAssignment.js';
import { getOrganizationId } from './organizationHelper.js';
import { isFeatureEnabledForTenant } from '../services/tenantService.js';
import { SAAS_FEATURES } from '../constants/saasFeatures.js';

const approvalTypes = {
    leave: {
        model: Leave, employeeField: 'employee', statuses: ['pending'], entityType: 'Leave',
        historyFields: 'approvedBy approvedAt rejectedBy rejectedAt rejectionReason',
        feature: SAAS_FEATURES.LEAVE,
        fields: 'leaveType startDate endDate reason',
    },
    wfh: {
        model: WfhRequest, employeeField: 'employeeId', statuses: ['pending', 'submitted'],
        historyFields: 'managerApprovedAt managerApprovedBy managerReviewNote reviewedBy reviewedAt reviewNote',
        feature: SAAS_FEATURES.ATTENDANCE,
        fields: 'wfhType halfDayType wfhDate wfhDateTo reason remarks',
    },
    regularization: {
        model: AttendanceRegularization, employeeField: 'employeeId', statuses: ['pending'], entityType: 'AttendanceRegularization',
        historyFields: 'reviewedBy reviewedAt managerResponse',
        feature: SAAS_FEATURES.ATTENDANCE,
        fields: 'regularizationType attendanceDate requestedClockIn requestedClockOut reason',
    },
};

const activeEmployee = { active: { $ne: false }, status: 'active' };

function getReportFilter(req, activeReportsOnly = true) {
    const actor = req.employee;
    const organizationId = getOrganizationId(req);
    if (!actor?._id || !organizationId || String(actor.organizationId) !== String(organizationId)) return null;
    return { ...(activeReportsOnly ? activeEmployee : {}), organizationId, managerId: actor._id, _id: { $ne: actor._id } };
}

async function actorIsActive(req, organizationId) {
    return Employee.exists({ ...activeEmployee, organizationId, _id: req.employee._id });
}

async function getWorkflowInstances(organizationId, requests) {
    const ids = requests.map((request) => request.approvalInstanceId).filter((id) => mongoose.isObjectIdOrHexString(id));
    if (!ids.length) return new Map();
    const instances = await ApprovalInstance.find({ _id: { $in: ids }, organizationId, status: 'In Progress' })
        .select('workflowId steps requestedBy entityId')
        .populate({ path: 'workflowId', select: 'steps.stepNumber steps.approverType', skipInvalidIds: true })
        .lean();
    return new Map(instances.map((instance) => [String(instance._id), instance]));
}

function canReviewWorkflow(request, instances, applicantId) {
    if (request.managerApprovedAt) return false;
    if (!request.approvalInstanceId) return true;
    const instance = instances.get(String(request.approvalInstanceId));
    if (!instance || String(instance.entityId) !== String(request._id) ||
        String(instance.requestedBy) !== String(applicantId)) return false;
    const currentStep = getCurrentPendingStep(instance);
    const step = currentStep?.approverType ? currentStep : instance.workflowId?.steps?.find((definition) => definition && definition.stepNumber === currentStep?.stepNumber);
    return step?.approverType === 'Manager';
}

export async function getReportingApprovals(req, includeDetails) {
    const filter = getReportFilter(req, false);
    const result = { hasDirectReports: false, pendingLeaveCount: 0, pendingWfhCount: 0, pendingRegularizationCount: 0, totalPendingCount: 0 };
    const requests = { leave: [], wfh: [], regularization: [] };
    if (!filter || !(await actorIsActive(req, filter.organizationId))) {
        return includeDetails ? { ...result, requests } : result;
    }

    const assignedReports = await Employee.find(filter).select(`name lastName employeeId active status assignedHrId ${HR_ROLE_SELECT}`).lean();
    result.hasDirectReports = assignedReports.length > 0;
    const reports = assignedReports.filter((report) => report.active !== false && report.status === 'active');
    if (!result.hasDirectReports) return includeDetails ? { ...result, requests } : result;

    const profiles = includeDetails ? await attachAssignedHr(reports, filter.organizationId) : reports;
    const reportsById = new Map(profiles.map((report) => [String(report._id), report]));
    const reportIds = reports.map(({ _id }) => _id);
    const hrIds = await resolveHrApplicantIds(reports);
    const enabledTypes = Object.entries(approvalTypes).filter(([, { feature }]) => isFeatureEnabledForTenant(req.tenant, feature));
    await Promise.all(enabledTypes.map(async ([type, { model, employeeField, statuses, fields }]) => {
        const applicantIds = type === 'wfh' ? reportIds : reportIds.filter((id) => !hrIds.has(String(id)));
        const managerStage = type === 'wfh' ? 'managerApprovedAt' : '';
        const pending = await model.find({ organizationId: filter.organizationId, [employeeField]: { $in: applicantIds }, status: { $in: statuses } })
            .select(`${employeeField} approvalInstanceId status createdAt ${managerStage} ${includeDetails ? fields : ''}`)
            .sort({ createdAt: -1 })
            .lean();
        const instances = await getWorkflowInstances(filter.organizationId, pending);
        requests[type] = pending
            .filter((request) => canReviewWorkflow(request, instances, request[employeeField]))
            .map(({ [employeeField]: applicantId, approvalInstanceId, ...request }) => {
                const { name, lastName, employeeId, assignedHr } = reportsById.get(String(applicantId));
                return {
                    ...request,
                    employee: { name, lastName, employeeId },
                    assignedHr,
                    approvalStage: 'Pending Manager Approval',
                };
            });
    }));

    result.pendingLeaveCount = requests.leave.length;
    result.pendingWfhCount = requests.wfh.length;
    result.pendingRegularizationCount = requests.regularization.length;
    result.totalPendingCount = result.pendingLeaveCount + result.pendingWfhCount + result.pendingRegularizationCount;
    return includeDetails ? { ...result, requests } : result;
}

function getWorkflowManagerReview(instance, actorId) {
    const steps = (instance.steps || []).filter(Boolean);
    const definitions = instance.workflowId?.steps || [];
    for (const step of steps) {
        const approverType = step.approverType || definitions.find(
            (definition) => definition?.stepNumber === step.stepNumber
        )?.approverType;
        if (approverType !== 'Manager' || !['Approved', 'Rejected'].includes(step.status)) continue;

        const at = step.actionDate?.getTime();
        if (at != null && at === instance.hrOverride?.at?.getTime()) continue;
        let reviewer = step.performedBy;
        if (!reviewer && at != null) {
            // Older records store the actual actor in the audit event and the assigned reviewer on the step.
            const nextActionAt = Math.min(...steps
                .map((candidate) => candidate.actionDate?.getTime())
                .filter((time) => time > at));
            const events = (instance.auditTrail || []).filter((event) =>
                event.at?.getTime() >= at && event.at.getTime() < nextActionAt);
            const action = step.status === 'Approved' ? 'step_approved' : 'step_rejected';
            const audit = events.find((event) => event.action === action);
            if (!audit && events.some((event) => event.action === 'admin_bypass_approved')) continue;
            reviewer = audit?.actorId;
        }
        if (String(reviewer || step.approverId) === String(actorId)) {
            return { status: step.status.toLowerCase(), at: step.actionDate, note: step.comments };
        }
    }
    return null;
}

function getLegacyManagerReview(type, request, actorId) {
    const matches = (id) => id != null && String(id) === String(actorId);
    if (type === 'wfh') {
        if (matches(request.managerApprovedBy)) {
            return { status: 'approved', at: request.managerApprovedAt, note: request.managerReviewNote };
        }
        if (request.status === 'rejected' && matches(request.reviewedBy)) {
            return { status: 'rejected', at: request.reviewedAt, note: request.reviewNote };
        }
    } else if (type === 'leave') {
        if (matches(request.rejectedBy)) {
            return { status: 'rejected', at: request.rejectedAt, note: request.rejectionReason };
        }
        if (matches(request.approvedBy)) return { status: 'approved', at: request.approvedAt };
    } else if (matches(request.reviewedBy)) {
        return { status: request.status, at: request.reviewedAt, note: request.managerResponse };
    }
    return null;
}

export async function getReportingApprovalHistory(req, type, { limit, skip }) {
    const options = Object.hasOwn(approvalTypes, type) ? approvalTypes[type] : null;
    const filter = getReportFilter(req, false);
    const empty = { requests: [], total: 0 };
    if (!options || !filter || !isFeatureEnabledForTenant(req.tenant, options.feature) ||
        !(await actorIsActive(req, filter.organizationId))) return empty;

    const { model, employeeField, entityType, fields, historyFields } = options;
    const { organizationId } = filter;
    const actorId = req.employee._id;
    const reports = await Employee.find(filter).select('name lastName employeeId assignedHrId').lean();
    if (!reports.length) return empty;
    const applicantIds = reports.map(({ _id }) => _id);
    const reviews = new Map();
    const workflowIds = [];
    if (entityType) {
        const instances = await ApprovalInstance.find({
            organizationId, entityType, requestedBy: { $in: applicantIds },
            $or: [{ 'steps.performedBy': actorId }, { 'steps.approverId': actorId }, { 'auditTrail.actorId': actorId }],
        })
            .select('entityId requestedBy workflowId steps hrOverride auditTrail')
            .populate({ path: 'workflowId', select: 'steps.stepNumber steps.approverType', skipInvalidIds: true })
            .lean();
        for (const instance of instances) {
            const review = getWorkflowManagerReview(instance, actorId);
            if (!review) continue;
            workflowIds.push({
                _id: instance.entityId, [employeeField]: instance.requestedBy, approvalInstanceId: instance._id,
            });
            reviews.set(String(instance._id), review);
        }
    }

    const legacy = type === 'wfh'
        ? [{ managerApprovedBy: actorId }, { status: 'rejected', reviewedBy: actorId }]
        : type === 'leave'
            ? [{ approvedBy: actorId }, { rejectedBy: actorId }]
            : [{ status: { $in: ['approved', 'rejected'] }, reviewedBy: actorId }];
    const match = {
        organizationId,
        [employeeField]: { $in: applicantIds },
        $or: [...workflowIds, ...legacy.map((query) => entityType ? { ...query, approvalInstanceId: null } : query)],
    };
    const [requests, total] = await Promise.all([
        model.find(match).select(`${employeeField} approvalInstanceId status createdAt ${fields} ${historyFields}`)
            .sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        model.countDocuments(match),
    ]);
    const pendingApplicantIds = new Set(requests
        .filter(request => ['pending', 'submitted'].includes(request.status))
        .map(request => String(request[employeeField])));
    const profilesWithHr = await attachAssignedHr(
        reports.filter(report => pendingApplicantIds.has(String(report._id))),
        organizationId
    );
    const reportsById = new Map([...reports, ...profilesWithHr].map(report => [String(report._id), report]));

    return {
        total,
        requests: requests.map(({ [employeeField]: applicantId, approvalInstanceId, ...request }) => {
            const { name, lastName, employeeId, assignedHr } = reportsById.get(String(applicantId));
            return {
                ...request,
                employee: { name, lastName, employeeId },
                assignedHr,
                managerReview: reviews.get(String(approvalInstanceId)) || getLegacyManagerReview(type, request, actorId),
                approvalStage: ['pending', 'submitted'].includes(request.status) ? 'Pending HR Verification' : undefined,
            };
        }),
    };
}

export const allowReportingDecision = (type) => async (req, res, next) => {
    const { model, employeeField, statuses } = approvalTypes[type];
    const filter = getReportFilter(req);
    const deny = () => res.status(403).json({ success: false, message: 'Only the current reporting manager can review this request.' });
    if (!filter) return deny();
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    try {
        const request = await model.findOne({ _id: req.params.id, organizationId: filter.organizationId })
            .select(`${employeeField} status approvalInstanceId ${type === 'wfh' ? 'managerApprovedAt' : ''}`).lean();
        if (!request || String(request[employeeField]) === String(req.employee._id)) return deny();
        const [actorActive, report] = await Promise.all([
            actorIsActive(req, filter.organizationId),
            Employee.findOne({ ...filter, _id: request[employeeField] }).select(HR_ROLE_SELECT).lean(),
        ]);
        if (!actorActive || !report) return deny();
        if (type !== 'wfh' && (await resolveHrApplicantIds([report])).size) return deny();
        if (!statuses.includes(request.status)) {
            return res.status(409).json({ success: false, message: 'This request is no longer pending.' });
        }
        if (type === 'leave' && !['approved', 'rejected'].includes(req.body?.status)) {
            return res.status(400).json({ success: false, message: 'Select approval or rejection.' });
        }
        const instances = await getWorkflowInstances(filter.organizationId, [request]);
        if (!canReviewWorkflow(request, instances, report._id)) return deny();

        req.reportingApproval = {
            stepNumber: getCurrentPendingStep(instances.get(String(request.approvalInstanceId)))?.stepNumber,
        };
        return next();
    } catch (error) {
        return next(error);
    }
};
