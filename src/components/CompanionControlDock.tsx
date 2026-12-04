import { useEffect, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  Contrast,
  EyeOff,
  Fingerprint,
  Glasses,
  Globe,
  Mic,
  MicOff,
  RefreshCw,
  UserCheck,
  Users,
} from 'lucide-react';
import { LiveAudioVisualizerState } from '../audio/liveAudioEngine';
import { CaptionMode, DoorbellState, LanguageMode } from '../types/hud';
import { LiveWaveformBars } from './LiveWaveformBars';

interface CompanionControlDockProps {
  hidden: boolean;
  captionMode: CaptionMode;
  onCaptionModeChange: (mode: CaptionMode) => void;
  languageMode: LanguageMode;
  onLanguageChange: (mode: LanguageMode) => void;
  micEnabled: boolean;
  onToggleMic: () => void;
  isDistilling: boolean;
  getVisualizerState: () => LiveAudioVisualizerState;
  familyCount: number;
  onOpenFamilyCircle: () => void;
  hasMultipleCameras: boolean;
  onSwitchCamera: () => void;
  highContrast: boolean;
  onToggleHighContrast: () => void;
  doorbell: DoorbellState;
  onTriggerDoorbell: () => void;
  onToggleDoorbellVisitor: () => void;
  onStartHoldPinch: () => void;
  onEndHoldPinch: () => void;
  glassesPov: boolean;
  onToggleGlassesPov: () => void;
  onToggleCleanPov: () => void;
}

const LANGUAGE_OPTIONS: Array<{ value: LanguageMode; label: string; badge: string }> = [
  { value: 'en', label: 'EN / Hinglish (Default)', badge: 'EN' },
  { value: 'hi', label: 'हिंदी (Hindi)', badge: 'HI' },
  { value: 'mr', label: 'मराठी (Marathi)', badge: 'MR' },
  { value: 'bn', label: 'বাংলা (Bengali)', badge: 'BN' },
];

export function CompanionControlDock({
  hidden,
  captionMode,
  onCaptionModeChange,
  languageMode,
  onLanguageChange,
  micEnabled,
  onToggleMic,
  isDistilling,
  getVisualizerState,
  familyCount,
  onOpenFamilyCircle,
  hasMultipleCameras,
  onSwitchCamera,
  highContrast,
  onToggleHighContrast,
  doorbell,
  onTriggerDoorbell,
  onToggleDoorbellVisitor,
  onStartHoldPinch,
  onEndHoldPinch,
  glassesPov,
  onToggleGlassesPov,
  onToggleCleanPov,
}: CompanionControlDockProps) {
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [langMenuOpen]);

  if (hidden) return null;

  const activeLang = LANGUAGE_OPTIONS.find((o) => o.value === languageMode) ?? LANGUAGE_OPTIONS[0];

  return (
    <div className="fixed bottom-4 left-1/2 z-30 flex max-w-[96vw] -translate-x-1/2 flex-col items-center gap-1.5">
      {/* Secondary quick helper bar when Doorbell modal is open (for mouse/touchpad presenters) */}
      {doorbell.active && !doorbell.unlocked && (
        <div className="animate-hud-menu-up flex items-center gap-2 rounded-full border border-amber-400/40 bg-[#0a0f18]/92 px-3 py-1.5 shadow-[0_12px_30px_rgba(0,0,0,0.75)] backdrop-blur-xl">
          <button
            type="button"
            onPointerDown={onStartHoldPinch}
            onPointerUp={onEndHoldPinch}
            onPointerLeave={onEndHoldPinch}
            onPointerCancel={onEndHoldPinch}
            className="flex min-h-[34px] select-none items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-[12px] font-bold text-zinc-950 transition-transform active:scale-[0.97]"
          >
            <Fingerprint className="h-3.5 w-3.5" />
            <span>Hold Pinch (2s) to Unlock</span>
          </button>
          {familyCount > 0 && (
            <button
              type="button"
              onClick={onToggleDoorbellVisitor}
              className="flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/16 bg-white/[0.06] px-3 text-[11.5px] font-semibold text-white/85 transition-colors hover:bg-white/14"
            >
              <UserCheck className="h-3.5 w-3.5 text-cyan-300" />
              <span>{doorbell.visitorKnown ? 'Switch to Unknown' : 'Preview Family Member'}</span>
            </button>
          )}
        </div>
      )}

      {/* Main Companion Control Dock (Strictly Outside the Optical Lens) */}
      <div
        className="flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/14 bg-[#060a12]/84 px-2.5 py-2 shadow-[0_16px_44px_rgba(0,0,0,0.78)] backdrop-blur-2xl"
        role="toolbar"
        aria-label="Simulator Companion Controls"
      >
        {/* 1. Gist / Caption Segmented Toggle */}
        <div
          className="flex items-center rounded-xl border border-white/12 bg-black/45 p-0.5"
          role="group"
          aria-label="Display Mode"
        >
          <button
            type="button"
            onClick={() => onCaptionModeChange('gist')}
            aria-pressed={captionMode === 'gist'}
            className={`min-h-[34px] rounded-lg px-3 text-[12px] font-semibold transition-all ${
              captionMode === 'gist'
                ? 'bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-300/45'
                : 'text-white/55 hover:text-white/90'
            }`}
          >
            Gist
          </button>
          <button
            type="button"
            onClick={() => onCaptionModeChange('caption')}
            aria-pressed={captionMode === 'caption'}
            className={`min-h-[34px] rounded-lg px-3 text-[12px] font-semibold transition-all ${
              captionMode === 'caption'
                ? 'bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-300/45'
                : 'text-white/55 hover:text-white/90'
            }`}
          >
            Caption
          </button>
        </div>

        {/* 2. Output Language Selector (EN default + HI/MR/BN) */}
        <div ref={langMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setLangMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={langMenuOpen}
            title="Switch Output Language (L)"
            className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-left transition-colors hover:bg-white/12"
          >
            <Globe className="h-3.5 w-3.5 text-cyan-300" />
            <div className="flex flex-col leading-none">
              <span className="font-hud-mono text-[11.5px] font-bold text-white">
                OUT: {activeLang.badge}
              </span>
              <span className="font-hud-mono mt-0.5 hidden text-[8.5px] tracking-[0.04em] text-white/48 sm:block">
                Auto-listens: EN•HI•MR•BN
              </span>
            </div>
          </button>

          {langMenuOpen && (
            <div
              role="menu"
              aria-label="Output Display Language"
              className="animate-hud-menu-up absolute bottom-[calc(100%+10px)] left-0 w-52 overflow-hidden rounded-2xl border border-cyan-300/25 bg-[#070c16]/96 p-1.5 shadow-[0_20px_48px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
            >
              <div className="border-b border-white/10 px-2.5 pt-1 pb-1.5">
                <p className="font-hud-mono text-[9.5px] font-semibold tracking-[0.1em] text-cyan-300/85 uppercase">
                  Output Language
                </p>
                <p className="mt-0.5 text-[10.5px] text-white/52">
                  Auto-listens: EN • HI • MR • BN
                </p>
              </div>
              <div className="mt-1 space-y-0.5">
                {LANGUAGE_OPTIONS.map((option) => {
                  const selected = option.value === languageMode;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        onLanguageChange(option.value);
                        setLangMenuOpen(false);
                      }}
                      className={`flex min-h-[36px] w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                        selected
                          ? 'bg-cyan-400/18 text-white'
                          : 'text-white/75 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <span>{option.label}</span>
                      {selected && <Check className="h-3.5 w-3.5 text-cyan-300" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 3. Mic Toggle + Compact Live Audio Waveform */}
        <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] pr-2.5 pl-1 py-0.5">
          <button
            type="button"
            onClick={onToggleMic}
            aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
            aria-pressed={!micEnabled}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              micEnabled
                ? 'bg-white/10 text-white hover:bg-white/18'
                : 'bg-rose-500/28 text-rose-200 ring-1 ring-rose-400/50 hover:bg-rose-500/38'
            }`}
          >
            {micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </button>
          <LiveWaveformBars
            getVisualizerState={getVisualizerState}
            variant="dock"
            isDistilling={isDistilling}
          />
        </div>

        {/* 4. Close Family Circle Button */}
        <button
          type="button"
          onClick={onOpenFamilyCircle}
          aria-label="Manage Close Family Circle"
          className="relative flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-[12px] font-semibold text-white/90 transition-colors hover:bg-white/14"
        >
          <Users className="h-3.5 w-3.5 text-cyan-300" />
          <span className="hidden sm:inline">Family</span>
          {familyCount > 0 && (
            <span className="font-hud-mono flex h-4 min-w-[16px] items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-zinc-950">
              {familyCount}
            </span>
          )}
        </button>

        {/* 5. Camera Flip (only if > 1 camera) */}
        {hasMultipleCameras && (
          <button
            type="button"
            onClick={onSwitchCamera}
            aria-label="Switch camera"
            title="Switch Camera"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/[0.05] text-white/85 transition-colors hover:bg-white/14"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="mx-0.5 hidden h-5 w-px bg-white/14 sm:block" aria-hidden="true" />

        {/* 6. High Contrast Toggle (Amber #FFD54F vs Standard White) */}
        <button
          type="button"
          onClick={onToggleHighContrast}
          aria-pressed={highContrast}
          title="Toggle High-Contrast Amber (#FFD54F) vs Standard White"
          className={`flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 text-[12px] font-semibold transition-all ${
            highContrast
              ? 'border-amber-400/50 bg-amber-400/16 text-[#FFD54F]'
              : 'border-white/14 bg-white/[0.05] text-white/80 hover:bg-white/12'
          }`}
        >
          <Contrast className="h-3.5 w-3.5" />
          <span className="hidden md:inline">High Contrast</span>
        </button>

        {/* 7. Simulate Doorbell (D) */}
        <button
          type="button"
          onClick={onTriggerDoorbell}
          aria-pressed={doorbell.active}
          title="Simulate Smart Doorbell Alert (D)"
          className={`flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 text-[12px] font-semibold transition-all ${
            doorbell.active
              ? 'border-amber-400/70 bg-amber-500/24 text-amber-200'
              : 'border-white/14 bg-white/[0.05] text-white/90 hover:border-amber-400/40 hover:bg-amber-500/14 hover:text-amber-200'
          }`}
        >
          <BellRing className="h-3.5 w-3.5 text-amber-300" />
          <span className="hidden sm:inline">Doorbell (D)</span>
        </button>

        {/* 8. Glasses / Spectacles POV (V) */}
        <button
          type="button"
          onClick={onToggleGlassesPov}
          aria-pressed={glassesPov}
          title="Through-the-Spectacles POV with Black Surround (V)"
          className={`flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[12px] font-semibold whitespace-nowrap transition-all ${
            glassesPov
              ? 'border-cyan-300/60 bg-cyan-400/18 text-cyan-200'
              : 'border-white/12 bg-white/[0.05] text-white/85 hover:bg-white/14 hover:text-white'
          }`}
        >
          <Glasses className="h-3.5 w-3.5 text-cyan-300" />
          <span className="hidden lg:inline">Glasses POV (V)</span>
        </button>

        {/* 9. Clean POV (H) */}
        <button
          type="button"
          onClick={onToggleCleanPov}
          title="Hide Simulator Controls for Pure POV View (H)"
          className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-[12px] font-semibold whitespace-nowrap text-white/75 transition-colors hover:bg-white/14 hover:text-white"
        >
          <EyeOff className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Clean POV (H)</span>
        </button>
      </div>

      {/* Slim Jury Demo Shortcut Legend (hidden in Clean POV mode) */}
      <p className="font-hud-mono waveguide-subtle-shadow hidden text-[9.5px] tracking-[0.06em] text-white/55 md:block">
        KEYS: [1-4] Demo EN/HI/MR/BN • [G] Mode • [L] Lang • [D] Doorbell • [Hold Enter 2s] Unlock • [Esc] Dismiss • [V] Glasses POV • [H] Clean POV
      </p>
    </div>
  );
}
