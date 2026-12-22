import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import JobDetails from './JobDetails';

vi.mock('../../utils/axios', () => ({ default: { post: vi.fn() } }));

beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) }));
    axios.post.mockResolvedValue({ data: { success: true } });
});

afterEach(() => vi.unstubAllGlobals());

it('opens only the offer letter section on first login and acknowledges it once', async () => {
    sessionStorage.setItem('redirectToOfferLetterOnLogin', '1');
    const firstVisit = render(<JobDetails />);
    expect(screen.getByRole('heading', { name: 'Offer Letter' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Aadhaar Card' })).not.toBeInTheDocument();
    await waitFor(() => expect(sessionStorage.getItem('redirectToOfferLetterOnLogin')).toBeNull());
    expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/ack-offer-letter-login-redirect$/), {}, expect.any(Object));

    fireEvent.click(screen.getByRole('button', { name: 'Show all documents' }));
    expect(screen.getByRole('heading', { name: 'Aadhaar Card' })).toBeInTheDocument();
    firstVisit.unmount();

    render(<JobDetails />);
    expect(screen.getByRole('heading', { name: 'Offer Letter' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Aadhaar Card' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
    expect(axios.post).toHaveBeenCalledTimes(1);
});
