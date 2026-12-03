import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import ReportingPendingApprovals from './ReportingPendingApprovals';

vi.mock('react-redux', () => ({
  useSelector: (select) => select({ auth: { user: { _id: 'reporting-employee', role: 'employee' } } }),
}));
vi.mock('../../Hooks/useReportingApprovals', () => ({
  default: () => ({
    data: { hasDirectReports: true, requests: { leave: [], wfh: [], regularization: [] } },
  }),
  reportingApprovalsKey: () => ['reportingApprovals'],
  reportingApprovalsUserId: () => 'reporting-employee',
  useReportingApprovalHistory: () => ({
    data: {
      data: [{
        _id: 'request', employee: { name: 'Direct report' }, leaveType: 'annual',
        status: 'approved', managerReview: { status: 'approved', note: 'Coverage confirmed' },
      }],
    },
  }),
}));

describe('reporting approvals history', () => {
  it('shows the final result and the manager decision without review actions', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReportingPendingApprovals />
      </QueryClientProvider>
    );
    expect(screen.queryByText('Direct report')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(screen.getByText('Direct report')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    fireEvent.click(screen.getByText('View Details'));
    expect(screen.getByText('Your decision: Approved')).toBeInTheDocument();
    expect(screen.getByText('Coverage confirmed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });
});
