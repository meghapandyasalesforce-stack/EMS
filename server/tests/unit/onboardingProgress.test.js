import { describe, expect, it } from '@jest/globals';
import {
    applyEmployeeFinancialDetails,
    applyEmployeeProfilePhoto,
    applyProgressToWorkflow,
    calculateProgressBreakdown,
    getOnboardingReminderStage,
    hasOnboardingReminderWindowEnded,
    silenceCurrentOnboardingReminders,
    getTaskCompletionBlockers,
    hasWorkflowActivity,
    resolveInitialWorkflowStatus,
    synchronizeDocumentDrivenTasks,
} from '../../services/onboardingService.js';
import '../../helpers/notificationEventRegistry.js';
import { getRegisteredEventTypes } from '../../helpers/notificationManager.js';
import { createPushPayload } from '../../helpers/pushNotificationService.js';

const completeWorkflowData = () => ({
    tasks: [{ status: 'Completed', assigneeRole: 'employee' }],
    documents: [{ mandatory: true, status: 'Verified', url: '/document.pdf' }],
    checklist: [{ mandatory: true, completed: true }],
    trainingModules: [{ mandatory: true, status: 'Completed', documentUrl: '/training.pdf' }],
    policySignatures: [{ mandatory: true, status: 'Signed', documentUrl: '/policy.pdf' }],
    assets: [{ mandatory: true, status: 'Assigned' }],
});

describe('onboarding progress', () => {
    it('recalculates a new joiner with only pending tasks and empty sections to zero', () => {
        const workflow = {
            status: 'Not Started',
            progress: 34,
            tasks: [{ status: 'Pending' }, { status: 'Pending' }],
            documents: [{ mandatory: false, status: 'Pending' }],
            formGateStatus: [],
            formsProgress: 100,
            assignedGoalIds: [],
            goalsProgress: 100,
        };

        applyProgressToWorkflow(workflow);

        expect(workflow.progress).toBe(0);
        expect(workflow.status).toBe('Not Started');
        expect(workflow.progressBreakdown).toMatchObject({
            tasks: 0, documents: 0, checklist: 0, training: 0, policies: 0,
            assets: 0, forms: 0, goals: 0, bgv: 0, software: 0,
            byRole: { employee: 0, hr: 0 },
        });
        workflow.tasks[0].status = 'Completed';
        applyProgressToWorkflow(workflow);
        expect(workflow.progress).toBe(50);
        expect(workflow.status).toBe('In Progress');
    });

    it('starts at zero when a profile photo is verified but required tasks are pending', () => {
        const workflow = {
            status: 'Not Started',
            tasks: [{ status: 'Pending' }, { status: 'Pending' }],
            documents: [{ documentType: 'PHOTO', mandatory: true, status: 'Pending' }],
        };
        applyEmployeeProfilePhoto(workflow, {
            _id: 'employee-1',
            profilePhoto: { url: '/uploads/profile-photos/profile.jpg' },
        });

        applyProgressToWorkflow(workflow);
        expect(workflow.progressBreakdown.documents).toBe(100);
        expect(workflow.progress).toBe(0);

        workflow.tasks[0].status = 'Completed';
        applyProgressToWorkflow(workflow);
        expect(workflow.progress).toBe(73);
    });

    it('keeps an empty workflow at zero without automatically completing it', () => {
        const workflow = { status: 'Not Started', tasks: [] };
        applyProgressToWorkflow(workflow);
        expect(workflow.progress).toBe(0);
        expect(workflow.status).toBe('Not Started');
    });

    it('credits forms, goals, background checks, and software only when complete', () => {
        const workflow = {
            status: 'In Progress',
            formGateStatus: [{ completed: false }],
            formsProgress: 100,
            mandatoryFormsCompleted: false,
            onboardingGoals: [{ status: 'In Progress', progress: 80 }],
            bgvBlocksJoining: true,
            bgvStatus: 'In Progress',
            bgvProgress: 50,
            softwareRequests: [{ mandatory: true, status: 'Approved', approvalStatus: 'Approved' }],
        };
        expect(calculateProgressBreakdown(workflow)).toMatchObject({
            forms: 0, goals: 0, bgv: 0, software: 0, overall: 0,
        });

        workflow.formGateStatus[0].completed = true;
        workflow.mandatoryFormsCompleted = true;
        workflow.onboardingGoals[0].status = 'Completed';
        workflow.bgvStatus = 'Clear';
        workflow.softwareRequests[0].status = 'Provisioned';
        applyProgressToWorkflow(workflow);
        expect(workflow.progressBreakdown).toMatchObject({
            forms: 100, goals: 100, bgv: 100, software: 100,
        });
        expect(workflow).toMatchObject({ progress: 100, status: 'Completed' });
    });

    it('keeps incomplete progress below 100 even when it rounds up', () => {
        const workflow = {
            ...completeWorkflowData(),
            status: 'In Progress',
            tasks: [
                ...Array.from({ length: 249 }, () => ({ status: 'Completed' })),
                { status: 'Pending' },
            ],
        };
        applyProgressToWorkflow(workflow);
        expect(workflow.progress).toBe(99);
        expect(workflow.progressBreakdown.tasks).toBe(99);
        expect(workflow.status).toBe('In Progress');
    });

    it('derives 100 percent only from completed mandatory records', () => {
        const result = calculateProgressBreakdown(completeWorkflowData());

        expect(result).toMatchObject({
            tasks: 100,
            documents: 100,
            checklist: 100,
            training: 100,
            policies: 100,
            assets: 100,
            overall: 100,
        });
    });

    it('normalizes weights across applicable requirement groups', () => {
        const workflow = completeWorkflowData();
        workflow.tasks.push({ status: 'Pending', assigneeRole: 'employee' });

        const result = calculateProgressBreakdown(workflow);

        expect(result.tasks).toBe(50);
        expect(result.overall).toBe(86);
    });

    it('counts only verified mandatory documents and ignores optional requirements', () => {
        const workflow = completeWorkflowData();
        workflow.documents = [
            { mandatory: true, status: 'Uploaded', url: '/pending.pdf' },
            { mandatory: false, status: 'Pending' },
        ];
        workflow.assets.push({ mandatory: false, status: 'Pending' });

        const result = calculateProgressBreakdown(workflow);

        expect(result.documents).toBe(0);
        expect(result.assets).toBe(100);
        expect(result.overall).toBe(76);
    });

    it('counts background verification only when it gates joining', () => {
        const workflow = {
            ...completeWorkflowData(),
            backgroundVerificationCaseId: 'case-id',
            bgvProgress: 0,
            bgvStatus: 'In Progress',
        };
        expect(calculateProgressBreakdown(workflow).overall).toBe(100);
        workflow.bgvBlocksJoining = true;
        expect(calculateProgressBreakdown(workflow).overall).toBe(90);
        workflow.bgvStatus = 'Clear';
        expect(calculateProgressBreakdown(workflow).overall).toBe(100);
    });

    it('ignores optional software requests and inapplicable form and goal defaults', () => {
        const workflow = {
            ...completeWorkflowData(),
            softwareRequests: [{ mandatory: false, status: 'Pending' }],
            mandatoryFormsCompleted: false,
            formGateStatus: [],
            formsProgress: 0,
            assignedGoalIds: [],
            goalsProgress: 0,
        };
        expect(calculateProgressBreakdown(workflow).overall).toBe(100);
        workflow.softwareRequests[0].mandatory = true;
        expect(calculateProgressBreakdown(workflow).overall).toBeLessThan(100);
    });

    it('automatically completes an active workflow when mandatory work is done', () => {
        const workflow = {
            ...completeWorkflowData(),
            status: 'In Progress',
            progress: 0,
            progressBreakdown: {},
        };

        applyProgressToWorkflow(workflow);

        expect(workflow.progress).toBe(100);
        expect(workflow.status).toBe('Completed');
        expect(workflow.actualCompletionDate).toBeInstanceOf(Date);
    });

    it('keeps a ready workflow Not Started until real activity occurs', () => {
        const workflow = {
            tasks: [{ status: 'Pending' }],
            documents: [{ mandatory: true, status: 'Pending' }],
            checklist: [{ mandatory: true, completed: false }],
            trainingModules: [],
            policySignatures: [],
            assets: [{ mandatory: true, status: 'Pending' }],
            status: 'Not Started',
        };

        applyProgressToWorkflow(workflow);

        expect(workflow.status).toBe('Not Started');
        expect(hasWorkflowActivity(workflow)).toBe(false);

        workflow.checklist[0].completed = true;
        applyProgressToWorkflow(workflow);
        expect(workflow.status).toBe('In Progress');
    });

    it('uses Scheduled before joining and Not Started on joining day', () => {
        expect(resolveInitialWorkflowStatus({
            joiningDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
        })).toBe('Scheduled');
        expect(resolveInitialWorkflowStatus({
            joiningDate: new Date(),
        })).toBe('Not Started');
    });

    it('blocks task completion until persisted dependencies are complete', () => {
        const dependency = { _id: 'dependency-1', title: 'Create account', status: 'In Progress' };
        const task = {
            status: 'In Progress',
            dependencies: ['dependency-1'],
            requiredDocuments: [],
        };

        expect(getTaskCompletionBlockers({ tasks: [dependency, task], documents: [] }, task))
            .toContain('Complete dependency: Create account');
    });

    it('automatically advances upload tasks as canonical documents arrive', () => {
        const task = {
            title: 'Upload identity documents',
            status: 'Pending',
            requiredDocuments: ['AADHAAR', 'PAN', 'PHOTO'],
            dependencies: [],
        };
        const workflow = {
            tasks: [task],
            documents: [
                { documentType: 'AADHAAR', status: 'Uploaded', url: '/aadhaar.pdf' },
                { documentType: 'PAN', status: 'Pending' },
                { documentType: 'PHOTO', status: 'Pending' },
            ],
            activityFeed: [],
        };

        synchronizeDocumentDrivenTasks(workflow);
        expect(task.status).toBe('In Progress');

        workflow.documents[1] = { documentType: 'PAN', status: 'Verified', url: '/pan.pdf' };
        workflow.documents[2] = { documentType: 'PHOTO', status: 'Uploaded', url: '/photo.jpg' };
        synchronizeDocumentDrivenTasks(workflow);

        expect(task.status).toBe('Completed');
        expect(task.completedDate).toBeInstanceOf(Date);
    });

    it('uses the employee profile photo for the onboarding photograph requirement', () => {
        const workflow = {
            documents: [{ documentType: 'PHOTO', mandatory: true, status: 'Pending' }],
        };
        const uploadedAt = new Date('2026-07-21T10:00:00.000Z');

        expect(applyEmployeeProfilePhoto(workflow, {
            _id: 'employee-1',
            profilePhoto: {
                url: '/uploads/profile-photos/profile-1.jpg',
                filename: 'profile-1.jpg',
                uploadedAt,
            },
        })).toBe(true);
        expect(workflow.documents[0]).toMatchObject({
            status: 'Verified',
            url: '/uploads/profile-photos/profile-1.jpg',
            originalFileName: 'profile-1.jpg',
            uploadedBy: 'employee-1',
        });
    });

    it('uses completed financial profile data for bank details', () => {
        const workflow = {
            documents: [{ documentType: 'BANK_DETAILS', mandatory: true, status: 'Pending' }],
        };

        expect(applyEmployeeFinancialDetails(workflow, {
            _id: 'employee-1',
            updatedAt: new Date('2026-07-21T10:00:00.000Z'),
            financialDetails: {
                bankName: 'Test Bank',
                ifsc: 'TEST0001234',
                accountNo: '123456789',
                accountName: 'Test Employee',
            },
        })).toBe(true);
        expect(workflow.documents[0]).toMatchObject({
            status: 'Verified',
            url: '/financial-details',
            uploadedBy: 'employee-1',
        });
    });

    it('automatically completes verification only when all mandatory documents are verified', () => {
        const task = {
            title: 'Verify employee documents',
            status: 'Pending',
            requiresAllMandatoryDocsVerified: true,
            dependencies: [],
        };
        const workflow = {
            tasks: [task],
            documents: [
                { documentType: 'AADHAAR', mandatory: true, status: 'Verified', url: '/aadhaar.pdf' },
                { documentType: 'PAN', mandatory: true, status: 'Uploaded', url: '/pan.pdf' },
                { documentType: 'PASSPORT', mandatory: false, status: 'Pending' },
            ],
            activityFeed: [],
        };

        synchronizeDocumentDrivenTasks(workflow);
        expect(task.status).toBe('In Progress');

        workflow.documents[1].status = 'Verified';
        synchronizeDocumentDrivenTasks(workflow);
        expect(task.status).toBe('Completed');
    });

    it('holds the reminder that is already due when onboarding is assigned', () => {
        const now = new Date('2026-07-21T10:00:00.000Z');
        const workflow = {
            status: 'Not Started',
            startDate: now,
            employeeId: 'employee-1',
            notificationHistory: [],
            tasks: [{
                _id: 'task-1',
                title: 'Upload identity documents',
                status: 'Pending',
                dueDate: new Date('2026-07-24T18:00:00.000Z'),
                assignedTo: 'employee-1',
            }],
            documents: [],
            checklist: [],
            trainingModules: [],
            policySignatures: [],
        };

        expect(silenceCurrentOnboardingReminders(workflow, now)).toBe(true);
        expect(workflow.notificationHistory.map((entry) => entry.key))
            .toEqual(['digest:employee-1:due-in-3-days']);

        workflow.status = 'Scheduled';
        const before = workflow.notificationHistory.length;
        expect(silenceCurrentOnboardingReminders(workflow, now)).toBe(false);
        expect(workflow.notificationHistory).toHaveLength(before);
    });

    it('keeps reminders available through the completion day and stops them the next day', () => {
        const workflow = { expectedCompletionDate: new Date('2026-07-23') };

        expect(hasOnboardingReminderWindowEnded(workflow, new Date(2026, 6, 22, 23, 59))).toBe(false);
        expect(hasOnboardingReminderWindowEnded(workflow, new Date(2026, 6, 23, 23, 59))).toBe(false);
        expect(hasOnboardingReminderWindowEnded(workflow, new Date(2026, 6, 24))).toBe(true);
        expect(hasOnboardingReminderWindowEnded({}, new Date(2026, 6, 24))).toBe(false);
    });

    it('schedules reminders three days, one day, on due date, and weekly overdue', () => {
        const now = new Date('2026-07-21T10:00:00.000Z'); // Tuesday; week starts Monday 2026-07-20

        expect(getOnboardingReminderStage(new Date('2026-07-24T18:00:00.000Z'), now)?.key)
            .toBe('due-in-3-days');
        expect(getOnboardingReminderStage(new Date('2026-07-22T18:00:00.000Z'), now)?.key)
            .toBe('due-in-1-days');
        expect(getOnboardingReminderStage(new Date('2026-07-21T18:00:00.000Z'), now)?.key)
            .toBe('due-today');
        expect(getOnboardingReminderStage(new Date('2026-07-20T18:00:00.000Z'), now)?.key)
            .toBe('overdue-week-2026-07-20');
        expect(getOnboardingReminderStage(new Date('2026-07-23T18:00:00.000Z'), now))
            .toBeNull();

        // Same overdue week key later the same week (Thursday)
        const laterSameWeek = new Date('2026-07-23T10:00:00.000Z');
        expect(getOnboardingReminderStage(new Date('2026-07-20T18:00:00.000Z'), laterSameWeek)?.key)
            .toBe('overdue-week-2026-07-20');
        // Next week gets a new key
        const nextWeek = new Date('2026-07-27T10:00:00.000Z');
        expect(getOnboardingReminderStage(new Date('2026-07-20T18:00:00.000Z'), nextWeek)?.key)
            .toBe('overdue-week-2026-07-27');
    });

    it('registers every onboarding-only notification event', () => {
        const registered = getRegisteredEventTypes();
        expect(registered).toEqual(expect.arrayContaining([
            'onboarding_workflow_assigned',
            'onboarding_task_assigned',
            'onboarding_task_started',
            'onboarding_task_completed',
            'onboarding_document_uploaded',
            'onboarding_document_approved',
            'onboarding_document_rejected',
            'onboarding_checklist_completed',
            'onboarding_training_completed',
            'onboarding_policy_signed',
            'onboarding_asset_assigned',
            'onboarding_asset_returned',
            'onboarding_workflow_completed',
            'onboarding_workflow_overdue',
            'onboarding_reminder',
        ]));
        expect(registered.filter((event) => event.startsWith('onboarding_')))
            .not.toContain('onboarding_email');
    });

    it('routes onboarding pushes to the matching workflow', () => {
        const payload = createPushPayload('Task started', 'onboarding', {
            title: 'Task Started',
            workflowId: 'workflow-123',
        });

        expect(payload.body).toContain('Task Started');
        expect(payload.data.url).toBe('/onboarding?id=workflow-123');
    });
});
