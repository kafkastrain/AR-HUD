import { Watch, Zap } from 'lucide-react';
import { NeuralBandEvent } from '../types/hud';

interface NeuralBandWidgetProps {
  event: NeuralBandEvent;
  hidden: boolean;
}

export function NeuralBandWidget({ event, hidden }: NeuralBandWidgetProps) {
  if (hidden) return null;

  const isHaptic = event.kind === 'haptic';
  const isHold = event.kind === 'hold';
  const isActiveGesture = event.kind !== 'idle';

  return (
    <div
      className="pointer-events-none fixed bottom-5 left-5 z-30 hidden max-w-[340px] lg:block"
      aria-live="polite"
    >
      <div
        key={isHaptic ? `haptic-${event.id}` : 'neural-pill'}
        className={`relative overflow-hidden rounded-2xl border px-3.5 py-2.5 backdrop-blur-xl transition-all duration-200 ${
          isHaptic
            ? 'animate-haptic-shake border-amber-400/75 bg-amber-950/70 shadow-[0_0_24px_rgba(251,191,36,0.35)]'
            : isHold
              ? 'border-emerald-400/65 bg-[#051218]/88 shadow-[0_0_22px_rgba(52,211,153,0.28)]'
              : isActiveGesture
                ? 'border-cyan-300/48 bg-[#060d18]/86 shadow-[0_8px_28px_rgba(0,0,0,0.65)]'
                : 'border-white/14 bg-[#05080f]/76 shadow-[0_8px_24px_rgba(0,0,0,0.55)]'
        }`}
      >
        {/* Subtle hold progress fill background */}
        {isHold && typeof event.holdProgress === 'number' && (
          <div
            className="pointer-events-none absolute inset-y-0 left-0 bg-emerald-400/20"
            style={{ width: `${Math.round(event.holdProgress * 100)}%` }}
          />
        )}

        <div className="relative z-10 flex items-center gap-2.5">
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              isHaptic
                ? 'border-amber-400/60 bg-amber-400/20 text-amber-300'
                : isHold
                  ? 'border-emerald-400/55 bg-emerald-400/18 text-emerald-300'
                  : isActiveGesture
                    ? 'border-cyan-300/45 bg-cyan-400/16 text-cyan-200'
                    : 'border-white/12 bg-white/[0.06] text-white/65'
            }`}
          >
            {isHaptic ? <Zap className="h-3.5 w-3.5" /> : <Watch className="h-3.5 w-3.5" />}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  isHaptic
                    ? 'animate-ping bg-amber-400'
                    : isHold
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                      : isActiveGesture
                        ? 'bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.9)]'
                        : 'bg-emerald-400/65'
                }`}
              />
              <span className="font-hud-mono text-[9px] font-semibold tracking-[0.14em] text-white/50 uppercase">
                META NEURAL BAND • sEMG
              </span>
            </div>

            <p
              className={`font-hud-mono mt-0.5 truncate text-[10.5px] font-semibold tracking-[0.04em] ${
                isHaptic
                  ? 'text-amber-200'
                  : isHold
                    ? 'text-emerald-200'
                    : isActiveGesture
                      ? 'text-cyan-100'
                      : 'text-white/75'
              }`}
            >
              {event.label}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
