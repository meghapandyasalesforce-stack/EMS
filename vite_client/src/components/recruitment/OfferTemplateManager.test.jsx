import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OfferTemplateManager from './OfferTemplateManager';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

it('toggles availability separately and permanently deletes the selected template', async () => {
    let templates = [{ _id: 'pdf-a', name: 'Engineering Offer', templateType: 'pdf', isActive: true }];
    axios.get.mockImplementation(async () => ({ data: { success: true, data: templates } }));
    axios.post.mockImplementation(async (_url, { isActive }) => {
        templates = templates.map(template => ({ ...template, isActive }));
        return { data: { success: true } };
    });
    axios.delete.mockImplementation(async () => {
        templates = [];
        return { data: { success: true } };
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
        render(<OfferTemplateManager />);
        fireEvent.click(await screen.findByRole('checkbox', { name: 'Deactivate Engineering Offer' }));
        expect(await screen.findByText('Status: Inactive')).toBeTruthy();
        expect(axios.post).toHaveBeenCalledWith(
            expect.stringMatching(/\/offers\/templates$/),
            { id: 'pdf-a', isActive: false },
            expect.any(Object),
        );

        fireEvent.click(screen.getByRole('checkbox', { name: 'Activate Engineering Offer' }));
        expect(await screen.findByText('Status: Active')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(screen.queryByText('Engineering Offer')).toBeNull());
        expect(axios.delete).toHaveBeenCalledWith(expect.stringMatching(/\/offers\/templates\/pdf-a$/), expect.any(Object));
        expect(await screen.findByText('No offer templates yet.')).toBeTruthy();
    } finally {
        confirm.mockRestore();
    }
});
