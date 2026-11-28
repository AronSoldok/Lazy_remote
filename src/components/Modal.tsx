import { useEffect, useId, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import Icon from './Icon';

type Props = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
};

export default function Modal({ title, children, onClose, wide = false, className = '' }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    const priorFocus = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => { element.close(); priorFocus?.focus(); };
  }, []);

  function keepInputFocusOnPress(event: MouseEvent<HTMLDialogElement>) {
    const active = document.activeElement;
    if (
      event.target instanceof Element && event.target.closest('button') &&
      active instanceof HTMLElement && active.matches('input:not([type="checkbox"]):not([type="range"]), textarea') &&
      event.currentTarget.contains(active)
    ) {
      // Keep the keyboard open until the button's click runs so the dialog doesn't move mid-click.
      event.preventDefault();
    }
  }

  return <dialog ref={dialog} className={`modal ${wide ? 'modal-wide' : ''} ${className}`} aria-labelledby={titleId}
    onCancel={onClose} onMouseDown={keepInputFocusOnPress} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Закрыть"><Icon name="close" /></button></div>
    {children}
  </dialog>;
}
