import { attachAssignedHr } from '../../helpers/hrAssignment.js';
import { notifyEmployeeApprovalStage, notifyHrVerification } from '../../services/approvalWorkflowService.js';
import { checkEmployeeDayRequest } from '../../helpers/employeeDayRequestConflict.js';
import { withWfhWriteLock } from '../../helpers/wfhWriteLock.js';
import { isHrEmployee, isAdminUser } from '../../helpers/regularizationWorkflowActionHelper.js';
import WfhRequest from "../../models/wfhRequest.model.js";
import { shouldScopeDataToManagedTeam } from '../../helpers/permissionService.js';
import Employee from "../../models/employee.model.js";
import logger from "../../helpers/logger.js";
import { getOrganizationId, addOrganizationFilter } from "../../helpers/organizationHelper.js";
import { getLeaveNotificationEmails } from "../../helpers/leaveEmailHelper.js";
import { sendWfhApprovalEmail, sendWfhRejectionEmail, sendWfhRequestEmail } from "../../helpers/emailSender.js";
import { runInBackground } from "../../helpers/backgroundTasks.js";
import { getManagerEmployeeIds } from "../../helpers/managerHelper.js";
import {
    persistThreadRootMessageId,
    resolveStoredThreadRootMessageId,
    THREAD_ROOT_REPLY_LOOKUP
} from "../../helpers/emailThreadPersistenceHelper.js";
import { validateEmployeeWfhEligibility, findWfhRequestConflicts, parseLocalDate } from "../../helpers/wfhCalendarHelper.js";

/**
 * Create a Work From Home request (employee).
 * Independent application, reviewed by the existing manager/HR/admin workflow.
 * Applicable HR schedules and active requests reserve their dates.
 */
export const createWfhRequest = withWfhWriteLock(async (req, res) => {
    try {
        if (!req.employee || !req.employee._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required. Please log in again.',
                code: 'AUTHENTICATION_REQUIRED'
            });
        }

        const organizationId = getOrganizationId(req);
        if (!organizationId) {
            return res.status(400).json({
                success: false,
                message: 'Organization ID is required',
                code: 'MISSING_ORGANIZATION_ID'
            });
        }

        const { wfhDate, wfhDateFrom, wfhDateTo, wfhType, halfDayType, reason, remarks } = req.body;
        const fromDateRaw = wfhDateFrom || wfhDate;
        const fromDate = parseLocalDate(fromDateRaw);
        const toDateRaw = wfhDateTo || fromDateRaw;
        const toDate = parseLocalDate(toDateRaw);

        // Default to full_day for backward compatibility
        const normalizedWfhType = wfhType || 'full_day';

        if (!fromDate || Number.isNaN(fromDate.getTime())) {
            return res.status(400).json({
                success: false,
                message: 'A valid WFH start date is required'
            });
        }
        if (!toDate || Number.isNaN(toDate.getTime())) {
            return res.status(400).json({
                success: false,
                message: 'A valid WFH end date is required'
            });
        }
        if (toDate < fromDate) {
            return res.status(400).json({
                success: false,
                message: 'WFH end date cannot be before the start date'
            });
        }

        if (!['full_day', 'half_day'].includes(normalizedWfhType)) {
            return res.status(400).json({ success: false, message: 'Invalid WFH type' });
        }
        if (String(reason || '').trim().length > 500 || String(remarks || '').trim().length > 500) {
            return res.status(400).json({ success: false, message: 'Reason and remarks cannot exceed 500 characters' });
        }

        // Half Day WFH specific validations
        if (normalizedWfhType === 'half_day') {
            if (!halfDayType || !['first_half', 'second_half'].includes(halfDayType)) {
                return res.status(400).json({
                    success: false,
                    message: 'Please select First Half or Second Half for Half Day WFH'
                });
            }
            // Half Day WFH can only be for a single date
            if (fromDate.toDateString() !== toDate.toDateString()) {
                return res.status(400).json({
                    success: false,
                    message: 'Half Day WFH can only be requested for a single date'
                });
            }
        }

        if (!reason || !String(reason).trim()) {
            return res.status(400).json({
                success: false,
                message: 'Reason is required'
            });
        }

        const eligibility = await validateEmployeeWfhEligibility({
            organizationId,
            employeeId: req.employee._id,
            fromDate: fromDateRaw,
            toDate: toDateRaw
        });
        if (!eligibility.ok) {
            return res.status(400).json({
                success: false,
                message: eligibility.message,
                code: eligibility.code,
                details: eligibility.details
            });
        }

        const conflicts = await findWfhRequestConflicts({ organizationId, employeeId: req.employee._id, fromDate, toDate });
        if (conflicts.length) {
            const dates = [...new Set(conflicts.flatMap((conflict) => conflict.dates))].sort();
            return res.status(409).json({ success: false, code: 'WFH_REQUEST_CONFLICT', message: `You already have a pending or approved WFH request on: ${dates.join(', ')}. The entire request was not submitted.`, details: { dates, conflicts } });
        }

        if (!(await checkEmployeeDayRequest(req, res, { organizationId, employeeId: req.employee._id, startDate: fromDate, endDate: toDate }))) return;
        const wfhRequest = await WfhRequest.create({
            organizationId,
            employeeId: req.employee._id,
            wfhDate: fromDate,
            wfhDateTo: toDate,
            wfhType: normalizedWfhType,
            halfDayType: normalizedWfhType === 'half_day' ? halfDayType : undefined,
            reason: String(reason).trim(),
            remarks: remarks ? String(remarks).trim() : ''
        });

        // Send notification email in the background so the API responds quickly.
        runInBackground('wfh-request-email', async () => {
            const employee = await Employee.findById(req.employee._id).lean();
            if (!employee) return;

            const { managerEmail, ccEmails } = await getLeaveNotificationEmails(employee, organizationId);

            if (!managerEmail && (!ccEmails || ccEmails.length === 0)) {
                logger.warn('No recipients found for WFH request email', {
                    wfhRequestId: wfhRequest._id,
                    employeeId: employee._id
                });
                return;
            }

            // If no manager, send directly to the first CC recipient (HR/Admin)
            const toEmail = managerEmail || ccEmails[0];
            const cc = managerEmail ? ccEmails : ccEmails.slice(1);

            const sendResult = await sendWfhRequestEmail(
                {
                    _id: wfhRequest._id,
                    employeeName: [employee.name, employee.lastName].filter(Boolean).join(' '),
                    employeeId: employee.employeeId,
                    department: employee.department,
                    designation: employee.position,
                    wfhDate: wfhRequest.wfhDate,
                    wfhDateTo: wfhRequest.wfhDateTo,
                    wfhType: wfhRequest.wfhType,
                    halfDayType: wfhRequest.halfDayType,
                    reason: wfhRequest.reason,
                    remarks: wfhRequest.remarks,
                    submittedAt: wfhRequest.createdAt,
                    managerName: employee.manager || 'Manager'
                },
                toEmail,
                cc,
                employee.email
            );

            await persistThreadRootMessageId(WfhRequest, wfhRequest._id, sendResult?.threadRootMessageId);
            await WfhRequest.updateOne({ _id: wfhRequest._id }, { $set: { emailSent: true } });

            logger.info('WFH request email dispatched', {
                wfhRequestId: wfhRequest._id,
                employeeId: employee._id
            });
        });

        return res.status(201).json({
            success: true,
            message: 'Work From Home request submitted successfully. Your manager, HR, and admin will be notified by email.',
            request: wfhRequest
        });
    } catch (error) {
        if (error.code === 'WFH_WRITE_LOCK_LOST') return res.status(409).json({ success: false, code: error.code, message: error.message });
        logger.error('Error creating WFH request', {
            error: error.message,
            stack: error.stack,
            employeeId: req.employee?._id
        });
        return res.status(500).json({
            success: false,
            message: 'Failed to submit Work From Home request'
        });
    }
});

/**
 * List the logged-in employee's own WFH requests.
 */
export const getMyWfhRequests = async (req, res) => {
    try {
        if (!req.employee || !req.employee._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required. Please log in again.',
                code: 'AUTHENTICATION_REQUIRED'
            });
        }

        const organizationId = getOrganizationId(req);
        const requests = await WfhRequest.find({
            organizationId,
            employeeId: req.employee._id
        })
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        return res.json({ success: true, requests });
    } catch (error) {
        logger.error('Error fetching my WFH requests', {
            error: error.message,
            employeeId: req.employee?._id
        });
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch Work From Home requests'
        });
    }
};

/**
 * List all WFH requests for the organization (admin / HR / manager).
 */
export const getAllWfhRequests = async (req, res) => {
    try {
        const { startDate, endDate, page = '1', limit = '25', status, search, requestId } = req.query;

        const organizationId = getOrganizationId(req);
        const filter = addOrganizationFilter(req, {});
        if (requestId) {
            if (typeof requestId !== 'string' || !/^[a-f0-9]{24}$/i.test(requestId)) {
                return res.status(400).json({ success: false, message: 'Invalid WFH request ID' });
            }
            filter._id = requestId;
        }

        // Managers should only see WFH applications submitted by their team.
        // HR and admins retain organization-wide visibility.
        const isManager = shouldScopeDataToManagedTeam(req);
        if (isManager) {
            const teamEmployeeIds = await getManagerEmployeeIds(Employee, organizationId, req.employee);
            filter.employeeId = { $in: teamEmployeeIds };
        }
        const statusFilter = String(status || '').trim();
        if (['pending', 'pendingManager', 'pendingHr'].includes(statusFilter)) {
            filter.status = { $in: ['pending', 'submitted'] };
            if (statusFilter === 'pendingManager' || (statusFilter === 'pending' && isManager)) filter.managerApprovedAt = null;
            if (statusFilter === 'pendingHr') filter.managerApprovedAt = { $ne: null };
        } else if (statusFilter === 'approved' || statusFilter === 'rejected') {
            filter.status = statusFilter;
        }

        const searchText = String(search || '').trim().slice(0, 80);
        if (searchText) {
            const escaped = searchText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rx = new RegExp(escaped, 'i');
            const matchedEmployees = await Employee.find(
                addOrganizationFilter(req, {
                    $or: [
                        { name: rx },
                        { lastName: rx },
                        { email: rx },
                        { employeeId: rx },
                        { department: rx },
                    ],
                })
            ).select('_id').limit(300).lean();
            const employeeIds = matchedEmployees.map((row) => row._id);
            filter.$and = [...(filter.$and || []), {
                $or: [
                    ...(employeeIds.length ? [{ employeeId: { $in: employeeIds } }] : []),
                    { reason: rx },
                    { remarks: rx },
                ],
            }];
        }

        if (startDate || endDate) {
            filter.wfhDate = {};
            if (startDate && !Number.isNaN(new Date(startDate).getTime())) {
                filter.wfhDate.$gte = new Date(startDate);
            }
            if (endDate && !Number.isNaN(new Date(endDate).getTime())) {
                const end = new Date(endDate);
                end.setHours(23, 59, 59, 999);
                filter.wfhDate.$lte = end;
            }
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));

        const countFilter = { ...filter };
        delete countFilter.status;
        delete countFilter.managerApprovedAt;

        const pendingScope = { ...countFilter, status: { $in: ['pending', 'submitted'] } };
        const [requests, total, allTotal, pendingManager, pendingHr] = await Promise.all([
            WfhRequest.find(filter)
                .populate({
                    path: 'employeeId',
                    select: 'name lastName email department position employeeId manager managerId profilePhoto assignedHrId',
                    populate: {
                        path: 'managerId',
                        select: 'name lastName employeeId'
                    }
                })
                .sort({ createdAt: -1 })
                .skip((pageNum - 1) * limitNum)
                .limit(limitNum)
                .lean(),
            WfhRequest.countDocuments(filter),
            WfhRequest.countDocuments(countFilter),
            WfhRequest.countDocuments({ ...pendingScope, managerApprovedAt: null }),
            WfhRequest.countDocuments({ ...pendingScope, managerApprovedAt: { $ne: null } }),
        ]);

        return res.json({
            success: true,
            requests: await attachAssignedHr(requests.map((request) => ({
                ...request,
                canReview: ['pending', 'submitted'].includes(request.status) && (!isManager || !request.managerApprovedAt),
            })), getOrganizationId(req), 'employeeId'),
            total,
            allTotal,
            statusCounts: { pendingManager, pendingHr },
            page: pageNum,
            limit: limitNum
        });
    } catch (error) {
        logger.error('Error fetching WFH requests', { error: error.message });
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch Work From Home requests'
        });
    }
};

/**
 * Approve or reject a WFH request (admin / HR / manager).
 * PUT /api/v1/both/wfh-requests/:id/review  { action: 'approve' | 'reject', note? }
 */
export const reviewWfhRequest = withWfhWriteLock(async (req, res) => {
    try {
        const { id } = req.params;
        const { action, note } = req.body;

        if (!['approve', 'reject'].includes(action)) {
            return res.status(400).json({
                success: false,
                message: "Action must be 'approve' or 'reject'"
            });
        }
        if (action === 'reject' && (!note || !String(note).trim())) {
            return res.status(400).json({
                success: false,
                message: 'A rejection reason is required'
            });
        }

        const filter = addOrganizationFilter(req, { _id: id });
        const wfhRequest = await WfhRequest.findOne(filter);
        if (!wfhRequest) {
            return res.status(404).json({
                success: false,
                message: 'Work From Home request not found'
            });
        }

        if (!['pending', 'submitted'].includes(wfhRequest.status)) {
            return res.status(409).json({
                success: false,
                message: `This request has already been ${wfhRequest.status}`
            });
        }

        // Managers may only act on requests from their own team.
        const organizationId = getOrganizationId(req);
        const isManager = shouldScopeDataToManagedTeam(req);
        if (isManager) {
            const inTeam = req.reportingApproval
                ? await Employee.exists({ _id: wfhRequest.employeeId, organizationId, managerId: req.employee._id, status: 'active', active: { $ne: false } })
                : (await getManagerEmployeeIds(Employee, organizationId, req.employee))
                    .some((empId) => String(empId) === String(wfhRequest.employeeId));
            if (!inTeam) {
                return res.status(403).json({
                    success: false,
                    message: 'You can only review Work From Home requests from your team'
                });
            }
        }

        if (isManager && wfhRequest.managerApprovedAt) {
            return res.status(409).json({ success: false, message: 'This request is awaiting HR verification.' });
        }

        if (action === 'approve' && isManager) {
            await req.assertWfhWriteLock?.();
            const result = await WfhRequest.updateOne(
                { _id: wfhRequest._id, organizationId, status: { $in: ['pending', 'submitted'] }, managerApprovedAt: null },
                { $set: { managerApprovedAt: new Date(), managerApprovedBy: req.employee._id, managerReviewNote: String(note || '').trim().slice(0, 500) } }
            );
            if (!result.modifiedCount) {
                return res.status(409).json({ success: false, message: 'The request has changed. Refresh and try again.' });
            }
            runInBackground('wfh-manager-approved-employee', () => notifyEmployeeApprovalStage({
                organizationId, entityType: 'WFH', entityId: wfhRequest._id, employeeId: wfhRequest.employeeId,
            }));
            runInBackground('wfh-hr-verification', async () => {
                const requester = await Employee.findById(wfhRequest.employeeId).select('name lastName').lean();
                await notifyHrVerification({ organizationId, entityType: 'WFH', entityId: wfhRequest._id, requester });
            });
            return res.json({ success: true, status: 'pending', message: 'Manager approval recorded. Pending HR verification.' });
        }

        if (action === 'approve' && !isHrEmployee(req) && !isAdminUser(req)) {
            return res.status(403).json({ success: false, message: 'Final approval requires HR verification.' });
        }

        if (action === 'approve') {
            const eligibility = await validateEmployeeWfhEligibility({ organizationId, employeeId: wfhRequest.employeeId, fromDate: wfhRequest.wfhDate, toDate: wfhRequest.wfhDateTo });
            if (!eligibility.ok) return res.status(409).json({ success: false, ...eligibility });
            const conflicts = await findWfhRequestConflicts({ organizationId, employeeId: wfhRequest.employeeId, fromDate: wfhRequest.wfhDate, toDate: wfhRequest.wfhDateTo, excludeRequestId: wfhRequest._id });
            if (conflicts.length) {
                const dates = [...new Set(conflicts.flatMap((conflict) => conflict.dates))].sort();
                return res.status(409).json({ success: false, message: `Conflicting WFH requests exist on: ${dates.join(', ')}`, code: 'WFH_REQUEST_CONFLICT', details: { dates, conflicts } });
            }
        }

        const reviewer = req.employee || req.user;
        const reviewerName = [reviewer?.name, reviewer?.lastName].filter(Boolean).join(' ').trim();

        wfhRequest.status = action === 'approve' ? 'approved' : 'rejected';
        wfhRequest.reviewedBy = req.employee?._id || null;
        wfhRequest.reviewerName = reviewerName || 'Admin';
        wfhRequest.reviewNote = note ? String(note).trim() : '';
        wfhRequest.reviewedAt = new Date();
        await req.assertWfhWriteLock?.();
        const result = await WfhRequest.updateOne({ _id: wfhRequest._id, organizationId, status: { $in: ['pending', 'submitted'] } }, { $set: { status: wfhRequest.status, reviewedBy: wfhRequest.reviewedBy, reviewerName: wfhRequest.reviewerName, reviewNote: wfhRequest.reviewNote, reviewedAt: wfhRequest.reviewedAt } });
        if (!result.modifiedCount) return res.status(409).json({ success: false, message: 'This request was already reviewed or cancelled. Refresh and try again.' });

        if (action === 'approve' && isHrEmployee(req)) {
            runInBackground('wfh-hr-approved-employee', () => notifyEmployeeApprovalStage({
                organizationId, entityType: 'WFH', entityId: wfhRequest._id, employeeId: wfhRequest.employeeId, final: true,
            }));
        }

        // Notify the employee after the decision without delaying the API response.
        runInBackground('wfh-review-email', async () => {
            const employee = await Employee.findById(wfhRequest.employeeId)
                .select('name lastName email employeeId manager managerId organizationId')
                .populate('managerId', 'name lastName')
                .lean();
            if (!employee?.email) {
                logger.warn('Employee email not found for WFH decision notification', {
                    wfhRequestId: wfhRequest._id,
                    employeeId: wfhRequest.employeeId
                });
                return;
            }

            const employeeName = [employee.name, employee.lastName].filter(Boolean).join(' ').trim() || 'Employee';
            const linkedManagerName = employee.managerId && typeof employee.managerId === 'object'
                ? [employee.managerId.name, employee.managerId.lastName].filter(Boolean).join(' ').trim()
                : '';
            const managerName = linkedManagerName || employee.manager || 'N/A';

            const { managerEmail, ccEmails } = await getLeaveNotificationEmails(
                employee,
                employee.organizationId || organizationId
            );
            const decisionCc = [...new Set([managerEmail, ...(ccEmails || [])].filter(Boolean))];

            const threadRootMessageId = await resolveStoredThreadRootMessageId(
                WfhRequest,
                wfhRequest._id,
                wfhRequest.emailThreadMessageId,
                THREAD_ROOT_REPLY_LOOKUP
            );

            const wfhEmailData = {
                _id: wfhRequest._id,
                emailThreadMessageId: threadRootMessageId,
                employeeName,
                employeeId: employee.employeeId,
                wfhDate: wfhRequest.wfhDate,
                wfhDateTo: wfhRequest.wfhDateTo,
                wfhType: wfhRequest.wfhType,
                halfDayType: wfhRequest.halfDayType,
                managerName,
                reviewerName: wfhRequest.reviewerName,
                reason: wfhRequest.reason,
                remarks: wfhRequest.remarks,
                reviewNote: wfhRequest.reviewNote
            };

            const sendResult = wfhRequest.status === 'approved'
                ? await sendWfhApprovalEmail(wfhEmailData, employee.email, decisionCc, { threadRootMessageId })
                : await sendWfhRejectionEmail(wfhEmailData, employee.email, decisionCc, { threadRootMessageId });

            await persistThreadRootMessageId(WfhRequest, wfhRequest._id, sendResult?.threadRootMessageId);

            logger.info('WFH decision email sent', {
                wfhRequestId: wfhRequest._id,
                employeeId: wfhRequest.employeeId,
                decision: wfhRequest.status
            });
        });

        return res.json({
            success: true,
            message: `Work From Home request ${wfhRequest.status}`,
            request: wfhRequest
        });
    } catch (error) {
        if (error.code === 'WFH_WRITE_LOCK_LOST') return res.status(409).json({ success: false, code: error.code, message: error.message });
        logger.error('Error reviewing WFH request', {
            error: error.message,
            stack: error.stack,
            requestId: req.params?.id
        });
        return res.status(500).json({
            success: false,
            message: 'Failed to review Work From Home request'
        });
    }
});

/** Employee may cancel their own pending or approved request; cancelled dates no longer authorize punches. */
export const cancelWfhRequest = withWfhWriteLock(async (req, res) => {
    try {
        if (!req.employee?._id) return res.status(401).json({ success: false, message: 'Authentication required' });
        const organizationId = getOrganizationId(req);
        if (!organizationId) return res.status(400).json({ success: false, message: 'Organization ID is required' });
        await req.assertWfhWriteLock?.();
        const request = await WfhRequest.findOneAndUpdate({ _id: req.params.id, organizationId, employeeId: req.employee._id, status: { $in: ['pending', 'submitted', 'approved'] } }, { $set: { status: 'cancelled' } }, { new: true, runValidators: true });
        if (!request) return res.status(409).json({ success: false, message: 'Request not found or it can no longer be cancelled' });
        return res.json({ success: true, message: 'Work From Home request cancelled', request });
    } catch (error) {
        if (error.code === 'WFH_WRITE_LOCK_LOST') return res.status(409).json({ success: false, code: error.code, message: error.message });
        if (error.name === 'CastError') return res.status(400).json({ success: false, message: 'Invalid request ID' });
        logger.error('Cancel WFH request failed', { error: error.message });
        return res.status(500).json({ success: false, message: 'Failed to cancel Work From Home request' });
    }
});
