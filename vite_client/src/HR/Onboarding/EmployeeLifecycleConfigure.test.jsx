import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import EmployeeLifecycle from './EmployeeLifecycle';

const session = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('react-redux', () => ({
    useSelector: select => select({ auth: { user: { role: session.role } }, employeeDetails: { employee: null } }),
}));
vi.mock('../../utils/managerHelper', () => ({
    canAccessLifecycleEnterprise: user => user.role === 'admin' || user.role === 'executive',
}));
vi.mock('../../utils/axios', () => ({
    default: { get: vi.fn(async () => ({ data: { data: { stats: {} } } })) },
}));
vi.mock('./OnboardingHub', () => ({ default: () => <div>Onboarding workflows</div> }));
vi.mock('../Offboarding/OffboardingHub', () => ({ default: () => <div>Offboarding workflows</div> }));
vi.mock('./LifecycleConfigurationPanel', () => ({
    default: ({ onBack }) => <button onClick={onBack}>Back from lifecycle settings</button>,
}));

beforeEach(() => {
    session.role = 'admin';
    vi.clearAllMocks();
});

it('opens Configure from Offboarding and returns to the same workflow list', async () => {
    render(<MemoryRouter initialEntries={['/onboarding?lifecycle=offboarding']}><EmployeeLifecycle /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Configure' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back from lifecycle settings' }));
    expect(screen.getByText('Offboarding workflows')).toBeInTheDocument();
});

it('opens the configuration deep link without loading workflow counts', async () => {
    render(<MemoryRouter initialEntries={['/onboarding?configure=1']}><EmployeeLifecycle /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Back from lifecycle settings' })).toBeInTheDocument();
    expect(axios.get).not.toHaveBeenCalled();
});

it('redirects employees away from the configuration URL', async () => {
    session.role = 'employee';
    render(<MemoryRouter initialEntries={['/onboarding?configure=1']}><EmployeeLifecycle /></MemoryRouter>);
    expect(await screen.findByText('Onboarding workflows')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configure' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back from lifecycle settings' })).not.toBeInTheDocument();
});
