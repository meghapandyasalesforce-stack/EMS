import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Document } from '../../models/document.model.js';
import Employee from '../../models/employee.model.js';
import { LifecycleFormDefinition, LifecycleFormResponse } from '../../models/lifecycle.model.js';
import { OnboardingWorkflow } from '../../models/onboarding.model.js';
import { BackgroundVerificationCase } from '../../models/lifecycleGap.model.js';
import { canReadLifecycleLetter } from '../../services/lifecycleLetterService.js';
import { assertEmployeeClearanceUpdate, lifecycleNotesForViewer } from '../../services/lifecycleWorkflowAccess.js';
import { completeManagerTask } from '../../services/lifecycleManagerService.js';
import { saveFormResponseDraft } from '../../services/lifecycleFormService.js';
import { canModifyEmployeeBgvCase, computeBgvProgress, deriveOverallStatus, listBgvVendors, mapBgvProviderDecision, uploadBgvDocument } from '../../services/backgroundVerificationService.js';
import { calculateProgressBreakdown } from '../../services/onboardingService.js';
import { calculateOffboardingProgress } from '../../services/offboardingService.js';

afterEach(() => jest.restoreAllMocks());

describe('lifecycle critical guards', () => {
    it('allows recipients to read released letters and HR to preview drafts', () => {
        const letter = { employeeId: 'employee', status: 'Sent', sentAt: new Date() };
        expect(canReadLifecycleLetter(letter, { employeeId: 'employee' })).toBe(true);
        expect(canReadLifecycleLetter(letter, { employeeId: 'other' })).toBe(false);
        expect(canReadLifecycleLetter({ ...letter, status: 'PendingApproval' }, { employeeId: 'employee' })).toBe(false);
        expect(canReadLifecycleLetter({ ...letter, sentAt: null }, { employeeId: 'employee' })).toBe(false);
        expect(canReadLifecycleLetter({ ...letter, status: 'Draft' }, { canManage: true })).toBe(true);
    });

    it('denies manager task changes when the task is explicitly assigned to someone else', async () => {
        const workflow = { assignedManager: 'manager', employeeId: 'employee',
            tasks: { id: () => ({ assigneeRole: 'manager', assignedTo: 'other' }) }, save: jest.fn() };
        jest.spyOn(OnboardingWorkflow, 'findOne').mockResolvedValue(workflow);
        await expect(completeManagerTask('org', 'workflow', 'task', { actor: { _id: 'manager' } }))
            .rejects.toMatchObject({ statusCode: 404 });
        expect(workflow.save).not.toHaveBeenCalled();
    });

    it('keeps internal notes private and restricts employee clearance changes', () => {
        const notes = [
            { note: 'HR only', visibility: 'internal', addedBy: 'hr' },
            { note: 'Manager only', visibility: 'manager', addedBy: 'hr' },
            { note: 'Your next step', visibility: 'employee', addedBy: 'hr' },
        ];
        expect(lifecycleNotesForViewer(notes, 'employee')).toEqual([notes[2]]);
        expect(lifecycleNotesForViewer(notes, 'manager', 'manager')).toEqual([notes[1]]);
        expect(() => assertEmployeeClearanceUpdate({ status: 'Pending' }, 'Completed')).toThrow(/assigned clearance/);
        expect(() => assertEmployeeClearanceUpdate({ status: 'Pending' }, undefined)).not.toThrow();
    });

    it('scopes an existing form draft to the submitting employee', async () => {
        jest.spyOn(Employee, 'findOne').mockReturnValue({ select: () => ({ lean: async () => ({ department: 'IT' }) }) });
        jest.spyOn(LifecycleFormDefinition, 'findOne').mockResolvedValue({ status: 'Published' });
        const lookup = jest.spyOn(LifecycleFormResponse, 'findOne').mockResolvedValue(null);
        await expect(saveFormResponseDraft({
            organizationId: 'org', employeeId: 'employee', formId: 'form', responseId: 'response', responses: {},
        })).rejects.toMatchObject({ statusCode: 404 });
        expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ _id: 'response', employeeId: 'employee' }));
    });

    it('requires employee ownership and excludes draft-linked cases in employee BGV actions', async () => {
        jest.spyOn(OnboardingWorkflow, 'distinct').mockResolvedValue(['draft-workflow']);
        const lookup = jest.spyOn(BackgroundVerificationCase, 'exists').mockResolvedValue(null);
        await expect(canModifyEmployeeBgvCase('org', 'employee', 'case')).resolves.toBe(false);
        expect(lookup).toHaveBeenCalledWith({
            _id: 'case', organizationId: 'org', employeeId: 'employee',
            onboardingWorkflowId: { $nin: ['draft-workflow'] },
        });
        expect(listBgvVendors()).not.toContain('stub_vendor');
        expect(mapBgvProviderDecision('completed')).toBe('In Progress');
        expect(mapBgvProviderDecision('verified')).toBe('Clear');
    });

    it('only attaches verification evidence owned by the case employee', async () => {
        jest.spyOn(BackgroundVerificationCase, 'findOne').mockResolvedValue({
            employeeId: 'employee',
            checks: { id: () => ({ checkType: 'identity', status: 'Pending Employee Submission' }) },
        });
        const findDocument = jest.spyOn(Document, 'exists').mockResolvedValue(null);
        await expect(uploadBgvDocument('org', 'case', 'check', {
            documentName: 'Aadhaar',
            documentUrl: 'https://files.example.test/identity.pdf',
        })).rejects.toThrow('could not be verified');
        expect(findDocument).toHaveBeenCalledWith(expect.objectContaining({
            organizationId: 'org', uploadedBy: 'employee', relatedId: 'employee',
        }));
    });

    it('reflects manual review results in onboarding progress', () => {
        const checks = [{ status: 'Verified' }, { status: 'Additional Information Required' }];
        expect(deriveOverallStatus(checks)).toBe('In Progress');
        expect(computeBgvProgress({ checks, overallStatus: 'In Progress' })).toEqual({
            progress: 50, status: 'In Progress',
        });
        expect(deriveOverallStatus([{ status: 'Verified' }, { status: 'Waived' }])).toBe('Clear');
        expect(deriveOverallStatus([{ status: 'Rejected' }])).toBe('Failed');
    });

    it('keeps both workflows below 100% when a mandatory task remains on a large checklist', () => {
        const tasks = Array.from({ length: 200 }, (_, index) => ({ mandatory: true, status: index === 199 ? 'Pending' : 'Completed' }));
        expect(calculateProgressBreakdown({ tasks }).overall).toBe(99);
        expect(calculateOffboardingProgress({ tasks, finalSettlement: { mandatory: false } }).overall).toBe(99);
    });
});
