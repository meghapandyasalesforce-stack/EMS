const idOf = value => value?._id || value;

export function lifecycleNotesForViewer(notes, employeeId, role = 'employee') {
    const visibility = role === 'manager' ? ['all', 'manager'] : ['all', 'employee'];
    return (notes || []).filter(note =>
        (employeeId && String(idOf(note.addedBy || note.author)) === String(employeeId))
        || (!note.isPrivate && visibility.includes(note.visibility)));
}

export function lifecycleWorkflowForEmployee(workflow, employeeId) {
    if (!workflow) return workflow;
    const data = workflow.toObject?.() || { ...workflow };
    data.notes = lifecycleNotesForViewer(data.notes, employeeId);
    data.activityFeed = (data.activityFeed || []).filter(event =>
        !/note/i.test(event.action || '') || String(idOf(event.actor)) === String(employeeId));
    return data;
}

export function assertEmployeeClearanceUpdate(item, status) {
    if (status !== undefined && status !== item.status) {
        throw Object.assign(new Error('Clearance status must be updated by the assigned clearance team.'), { statusCode: 403 });
    }
}
