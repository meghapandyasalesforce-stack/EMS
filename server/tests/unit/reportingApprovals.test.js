import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { getReportingApprovalHistory, allowReportingDecision } from '../../helpers/reportingApprovals.js';
import { SAAS_FEATURES } from '../../constants/saasFeatures.js';
import Employee from '../../models/employee.model.js';
import Leave from '../../models/leave.model.js';
import WfhRequest from '../../models/wfhRequest.model.js';
import AttendanceRegularization from '../../models/attendanceRegularization.model.js';
import { ApprovalInstance } from '../../models/approvalWorkflow.model.js';

const actorId = '507f1f77bcf86cd799439011';
const reportId = '507f1f77bcf86cd799439012';
const requestId = '507f1f77bcf86cd799439013';
const organizationId = '507f1f77bcf86cd799439014';
const instanceId = '507f1f77bcf86cd799439015';
const reviewedAt = new Date('2026-12-01T10:00:00Z');

const req = () => ({
    employee: { _id: actorId, organizationId },
    tenant: { features: { [SAAS_FEATURES.LEAVE]: true, [SAAS_FEATURES.ATTENDANCE]: true } },
    params: { id: requestId },
});
const query = (value) => ({
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
});
const modelByType = { leave: Leave, wfh: WfhRequest, regularization: AttendanceRegularization };
afterEach(() => jest.restoreAllMocks());

describe('reporting manager history', () => {
    it.each([
        ['leave', 'Leave', 'employee', 'performedBy'],
        ['regularization', 'AttendanceRegularization', 'employeeId', 'auditTrail'],
        ['wfh', null, 'employeeId', 'managerApprovedBy'],
    ])('keeps a reviewed %s request after final approval', async (type, entityType, field, recordedBy) => {
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        const reports = jest.spyOn(Employee, 'find').mockReturnValue(query([{ _id: reportId, name: 'Direct report' }]));
        const model = modelByType[type];
        const record = { _id: requestId, [field]: reportId, status: 'approved' };
        if (entityType) {
            record.approvalInstanceId = instanceId;
            const managerStep = { stepNumber: 1, approverType: 'Manager', approverId: 'assigned', status: 'Approved', actionDate: reviewedAt };
            const instance = {
                _id: instanceId, entityId: requestId, requestedBy: reportId,
                steps: [managerStep, { stepNumber: 2, approverType: 'HR', status: 'Approved', actionDate: new Date('2026-12-02') }],
            };
            if (recordedBy === 'performedBy') managerStep.performedBy = actorId;
            else instance.auditTrail = [{ action: 'step_approved', actorId, at: reviewedAt }];
            jest.spyOn(ApprovalInstance, 'find').mockReturnValue(query([instance]));
        } else {
            Object.assign(record, { managerApprovedBy: actorId, managerApprovedAt: reviewedAt, reviewedBy: 'hr' });
        }
        const rows = query([record]);
        const find = jest.spyOn(model, 'find').mockReturnValue(rows);
        jest.spyOn(model, 'countDocuments').mockResolvedValue(1);

        const history = await getReportingApprovalHistory(req(), type, { limit: 20, skip: 0 });

        expect(reports).toHaveBeenCalledWith(expect.objectContaining({ organizationId, managerId: actorId }));
        expect(find).toHaveBeenCalledWith(expect.objectContaining({
            organizationId, [field]: { $in: [reportId] },
            $or: expect.arrayContaining([entityType
                ? { _id: requestId, [field]: reportId, approvalInstanceId: instanceId }
                : { managerApprovedBy: actorId }]),
        }));
        expect(rows.limit).toHaveBeenCalledWith(20);
        expect(history).toMatchObject({
            total: 1,
            requests: [{ status: 'approved', managerReview: { status: 'approved', at: reviewedAt } }],
        });
    });

    it('keeps a manager rejection in WFH history', async () => {
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        jest.spyOn(Employee, 'find').mockReturnValue(query([{ _id: reportId }]));
        const find = jest.spyOn(WfhRequest, 'find').mockReturnValue(query([
            { employeeId: reportId, status: 'rejected', reviewedBy: actorId, reviewedAt, reviewNote: 'Coverage needed' },
        ]));
        jest.spyOn(WfhRequest, 'countDocuments').mockResolvedValue(1);
        const history = await getReportingApprovalHistory(req(), 'wfh', { limit: 20, skip: 0 });
        expect(find.mock.calls[0][0].$or).toContainEqual({ status: 'rejected', reviewedBy: actorId });
        expect(history.requests[0].managerReview).toMatchObject({ status: 'rejected', note: 'Coverage needed' });
    });

    it('never queries request history without an assigned report', async () => {
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        jest.spyOn(Employee, 'find').mockReturnValue(query([]));
        const find = jest.spyOn(WfhRequest, 'find');
        await expect(getReportingApprovalHistory(req(), 'wfh', { limit: 20, skip: 0 }))
            .resolves.toEqual({ requests: [], total: 0 });
        expect(find).not.toHaveBeenCalled();
    });
});

describe('reporting manager decision authorization', () => {
    it.each(['leave', 'wfh', 'regularization'])('blocks completed %s requests from being reviewed again', async (type) => {
        const field = type === 'leave' ? 'employee' : 'employeeId';
        jest.spyOn(modelByType[type], 'findOne').mockReturnValue(query({ [field]: reportId, status: 'approved' }));
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        const report = jest.spyOn(Employee, 'findOne').mockReturnValue(query({ _id: reportId, functionalRoles: [] }));
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const next = jest.fn();
        await allowReportingDecision(type)(req(), res, next);
        expect(report).toHaveBeenCalledWith(expect.objectContaining({ _id: reportId, organizationId, managerId: actorId }));
        expect(res.status).toHaveBeenCalledWith(409);
        expect(next).not.toHaveBeenCalled();
    });

    it('blocks a manager from acting on a request that is waiting for HR', async () => {
        jest.spyOn(Leave, 'findOne').mockReturnValue(query({
            _id: requestId, employee: reportId, approvalInstanceId: instanceId, status: 'pending',
        }));
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        jest.spyOn(Employee, 'findOne').mockReturnValue(query({ _id: reportId, functionalRoles: [] }));
        jest.spyOn(ApprovalInstance, 'find').mockReturnValue(query([{
            _id: instanceId, entityId: requestId, requestedBy: reportId,
            steps: [
                { stepNumber: 1, approverType: 'Manager', status: 'Approved' },
                { stepNumber: 2, approverType: 'HR', status: 'Pending', approverId: actorId },
            ],
        }]));
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const next = jest.fn();
        await allowReportingDecision('leave')({ ...req(), body: { status: 'approved' } }, res, next);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
    });

    it('allows an employee with no manager role to review a direct report but denies an unrelated employee', async () => {
        jest.spyOn(WfhRequest, 'findOne').mockReturnValue(query({ employeeId: reportId, status: 'pending' }));
        jest.spyOn(Employee, 'exists').mockResolvedValue(true);
        jest.spyOn(Employee, 'findOne')
            .mockReturnValueOnce(query({ _id: reportId }))
            .mockReturnValueOnce(query(null));
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const next = jest.fn();
        const request = req();
        await allowReportingDecision('wfh')(request, res, next);
        expect(next).toHaveBeenCalledWith();
        expect(request.reportingApproval).toBeDefined();
        await allowReportingDecision('wfh')(req(), res, next);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).toHaveBeenCalledTimes(1);
    });
});
