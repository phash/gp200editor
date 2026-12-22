'use client';
import { useEffect, useState } from 'react';

interface PatchCableOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Changes whenever the pedal order changes, to re-route the cables. */
  layoutKey: string;
  dragIndex: number | null;
  dragOverIndex: number | null;
}

const CABLE_COLORS = ['#a3202b', '#d8d4c8', '#b01f2b', '#ead9ad', '#2d62ad', '#d8d4c8'];
const LEAD_COLOR = '#2a2a2d';

/** Must match the .jack geometry in pedals.css. */
const JACK_Y = 107;
const JACK_OUT = 10;
/** Where the cable leaves the right-angle plug, relative to the jack. */
const PLUG_X = 11;
const PLUG_Y = 22;

export interface PedalBox { left: number; top: number; width: number }
interface Cable { d: string; color: string }
interface Plug { x: number; y: number; dir: 1 | -1 }

/**
 * Pure routing: neighbours get a short drooping patch cable; a row change runs
 * down beside the pedals, back through the alley above the next row, and into
 * its first pedal from the left, so no cable ever crosses a pedal's controls.
 */
export function routeCables(boxes: PedalBox[], boardWidth: number): { cables: Cable[]; plugs: Plug[] } {
  const cables: Cable[] = [];
  const plugs: Plug[] = [];
  if (boxes.length === 0) return { cables, plugs };

  const jacks = boxes.map((b) => ({
    in: b.left - JACK_OUT,
    out: b.left + b.width + JACK_OUT,
    y: b.top + JACK_Y,
    top: b.top,
  }));

  const first = jacks[0];
  const firstX = first.in - PLUG_X;
  cables.push({
    d: `M-14,${first.y + 70} C${firstX - 20},${first.y + 76} ${firstX},${first.y + 70} ${firstX},${first.y + PLUG_Y}`,
    color: LEAD_COLOR,
  });

  jacks.forEach((from, i) => {
    plugs.push({ x: from.in, y: from.y, dir: -1 }, { x: from.out, y: from.y, dir: 1 });
    const x = from.out + PLUG_X;
    const y = from.y + PLUG_Y;
    const to = jacks[i + 1];
    if (!to) {
      const end = boardWidth + 14;
      cables.push({ d: `M${x},${y} C${x},${y + 52} ${Math.min(x + 30, end)},${y + 60} ${end},${y + 54}`, color: LEAD_COLOR });
      return;
    }

    const ex = to.in - PLUG_X;
    const ey = to.y + PLUG_Y;
    const color = CABLE_COLORS[i % CABLE_COLORS.length];
    if (Math.abs(to.top - from.top) < 1) {
      cables.push({ d: `M${x},${y} C${x},${y + 58} ${ex},${ey + 58} ${ex},${ey}`, color });
      return;
    }

    const alley = to.top - 46 + (i % 2) * 6;
    const right = Math.min(x + 26, boardWidth - 14);
    const left = Math.max(ex - 26, 14);
    const span = right - left;
    cables.push({
      d: [
        `M${x},${y}`,
        `C${x},${y + 40} ${right},${y + 40} ${right},${y + 80}`,
        `L${right},${alley - 40}`,
        `C${right},${alley} ${right - 20},${alley} ${right - 60},${alley}`,
        `C${right - span * 0.35},${alley + 16} ${left + span * 0.35},${alley - 14} ${left + 50},${alley}`,
        `C${left + 10},${alley + 4} ${left},${alley + 20} ${left},${alley + 60}`,
        `L${left},${ey + 10}`,
        `C${left},${ey + 46} ${ex},${ey + 46} ${ex},${ey}`,
      ].join(' '),
      color,
    });
  });

  return { cables, plugs };
}

export function PatchCableOverlay({ containerRef, layoutKey, dragIndex, dragOverIndex }: PatchCableOverlayProps) {
  const [{ cables, plugs }, setRoute] = useState<ReturnType<typeof routeCables>>({ cables: [], plugs: [] });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const pedals = Array.from(container.querySelectorAll<HTMLElement>('[data-pedal]'));
    // offset* ignores transforms, so running animations don't skew the route
    const measure = () => setRoute(routeCables(
      pedals.map((p) => ({ left: p.offsetLeft, top: p.offsetTop, width: p.offsetWidth })),
      container.clientWidth,
    ));
    measure();
    // Pedals change height with their effect (more or fewer knobs), which
    // moves every row below without a window resize.
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    pedals.forEach((p) => observer.observe(p));
    return () => observer.disconnect();
  }, [containerRef, layoutKey]);

  // cables[0] is the input lead; cables[i + 1] leaves pedal i
  const unplugged = (i: number) => dragIndex !== null &&
    [dragIndex, dragOverIndex].some((p) => p !== null && (i === p || i === p + 1));

  return (
    <svg className="patch-cables" aria-hidden="true">
      <defs>
        <linearGradient id="cable-plug">
          <stop stopColor="#f4f5f6" />
          <stop offset="0.5" stopColor="#9a9ca0" />
          <stop offset="1" stopColor="#5d5f63" />
        </linearGradient>
      </defs>
      {cables.map(({ d, color }, i) => (
        <g key={i} fill="none" opacity={unplugged(i) ? 0.3 : 1}>
          <path d={d} stroke="#000" strokeOpacity="0.35" strokeWidth="13" transform="translate(3 7)" />
          <path d={d} stroke="#0a0a0a" strokeWidth="12" strokeLinecap="round" />
          <path d={d} stroke={color} strokeWidth="9.5" strokeLinecap="round" />
          <path d={d} stroke="#000" strokeOpacity="0.28" strokeWidth="9.5" strokeDasharray="1.5 3.5" />
          <path d={d} stroke="#fff" strokeOpacity="0.38" strokeWidth="2" transform="translate(-1.5 -2.5)" />
        </g>
      ))}
      {plugs.map(({ x, y, dir }, i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${dir} 1)`}>
          <rect x="-4" y="-5" width="7" height="10" fill="#d8dadd" />
          <rect x="2" y="-11" width="18" height="29" rx="4" fill="url(#cable-plug)" stroke="#2b2c2e" />
          <rect x="5" y="17" width="12" height="9" rx="2" fill="#141416" />
        </g>
      ))}
    </svg>
  );
}
