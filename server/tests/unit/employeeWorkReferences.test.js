import { afterEach, describe, expect, jest, test } from '@jest/globals';
import OrgDepartment from '../../models/orgMasters/department.model.js';
import OrgDesignation from '../../models/orgMasters/designation.model.js';
import OrgJobRole from '../../models/orgMasters/jobRole.model.js';
import OrgTeam from '../../models/orgMasters/team.model.js';
import { synchronizeEmployeeWorkReferences } from '../../services/orgStructureService.js';

const employee = {
    department: 'Engineering',
    departmentId: 'engineering',
    jobTitle: 'Engineer',
    jobRoleId: 'engineer',
    position: 'Senior',
    designationId: 'senior',
    teamId: 'engineering-team',
};

function mockLookup(Model, result) {
    return jest.spyOn(Model, 'findOne').mockReturnValue({
        select: () => ({ lean: async () => result }),
    });
}

afterEach(() => jest.restoreAllMocks());

describe('employee work references', () => {
    test('links an existing catalog department and role and removes an incompatible team', async () => {
        const findDepartment = mockLookup(OrgDepartment, { _id: 'delivery' });
        const findTeam = mockLookup(OrgTeam, null);
        const findRole = mockLookup(OrgJobRole, { _id: 'delivery-lead' });
        mockLookup(OrgDesignation, { _id: 'lead' });
        const update = { department: 'Delivery', jobTitle: 'Delivery Lead', position: 'Lead' };

        await synchronizeEmployeeWorkReferences('org', employee, update);

        expect(findDepartment).toHaveBeenCalledWith({ organizationId: 'org', status: 'active', name: 'Delivery' });
        expect(findTeam).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 'delivery' }));
        expect(findRole).toHaveBeenCalledWith(expect.objectContaining({
            $or: expect.arrayContaining([{ departmentIds: 'delivery' }]),
        }));
        expect(update).toMatchObject({
            departmentId: 'delivery', jobRoleId: 'delivery-lead', designationId: 'lead',
            $unset: { teamId: '' },
        });
    });

    test('clears stale references for custom names and preserves other unsets', async () => {
        mockLookup(OrgDepartment, null);
        const findRole = mockLookup(OrgJobRole, null);
        mockLookup(OrgDesignation, null);
        const update = {
            department: 'Client Delivery', jobTitle: 'Regional Lead', position: 'Regional Level',
            $unset: { locationId: '' },
        };

        await synchronizeEmployeeWorkReferences('org', employee, update);

        expect(findRole).toHaveBeenCalledWith(expect.objectContaining({
            $or: [{ departmentIds: { $size: 0 } }, { departmentIds: { $exists: false } }],
        }));
        expect(update.$unset).toEqual({
            locationId: '', departmentId: '', teamId: '', jobRoleId: '', designationId: '',
        });
    });

    test('keeps existing references for unchanged labels', async () => {
        const findDepartment = mockLookup(OrgDepartment, null);
        const findRole = mockLookup(OrgJobRole, null);
        const findDesignation = mockLookup(OrgDesignation, null);
        const update = { department: employee.department, jobTitle: employee.jobTitle, position: employee.position };

        await synchronizeEmployeeWorkReferences('org', employee, update);

        expect(findDepartment).not.toHaveBeenCalled();
        expect(findRole).not.toHaveBeenCalled();
        expect(findDesignation).not.toHaveBeenCalled();
        expect(update).not.toHaveProperty('$unset');
    });
});
