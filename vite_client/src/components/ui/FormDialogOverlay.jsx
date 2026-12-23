import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export default function FormDialogOverlay({ children, className = '', recruitment = false, onDismiss, label, ...props }) {
  const dialogRef = useRef(null);
  const useNativeDialog = Boolean(onDismiss);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
      return () => dialog.close();
    }
    dialog.setAttribute('open', '');
    return () => dialog.removeAttribute('open');
  }, [useNativeDialog]);

  const rootClass = `cm-hrms hrms-form-dialog-root${recruitment ? ' ats-ui' : ''}`;
  const nativeLayout = useNativeDialog
    ? 'fixed inset-0 box-border flex items-center justify-center px-4 pt-[max(4.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]'
    : '';
  const overlay = (
    <div className={`hrms-form-dialog-overlay ${nativeLayout} ${className}`} {...props}>
      {children}
    </div>
  );

  if (useNativeDialog) {
    return createPortal(
      <dialog
        ref={dialogRef}
        className={`${rootClass} hrms-native-form-dialog`}
        aria-label={label}
        onCancel={event => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          onDismiss();
        }}
      >
        {overlay}
      </dialog>,
      document.body
    );
  }

  return createPortal(
    <div className={rootClass}>{overlay}</div>,
    document.body
  );
}
