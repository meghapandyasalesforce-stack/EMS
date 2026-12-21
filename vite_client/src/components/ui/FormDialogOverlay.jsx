import React from 'react';
import { createPortal } from 'react-dom';

export default function FormDialogOverlay({ children, className = '', recruitment = false, ...props }) {
  return createPortal(
    <div className={`cm-hrms hrms-form-dialog-root${recruitment ? ' ats-ui' : ''}`}>
      <div className={`hrms-form-dialog-overlay ${className}`} {...props}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
