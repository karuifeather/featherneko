import { useCallback, useState } from 'react';

export type ConfirmDialogState = {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  infoOnly?: boolean;
  onConfirm?: () => Promise<void> | void;
};

/**
 * State for a single confirm dialog. `onConfirm` may replace the dialog (e.g. with a "Done"
 * info dialog); it is only auto-closed afterwards when the title is unchanged.
 */
export function useConfirmDialog() {
  const [dialog, setDialog] = useState<ConfirmDialogState | null>(null);
  const [busy, setBusy] = useState(false);

  const show = useCallback((next: ConfirmDialogState) => setDialog(next), []);
  const close = useCallback(() => setDialog(null), []);

  /** Backdrop / back button: ignored while an action is running. */
  const dismiss = () => {
    if (!busy) setDialog(null);
  };

  const confirm = async () => {
    const action = dialog?.onConfirm;
    if (!action) {
      setDialog(null);
      return;
    }
    setBusy(true);
    try {
      const beforeTitle = dialog?.title;
      await action();
      setDialog((curr) => (curr?.title === beforeTitle ? null : curr));
    } finally {
      setBusy(false);
    }
  };

  return { dialog, busy, show, close, dismiss, confirm };
}
