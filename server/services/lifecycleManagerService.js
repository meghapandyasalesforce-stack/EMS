/**
 * Manager Experience Service - My Onboarding, My Team, Buddy views
 * Provides manager-specific lifecycle workflows, actions, and dashboards
 */

import { OnboardingWorkflow, OffboardingWorkflow } from '../models/onboarding.model.js';
import Employee from '../models/employee.model.js';
import { lifecycleNotesForViewer } from './lifecycleWorkflowAccess.js';
import { getOrCreateLifecycleSettings, isFeatureEnabled } from './lifecycleConfigService.js';
import { logLifecycleAudit } from './lifecycleAuditService.js';
import { notify } from '../helpers/notificationManager.js';
import {
    enrichOnboardingVisibility,
    getDirectReportIds,
    buildOnboardingViewQuery,
    sanitizeTasksForLifecycleView,
} from './lifecycleVisibilityService.js';

/**
 * Get manager's onboarding workflows (team members they manage)
 */
export async function getManagerOnboardingWorkflows(organizationId, managerId, filters = {}) {
    const settings = await getOrCreateLifecycleSettings(organizationId);
    if (!isFeatureEnabled(settings, 'onboarding')) {
        return [];
    }

    // Get all direct reports
    const employeeIds = await getDirectReportIds(organizationId, managerId);

    const query = {
        organizationId,
        isTemplate: { $ne: true },
        employeeId: { $in: employeeIds },
    };

    if (filters.status) query.status = filters.status;
    if (filters.search) {
        query.$or = [
            { 'employee.firstName': new RegExp(filters.search, 'i') },
            { 'employee.lastName': new RegExp(filters.search, 'i') },
            { 'employee.email': new RegExp(filters.search, 'i') },
        ];
    }

    const workflows = await OnboardingWorkflow.find({ $and: [query, { status: { $ne: 'Draft' } }] })
        .select('employeeId assignedManager assignedBuddy status progress joiningDate lastWorkingDate expectedCompletionDate tasks checklist clearanceChecklist notes')
        .populate('employeeId', 'name lastName email department jobTitle')
        .populate('assignedBuddy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .lean();

    return workflows.map(workflow => ({
        ...workflow,
        tasks: (workflow.tasks || []).filter(task => task.assigneeRole === 'manager'
            && (!task.assignedTo || String(task.assignedTo) === String(managerId))),
        notes: lifecycleNotesForViewer(workflow.notes, managerId, 'manager'),
    }));
}

/**
 * Get manager's offboarding workflows (team members leaving)
 */
export async function getManagerOffboardingWorkflows(organizationId, managerId, filters = {}) {
    const settings = await getOrCreateLifecycleSettings(organizationId);
    if (!isFeatureEnabled(settings, 'offboarding')) {
        return [];
    }

    const employeeIds = await getDirectReportIds(organizationId, managerId);

    const query = {
        organizationId,
        isTemplate: { $ne: true },
        employeeId: { $in: employeeIds },
    };

    if (filters.status) query.status = filters.status;

    const workflows = await OffboardingWorkflow.find({ $and: [query, { status: { $ne: 'Draft' } }] })
        .select('employeeId assignedManager assignedBuddy status progress joiningDate lastWorkingDate expectedCompletionDate tasks checklist clearanceChecklist notes')
        .populate('employeeId', 'name lastName email department jobTitle')
        .sort({ createdAt: -1 })
        .lean();

    return workflows.map(workflow => ({
        ...workflow,
        tasks: (workflow.tasks || []).filter(task => task.assigneeRole === 'manager'
            && (!task.assignedTo || String(task.assignedTo) === String(managerId))),
        notes: lifecycleNotesForViewer(workflow.notes, managerId, 'manager'),
    }));
}

/**
 * Get manager's dashboard statistics
 */
export async function getManagerDashboard(organizationId, managerId) {
    const settings = await getOrCreateLifecycleSettings(organizationId);
    
    const onboardingEnabled = isFeatureEnabled(settings, 'onboarding');
    const offboardingEnabled = isFeatureEnabled(settings, 'offboarding');
    const buddyEnabled = isFeatureEnabled(settings, 'buddyProgram');

    const employeeIds = await getDirectReportIds(organizationId, managerId);

    let onboardingStats = { total: 0, inProgress: 0, completed: 0, overdue: 0 };
    let offboardingStats = { total: 0, inProgress: 0, completed: 0 };
    let buddyAssignments = 0;
    let pendingManagerTasks = 0;

    if (onboardingEnabled) {
        const onboardingWorkflows = await OnboardingWorkflow.find({
            organizationId,
            isTemplate: { $ne: true },
            employeeId: { $in: employeeIds },
            status: { $ne: 'Draft' },
        }).lean();

        onboardingStats.total = onboardingWorkflows.length;
        onboardingStats.inProgress = onboardingWorkflows.filter(w => ['In Progress', 'Not Started'].includes(w.status)).length;
        onboardingStats.completed = onboardingWorkflows.filter(w => w.status === 'Completed').length;
        onboardingStats.overdue = onboardingWorkflows.filter(w => w.status === 'Overdue').length;

        // Count pending manager tasks
        for (const wf of onboardingWorkflows) {
            const managerTasks = (wf.tasks || []).filter(t => 
                t.assigneeRole === 'manager' && t.status === 'Pending'
            );
            pendingManagerTasks += managerTasks.length;
        }

        // Count buddy assignments
        if (buddyEnabled) {
            buddyAssignments = await OnboardingWorkflow.countDocuments({
                organizationId,
                assignedBuddy: managerId,
                isTemplate: { $ne: true },
                status: { $nin: ['Cancelled', 'Completed'] },
            });
        }
    }

    if (offboardingEnabled) {
        const offboardingWorkflows = await OffboardingWorkflow.find({
            organizationId,
            isTemplate: { $ne: true },
            employeeId: { $in: employeeIds },
            status: { $ne: 'Draft' },
        }).lean();

        offboardingStats.total = offboardingWorkflows.length;
        offboardingStats.inProgress = offboardingWorkflows.filter(w => ['Initiated', 'In Progress'].includes(w.status)).length;
        offboardingStats.completed = offboardingWorkflows.filter(w => w.status === 'Completed').length;
    }

    return {
        teamSize: directReports.length,
        onboarding: onboardingEnabled ? onboardingStats : null,
        offboarding: offboardingEnabled ? offboardingStats : null,
        buddyAssignments: buddyEnabled ? buddyAssignments : null,
        pendingManagerTasks,
        featuresEnabled: {
            onboarding: onboardingEnabled,
            offboarding: offboardingEnabled,
            buddy: buddyEnabled,
        },
    };
}

/**
 * Get manager's pending tasks across all workflows
 */
export async function getManagerPendingTasks(organizationId, managerId) {
    const settings = await getOrCreateLifecycleSettings(organizationId);
    
    const onboardingEnabled = isFeatureEnabled(settings, 'onboarding');
    const offboardingEnabled = isFeatureEnabled(settings, 'offboarding');

    const tasks = [];

    if (onboardingEnabled) {
        const onboardingWorkflows = await OnboardingWorkflow.find({
            organizationId,
            isTemplate: { $ne: true },
            'tasks.assigneeRole': 'manager',
            'tasks.assignedTo': managerId,
            'tasks.status': 'Pending',
            status: { $ne: 'Draft' },
        })
        .populate('employeeId', 'firstName lastName email')
        .lean();

        for (const wf of onboardingWorkflows) {
            const managerTasks = (wf.tasks || []).filter(t => 
                t.assigneeRole === 'manager' && 
                (t.assignedTo?.toString() === managerId.toString() || !t.assignedTo) &&
                t.status === 'Pending'
            );

            for (const task of managerTasks) {
                tasks.push({
                    taskId: task._id,
                    title: task.title,
                    description: task.description,
                    dueDate: task.dueDate,
                    workflowId: wf._id,
                    workflowType: 'onboarding',
                    employee: wf.employeeId,
                    priority: task.priority || 'medium',
                    createdAt: task.createdAt,
                });
            }
        }
    }

    if (offboardingEnabled) {
        const offboardingWorkflows = await OffboardingWorkflow.find({
            organizationId,
            isTemplate: { $ne: true },
            'tasks.assigneeRole': 'manager',
            'tasks.assignedTo': managerId,
            'tasks.status': 'Pending',
            status: { $ne: 'Draft' },
        })
        .populate('employeeId', 'firstName lastName email')
        .lean();

        for (const wf of offboardingWorkflows) {
            const managerTasks = (wf.tasks || []).filter(t => 
                t.assigneeRole === 'manager' && 
                (t.assignedTo?.toString() === managerId.toString() || !t.assignedTo) &&
                t.status === 'Pending'
            );

            for (const task of managerTasks) {
                tasks.push({
                    taskId: task._id,
                    title: task.title,
                    description: task.description,
                    dueDate: task.dueDate,
                    workflowId: wf._id,
                    workflowType: 'offboarding',
                    employee: wf.employeeId,
                    priority: task.priority || 'medium',
                    createdAt: task.createdAt,
                });
            }
        }
    }

    // Sort by due date (overdue first)
    const now = new Date();
    tasks.sort((a, b) => {
        const aOverdue = a.dueDate && new Date(a.dueDate) < now;
        const bOverdue = b.dueDate && new Date(b.dueDate) < now;
        if (aOverdue && !bOverdue) return -1;
        if (!aOverdue && bOverdue) return 1;
        return new Date(a.dueDate || a.createdAt) - new Date(b.dueDate || b.createdAt);
    });

    return tasks;
}

async function assertManagerWorkflowAccess(workflow, organizationId, actor, task = null) {
    const actorId = actor?._id;
    const sameId = value => actorId && String(value?._id || value) === String(actorId);
    const directReports = actorId && !sameId(workflow.assignedManager)
        ? await getDirectReportIds(organizationId, actorId) : [];
    const managesWorkflow = sameId(workflow.assignedManager)
        || (directReports || []).some(id => String(id) === String(workflow.employeeId?._id || workflow.employeeId));
    const allowed = task
        ? task.assigneeRole === 'manager' && (task.assignedTo ? sameId(task.assignedTo) : managesWorkflow)
        : managesWorkflow;
    if (!allowed) throw Object.assign(new Error('Workflow or task not found'), { statusCode: 404 });
}

function managerWorkflowResult(workflow, actor, task) {
    return {
        _id: workflow._id,
        employeeId: workflow.employeeId,
        status: workflow.status,
        progress: workflow.progress,
        ...(task ? { tasks: [task] } : { notes: lifecycleNotesForViewer(workflow.notes, actor?._id, 'manager') }),
    };
}

/**
 * Complete a manager task
 */
export async function completeManagerTask(organizationId, workflowId, taskId, { notes, actor, req } = {}) {
    const workflow = await OnboardingWorkflow.findOne({
        _id: workflowId,
        organizationId,
        status: { $ne: 'Draft' },
    });

    if (!workflow) {
        // Try offboarding
        const offboardingWf = await OffboardingWorkflow.findOne({
            _id: workflowId,
            organizationId,
            status: { $ne: 'Draft' },
        });
        if (!offboardingWf) throw new Error('Workflow not found');
        
        const task = offboardingWf.tasks.id(taskId);
        if (!task) throw new Error('Task not found');
        await assertManagerWorkflowAccess(offboardingWf, organizationId, actor, task);

        task.status = 'Completed';
        task.completedDate = new Date();
        task.completedBy = actor?._id;
        if (notes) task.notes = notes;

        offboardingWf.activityFeed = offboardingWf.activityFeed || [];
        offboardingWf.activityFeed.unshift({
            action: 'task_completed',
            description: `Manager completed task: ${task.title}`,
            actor: actor?._id,
            actorName: actor?.name,
            metadata: { taskId, notes },
        });

        await offboardingWf.save();

        await logLifecycleAudit({
            action: 'Update',
            entityType: 'OffboardingWorkflow',
            entityId: offboardingWf._id,
            entityName: 'Manager Task Completed',
            req,
            actor,
            metadata: { taskId, taskTitle: task.title },
        });

        return managerWorkflowResult(offboardingWf, actor, task);
    }

    const task = workflow.tasks.id(taskId);
    if (!task) throw new Error('Task not found');
    await assertManagerWorkflowAccess(workflow, organizationId, actor, task);

    task.status = 'Completed';
    task.completedDate = new Date();
    task.completedBy = actor?._id;
    if (notes) task.notes = notes;

    workflow.activityFeed = workflow.activityFeed || [];
    workflow.activityFeed.unshift({
        action: 'task_completed',
        description: `Manager completed task: ${task.title}`,
        actor: actor?._id,
        actorName: actor?.name,
        metadata: { taskId, notes },
    });

    await workflow.save();

    await logLifecycleAudit({
        action: 'Update',
        entityType: 'OnboardingWorkflow',
        entityId: workflow._id,
        entityName: 'Manager Task Completed',
        req,
        actor,
        metadata: { taskId, taskTitle: task.title },
    });

    return managerWorkflowResult(workflow, actor, task);
}

/**
 * Get manager's buddy assignments
 */
export async function getManagerBuddyAssignments(organizationId, managerId) {
    const settings = await getOrCreateLifecycleSettings(organizationId);
    if (!isFeatureEnabled(settings, 'buddyProgram')) {
        return [];
    }

    const assignments = await OnboardingWorkflow.find({
        organizationId,
        assignedBuddy: managerId,
        isTemplate: { $ne: true },
        status: { $nin: ['Draft', 'Cancelled', 'Completed'] },
    })
    .populate('employeeId', 'firstName lastName email department jobTitle')
    .sort({ createdAt: -1 })
    .lean();

    return assignments.map(wf => ({
        workflowId: wf._id,
        employee: wf.employeeId,
        status: wf.status,
        progress: wf.progress || 0,
        joiningDate: wf.joiningDate,
        buddyCheckins: wf.buddyCheckins?.length || 0,
        lastCheckin: wf.buddyCheckins?.[wf.buddyCheckins.length - 1],
    }));
}

/**
 * Add manager note to workflow
 */
export async function addManagerNote(organizationId, workflowId, { note, isPrivate, actor, req } = {}) {
    const workflow = await OnboardingWorkflow.findOne({
        _id: workflowId,
        organizationId,
        status: { $ne: 'Draft' },
    });

    if (!workflow) {
        const offboardingWf = await OffboardingWorkflow.findOne({
            _id: workflowId,
            organizationId,
            status: { $ne: 'Draft' },
        });
        if (!offboardingWf) throw new Error('Workflow not found');

        await assertManagerWorkflowAccess(offboardingWf, organizationId, actor);
        offboardingWf.notes = offboardingWf.notes || [];
        offboardingWf.notes.push({
            note,
            addedBy: actor?._id,
            visibility: isPrivate ? 'internal' : 'manager',
        });

        await offboardingWf.save();

        await logLifecycleAudit({
            action: 'Update',
            entityType: 'OffboardingWorkflow',
            entityId: offboardingWf._id,
            entityName: 'Manager Note Added',
            req,
            actor,
            metadata: { isPrivate },
        });

        return managerWorkflowResult(offboardingWf, actor);
    }

    await assertManagerWorkflowAccess(workflow, organizationId, actor);
    workflow.notes = workflow.notes || [];
    workflow.notes.push({
        note,
        addedBy: actor?._id,
        visibility: isPrivate ? 'internal' : 'manager',
    });

    await workflow.save();

    await logLifecycleAudit({
        action: 'Update',
        entityType: 'OnboardingWorkflow',
        entityId: workflow._id,
        entityName: 'Manager Note Added',
        req,
        actor,
        metadata: { isPrivate },
    });

    return managerWorkflowResult(workflow, actor);
}

/**
 * Get team members with their lifecycle status
 */
export async function getTeamLifecycleStatus(organizationId, managerId) {
    const directReports = await Employee.find({
        organizationId,
        assignedManager: managerId,
        isActive: true,
    })
    .select('_id firstName lastName email department jobTitle joiningDate')
    .lean();

    const employeeIds = directReports.map(e => e._id);

    const onboardingWorkflows = await OnboardingWorkflow.find({
        organizationId,
        isTemplate: { $ne: true },
        employeeId: { $in: employeeIds },
        status: { $ne: 'Draft' },
    })
    .populate('employeeId')
    .lean();

    const offboardingWorkflows = await OffboardingWorkflow.find({
        organizationId,
        isTemplate: { $ne: true },
        employeeId: { $in: employeeIds },
        status: { $ne: 'Draft' },
    })
    .populate('employeeId')
    .lean();

    const teamStatus = directReports.map(employee => {
        const onboarding = onboardingWorkflows.find(w => 
            w.employeeId?._id.toString() === employee._id.toString()
        );
        const offboarding = offboardingWorkflows.find(w => 
            w.employeeId?._id.toString() === employee._id.toString()
        );

        return {
            employee,
            onboarding: onboarding ? {
                workflowId: onboarding._id,
                status: onboarding.status,
                progress: onboarding.progress || 0,
                joiningDate: onboarding.joiningDate,
            } : null,
            offboarding: offboarding ? {
                workflowId: offboarding._id,
                status: offboarding.status,
                lastWorkingDay: offboarding.lastWorkingDay,
            } : null,
            lifecyclePhase: offboarding ? 'offboarding' : onboarding ? 'onboarding' : 'active',
        };
    });

    return teamStatus;
}
