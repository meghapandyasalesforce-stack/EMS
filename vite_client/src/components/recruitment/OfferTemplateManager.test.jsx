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

it('opens HTML preview and edit for an inactive template', async () => {
    axios.get.mockResolvedValue({ data: { success: true, data: [
        { _id: 'html-a', name: 'Default Offer', bodyHtml: '<p>Original letter</p>', isActive: false },
    ] } });
    axios.post.mockResolvedValue({ data: { success: true, data: { renderedHtml: '<p>Preview letter</p>' } } });
    render(<OfferTemplateManager />);

    fireEvent.click(await screen.findByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('dialog', { name: 'Preview — Default Offer' })).toBeInTheDocument();
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        expect.stringMatching(/\/offers\/templates\/preview$/),
        { templateId: 'html-a', useSampleData: true },
        expect.any(Object),
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('dialog', { name: 'Edit HTML Template' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue('Default Offer');
});

it('keeps PDF edit open on a request failure and lets HR retry', async () => {
    let unavailable = true;
    axios.get.mockImplementation(async url => {
        if (url.endsWith('/extract') && unavailable) throw new Error('Template data unavailable');
        if (url.endsWith('/fields')) return { data: { success: true, data: [] } };
        if (url.endsWith('/extract')) return { data: { success: true, data: { verificationFields: [] } } };
        return { data: { success: true, data: [{ _id: 'pdf-a', name: 'Engineering Offer', templateType: 'pdf' }] } };
    });
    render(<OfferTemplateManager />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Template data unavailable');
    expect(screen.getByRole('dialog', { name: 'Edit PDF template' })).toBeInTheDocument();
    unavailable = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'PDF Template Fields — Engineering Offer' })).toBeInTheDocument();
});
