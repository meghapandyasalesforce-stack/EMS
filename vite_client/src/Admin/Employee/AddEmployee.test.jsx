import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AddEmployee from './AddEmployee';
import axios from '../../utils/axios';

const { dispatch, create, catalog } = vi.hoisted(() => ({
    dispatch: vi.fn(async () => ({ type: 'employees/createEmployee/fulfilled', payload: { employee: { _id: 'new-employee' } } })),
    create: Object.assign(vi.fn((payload) => payload), { fulfilled: { match: () => true } }),
    catalog: {
        departments: [{ _id: 'dept', name: 'Engineering' }], teams: [],
        jobRoles: [{ _id: 'job', name: 'Developer' }], designations: [{ _id: 'title', name: 'Engineer' }],
        locations: [], employmentTypes: [], workModes: [],
    },
}));
vi.mock('react-redux', () => ({
    useDispatch: () => dispatch,
    useSelector: (select) => select({ employees: { status: 'idle' }, auth: { user: { role: 'hr' } }, employeeDetails: {} }),
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('../../context/employeeSlice', () => ({ createEmployee: create }));
vi.mock('../../Hooks/useAuthPermissions', () => ({ default: () => ({ isHrManager: true, hasPermission: () => true }) }));
vi.mock('../../Hooks/useOrgStructureCatalog', () => ({ default: () => ({ catalog, loading: false }) }));
vi.mock('../../Hooks/useSuggestedSystemRole', () => ({ default: () => ({ suggestion: { systemRoleId: 'employee', reason: 'Job details' }, loading: false }) }));
vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(async () => ({ data: { data: [], catalog: [{ id: 'employee', label: 'Employee' }] } })) } }));

describe('embedded employee creation', () => {
    it('collects the complete form and creates an employee without leaving the popup', async () => {
        const onCreated = vi.fn();
        axios.get.mockImplementation(async (url) => ({
            data: url.endsWith('/hr-representatives')
                ? { representatives: [{ id: 'hr-1', name: 'Nivedita Jain' }, { id: 'hr-2', name: 'Sam Shah' }] }
                : { data: [] },
        }));
        render(<MemoryRouter><AddEmployee embedded onCreated={onCreated} /></MemoryRouter>);
        fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Alex' } });
        fireEvent.change(screen.getByLabelText('Work email *'), { target: { value: 'alex@example.com' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await screen.findByRole('button', { name: 'Employee → Employee home' });
        fireEvent.click(await screen.findByRole('button', { name: 'Select HR (optional)' }));
        fireEvent.click(screen.getByRole('option', { name: 'Nivedita Jain' }));
        for (const [placeholder, option] of [['Select department', 'Engineering'], ['Select job role', 'Developer'], ['Select designation', 'Engineer']]) {
            fireEvent.click(screen.getByRole('button', { name: placeholder }));
            fireEvent.click(within(screen.getByRole('listbox')).getByText(option));
        }
        fireEvent.change(screen.getByLabelText('Date of joining'), { target: { value: '2026-11-03' } });
        // Category and salary are mandatory before additional profile details.
        fireEvent.click(screen.getByRole('button', { name: 'Select job category' }));
        fireEvent.click(screen.getByRole('option', { name: 'Engineering' }));
        fireEvent.change(document.querySelector('[name="salary"]'), { target: { value: '50000' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await screen.findByLabelText('Primary phone');
        fireEvent.change(screen.getByLabelText('Primary phone'), { target: { value: '9876543210' } });
        fireEvent.change(screen.getByLabelText('Account number'), { target: { value: '001234567' } });
        fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Sam' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        fireEvent.click(screen.getByRole('button', { name: 'Create & Provision Employee' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ _id: 'new-employee' }));
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            joiningDate: '2026-11-03', phone1: '9876543210', emergencyContactName: 'Sam',
            assignedHrId: 'hr-1', departmentId: 'dept', jobRoleId: 'job', designationId: 'title',
            financialDetails: { accountNo: '001234567' },
        }));
    });

    it('supports expanded options and submits custom work details with only real catalog IDs', async () => {
        const onCreated = vi.fn();
        axios.get.mockImplementation(async () => ({ data: { data: [] } }));
        render(<MemoryRouter><AddEmployee embedded onCreated={onCreated} /></MemoryRouter>);
        fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Taylor' } });
        fireEvent.change(screen.getByLabelText('Work email *'), { target: { value: 'taylor@example.com' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await screen.findByRole('button', { name: 'Employee → Employee home' });

        const select = (button, option) => {
            fireEvent.click(screen.getByRole('button', { name: button, exact: true }));
            fireEvent.click(within(screen.getByRole('listbox')).getByText(option));
        };

        select('Select department', 'Delivery');
        select('Select job role', 'Delivery Lead');
        select('Select designation', 'Associate Director');
        select('Employee → Employee home', 'Line Manager → Manager home');
        expect(screen.getByText('Manager home', { exact: true })).toBeInTheDocument();
        select('Delivery', 'Other');
        fireEvent.change(screen.getByLabelText('Custom department *'), { target: { value: '  Client Delivery  ' } });
        select('Select job role', 'Other');
        select('Associate Director', 'Other');
        select('Select job category', 'Engineering');
        fireEvent.change(document.querySelector('[name="salary"]'), { target: { value: '50000' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(screen.getByLabelText('Custom job role *')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Custom job role *'), { target: { value: '  Regional Delivery Lead  ' } });
        fireEvent.change(screen.getByLabelText('Custom designation *'), { target: { value: '  Regional Lead  ' } });
        select('Employee → Employee home', 'Line Manager → Manager home');
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await screen.findByLabelText('Primary phone');
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        fireEvent.click(screen.getByRole('button', { name: 'Create & Provision Employee' }));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        const payload = create.mock.lastCall[0];
        expect(payload).toMatchObject({
            department: 'Client Delivery', jobTitle: 'Regional Delivery Lead', position: 'Regional Lead', systemRole: 'line_manager',
        });
        for (const key of ['departmentId', 'jobRoleId', 'designationId', 'teamId']) {
            expect(payload).not.toHaveProperty(key);
        }
    });

    it('shows a retry action when the role catalog denies access', async () => {
        axios.get.mockImplementation(async (url) => {
            if (url.endsWith('/platform-roles/catalog')) throw { response: { status: 403 } };
            return { data: { data: [] } };
        });
        render(<MemoryRouter><AddEmployee embedded /></MemoryRouter>);
        fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Alex' } });
        fireEvent.change(screen.getByLabelText('Work email *'), { target: { value: 'alex@example.com' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent('Your account could not load access options');
        expect(screen.getByRole('button', { name: 'Select access & home' })).toBeDisabled();

        axios.get.mockResolvedValue({ data: { catalog: [{ id: 'employee', label: 'Employee' }] } });
        fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));
        const select = await screen.findByRole('button', { name: 'Employee → Employee home' });
        expect(select).toBeEnabled();
    });

});
