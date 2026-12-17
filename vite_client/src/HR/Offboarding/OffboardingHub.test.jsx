import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OffboardingHub from './OffboardingHub';

vi.mock('react-redux', () => ({
    useSelector: select => select({ auth: { user: { role: 'admin' } }, employeeDetails: { employee: null } }),
}));
vi.mock('../../utils/axios', () => ({ default: { get: vi.fn() }, openDocumentPreview: vi.fn() }));
vi.mock('../../utils/socketUrl', () => ({ getSocketIOUrl: () => null }));
vi.mock('../../Hooks/useDashboardData', () => ({ useEmployees: () => ({}) }));
vi.mock('../../Hooks/useLifecycleFeatures', () => ({
    default: () => ({
        isEnabled: feature => ['assetReturn', 'clearance', 'exitInterview'].includes(feature),
        filterByFeature: items => items,
    }),
}));


it('keeps one progress indicator and links a derived task to its existing asset controls', async () => {
    const workflow = {
        _id: 'exit',
        employeeId: { _id: 'employee', name: 'Sample Employee' },
        status: 'In Progress',
        lastWorkingDate: '2026-12-17T00:00:00Z',
        progress: 42,
        tasks: [
            { _id: 'asset-task', title: 'Collect company assets', status: 'Pending' },
            { _id: 'approval', title: 'Approve role and project handover', status: 'Pending' },
            { _id: 'closed', title: 'Record resignation', status: 'Completed' },
        ],
        assets: [{ _id: 'laptop', assetName: 'Laptop', status: 'Pending' }],
        clearanceChecklist: [{ _id: 'sign-off', item: 'Asset return clearance completed', completed: false }],
    };
    axios.get.mockResolvedValue({ data: { data: { workflows: [workflow] } } });
    render(<MemoryRouter initialEntries={['/onboarding?lifecycle=offboarding&id=exit']}><OffboardingHub /></MemoryRouter>);

    const progress = await screen.findByRole('progressbar', { name: 'Offboarding progress' });
    expect(progress).toHaveAttribute('aria-valuenow', '42');
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.queryByText('Exit Interview')).not.toBeInTheDocument();
    const assets = document.getElementById('offboarding-assets');
    const group = assets.closest('details');
    assets.scrollIntoView = vi.fn();
    expect(group).not.toHaveAttribute('open');

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(group).toHaveAttribute('open');
    expect(within(assets).getByRole('combobox')).toHaveValue('Pending');
    expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible();
    fireEvent.click(screen.getByText(/Clearance sign-offs/));
    expect(screen.getByRole('checkbox', { name: /Asset return clearance completed/ })).not.toBeChecked();
});
