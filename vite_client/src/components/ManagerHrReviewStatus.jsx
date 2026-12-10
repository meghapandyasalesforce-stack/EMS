import React from 'react';
import { getManagerHrReviewLabels } from '../utils/approvalStatusDisplay';

export default function ManagerHrReviewStatus({ request, fallback = null, className = '' }) {
  const labels = getManagerHrReviewLabels(request);
  if (!labels) return fallback;

  return (
    <span className={`block text-xs text-slate-600 ${className}`}>
      {labels.map((label) => <span key={label} className="block">{label}</span>)}
    </span>
  );
}
