import { afterEach, describe, expect, it, jest } from '@jest/globals';
const sendNotification = jest.fn(async () => {});
const notify = jest.fn(async () => {});
const applyRegularizationApproval = jest.fn(async ({ regularizationRequest }) => {
    regularizationRequest.status = 'approved';
});
jest.unstable_mockModule('../../helpers/notificationService.js', () => ({ sendNotification }));
jest.unstable_mockModule('../../helpers/notificationManager.js', () => ({ notify, registerEvent: jest.fn() }));
jest.unstable_mockModule('../../services/attendanceRegularizationWorkflowService.js', () => ({
    applyRegularizationApproval,
    applyRegularizationRejection: jest.fn(),
}));
jest.unstable_mockModule('../../services/leaveBalanceEngine.js', () => ({
    default: { calculateBalance: jest.fn() },
}));
const { getFirstPendingStep, processApprovalAction } = await import('../../services/approvalWorkflowService.js');
const { ApprovalInstance, ApprovalWorkflow } = await import('../../models/approvalWorkflow.model.js');
const { default: Employee } = await import('../../models/employee.model.js');
const { default: Leave } = await import('../../models/leave.model.js');
const { default: AttendanceRegularization } = await import('../../models/attendanceRegularization.model.js');

afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

describe('approval workflow step selection', () => {
    it('ignores empty and incomplete legacy entries without losing the pending step', () => {
        const manager = { stepNumber: 1, status: 'Approved' };
        const hr = { stepNumber: 2, status: 'Pending', approverType: 'HR' };

        expect(getFirstPendingStep({ steps: [hr, null, { status: 'Pending' }, manager] })).toBe(hr);
        expect(getFirstPendingStep({ steps: [null] })).toBeNull();
    });
});

describe('manager to HR workflow handoff', () => {
    it.each(['Leave', 'AttendanceRegularization'])('keeps %s pending and notifies HR once', async (entityType) => {
        const requester = { _id: 'employee', name: 'Sample Employee' };
        const hr = { _id: 'hr', functionalRoles: ['hr'] };
        const request = { status: 'pending', employee: requester._id, organizationId: 'org', save: jest.fn() };
        const steps = [
            { stepNumber: 1, approverType: 'Manager', approverId: 'manager', status: 'Pending' },
            { stepNumber: 2, approverType: 'HR', approverId: hr._id, status: 'Pending' },
        ];
        const instance = {
            _id: 'instance', organizationId: 'org', entityType, entityId: 'request',
            requestedBy: requester._id, workflowId: 'workflow', status: 'In Progress', steps, save: jest.fn(),
        };
        const findById = jest.spyOn(ApprovalInstance, 'findById').mockResolvedValue(instance);
        jest.spyOn(ApprovalInstance, 'findOne').mockReturnValue({ populate: async () => instance });
        jest.spyOn(ApprovalInstance, 'findOneAndUpdate').mockImplementation(async (query) => {
            const filter = query.steps.$elemMatch;
            const step = steps.find((item) => item.stepNumber === filter.stepNumber && item.approverId === filter.approverId);
            if (step?.status !== 'Pending') return null;
            step.status = 'Approved';
            return instance;
        });
        jest.spyOn(ApprovalInstance, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
        jest.spyOn(ApprovalWorkflow, 'findById').mockResolvedValue({ steps });
        jest.spyOn(Employee, 'findById').mockImplementation((id) => {
            const employee = id === hr._id ? hr : requester;
            return Object.assign(Promise.resolve(employee), { select: () => ({ lean: async () => employee }) });
        });
        jest.spyOn(Employee, 'find').mockReturnValue({ select: () => ({ lean: async () => [hr, hr, requester] }) });
        jest.spyOn(Leave, 'findById').mockResolvedValue(request);
        jest.spyOn(AttendanceRegularization, 'findById').mockResolvedValue(request);
        const managerAction = { approvalInstanceId: instance._id, stepNumber: 1, approverId: 'manager', action: 'Approve' };

        await expect(processApprovalAction(managerAction)).resolves.toMatchObject({ status: 'In Progress' });
        expect(request.status).toBe('pending');
        expect(getFirstPendingStep(instance).approverType).toBe('HR');
        expect(sendNotification).toHaveBeenCalledTimes(1);
        expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
            userId: hr._id,
            message: expect.stringMatching(/manager approved.*HR verification is required/),
            metadata: expect.objectContaining({ url: '/admin/pending-approvals?request=wf-instance', entityType }),
        }));

        findById.mockReturnValueOnce({ select: async () => instance });
        await expect(processApprovalAction(managerAction)).rejects.toMatchObject({ statusCode: 409 });
        expect(sendNotification).toHaveBeenCalledTimes(1);

        await expect(processApprovalAction({ ...managerAction, approverId: hr._id, stepNumber: 2 }))
            .resolves.toMatchObject({ status: 'Approved' });
        expect(request.status).toBe('approved');
    });
});
