import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import LifecycleConfigurationPanel from './LifecycleConfigurationPanel';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
vi.mock('./FormBuilderHub', () => ({ default: () => null }));
vi.mock('./DocumentHub', () => ({ default: () => null }));
vi.mock('./ExitInterviewHub', () => ({ default: () => null }));
vi.mock('./LetterGeneratorHub', () => ({ default: () => null }));

it('finds and saves features across modules while keeping advanced settings collapsed', async () => {
    const registry = { features: [
        { key: 'backgroundVerification', label: 'Background verification', module: 'onboarding' },
        { key: 'assetReturn', label: 'Asset return', module: 'offboarding' },
        { key: 'assetCondition', label: 'Asset condition', module: 'offboarding', dependsOn: ['assetReturn'] },
    ] };
    const enabledFeatures = { backgroundVerification: false, assetReturn: true, assetCondition: true };
    axios.get.mockImplementation(async url => url.endsWith('/registry')
        ? { data: { success: true, data: { registry, settings: { enabledFeatures } } } }
        : { data: { data: [] } });
    axios.patch.mockResolvedValue({ data: { success: true } });

    render(<LifecycleConfigurationPanel initialModule="offboarding" />);
    expect(await screen.findByRole('button', { name: 'Asset return' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Background verification' })).not.toBeInTheDocument();
    expect(screen.getByText('Advanced settings').closest('details')).not.toHaveAttribute('open');

    fireEvent.click(screen.getByRole('button', { name: 'Asset return' }));
    expect(screen.getByRole('button', { name: 'Asset condition' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'background' } });
    fireEvent.click(screen.getByRole('button', { name: 'Background verification' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith(
        expect.stringContaining('/settings'),
        expect.objectContaining({ enabledFeatures: { backgroundVerification: true, assetReturn: false, assetCondition: false } }),
        { withCredentials: true },
    ));
});
