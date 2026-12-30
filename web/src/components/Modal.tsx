import React, { useRef } from 'react';
import { Icon } from '../icons';
import { useOnTop } from './onTop';

interface ModalProps {
  title: string;
  /** What the main button says. */
  action: string;
  off?: boolean;
  wide?: boolean;
  onAction: () => void;
  onClose: () => void;
  /** Buttons between the main one and Cancel, or at the far left. */
  more?: React.ReactNode;
  left?: React.ReactNode;
  /** What the other button says; without it there is only the main one. */
  cancel?: string | null;
  /** What it does when that is not to close the dialog. */
  onStop?: () => void;
  children: React.ReactNode;
}

/** A dialog in the middle of the window that keeps everything else waiting. */
export const Modal: React.FC<ModalProps> = ({ title, action, off, wide, onAction, onClose, more, left, cancel = 'Cancel', onStop, children }) => {
  const box = useRef<HTMLFormElement>(null);
  useOnTop(box, onClose);
  return (
    <div className="ss-modal-backdrop" onMouseDown={wide ? undefined : onClose}>
      <form
        ref={box}
        className={`ss-modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          if (e.key === 'Escape') onClose();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!off) onAction();
        }}
      >
        <h2>
          {title}
          {wide ? (
            <button type="button" className="ss-icon-btn" aria-label="Close" onClick={onClose}>
              <Icon name="x" size={15} />
            </button>
          ) : null}
        </h2>
        <div className="fields">{children}</div>
        <footer>
          {left}
          <button type="submit" className="ss-primary-btn" disabled={off}>
            {action}
          </button>
          {more}
          {cancel ? (
            <button type="button" className="ss-secondary-btn" onClick={onStop ?? onClose}>
              {cancel}
            </button>
          ) : null}
        </footer>
      </form>
    </div>
  );
};
