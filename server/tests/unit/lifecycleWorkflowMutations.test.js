import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Employee from '../../models/employee.model.js';
import { OffboardingWorkflow, OnboardingWorkflow } from '../../models/onboarding.model.js';

const notify = jest.fn().mockResolvedValue({ success: true });
const createOnboarding = jest.fn();
const createOffboarding = jest.fn();
const saveOffboarding = jest.fn();
const provisionInterviews = jest.fn();
const viewer = jest.fn();

jest.unstable_mockModule('../../helpers/notificationManager.js', () => ({
    notify, registerEvent: jest.fn(), getRegisteredEventTypes: jest.fn(), isEventRegistered: jest.fn(),
}));
const config = await import('../../services/lifecycleConfigService.js');
jest.unstable_mockModule('../../services/lifecycleConfigService.js', () => ({
    ...config, getOrCreateLifecycleSettings: jest.fn().mockResolvedValue({}),
}));
const onboarding = await import('../../services/onboardingService.js');
jest.unstable_mockModule('../../services/onboardingService.js', () => ({
    ...onboarding,
    createEmployeeOnboardingWorkflow: createOnboarding,
    getOnboardingRoleContext: viewer,
    synchronizeWorkflowDocuments: jest.fn().mockResolvedValue(false),
    applyProgressToWorkflow: jest.fn(),
}));
const offboarding = await import('../../services/offboardingService.js');
jest.unstable_mockModule('../../services/offboardingService.js', () => ({
    ...offboarding,
    createEmployeeOffboardingWorkflow: createOffboarding,
    saveOffboardingWorkflow: saveOffboarding,
    provisionPublishedOffboardingInterviews: provisionInterviews,
}));
jest.unstable_mockModule('../../helpers/backgroundTasks.js', () => ({
    emitOffboardingChangedAsync: jest.fn(), emitOnboardingChangedAsync: jest.fn(), runInBackground: jest.fn(),
}));

const {
    createOnboardingWorkflow, createOffboardingWorkflow, performOffboardingAction, updateOnboardingTask,
} = await import('../../controllers/onboarding/onboardingController.js');

const reqFor = (body = {}, params = {}) => ({
    organizationId: 'org', employee: { _id: 'employee', organizationId: 'org' }, body, params,
});
const invoke = (handler, req) => new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(body) { resolve({ status: this.statusCode, body }); } };
    handler(req, res, reject);
});
const populated = (document) => ({
    populate() { return this; },
    then(resolve) { return Promise.resolve(document).then(resolve); },
});

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe('lifecycle workflow mutations', () => {
    it('uses the employee joining date when HR omits dates when creating onboarding', async () => {
        const joiningDate = new Date('2027-02-01');
        jest.spyOn(Employee, 'findOne').mockResolvedValue({ _id: 'employee', joiningDate });
        jest.spyOn(OnboardingWorkflow, 'findOne').mockResolvedValue(null);
        const workflow = { _id: 'workflow', status: 'Draft', save: jest.fn().mockResolvedValue(undefined) };
        createOnboarding.mockResolvedValue(workflow);
        jest.spyOn(OnboardingWorkflow, 'findById').mockReturnValue(populated(workflow));

        expect((await invoke(createOnboardingWorkflow, reqFor({ employeeId: 'employee', saveAsDraft: true }))).status).toBe(201);
        expect(createOnboarding).toHaveBeenCalledWith(expect.objectContaining({ joiningDate, scheduledStartDate: joiningDate, asDraft: true }));
        expect(notify).not.toHaveBeenCalled();
    });

    it('creates an offboarding draft quietly and assigns tasks after publication is saved', async () => {
        const employee = { _id: 'employee' };
        const workflow = { _id: 'offboarding', employeeId: 'employee', status: 'Draft',
            tasks: [{ _id: 'task', assignedTo: 'manager' }] };
        jest.spyOn(Employee, 'findOne').mockResolvedValue(employee);
        const find = jest.spyOn(OffboardingWorkflow, 'findOne').mockResolvedValueOnce(null).mockResolvedValue(workflow);
        jest.spyOn(OffboardingWorkflow, 'findById').mockReturnValue(populated(workflow));
        createOffboarding.mockResolvedValue(workflow);
        saveOffboarding.mockResolvedValue(workflow);

        expect((await invoke(createOffboardingWorkflow, reqFor({
            employeeId: 'employee', lastWorkingDate: '2027-02-01', saveAsDraft: true,
        }))).status).toBe(201);
        expect(notify).not.toHaveBeenCalled();

        expect((await invoke(performOffboardingAction, reqFor({}, { id: 'offboarding', action: 'publish' }))).status).toBe(200);
        expect(workflow.status).toBe('Initiated');
        expect(find).toHaveBeenCalledTimes(2);
        expect(notify.mock.calls.map(([event]) => event.type))
            .toEqual(['offboarding_workflow_initiated', 'offboarding_task_assigned']);
        expect(saveOffboarding.mock.invocationCallOrder[0]).toBeLessThan(notify.mock.invocationCallOrder[0]);
    });

    it.each([{ isManager: true }, {}])('rejects task updates on a draft for non-HR role %p', async role => {
        viewer.mockResolvedValue(role);
        const workflow = {
            status: 'Draft', employeeId: 'employee', save: jest.fn(),
            tasks: { id: () => ({ _id: 'task', assigneeRole: 'employee', assignedTo: 'employee' }) },
        };
        jest.spyOn(OnboardingWorkflow, 'findOne').mockResolvedValue(workflow);
        const response = await invoke(updateOnboardingTask, reqFor({ status: 'In Progress' }, { id: 'workflow', taskId: 'task' }));
        expect(response.status).toBe(404);
        expect(workflow.save).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it('reloads a task after a version conflict and notifies only after the retry saves', async () => {
        viewer.mockResolvedValue({ isManager: true });
        const buildWorkflow = (save) => {
            const task = { _id: 'task', title: 'Handover', status: 'Pending', assignedTo: 'employee' };
            return { _id: 'workflow', organizationId: 'org', employeeId: 'employee', status: 'In Progress',
                tasks: { id: () => task }, save };
        };
        const stale = buildWorkflow(jest.fn().mockRejectedValue(Object.assign(new Error('stale'), { name: 'VersionError' })));
        const fresh = buildWorkflow(jest.fn().mockResolvedValue(undefined));
        jest.spyOn(OnboardingWorkflow, 'findOne').mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh);
        jest.spyOn(OnboardingWorkflow, 'findById').mockReturnValue(populated(fresh));
        jest.spyOn(Employee, 'findById').mockReturnValue({ select: () => ({ lean: async () => null }) });
        jest.spyOn(Employee, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });

        const response = await invoke(updateOnboardingTask, reqFor({ status: 'In Progress' }, { id: 'workflow', taskId: 'task' }));
        expect(response.status).toBe(200);
        expect(fresh.tasks.id().status).toBe('In Progress');
        expect(fresh.save).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(fresh.save.mock.invocationCallOrder[0]).toBeLessThan(notify.mock.invocationCallOrder[0]);
    });
});
