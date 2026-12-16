import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useLifecycleWorkflowPage from './useLifecycleWorkflowPage';

const filters = { view: 'all', searchTerm: '', status: 'all', department: 'all', location: 'all' };

afterEach(() => vi.useRealTimers());

describe('lifecycle workflow pagination', () => {
    it('changes page and resets to page one when searching older workflows', () => {
        vi.useFakeTimers();
        const { result, rerender } = renderHook(useLifecycleWorkflowPage, { initialProps: filters });
        act(() => result.current.setPage(3));
        expect(result.current.params).toEqual({ view: 'all', page: 3 });
        rerender({ ...filters, searchTerm: ' Taylor ' });
        act(() => vi.advanceTimersByTime(250));
        expect(result.current.params).toEqual({ view: 'all', page: 1, search: 'Taylor' });
    });

    it('uses a fresh first page when another role view or filter is selected', () => {
        const { result, rerender } = renderHook(useLifecycleWorkflowPage, { initialProps: filters });
        act(() => result.current.setPage(2));
        rerender({ ...filters, view: 'team', status: 'Completed', department: 'Finance' });
        expect(result.current.params).toEqual({ view: 'team', page: 1, status: 'Completed', department: 'Finance' });
    });
});
