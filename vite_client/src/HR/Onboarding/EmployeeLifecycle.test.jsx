import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import EmployeeLifecycle from './EmployeeLifecycle';
import axios from '../../utils/axios';

vi.mock('react-redux', () => ({
    useSelector: select => select({ auth: { user: { role: 'admin' } }, employeeDetails: { employee: null } }),
}));
vi.mock('../../utils/managerHelper', () => ({ canAccessLifecycleEnterprise: () => true }));
vi.mock('../../utils/axios', () => ({
    default: { get: vi.fn(async () => ({ data: { data: { stats: { active: 4 } } } })) },
}));
vi.mock('./OnboardingHub', () => ({ default: function OnboardingStub({ onDashboardLoaded }) {
    React.useEffect(() => {
        onDashboardLoaded({ workflows: [], stats: { active: 2 } });
    }, [onDashboardLoaded]);
    return <div>Onboarding workflows</div>;
} }));
vi.mock('../Offboarding/OffboardingHub', () => ({ default: () => <div>Offboarding workflows</div> }));

describe('lifecycle header badge requests', () => {
    it('reuses the active dashboard and requests only an inactive count', async () => {
        render(<MemoryRouter initialEntries={['/onboarding']}><EmployeeLifecycle /></MemoryRouter>);
        expect(screen.getByText('Onboarding workflows')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByText('4 In-Progress')).toBeInTheDocument());
        expect(screen.getByText('2 Active')).toBeInTheDocument();
        expect(axios.get).toHaveBeenCalledTimes(1);
        expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/offboarding/dashboard'),
            expect.objectContaining({ params: { summary: '1' } }));
    });
});
