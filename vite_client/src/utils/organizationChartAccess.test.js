import { describe, it, expect } from 'vitest';
import { organizationRoutes } from '../routes';
import { canAccess } from './permissions';
import { getNavigationItems } from './navigationConfig';

describe('Organization chart access', () => {
  it.each([null, 'me', 'line_manager', 'project_manager', 'finance', 'hr'])(
    'shows a single Organization entry in the %s workspace without directory permissions',
    (portal) => {
      const items = getNavigationItems(
        { role: 'employee', _id: '1', employeeProfileId: 'e1' },
        { _id: 'e1' },
        [],
        {},
        portal,
      );
      expect(items.filter((item) => item.path === '/organization/chart')).toHaveLength(1);
    },
  );

  it('allows the protected chart route without employee-directory permissions', () => {
    const route = organizationRoutes.find(({ path }) => path === '/organization/chart');
    expect(canAccess([], route.requiredPermissions, {
      ...route,
      effectiveRoles: ['employee'],
    })).toBe(true);
  });
});
