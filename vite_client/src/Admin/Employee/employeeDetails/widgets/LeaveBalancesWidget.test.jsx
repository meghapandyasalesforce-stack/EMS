import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getDisplayedHrAdjustment, LeaveBalanceCard } from './LeaveBalancesWidget';

describe('employee leave adjustment cards', () => {
  it('shows net HR adjustments including reductions', () => {
    expect(getDisplayedHrAdjustment({ manualStock: 7, manualDebit: 2 })).toBe(5);
    expect(getDisplayedHrAdjustment({ manualStock: 0, manualDebit: 2 })).toBe(-2);
    expect(getDisplayedHrAdjustment({ manualAdjustment: 3 })).toBe(3);
  });

  it('shows the adjusted balance separately from the policy entitlement', () => {
    render(<LeaveBalanceCard compact policyLeaveTypes={[]} typeBalance={{
      leaveType: 'casual', availableDays: 19, annualEntitlement: 10, manualStock: 7,
    }} />);
    expect(screen.getByText('Yearly policy entitlement: 10 days')).toBeInTheDocument();
    expect(screen.getByText('+7')).toBeInTheDocument();
  });
});
