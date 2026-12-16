import { afterEach, describe, expect, it, jest } from '@jest/globals';
import mongoose from 'mongoose';
import Employee from '../../models/employee.model.js';
import { buildLifecycleEmployeeSearch, loadLifecycleWorkflowPage } from '../../services/lifecycleWorkflowPageService.js';
import { buildOffboardingViewQuery, buildOnboardingViewQuery } from '../../services/lifecycleVisibilityService.js';
import { notify } from '../../helpers/notificationManager.js';

const orgId = new mongoose.Types.ObjectId();
const employeeId = new mongoose.Types.ObjectId();

afterEach(() => jest.restoreAllMocks());

describe('lifecycle dashboards', () => {
    it.each([buildOnboardingViewQuery, buildOffboardingViewQuery])(
        'keeps drafts visible to HR and excludes them for personal and manager views',
        async buildQuery => {
            const { query: hr } = await buildQuery(orgId, { isHR: true }, 'all');
            const { query: employee } = await buildQuery(orgId, { employeeId }, 'self');
            const { query: manager } = await buildQuery(orgId, {
                employeeId: new mongoose.Types.ObjectId(),
                directReportIds: [employeeId],
                isManager: true,
            }, 'team');
            expect(hr.status).toBeUndefined();
            expect(employee.status.$ne === 'Draft' || employee.status.$nin.includes('Draft')).toBe(true);
            expect(manager.status).toEqual({ $ne: 'Draft' });
            expect(manager.employeeId).toEqual({ $in: [employeeId] });
        },
    );

    it('searches all eligible records, passes stable paging to MongoDB, and keeps a scoped deep link', async () => {
        const id = new mongoose.Types.ObjectId();
        const employeeQuery = jest.spyOn(Employee, 'find').mockReturnValue({
            distinct: jest.fn().mockResolvedValue([employeeId]),
        });
        const chain = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis() };
        const Model = {
            find: jest.fn().mockReturnValue(chain),
            findOne: jest.fn().mockReturnValue({ _id: id }),
            countDocuments: jest.fn().mockResolvedValue(45),
        };
        const query = { organizationId: orgId, status: { $ne: 'Draft' } };
        const result = await loadLifecycleWorkflowPage({
            req: { query: { page: '2', search: 'Taylor (IT)', workflowId: String(id), limit: '20' } },
            Model, query, view: 'team', populate: value => value === chain ? [] : value,
        });
        expect(employeeQuery).toHaveBeenCalledWith(expect.objectContaining({ organizationId: orgId }));
        expect(Model.countDocuments).toHaveBeenCalledWith({ $and: [query, { employeeId: { $in: [employeeId] } }] });
        expect(chain.sort).toHaveBeenCalledWith({ updatedAt: -1, _id: -1 });
        expect(chain.skip).toHaveBeenCalledWith(20);
        expect(chain.limit).toHaveBeenCalledWith(20);
        expect(Model.findOne).toHaveBeenCalledWith({ $and: [query, { _id: String(id) }] });
        expect(result.pagination).toMatchObject({ page: 2, total: 45, pages: 3, hasNext: true, hasPrev: true });
        expect(result.selectedWorkflow._id).toEqual(id);
        const [{ name }] = buildLifecycleEmployeeSearch('Taylor (IT)').$or;
        expect(name.test('Taylor (IT)')).toBe(true);
        expect(name.test('Taylor IT')).toBe(false);
    });

    it.each(['onboarding_task_completed', 'offboarding_task_assigned'])(
        'suppresses %s for a draft before sending it',
        async type => {
            await expect(notify({ type, organizationId: orgId, data: { workflow: { status: 'Draft' } } }))
                .resolves.toMatchObject({ skipped: true, reason: 'draft_workflow' });
        },
    );
});
