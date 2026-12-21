import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OfferPdfFieldMapping from './OfferPdfFieldMapping';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('./OfferPdfTemplatePreview', () => ({ default: () => null }));

it('searches, changes and removes a mapping in one compact picker', async () => {
    const prototype = window.HTMLDialogElement.prototype;
    const original = Object.getOwnPropertyDescriptors(prototype);
    Object.defineProperties(prototype, {
        showModal: { configurable: true, value() { this.setAttribute('open', ''); } },
        close: { configurable: true, value() { this.removeAttribute('open'); } },
    });

    axios.get.mockImplementation(async url => ({
        data: {
            success: true,
            data: url.endsWith('/fields')
                ? [{ fields: [{ token: 'annualCTC', label: 'Annual CTC', kind: 'financial' }] }]
                : { extractedTextItems: [
                    { text: '800000', page: 0, x: 80, y: 620 },
                    { text: '900000', page: 1, x: 80, y: 600 },
                ] },
        },
    }));

    const { unmount } = render(<OfferPdfFieldMapping template={{ _id: 'example', name: 'Example' }} />);
    try {
        const summary = await screen.findByText('Manual field mapping');
        summary.parentElement.open = true;
        const map = () => fireEvent.click(screen.getByRole('button', { name: 'Map Field: Annual CTC' }));

        map();
        const picker = within(screen.getByRole('dialog', { name: /Map Field · Annual CTC/ }));
        fireEvent.change(picker.getByRole('searchbox'), { target: { value: '900' } });
        expect(picker.queryByRole('button', { name: /800000/ })).toBeNull();
        fireEvent.click(picker.getByRole('button', { name: /900000.*Page 2/ }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByText('900000')).toBeTruthy();

        map();
        fireEvent.click(screen.getByRole('button', { name: /800000.*Page 1/ }));
        expect(screen.queryByText('900000')).toBeNull();
        expect(screen.getByText('800000')).toBeTruthy();

        map();
        fireEvent.click(screen.getByRole('button', { name: 'Remove mapping' }));
        expect(screen.getByText('Not mapped')).toBeTruthy();
    } finally {
        unmount();
        for (const method of ['showModal', 'close']) {
            if (original[method]) Object.defineProperty(prototype, method, original[method]);
            else delete prototype[method];
        }
    }
});
