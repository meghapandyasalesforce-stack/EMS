import mongoose from 'mongoose';
import Employee from '../models/employee.model.js';
import { createPaginationMeta, parsePagination } from '../helpers/paginationHelper.js';

const filterValue = (value) => typeof value === 'string' && value !== 'all' ? value.trim() : '';

export function buildLifecycleEmployeeSearch(search) {
    const escaped = (typeof search === 'string' ? search.trim() : '').slice(0, 120).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!escaped) return null;
    const pattern = new RegExp(escaped, 'i');
    return {
        $or: [
            ...['name', 'lastName', 'email', 'employeeId', 'jobTitle', 'position'].map(field => ({ [field]: pattern })),
            { $expr: { $regexMatch: {
                input: { $trim: { input: { $concat: [{ $ifNull: ['$name', ''] }, ' ', { $ifNull: ['$lastName', ''] }] } } },
                regex: pattern,
            } } },
        ],
    };
}

export async function loadLifecycleWorkflowPage({ req, Model, query, populate, postFilter, view }) {
    const { page, limit, skip } = parsePagination(req);
    const conditions = [query];
    const status = filterValue(req.query.status);
    if (status) conditions.push({ status });
    const employeeSearch = buildLifecycleEmployeeSearch(req.query.search);
    const department = filterValue(req.query.department);
    const location = filterValue(req.query.location);
    if (employeeSearch || department || location) {
        const employees = await Employee.find({
            organizationId: query.organizationId,
            ...employeeSearch,
            ...(department ? { department } : {}),
            ...(location ? { $expr: { $eq: [{ $cond: [{ $ifNull: ['$workLocation', false] }, '$workLocation', '$location'] }, location] } } : {}),
        }).distinct('_id');
        conditions.push({ employeeId: { $in: employees } });
    }
    const match = { $and: conditions };
    const sort = view === 'self' ? { createdAt: -1, _id: -1 } : { updatedAt: -1, _id: -1 };
    const requestedId = req.query.workflowId;
    const validId = typeof requestedId === 'string' && mongoose.isObjectIdOrHexString(requestedId);
    let workflows;
    let total;
    if (postFilter) {
        // Role-specific task predicates must run before counting and slicing.
        const candidates = await Model.find(match).sort(sort).select('employeeId assignedManager tasks checklist managerActions milestones clearanceChecklist').lean();
        const visibleIds = postFilter(candidates).map(item => item._id);
        total = visibleIds.length;
        workflows = await populate(Model.find({ $and: [match, { _id: { $in: visibleIds.slice(skip, skip + limit) } }] }).sort(sort));
    } else {
        [workflows, total] = await Promise.all([
            populate(Model.find(match).sort(sort).skip(skip).limit(limit)),
            Model.countDocuments(match),
        ]);
    }

    let selectedWorkflow = null;
    if (validId) {
        selectedWorkflow = workflows.find(item => String(item._id) === requestedId)
            || await populate(Model.findOne({ $and: [query, { _id: requestedId }] }));
        if (selectedWorkflow && postFilter && !postFilter([selectedWorkflow]).length) selectedWorkflow = null;
    }

    return { workflows, selectedWorkflow, pagination: createPaginationMeta(page, limit, total) };
}
