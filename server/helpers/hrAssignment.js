import Employee from '../models/employee.model.js';
import User from '../models/user.model.js';
import { getEffectiveFunctionalRoles } from './functionalRolesHelper.js';
import { PERMISSIONS } from '../config/permissions.constants.js';

export const canManageHrAssignment = (req) => {
    const auth = req.authContext;
    return Boolean(auth?.isOrgOwner || auth?.isHrManager ||
        (auth?.isHrExecutive && auth.permissions?.includes(PERMISSIONS.EMPLOYEE_EDIT_SENSITIVE)));
};

export async function getActiveHrRepresentatives(organizationId) {
    if (!organizationId) return [];
    const users = await User.find({
        organizationId,
        $or: [
            { roles: { $in: ['hr_admin', 'hr_executive'], $nin: ['org_owner'] } },
            { isActive: false },
        ],
    }).select('email employeeProfileId isActive').lean();
    const identities = (accounts) => ({
        userIds: new Set(accounts.map(user => String(user._id))),
        profileIds: new Set(accounts.filter(user => user.employeeProfileId).map(user => String(user.employeeProfileId))),
        emails: new Set(accounts.map(user => user.email).filter(Boolean)),
    });
    const { userIds, profileIds, emails } = identities(users.filter(user => user.isActive !== false));
    const inactive = identities(users.filter(user => user.isActive === false));
    const employees = await Employee.find({
        organizationId,
        active: { $ne: false },
        status: 'active',
        isOrgOwnerRoot: { $ne: true },
        $or: [
            { functionalRoles: 'hr' },
            { _id: { $in: [...profileIds] } },
            { userId: { $in: [...userIds] } },
            { email: { $in: [...emails] } },
            { systemRole: null, $or: [
                { department: /hr|human resource/i },
                { jobTitle: /hr|human resource/i },
                { position: /hr/i },
            ] },
        ],
    }).select('name lastName email userId functionalRoles systemRole department position jobTitle')
        .sort({ name: 1, lastName: 1 }).lean();
    return employees.filter(employee => {
        const excluded = inactive.profileIds.has(String(employee._id)) ||
            (employee.userId ? inactive.userIds.has(String(employee.userId)) : inactive.emails.has(employee.email));
        if (excluded) return false;
        return getEffectiveFunctionalRoles(employee).includes('hr') ||
        profileIds.has(String(employee._id)) ||
        (employee.userId ? userIds.has(String(employee.userId)) : emails.has(employee.email));
    }).map(({ _id, name, lastName }) => ({
        id: String(_id),
        name: [name, lastName].filter(Boolean).join(' '),
    }));
}

export async function attachAssignedHr(records, organizationId, employeeField) {
    if (!records.length) return records;
    const representatives = await getActiveHrRepresentatives(organizationId);
    const byId = new Map(representatives.map(hr => [hr.id, hr]));
    const automatic = representatives.length === 1 ? representatives[0] : null;
    return records.map(record => {
        const plain = record.toObject?.() || record;
        const employee = employeeField ? plain[employeeField] : plain;
        return {
            ...plain,
            assignedHr: employee ? automatic || byId.get(String(employee.assignedHrId)) || null : null,
        };
    });
}

export function decisionActorName(req) {
    return [req.employee?.name, req.employee?.lastName].filter(Boolean).join(' ').trim() ||
        req.user?.name || req.authContext?.user?.name || null;
}
