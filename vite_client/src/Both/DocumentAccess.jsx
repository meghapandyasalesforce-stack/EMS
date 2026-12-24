import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import axios from '../utils/axios';

export default function DocumentAccess() {
    const { documentId } = useParams();
    const [searchParams] = useSearchParams();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');

    const openDocument = async () => {
        setBusy(true);
        setMessage('');
        const path = `/v1/both/documents/${encodeURIComponent(documentId)}/download`;
        const params = Object.fromEntries(searchParams);
        try {
            // Axios can refresh an expired session before retrying this protected request.
            const response = await axios.get(path, { params, responseType: 'blob' });
            const url = URL.createObjectURL(response.data);
            const link = document.createElement('a');
            link.href = url;
            const filename = /filename="([^"]+)"/i.exec(response.headers['content-disposition'] || '');
            link.download = filename?.[1] || 'document';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (error) {
            setMessage(error.response?.status === 401
                ? 'Sign in to EMS to access this document.'
                : 'This document is unavailable or you do not have permission to access it.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <main className="mx-auto max-w-lg px-6 py-16">
            <h1 className="text-2xl font-semibold">Private document</h1>
            <p className="mt-3">Use your EMS account to access this document.</p>
            <div className="mt-5 flex flex-wrap items-center gap-4">
                <button type="button" className="cm-btn cm-btn--primary" disabled={busy} onClick={openDocument}>
                    {busy ? 'Checking access…' : 'Download document'}
                </button>
                <Link className="underline" to="/login">Sign in to EMS</Link>
            </div>
            {message && <p role="status" className="mt-4">{message}</p>}
        </main>
    );
}
