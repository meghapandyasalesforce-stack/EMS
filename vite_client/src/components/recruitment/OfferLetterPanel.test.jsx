import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OfferLetterPanel from './OfferLetterPanel';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

beforeEach(() => {
  axios.get.mockImplementation(async url => ({
    data: { success: true, data: url.endsWith('/offers/templates') ? [
      { _id: 'pdf-one', name: 'Engineering PDF', templateType: 'pdf', offerInputFields: [
        { token: 'annualCTC', label: 'Annual CTC', type: 'currency', kind: 'financial' },
        { token: 'custom_bond', label: 'Bond duration', type: 'text', kind: 'custom' },
      ] },
      { _id: 'pdf-two', name: 'Operations PDF', templateType: 'pdf', offerInputFields: [
        { token: 'custom_bonus', label: 'Joining bonus', type: 'currency', kind: 'custom' },
      ] },
    ] : [] },
  }));
  axios.post.mockClear();
  axios.post.mockResolvedValue({ data: { success: true, data: { templateType: 'pdf', isValid: false, missingFields: [] } } });
});

it('shows fields from the selected template and sends updated values to the live preview', async () => {
  const candidate = { firstName: 'Asha', jobPostingId: { jobTitle: 'Engineer' } };
  render(<MemoryRouter><OfferLetterPanel candidateId="candidate" candidate={candidate} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /new offer/i }));
  fireEvent.change(screen.getByDisplayValue('HTML Template'), { target: { value: 'pdf' } });
  expect(screen.getByLabelText('Annual CTC')).toBeTruthy();
  expect(screen.queryByLabelText('Joining bonus')).toBeNull();

  fireEvent.change(screen.getByLabelText('Annual CTC'), { target: { value: '800000' } });
  fireEvent.change(screen.getByLabelText('Bond duration'), { target: { value: '12 months' } });
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
    expect.stringMatching(/\/offers\/preview$/),
    expect.objectContaining({
      templateId: 'pdf-one', livePreview: true,
      pdfFieldValues: { annualCTC: '800000', custom_bond: '12 months' },
    }),
    expect.any(Object),
  ));

  fireEvent.change(screen.getByDisplayValue('Engineering PDF'), { target: { value: 'pdf-two' } });
  expect(screen.queryByLabelText('Bond duration')).toBeNull();
  expect(screen.getByLabelText('Joining bonus').value).toBe('');
});
