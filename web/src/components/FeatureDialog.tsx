import React, { useRef, useState } from 'react';
import { Icon } from '../icons';

interface FeatureDialogProps {
  title: string;
  initialX?: number;
  initialY?: number;
  wide?: boolean;
  hideConfirm?: boolean;
  confirmDisabled?: boolean;
  error?: string | null;
  onConfirm?: () => void;
  onCancel: () => void;
  onTitleChange?: (title: string) => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const FeatureDialog: React.FC<FeatureDialogProps> = ({
  title,
  initialX = 8,
  initialY = 8,
  wide = false,
  hideConfirm = false,
  confirmDisabled = false,
  error,
  onConfirm,
  onCancel,
  onTitleChange,
  footer,
  children,
}) => {
  const [pos, setPos] = useState({ x: initialX, y: initialY });
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  const onHeaderDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      setPos({
        x: Math.max(4, Math.min(window.innerWidth - 260, ev.clientX - dragRef.current.dx)),
        y: Math.max(4, Math.min(window.innerHeight - 160, ev.clientY - dragRef.current.dy)),
      });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className={`ss-dialog ${wide ? 'wide' : ''}`}
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="ss-dialog-header" onPointerDown={onHeaderDown}>
        {editingTitle && onTitleChange ? (
          <input
            type="text"
            autoFocus
            className="ss-dialog-title-input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              setEditingTitle(false);
              if (titleDraft.trim()) onTitleChange(titleDraft.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setEditingTitle(false);
                if (titleDraft.trim()) onTitleChange(titleDraft.trim());
              }
              if (e.key === 'Escape') setEditingTitle(false);
            }}
          />
        ) : (
          <span
            className="ss-dialog-title"
            title={onTitleChange ? 'Double-click to rename feature' : title}
            onDoubleClick={() => {
              if (!onTitleChange) return;
              setTitleDraft(title);
              setEditingTitle(true);
            }}
          >
            {title}
          </span>
        )}

        {!hideConfirm && onConfirm ? (
          <button
            type="button"
            className="ss-dialog-confirm"
            title="Confirm (Enter)"
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            <Icon name="check" size={14} />
          </button>
        ) : null}

        <button type="button" className="ss-dialog-cancel" title="Cancel (Esc)" onClick={onCancel}>
          <Icon name="x" size={14} />
        </button>
      </div>

      <div className="ss-dialog-body">
        {error ? <div className="ss-error-banner">{error}</div> : null}
        {children}
      </div>

      {footer ? <div className="ss-dialog-footer">{footer}</div> : null}
    </div>
  );
};
