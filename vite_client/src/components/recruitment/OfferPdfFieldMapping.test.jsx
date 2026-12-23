import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OfferPdfFieldMapping from './OfferPdfFieldMapping';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(), put: vi.fn() } }));
vi.mock('./OfferPdfTemplatePreview', () => ({ default: () => null }));

it('saves detected salary positions and a typed custom definition without opening text selection', async () => {
    const detection = (placeholderToken, label, y, confidenceLevel = 'high') => ({
        placeholderToken, label, hasSuggestion: true, confidenceLevel, page: 0, x: 80, y,
        width: 60, height: 11, sourceText: `{{${placeholderToken}}}`, itemKey: `0|80|${y}|{{${placeholderToken}}}`,
    });
    axios.get.mockImplementation(async url => ({
        data: {
            success: true,
            data: url.endsWith('/fields')
                ? [{ fields: [{ token: 'annualCTC', label: 'Annual CTC', kind: 'financial' }, { token: 'hra', label: 'HRA', kind: 'financial' }] }]
                : { verificationFields: [
                    detection('candidateName', 'Candidate Name', 700),
                    detection('position', 'Position', 675),
                    detection('annualCTC', 'Annual CTC', 650),
                    detection('custom_bond_duration', 'custom_bond_duration', 625),
                    { ...detection('department', 'Department', 600, 'medium'), sourceText: 'Possible department' },
                ] },
        },
    }));
    axios.put.mockResolvedValue({ data: { success: true } });
    render(<OfferPdfFieldMapping template={{ _id: 'example', name: 'Example' }} />);

    const summary = await screen.findByText(/Offer inputs and custom fields/);
    summary.parentElement.open = true;
    const unused = screen.getByText('Optional placeholders not used in this template (1)').parentElement;
    expect(unused.open).toBe(false);
    expect(unused.textContent).toContain('{{hra}}');
    expect(unused.textContent).not.toContain('Annual CTC');
    expect(screen.getByText('Needs confirmation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Template' }).disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom field name' }), { target: { value: 'Bond duration' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Custom field type' }), { target: { value: 'number' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(axios.put).toHaveBeenCalled());
    const [, payload] = axios.put.mock.calls[0];
    expect(payload.mappings.map(field => field.placeholderToken)).toEqual([
        'candidateName', 'position', 'annualCTC', 'custom_bond_duration',
    ]);
    expect(payload.customFields).toEqual([{ token: 'custom_bond_duration', label: 'Bond duration', type: 'number' }]);
});

it('offers the detected Annual CTC mapping when editing a verified template', async () => {
    const savedMapping = (placeholderToken, y) => ({
        placeholderToken, label: placeholderToken, sourceText: `{{${placeholderToken}}}`,
        itemKey: `0|80|${y}|${placeholderToken}`, page: 0, x: 80, y, width: 70, height: 11,
    });
    axios.get.mockImplementation(async url => ({
        data: {
            success: true,
            data: url.endsWith('/fields')
                ? [{ fields: [{ token: 'annualCTC', label: 'Annual CTC', kind: 'financial' }] }]
                : {
                    isVerified: true,
                    fieldMappings: [savedMapping('candidateName', 700), savedMapping('position', 675)],
                    verificationFields: [{
                        ...savedMapping('annualCTC', 650), label: 'Annual CTC', sourceText: '[Amount]',
                        detectedLabel: 'Annual CTC', confidenceLevel: 'high', hasSuggestion: true,
                    }],
                },
        },
    }));
    axios.put.mockClear().mockResolvedValue({ data: { success: true } });

    render(<OfferPdfFieldMapping template={{ _id: 'existing', name: 'Existing offer' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update Mappings' }));

    await waitFor(() => expect(axios.put).toHaveBeenCalledWith(
        expect.stringMatching(/\/existing\/pdf\/mappings$/),
        expect.objectContaining({ mappings: expect.arrayContaining([
            expect.objectContaining({ placeholderToken: 'annualCTC', sourceText: '[Amount]' }),
        ]) }),
        expect.any(Object),
    ));
});
