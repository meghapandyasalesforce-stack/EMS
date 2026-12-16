import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../../utils/axios';
import OnboardingBgvPanel from './OnboardingBgvPanel';

vi.mock('../../utils/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const pdf = vi.hoisted(() => ({ text: vi.fn(), save: vi.fn() }));
vi.mock('jspdf', () => ({
    jsPDF: class {
        setFontSize() {}
        splitTextToSize(line) { return [line]; }
        text = pdf.text;
        save = pdf.save;
    },
}));

const workflow = { _id: 'workflow', backgroundVerificationCaseId: 'case', status: 'In Progress' };
const savedCase = {
    _id: 'case',
    overallStatus: 'In Progress',
    checks: [{ _id: 'check', checkType: 'identity', status: 'Submitted' }],
};

beforeEach(() => vi.resetAllMocks());

it('loads the linked manual case and submits a decision from the expanded check', async () => {
    axios.get.mockResolvedValue({ data: { data: { ...savedCase, vendor: 'manual' } } });
    axios.post.mockResolvedValue({});
    const onUpdated = vi.fn();
    render(<OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isHRView onUpdated={onUpdated} />);

    expect(await screen.findByRole('heading', { name: 'Manual HR review' })).toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/bgv/hr/case/detail'), expect.anything());
    expect(screen.queryByText(/SpringVerify|Expedite|Re-initiate/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Identity Verification/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/bgv/case/checks/check/verify'),
        { verified: true, notes: '' },
        expect.anything(),
    ));
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
});

it('syncs a linked provider case without creating another case', async () => {
    axios.get.mockResolvedValue({
        data: { data: { ...savedCase, vendor: 'springverify', vendorCaseId: 'vendor-case' } },
    });
    axios.post.mockResolvedValue({});
    render(<OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isHRView />);

    fireEvent.click(await screen.findByRole('button', { name: 'Sync provider status' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/bgv/case/sync'), {}, expect.anything(),
    ));
});

it('downloads a PDF summary built from the saved verification results', async () => {
    axios.get.mockResolvedValue({ data: { data: { ...savedCase, vendor: 'manual' } } });
    render(<OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isHRView />);

    fireEvent.click(await screen.findByRole('button', { name: 'Download verification summary (PDF)' }));
    await waitFor(() => expect(pdf.save).toHaveBeenCalledWith('background-verification-summary.pdf'));
    expect(pdf.text).toHaveBeenCalledWith(['Identity Verification: Submitted'], 15, expect.any(Number));
});

it('lets the employee attach a file to the correct verification document slot', async () => {
    const employeeCase = {
        bgvCaseId: 'case',
        hasBgvCase: true,
        checks: [{
            checkId: 'check',
            checkType: 'identity',
            status: 'Pending Employee Submission',
            canEdit: true,
            canSubmit: false,
            requiredDocuments: [{ name: 'Aadhaar', required: true }],
        }],
    };
    axios.get.mockResolvedValue({ data: { data: employeeCase } });
    axios.post.mockResolvedValueOnce({ data: { data: { fileUrl: 'https://files.example.test/identity.pdf' } } })
        .mockResolvedValueOnce({});
    const { container } = render(
        <OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isOnboardingEmployee />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Identity Verification/ }));
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    fireEvent.change(container.querySelector('input[type="file"]'), {
        target: { files: [new File(['sample'], 'scan.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/employee/bgv/case/checks/check/upload'),
        { documentUrl: 'https://files.example.test/identity.pdf', documentName: 'Aadhaar', documentType: 'application/pdf' },
        expect.anything(),
    ));
});

it('shows a status message for a check that is awaiting review', async () => {
    axios.get.mockResolvedValue({
        data: { data: { ...savedCase, bgvCaseId: 'case', hasBgvCase: true } },
    });
    render(<OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isOnboardingEmployee />);

    fireEvent.click(await screen.findByRole('button', { name: /Identity Verification/ }));
    expect(screen.getByText(/No action is available for this check/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit for review' })).not.toBeInTheDocument();
});

it('marks optional criminal verification as not required for the employee', async () => {
    axios.get.mockResolvedValue({
        data: { data: { ...savedCase, bgvCaseId: 'case', checks: [
            { checkId: 'criminal', checkType: 'criminal', mandatory: false, status: 'Initiated' },
        ] } },
    });
    render(<OnboardingBgvPanel workflow={workflow} workflowId={workflow._id} isOnboardingEmployee />);

    expect(await screen.findByRole('button', { name: /Criminal Verification.*Not required/ })).toBeInTheDocument();
});
