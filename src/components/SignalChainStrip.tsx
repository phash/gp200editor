import { MODULE_COLORS, SLOT_MODULES, SLOT_STRIP_LABELS } from '@/core/effectNames';

interface Props {
  effects: string[];
}

export function SignalChainStrip({ effects }: Props) {
  return (
    <div
      className="flex items-center gap-1 font-label text-[10px] uppercase tracking-wider"
      style={{
        background: 'rgba(255,255,255,0.02)',
        border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: 8,
        padding: '8px 10px',
      }}
    >
      {SLOT_STRIP_LABELS.map((slot, i) => {
        const real = effects[i];
        const active = !!real;
        const { paint, ink } = MODULE_COLORS[SLOT_MODULES[i]];
        return (
          <div
            key={slot}
            className="flex flex-col items-center px-2 py-1 rounded"
            style={{
              background: active ? paint : 'transparent',
              color: active ? ink : 'var(--text-muted)',
              flex: '1 1 0',
              minWidth: 0,
            }}
          >
            <span className="font-bold">{slot}</span>
            {real && (
              <span
                className="text-[9px] mt-0.5 truncate w-full text-center normal-case tracking-normal"
              >
                {real}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
