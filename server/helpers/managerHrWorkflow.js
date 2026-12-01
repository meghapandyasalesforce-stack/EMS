import { ApprovalWorkflow, ApprovalInstance } from '../models/approvalWorkflow.model.js';
import { initiateApproval } from '../services/approvalWorkflowService.js';

const managerStep = { stepNumber: 1, stepName: 'Manager Approval', approverType: 'Manager', isRequired: true, timeoutHours: 72 };
const hrStep = { stepNumber: 2, stepName: 'HR Verification', approverType: 'HR', isRequired: true, timeoutHours: 72 };

export async function ensureManagerHrWorkflow(organizationId, entityType) {
    const workflows = await ApprovalWorkflow.find({ organizationId, entityType, isActive: true });
    const compatible = workflows.find((workflow) => {
        const steps = [...workflow.steps].sort((a, b) => a.stepNumber - b.stepNumber);
        return !workflow.autoApprove?.enabled && steps.length === 2 &&
            steps[0].approverType === 'Manager' && steps[1].approverType === 'HR';
    });
    if (compatible) return compatible;

    const name = `${entityType} — Manager Approval and HR Verification`;
    return ApprovalWorkflow.findOneAndUpdate(
        { organizationId, entityType, name, isActive: true },
        { $setOnInsert: { organizationId, entityType, name, isActive: true, steps: [managerStep, hrStep], autoApprove: { enabled: false }, escalation: { enabled: true, escalateAfterHours: 72, escalateTo: 'NextLevel' } } },
        { upsert: true, new: true }
    );
}

export async function attachManagerHrWorkflow({ request, model, entityType, applicantId }) {
    const { organizationId, _id: entityId } = request;
    const workflow = await ensureManagerHrWorkflow(organizationId, entityType);
    const instance = await ApprovalInstance.findById(entityId).select('_id organizationId entityId');
    const approvalInstanceId = instance && String(instance.organizationId) === String(organizationId) &&
        String(instance.entityId) === String(entityId)
        ? instance._id
        : (await initiateApproval({ organizationId, entityType, entityId, requestedBy: applicantId, workflowId: workflow._id, instanceId: entityId })).approvalInstanceId;

    if (!approvalInstanceId) throw Object.assign(new Error('Could not start HR verification.'), { statusCode: 409 });
    const update = await model.updateOne(
        { _id: entityId, organizationId, status: 'pending', approvalInstanceId: null },
        { $set: { approvalInstanceId } }
    );
    if (!update.modifiedCount) throw Object.assign(new Error('The pending request has changed. Refresh and try again.'), { statusCode: 409 });
    request.approvalInstanceId = approvalInstanceId;
}
