import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import EmployeeLifecycle from './EmployeeLifecycle';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('./OnboardingHub', () => ({ default: () => null }));
vi.mock('../Offboarding/OffboardingHub', () => ({ default: () => null }));

it('renders both employee tables when HR opens the reports URL directly', async () => {
    const reports = {
        dashboard: { onboarding: {}, offboarding: {} },
        'drilldown/onboarding': [{ id: 'joining', name: 'Joining employee' }],
        'drilldown/offboarding': [{ id: 'leaving', name: 'Leaving employee' }],
    };
    axios.get.mockImplementation(async (url) => {
        const report = url.split('/reports/')[1];
        return { data: { data: reports[report] } };
    });
    const store = configureStore({
        reducer: {
            auth: (state = { user: { role: 'employee' }, permissionFlags: { isHrManager: true } }) => state,
            employeeDetails: (state = { employee: null }) => state,
        },
    });

    render(
        <Provider store={store}>
            <MemoryRouter initialEntries={['/onboarding?reports=1']}>
                <Routes>
                    <Route path="/onboarding" element={<EmployeeLifecycle />} />
                </Routes>
            </MemoryRouter>
        </Provider>,
    );

    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument();
    const [onboarding, offboarding] = screen.getAllByRole('table');
    expect(within(onboarding).getByRole('cell', { name: 'Joining employee' })).toBeInTheDocument();
    expect(within(offboarding).getByRole('cell', { name: 'Leaving employee' })).toBeInTheDocument();
});
