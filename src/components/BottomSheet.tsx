import { useEffect, type ReactNode } from 'react';

interface BottomSheetProps {
  onClose: () => void;
  isBusy?: boolean;
  children: ReactNode;
}

export function BottomSheet({
  onClose,
  isBusy = false,
  children,
}: BottomSheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBusy, onClose]);

  const handleRequestClose = () => {
    if (isBusy) return;
    onClose();
  };

  return (
    <div
      className="ov"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleRequestClose();
        }
      }}
    >
      <div className="sh">
        <button
          type="button"
          className="sh-close"
          aria-label="Fermer"
          disabled={isBusy}
          onClick={handleRequestClose}
        >
          ×
        </button>
        {children}
      </div>
    </div>
  );
}
