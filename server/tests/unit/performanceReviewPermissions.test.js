import { afterEach, expect, it, jest } from '@jest/globals';
import { submitManagerEvaluation } from '../../controllers/performance/performanceReviewController.js';
import Employee from '../../models/employee.model.js';
import PerformanceReview from '../../models/performanceReview.model.js';

afterEach(() => jest.restoreAllMocks());

it.each([
    ['direct manager', {}, 'manager', true, 200],
    ['unrelated manager', {}, 'other', false, 403],
    ['employee rating themself', {}, 'employee', false, 403],
    ['owner', { isOrgOwner: true }, 'owner', false, 200],
    ['HR manager', { isHrManager: true }, 'hr', false, 200],
])('checks rating access for %s', async (_label, authContext, actorId, directReport, expected) => {
    const review = { employeeId: 'employee', save: jest.fn() };
    const find = jest.spyOn(PerformanceReview, 'findOne').mockResolvedValue(review);
    const exists = jest.spyOn(Employee, 'exists').mockResolvedValue(directReport ? { _id: 'employee' } : null);
    const req = {
        organizationId: 'organization',
        params: { id: 'review' },
        employee: { _id: actorId, active: true },
        authContext,
        body: { overallRating: 4 },
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await submitManagerEvaluation(req, res);

    expect(find).toHaveBeenCalledWith({ _id: 'review', organizationId: 'organization' });
    if (actorId === 'manager' || actorId === 'other') {
        expect(exists).toHaveBeenCalledWith({ _id: 'employee', organizationId: 'organization', managerId: actorId });
    } else {
        expect(exists).not.toHaveBeenCalled();
    }
    if (expected === 200) {
        expect(review.save).toHaveBeenCalledTimes(1);
        expect(review.managerEvaluation).toMatchObject({ managerId: actorId, overallRating: 4 });
    } else {
        expect(res.status).toHaveBeenCalledWith(expected);
        expect(review.save).not.toHaveBeenCalled();
    }
});
