import React, { useEffect, useState } from 'react';
import axios from '../../utils/axios';
import { ADMIN_LIFECYCLE_ENDPOINT } from '../../utils/constant';

export default function OfferPdfTemplatePreview({ templateId }) {
    const [preview, setPreview] = useState(null);

    useEffect(() => {
        const controller = new AbortController();
        let objectUrl;

        const load = async () => {
            try {
                const response = await axios.get(
                    `${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/${templateId}/pdf/file`,
                    { responseType: 'blob', signal: controller.signal, withCredentials: true },
                );
                if (controller.signal.aborted) return;
                if (response.data.type !== 'application/pdf' || !response.data.size) {
                    throw new Error('The server did not return a PDF.');
                }
                objectUrl = URL.createObjectURL(response.data);
                setPreview({ templateId, url: objectUrl });
            } catch {
                if (!controller.signal.aborted) setPreview({ templateId, url: null });
            }
        };
        load();

        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [templateId]);

    if (preview?.templateId !== templateId) {
        return <p role="status" className="text-sm text-gray-500">Loading PDF preview…</p>;
    }
    if (!preview.url) {
        return <p role="status" className="text-sm text-gray-500">PDF preview unavailable.</p>;
    }
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap gap-4 text-sm">
                <a href={preview.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline">Open PDF in new tab</a>
                <a href={preview.url} download="offer-template.pdf" className="text-slate-700 underline">Download PDF</a>
            </div>
            <iframe
                title="PDF template preview"
                src={preview.url}
                className="h-[min(65dvh,560px)] min-h-[16rem] w-full rounded-lg border bg-gray-50"
            />
        </div>
    );
}
