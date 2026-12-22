import { afterEach, expect, it, jest } from '@jest/globals';
import Employee from '../../models/employee.model.js';

jest.unstable_mockModule('../../helpers/cacheHelper.js', () => ({
  invalidateEmployeesCache: jest.fn(),
}));

const { updateEmployeePerformanceScore } = await import('../../controllers/admin/employeeController.js');
const employeeId = '663877baf9926a6071290de1';
const managerId = '663877baf9926a6071290de2';
const organizationId = '663877baf9926a6071290de3';

afterEach(() => jest.restoreAllMocks());

it.each([
  ['direct manager', managerId, {}, true, 200],
  ['unrelated manager', managerId, {}, false, 404],
  ['self-rating', employeeId, {}, false, 403],
  ['owner', undefined, { isOrgOwner: true }, true, 200],
  ['HR manager', undefined, { isHrManager: true }, true, 200],
])('checks score access for %s', async (_role, actorId, authContext, matches, status) => {
  const performanceScoreRatedBy = authContext.isOrgOwner ? 'owner' : (authContext.isHrManager ? 'hr' : 'reporting_manager');
  const rating = { performanceScore: 82, performanceScoreRatedBy };
  const update = jest.spyOn(Employee, 'findOneAndUpdate').mockResolvedValue(matches ? rating : null);
  const req = {
    organizationId,
    params: { employeeId },
    body: { performanceScore: 82, salary: 90000, performanceScoreRatedBy: 'owner' },
    employee: actorId ? { _id: actorId, active: true } : undefined,
    authContext,
  };
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await updateEmployeePerformanceScore(req, res, next);

  expect(next).not.toHaveBeenCalled();
  if (status === 403) {
    expect(update).not.toHaveBeenCalled();
  } else {
    const filter = actorId ? { _id: employeeId, organizationId, managerId } : { _id: employeeId, organizationId };
    expect(update).toHaveBeenCalledWith(filter, { $set: rating }, expect.any(Object));
  }
  if (status === 200) expect(res.json).toHaveBeenCalledWith({ success: true, data: rating });
  else expect(res.status).toHaveBeenCalledWith(status);
});
