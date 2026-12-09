import { describe, it, expect } from 'vitest';
import {
  resolveMePortalSystemRole,
  getMePortalHomePath,
  getNavigationItems,
  isMeSectionActive,
} from './navigationConfig';
import { SYSTEM_ROLE_IDS } from './systemRoles';
import { PERMISSIONS } from './permissions';

describe('navigationConfig — Me portal', () => {
  it('defaults to employee role when no functional roles are set', () => {
    expect(resolveMePortalSystemRole({})).toBe(SYSTEM_ROLE_IDS.EMPLOYEE);
    expect(getMePortalHomePath({})).toBe('/dashboard-employee');
  });

  it('maps manager functional role to line manager workspace', () => {
    const profile = { functionalRoles: ['manager'] };
    expect(resolveMePortalSystemRole(profile)).toBe(SYSTEM_ROLE_IDS.LINE_MANAGER);
    expect(getMePortalHomePath(profile)).toBe('/dashboard-manager');
  });

  it('maps project_manager functional role to project manager workspace', () => {
    const profile = { functionalRoles: ['project_manager'] };
    expect(resolveMePortalSystemRole(profile)).toBe(SYSTEM_ROLE_IDS.PROJECT_MANAGER);
    expect(getMePortalHomePath(profile)).toBe('/dashboard-manager');
  });

  it('shows project manager nav for project_manager portal', () => {
    const items = getNavigationItems(
      { role: 'employee', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1', functionalRoles: ['project_manager'], jobTitle: 'Project Manager' },
      ['project.admin.view', 'employee.view.all'],
      { isProjectManager: true },
      'project_manager'
    );

    expect(items.some((item) => item.path === '/dashboard-manager')).toBe(true);
    expect(items.some((item) => item.path === '/projects')).toBe(true);
    expect(items.some((item) => item.path === '/leave-management')).toBe(false);
  });

  it('maps finance functional role to payroll admin workspace', () => {
    const profile = { functionalRoles: ['finance'] };
    expect(resolveMePortalSystemRole(profile)).toBe(SYSTEM_ROLE_IDS.PAYROLL_ADMIN);
    expect(getMePortalHomePath(profile)).toBe('/dashboard-finance');
  });

  it('shows employee workspace nav on Me tab for org owners without elevated functional roles', () => {
    const items = getNavigationItems(
      { role: 'admin', _id: '1' },
      { _id: 'e1', functionalRoles: [], position: 'Software Engineer' },
      [],
      { isOrgOwner: true, isHrManager: true },
      'employee'
    );

    expect(items.some((item) => item.path === '/dashboard-employee')).toBe(true);
    expect(items.some((item) => item.path === '/profile-details')).toBe(true);
    expect(items.some((item) => item.path === '/contact-details')).toBe(false);
  });

  it('shows employee workspace nav on Me tab even when manager role is assigned', () => {
    const items = getNavigationItems(
      { role: 'admin', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1', functionalRoles: ['manager'] },
      [],
      { isOrgOwner: true, isHrManager: true },
      'employee'
    );

    expect(items.some((item) => item.path === '/dashboard-employee')).toBe(true);
    expect(items.some((item) => item.path === '/dashboard-manager')).toBe(false);
  });

  it('shows the individual Employee destinations in reference order', () => {
    const items = getNavigationItems(
      { role: 'employee', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1' },
      [],
      {},
      'employee'
    );

    expect(items.map((i) => i.path)).toEqual([
      '/dashboard-employee',
      '/employee/leave-attendance',
      '/employee-payroll',
      '/employee/documents-id',
      '/my-attendance-regularization',
      '/my-comp-off',
      '/employee/calendar',
      '/employee/projects',
      '/employee/engagement',
      '/one-on-one',
      '/employee/benefits-learning',
      '/employee/internal-jobs',
      '/onboarding',
      '/profile-details',
      '/organization/chart',
    ]);
    for (const destination of items) {
      expect(items.filter(item => isMeSectionActive(item.path, destination.path)))
        .toEqual([destination]);
    }
  });

  it.each(['payroll_admin', 'project_manager'])(
    'shows personal regularization in the %s portal sidebar',
    (portalId) => {
      const items = getNavigationItems(
        { role: 'employee', _id: '1', employeeProfileId: 'e1' },
        { _id: 'e1' },
        [],
        {},
        portalId
      );

      expect(
        items.some((item) => item.path === '/my-attendance-regularization')
      ).toBe(true);
    }
  );

  it('shows team regularization (not personal) in the line_manager portal sidebar', () => {
    const items = getNavigationItems(
      { role: 'employee', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1' },
      [],
      {},
      'line_manager'
    );

    expect(
      items.some((item) => item.path === '/manager/attendance-regularization')
    ).toBe(true);
    expect(
      items.some((item) => item.path === '/my-attendance-regularization')
    ).toBe(false);
    expect(items.some((item) => item.path === '/comp-off-requests')).toBe(true);
    expect(items.some((item) => item.path === '/my-comp-off')).toBe(false);
  });

  it('hides paid-plan modules from HR nav on Free plan features', () => {
    const freeFeatures = {
      employees: true,
      leave: true,
      attendance: true,
      recruitment: false,
      payroll: false,
      performance: false,
      workforcePlanning: false,
      lifecycle: true,
      engagement: false,
      documents: true,
      analytics: false,
      projects: false,
    };
    const items = getNavigationItems(
      { role: 'employee', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1', department: 'hr', position: 'hr manager' },
      ['employee.view.all', 'leave.view.all', 'attendance.view.all'],
      { isHrManager: true },
      'hr_manager',
      freeFeatures
    );

    expect(items.some((item) => item.path === '/employees')).toBe(true);
    expect(items.some((item) => item.path === '/leave-management')).toBe(true);
    expect(items.some((item) => item.path === '/admin-payroll')).toBe(false);
    expect(items.some((item) => item.path === '/employee-payroll')).toBe(false);
    expect(items.some((item) => item.path === '/recruitment')).toBe(false);
    expect(items.some((item) => item.path === '/workforce')).toBe(false);
    expect(items.some((item) => item.path === '/engagement')).toBe(false);
    expect(items.some((item) => item.path === '/admin/reports')).toBe(false);
  });

  it('shows payroll and recruitment on Premium plan features', () => {
    const premiumFeatures = {
      employees: true,
      leave: true,
      attendance: true,
      recruitment: true,
      payroll: true,
      performance: true,
      workforcePlanning: true,
      lifecycle: true,
      engagement: true,
      documents: true,
      analytics: true,
      projects: true,
    };
    const items = getNavigationItems(
      { role: 'employee', _id: '1', employeeProfileId: 'e1' },
      { _id: 'e1', department: 'hr', position: 'hr manager' },
      ['employee.view.all'],
      { isHrManager: true },
      'hr_manager',
      premiumFeatures
    );

    expect(items.some((item) => item.path === '/admin-payroll')).toBe(true);
    expect(items.some((item) => item.path === '/recruitment')).toBe(true);
    expect(items.some((item) => item.path === '/workforce')).toBe(true);
  });
});

describe('navigationConfig — executive portal', () => {
  it('shows a single dashboard entry for a CTO and keeps project navigation', () => {
    const items = getNavigationItems(
      { role: 'employee', position: 'CTO' }, null, [], {}, 'executive'
    );

    expect(items.filter(({ path }) => path.startsWith('/dashboard'))).toEqual([
      expect.objectContaining({ path: '/dashboard-administration', name: 'Dashboard' }),
    ]);
    expect(items).toContainEqual(expect.objectContaining({ path: '/projects' }));
  });

  it.each([
    [[PERMISSIONS.EXECUTIVE_DASHBOARD], false],
    [[PERMISSIONS.EXECUTIVE_DASHBOARD, PERMISSIONS.ORG_SETTINGS_MANAGE], true],
  ])('matches Settings visibility to the executive account permissions', (permissions, expected) => {
    const items = getNavigationItems(
      { role: 'employee', position: 'CTO' }, null, permissions, {}, 'executive'
    );

    expect(items.some(({ path }) => path === '/admin-settings')).toBe(expected);
    expect(items.some(({ path }) => path === '/dashboard-administration')).toBe(true);
  });

});
