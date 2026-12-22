'use client';
import { useRef } from 'react';

/** Mouse travel in px for a full sweep; Shift makes the knob finer. */
const FULL_SWEEP_PX = 160;
const FINE_FACTOR = 5;

const TICKS = Array.from({ length: 11 }, (_, i) => {
  const a = ((-135 + 27 * i) * Math.PI) / 180;
  const [s, c] = [Math.sin(a), -Math.cos(a)].map((n) => Math.round(n * 1000) / 1000);
  return <line key={i} x1={31 + s * 26} y1={31 + c * 26} x2={31 + s * 30} y2={31 + c * 30} />;
});

interface KnobProps {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  testId?: string;
}

/**
 * Rotary pot. The control itself is a transparent native range input, so
 * keyboard, screen readers and form semantics come for free; pointer drags are
 * translated to vertical travel, the way DAW and plugin knobs behave.
 */
export function Knob({ id, label, min, max, step, value, onChange, testId }: KnobProps) {
  const drag = useRef<{ y: number; raw: number; sent: number } | null>(null);
  const pct = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;

  function handlePointerDown(e: React.PointerEvent<HTMLInputElement>) {
    if (e.button !== 0) return;
    e.preventDefault(); // no jump to the clicked spot on the hidden track
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, raw: value, sent: value };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLInputElement>) {
    const d = drag.current;
    if (!d) return;
    const travel = FULL_SWEEP_PX * (e.shiftKey ? FINE_FACTOR : 1);
    d.raw = Math.min(max, Math.max(min, d.raw + ((d.y - e.clientY) * (max - min)) / travel));
    d.y = e.clientY;
    const snapped = Math.min(max, Number((min + Math.round((d.raw - min) / step) * step).toFixed(4)));
    if (snapped !== d.sent) {
      d.sent = snapped;
      onChange(snapped);
    }
  }

  const endDrag = () => { drag.current = null; };

  return (
    <div className="knob">
      <div className="knob-dial">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          data-testid={testId}
        />
        <svg viewBox="0 0 62 62" aria-hidden="true">
          <g stroke="currentColor" strokeWidth="1.8">{TICKS}</g>
          <circle cx="31" cy="34" r="22" fill="#0007" />
          <circle cx="31" cy="31" r="22" fill="#111113" stroke="#3d3d41" />
          <circle cx="31" cy="31" r="16" fill="#2c2c2f" />
          <circle cx="28" cy="27" r="9" fill="#48484c" opacity="0.55" />
          <line x1="31" y1="10" x2="31" y2="22" stroke="#fff" strokeWidth="3.4" strokeLinecap="round"
            transform={`rotate(${pct * 270 - 135} 31 31)`} />
        </svg>
      </div>
      <label htmlFor={id}>{label}</label>
      <span className="knob-value">{Math.round(value)}</span>
    </div>
  );
}
