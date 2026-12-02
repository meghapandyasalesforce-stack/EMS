import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import EmployeesPage from './EmployeesPage';

const { state, dispatch } = vi.hoisted(() => ({
  state: {
    employees: {
      employees: [
        { _id: 'one', name: 'Present employee', status: 'active' },
        { _id: 'two', name: 'Absent employee', status: 'active' },
        { _id: 'three', name: 'Unlisted employee', status: 'active' },
      ],
      status: 'succeeded',
      pagination: { total: 3 },
    },
  },
  dispatch: vi.fn(),
}));

vi.mock('react-redux', () => ({ useSelector: selector => selector(state), useDispatch: () => dispatch }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../context/employeeSlice', () => ({ fetchEmployees: params => ({ type: 'fetch', params }) }));
vi.mock('../../utils/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../../Hooks/useAuthPermissions', () => ({ default: () => ({ hasPermission: () => false }) }));
vi.mock('./EmployeeMemberAvatar', () => ({ default: () => null }));

beforeEach(() => vi.clearAllMocks());

it('waits for attendance before showing counts and treats only confirmed rows as present or absent', async () => {
  let finishAttendance;
  const attendance = new Promise(resolve => { finishAttendance = resolve; });
  axios.get.mockImplementation(url => url.endsWith('/today-status') ? attendance : Promise.resolve({ data: { leaves: [] } }));

  render(<EmployeesPage />);
  const summary = within(screen.getByLabelText('Directory summary'));
  expect(summary.getByText(/Active Today/)).toHaveTextContent('Active Today: —');
  expect(screen.getByRole('status')).toHaveTextContent('Loading today’s attendance');
  expect(screen.queryByText('ABSENT', { exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Present Today' })).toBeDisabled();

  finishAttendance({ data: { data: [
    { employee: { _id: 'one' }, status: 'present' },
    { employee: { _id: 'two' }, status: 'absent' },
  ] } });

  await screen.findAllByText('ACTIVE', { exact: true });
  expect(screen.getAllByText('ABSENT', { exact: true })).toHaveLength(2);
  expect(screen.getAllByText('UNAVAILABLE', { exact: true })).toHaveLength(2);
  expect(summary.getByText(/Active Today/)).toHaveTextContent('Active Today: 1');
  fireEvent.click(screen.getByRole('button', { name: 'Present Today' }));
  expect(screen.getAllByText('Present employee')).toHaveLength(2);
  expect(screen.queryByText('Unlisted employee')).not.toBeInTheDocument();
});

it('reports unavailable attendance after a failed request without showing a zero or an absence', async () => {
  axios.get.mockRejectedValue(new Error('Unavailable'));

  render(<EmployeesPage />);
  expect(await screen.findByText('Today’s attendance is unavailable.')).toBeInTheDocument();
  expect(screen.getByText(/Active Today/)).toHaveTextContent('Active Today: —');
  expect(screen.queryByText('ABSENT', { exact: true })).not.toBeInTheDocument();
});
