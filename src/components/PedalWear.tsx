import { memo } from 'react';

function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Chipped enamel and scratches. Seeded by the block's fixed slotIndex, so every
 * pedal has its own wear pattern and keeps it across renders and reorders.
 * Chips are thresholded noise biased towards the edges, where real pedals get
 * knocked. Memoised and on its own layer (see .pedal-wear): the filter is
 * costly and must not repaint while a knob turns.
 */
export const PedalWear = memo(function PedalWear({ seed }: { seed: number }) {
  const rnd = seeded((seed + 1) * 971 + 77);
  const scratches = Array.from({ length: 9 }, () => {
    const x = rnd() * 100;
    const y = rnd() * 100;
    return {
      x1: `${x}%`,
      y1: `${y}%`,
      x2: `${x + rnd() * 40 - 20}%`,
      y2: `${y + rnd() * 14 - 7}%`,
      stroke: rnd() > 0.5 ? '#fff' : '#000',
      strokeOpacity: 0.12 + rnd() * 0.25,
      strokeWidth: 0.6 + rnd(),
    };
  });
  const threshold = -26 * (0.83 - 0.07 * rnd());
  const id = `pedal-wear-${seed}`;

  return (
    <svg className="pedal-wear" aria-hidden="true">
      <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="5" seed={(seed + 1) * 13 + 4} result="noise" />
        <feColorMatrix in="noise" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="noiseAlpha" />
        <feGaussianBlur in="SourceAlpha" stdDeviation="11" result="blur" />
        <feColorMatrix in="blur" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1 1" result="edge" />
        <feComposite in="noiseAlpha" in2="edge" operator="arithmetic" k2="1" k3="0.62" result="sum" />
        <feColorMatrix in="sum" values={`0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 26 ${threshold.toFixed(2)}`} result="chips" />
        <feFlood floodColor="#b9bcc0" />
        <feComposite in2="chips" operator="in" result="metal" />
        <feOffset in="chips" dx="-1" dy="-1.4" result="lip" />
        <feFlood floodColor="#000" floodOpacity="0.6" />
        <feComposite in2="lip" operator="in" result="lipShade" />
        <feMerge>
          <feMergeNode in="lipShade" />
          <feMergeNode in="metal" />
        </feMerge>
      </filter>
      <rect width="100%" height="100%" rx="12" filter={`url(#${id})`} />
      {scratches.map((s, i) => <line key={i} {...s} />)}
    </svg>
  );
});
