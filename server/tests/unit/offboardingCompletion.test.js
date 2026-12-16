import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Employee from '../../models/employee.model.js';
import { Document } from '../../models/document.model.js';
import { OnboardingWorkflow, OffboardingWorkflow } from '../../models/onboarding.model.js';

const notify = jest.fn();
const revoke = jest.fn();
const alumni = jest.fn();
const letters = jest.fn();

jest.unstable_mockModule('../../helpers/notificationManager.js', () => ({
    notify, registerEvent: jest.fn(), getRegisteredEventTypes: jest.fn(), isEventRegistered: jest.fn(),
}));
jest.unstable_mockModule('../../helpers/backgroundTasks.js', () => ({
    emitOffboardingChangedAsync: jest.fn(), emitOnboardingChangedAsync: jest.fn(), runInBackground: jest.fn(),
}));
jest.unstable_mockModule('../../services/accessRevocationAdapter.js', () => ({ revokeAllMandatoryAccess: revoke }));
jest.unstable_mockModule('../../services/lifecycleAlumniService.js', () => ({ createAlumniFromOffboarding: alumni }));
jest.unstable_mockModule('../../services/lifecycleLetterAutomationService.js', () => ({ triggerOffboardingLetters: letters }));

const config = await import('../../services/lifecycleConfigService.js');
jest.unstable_mockModule('../../services/lifecycleConfigService.js', () => ({
    ...config, getOrCreateLifecycleSettings: async () => settings,
}));
const features = await import('../../services/lifecycleFeatureRuntimeService.js');
jest.unstable_mockModule('../../services/lifecycleFeatureRuntimeService.js', () => ({
    ...features, restoreEnabledPackArtifacts: jest.fn().mockResolvedValue(undefined),
}));
jest.unstable_mockModule('../../services/noticePeriodService.js', () => ({
    applyNoticePeriodToWorkflow: jest.fn().mockResolvedValue(undefined),
}));
jest.unstable_mockModule('../../services/lifecycleEscalationService.js', () => ({
    processLifecycleEscalations: async () => ({ escalationsSent: 0 }),
    collectOverdueOffboardingItems: () => [],
}));

const { persistOffboardingCompletion, saveOffboardingWorkflow, synchronizeOffboardingWorkflows } = await import('../../services/offboardingService.js');

const createWorkflow = (save = jest.fn().mockResolvedValue(undefined)) => ({
    _id: 'workflow', organizationId: 'org', employeeId: 'employee', status: 'Completed',
    progress: 100, save, isModified: () => false,
});
const settings = { accessRevocationPolicy: { autoRevokeOnLwd: true } };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Employee, 'findOne').mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'employee' }) });
});
afterEach(() => jest.restoreAllMocks());

describe('offboarding completion', () => {
    it.each([{ _id: 'hr' }, undefined])('uses the same completion actions for actor %p and does not repeat them', async actor => {
        const workflow = createWorkflow();
        await expect(persistOffboardingCompletion(workflow, { previousStatus: 'In Progress', actor, settings })).resolves.toBe(true);
        await expect(persistOffboardingCompletion(workflow, { previousStatus: 'In Progress', actor, settings })).resolves.toBe(false);
        expect(workflow.save.mock.invocationCallOrder[0]).toBeLessThan(letters.mock.invocationCallOrder[0]);
        expect(revoke).toHaveBeenCalledTimes(1);
        expect(alumni).toHaveBeenCalledTimes(1);
        expect(letters).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('runs the same actions when a scheduled workflow completes and when HR saves a final clearance', async () => {
        jest.spyOn(Document, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
        jest.spyOn(OnboardingWorkflow, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });
        const ready = status => ({
            ...createWorkflow(), status, startDate: new Date('2020-01-01'),
            finalSettlement: { mandatory: false },
        });
        const scheduled = ready('Scheduled');
        jest.spyOn(OffboardingWorkflow, 'find').mockResolvedValue([scheduled]);
        await expect(synchronizeOffboardingWorkflows('org')).resolves.toMatchObject({ workflowsCompleted: 1 });
        expect(scheduled.status).toBe('Completed');
        await expect(synchronizeOffboardingWorkflows('org')).resolves.toMatchObject({ workflowsCompleted: 0 });
        expect(notify).toHaveBeenCalledTimes(1);

        const manual = ready('In Progress');
        await saveOffboardingWorkflow(manual, 'org', { actor: 'hr' });
        expect(manual.status).toBe('Completed');
        expect(revoke).toHaveBeenCalledTimes(2);
        expect(alumni).toHaveBeenCalledTimes(2);
        expect(letters).toHaveBeenCalledTimes(2);
        expect(notify.mock.calls.map(([event]) => event.type)).toEqual([
            'offboarding_workflow_completed', 'offboarding_workflow_completed',
        ]);
    });

    it('retries a failed completion action without repeating successful effects', async () => {
        const workflow = createWorkflow();
        const now = new Date('2027-01-01T00:00:00Z');
        letters.mockRejectedValueOnce(new Error('Temporary provider error'));
        await persistOffboardingCompletion(workflow, { previousStatus: 'In Progress', settings, now });
        expect(workflow.automationSteps.letters.state).toBe('pending');
        await persistOffboardingCompletion(workflow, {
            previousStatus: 'Completed', settings, now: new Date('2027-01-01T01:00:00Z'),
        });
        expect(workflow.automationSteps.letters.state).toBe('done');
        expect(letters).toHaveBeenCalledTimes(2);
        expect(alumni).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('does not execute side effects when a concurrent writer wins', async () => {
        const conflict = Object.assign(new Error('stale version'), { name: 'VersionError' });
        const workflow = createWorkflow(jest.fn().mockRejectedValue(conflict));
        await expect(persistOffboardingCompletion(workflow, { previousStatus: 'In Progress', settings })).rejects.toBe(conflict);
        expect(revoke).not.toHaveBeenCalled();
        expect(alumni).not.toHaveBeenCalled();
        expect(letters).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it('does not run automation on historical completed workflows without a completion marker', async () => {
        await expect(persistOffboardingCompletion(createWorkflow(), { previousStatus: 'Completed', settings })).resolves.toBe(false);
        expect(notify).not.toHaveBeenCalled();
    });
});
