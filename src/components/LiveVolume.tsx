import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Icon from './Icon';

type Props = {
  volume: number | null;
  adjustable: boolean;
  muted: boolean | null;
  busy: boolean;
  applying: boolean;
  onSet: (percent: number) => void;
  onMute: () => void;
  onStep: (direction: -1 | 1) => void;
  canStep: boolean;
};

export default function LiveVolume({ volume, adjustable, muted, busy, applying, onSet, onMute, onStep, canStep }: Props) {
  const [draft, setDraft] = useState<number | null>(null);
  const dragging = useRef(false);
  const pending = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const displayed = draft ?? volume ?? 0;

  function applyPending() {
    window.clearTimeout(timer.current);
    const requested = pending.current;
    pending.current = null;
    if (requested !== null && !busy && requested !== volume) onSet(requested);
    else setDraft(null);
  }

  useEffect(() => {
    function release() {
      if (!dragging.current) return;
      dragging.current = false;
      // Read the range after the browser has applied the final pointer position.
      if (input.current) pending.current = input.current.valueAsNumber;
      applyPending();
    }
    function cancel() {
      if (!dragging.current) return;
      dragging.current = false;
      pending.current = null;
      setDraft(null);
    }
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancel);
    };
  });

  useEffect(() => {
    if (!applying && pending.current === null && !dragging.current) setDraft(null);
  }, [applying, volume]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <div className="watch-volume">
      {canStep && <button className="icon-button" aria-label={muted ? 'Включить звук' : 'Выключить звук'} title={muted ? 'Включить звук' : 'Выключить звук'} aria-pressed={muted ?? undefined} onClick={onMute} disabled={busy}>
        <Icon name={muted ? 'muted' : 'volume'} size={21}/>
      </button>}
      {canStep && <button className="icon-button volume-step" aria-label="Тише" title="Тише" disabled={busy} onClick={() => onStep(-1)}>−</button>}
      <div className="watch-volume-value">
        <div className="watch-volume-label"><label htmlFor={adjustable ? 'live-volume' : undefined}>Громкость</label><span aria-live="polite">{applying ? 'Применяем…' : volume === null ? 'Уровень неизвестен' : `${displayed}%`}</span></div>
        {adjustable && volume !== null && <input
          id="live-volume"
          ref={input}
          type="range"
          min="0"
          max="100"
          step="1"
          value={displayed}
          aria-valuetext={`${displayed}%`}
          disabled={busy}
          style={{ '--range': `${displayed}%` } as CSSProperties}
          onPointerDown={() => { window.clearTimeout(timer.current); dragging.current = true; }}
          onChange={event => {
            const value = event.target.valueAsNumber;
            pending.current = value;
            setDraft(value);
            if (!dragging.current) {
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(applyPending, 280);
            }
          }}
          onBlur={() => { if (!dragging.current && pending.current !== null) applyPending(); }}
        />}
      </div>
      {canStep && <button className="icon-button volume-step" aria-label="Громче" title="Громче" disabled={busy} onClick={() => onStep(1)}>+</button>}
    </div>
  );
}
