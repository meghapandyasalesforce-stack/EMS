import mongoose from 'mongoose';
import Employee from '../models/employee.model.js';
import Leave from '../models/leave.model.js';
import WfhRequest from '../models/wfhRequest.model.js';
import AttendanceRegularization from '../models/attendanceRegularization.model.js';
import { ApprovalInstance } from '../models/approvalWorkflow.model.js';
import { getCurrentPendingStep } from './regularizationWorkflowActionHelper.js';
import { HR_ROLE_SELECT, resolveHrApplicantIds } from './functionalRolesHelper.js';
import { getOrganizationId } from './organizationHelper.js';
import { isFeatureEnabledForTenant } from '../services/tenantService.js';
import { SAAS_FEATURES } from '../constants/saasFeatures.js';

const approvalTypes = {
    leave: {
        model: Leave, employeeField: 'employee', statuses: ['pending'],
        feature: SAAS_FEATURES.LEAVE,
        fields: 'leaveType startDate endDate reason',
    },
    wfh: {
        model: WfhRequest, employeeField: 'employeeId', statuses: ['pending', 'submitted'],
        feature: SAAS_FEATURES.ATTENDANCE,
        fields: 'wfhType halfDayType wfhDate wfhDateTo reason remarks',
    },
    regularization: {
        model: AttendanceRegularization, employeeField: 'employeeId', statuses: ['pending'],
        feature: SAAS_FEATURES.ATTENDANCE,
        fields: 'regularizationType attendanceDate requestedClockIn requestedClockOut reason',
    },
};

const activeEmployee = { active: { $ne: false }, status: 'active' };

function getReportFilter(req) {
    const actor = req.employee;
    const organizationId = getOrganizationId(req);
    if (!actor?._id || !organizationId || String(actor.organizationId) !== String(organizationId)) return null;
    return { ...activeEmployee, organizationId, managerId: actor._id, _id: { $ne: actor._id } };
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

function canReviewWorkflow(request, instances, employeeId, applicantId) {
    if (request.managerApprovedAt) return false;
    if (!request.approvalInstanceId) return true;
    const instance = instances.get(String(request.approvalInstanceId));
    if (!instance || String(instance.entityId) !== String(request._id) ||
        String(instance.requestedBy) !== String(applicantId)) return false;
    const currentStep = getCurrentPendingStep(instance);
    const step = currentStep?.approverType ? currentStep : instance.workflowId?.steps?.find((definition) => definition && definition.stepNumber === currentStep?.stepNumber);
    return Boolean(step && (step.approverType === 'Manager' ||
        (step.approverType !== 'HR' && String(currentStep.approverId) === String(employeeId))));
}

export async function getReportingApprovals(req, includeDetails) {
    const filter = getReportFilter(req);
    const result = { hasDirectReports: false, pendingLeaveCount: 0, pendingWfhCount: 0, pendingRegularizationCount: 0, totalPendingCount: 0 };
    const requests = { leave: [], wfh: [], regularization: [] };
    if (!filter || !(await actorIsActive(req, filter.organizationId))) {
        return includeDetails ? { ...result, requests } : result;
    }

    const reports = await Employee.find(filter).select(`name lastName employeeId ${HR_ROLE_SELECT}`).lean();
    result.hasDirectReports = reports.length > 0;
    if (!result.hasDirectReports) return includeDetails ? { ...result, requests } : result;

    const reportsById = new Map(reports.map((report) => [String(report._id), report]));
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
            .filter((request) => canReviewWorkflow(request, instances, req.employee._id, request[employeeField]))
            .map(({ [employeeField]: applicantId, approvalInstanceId, ...request }) => {
                const { name, lastName, employeeId } = reportsById.get(String(applicantId));
                return { ...request, employee: { name, lastName, employeeId } };
            });
    }));

    result.pendingLeaveCount = requests.leave.length;
    result.pendingWfhCount = requests.wfh.length;
    result.pendingRegularizationCount = requests.regularization.length;
    result.totalPendingCount = result.pendingLeaveCount + result.pendingWfhCount + result.pendingRegularizationCount;
    return includeDetails ? { ...result, requests } : result;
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
        if (!canReviewWorkflow(request, instances, req.employee._id, report._id)) return deny();

        req.reportingApproval = {
            stepNumber: getCurrentPendingStep(instances.get(String(request.approvalInstanceId)))?.stepNumber,
        };
        return next();
    } catch (error) {
        return next(error);
    }
};
