import { describe, expect, it } from '@jest/globals';
import { getFirstPendingStep } from '../../services/approvalWorkflowService.js';

describe('approval workflow step selection', () => {
    it('ignores empty and incomplete legacy entries without losing the pending step', () => {
        const manager = { stepNumber: 1, status: 'Approved' };
        const hr = { stepNumber: 2, status: 'Pending', approverType: 'HR' };

        expect(getFirstPendingStep({ steps: [hr, null, { status: 'Pending' }, manager] })).toBe(hr);
        expect(getFirstPendingStep({ steps: [null] })).toBeNull();
    });
});
