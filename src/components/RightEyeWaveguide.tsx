import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, CheckCircle2, ShieldAlert, User } from 'lucide-react';
import { LiveAudioVisualizerState } from '../audio/liveAudioEngine';
import {
  CaptionEntry,
  CaptionMode,
  DoorbellState,
  FaceSummaryState,
  GistEntry,
  LangCode,
  LanguageMode,
} from '../types/hud';
import { LiveWaveformBars } from './LiveWaveformBars';

interface RightEyeWaveguideProps {
  captionMode: CaptionMode;
  languageMode: LanguageMode;
  detectedLang: LangCode;
  highContrast: boolean;
  cleanPov: boolean;
  glassesPov: boolean;
  audioOnlyMode: boolean;
  isDistilling: boolean;
  faceSummary: FaceSummaryState;
  activeGist: GistEntry | null;
  gistHistory: GistEntry[];
  captionEntries: CaptionEntry[];
  liveCaptionDraft: string;
  doorbell: DoorbellState;
  getVisualizerState: () => LiveAudioVisualizerState;
}

const FAMILY_NAME_DISPLAY_MS = 5000;
const FAMILY_NAME_FADE_MS = 450;
const GLASSES_TEXT_DISPLAY_MS = 5000;
const GLASSES_TEXT_FADE_MS = 420;
const DOORBELL_BELL_INTRO_MS = 820;

function getDoorbellMessage(
  visitorKnown: boolean,
  visitorName: string,
  lang: LanguageMode,
): string {
  const cleanName = visitorName.trim();
  if (visitorKnown && cleanName) {
    switch (lang) {
      case 'hi':
        return `${cleanName} दरवाज़े पर हैं`;
      case 'mr':
        return `${cleanName} दारावर आहेत`;
      case 'bn':
        return `${cleanName} দরজায় এসেছেন`;
      default:
        return `${cleanName} is at the door`;
    }
  }

  switch (lang) {
    case 'hi':
      return 'दरवाज़े पर कोई है';
    case 'mr':
      return 'दारावर कोणीतरी आहे';
    case 'bn':
      return 'দরজায় কেউ এসেছে';
    default:
      return 'Someone is at the door';
  }
}

function getHeroGistSizeClass(text: string, lang: LanguageMode, compact: boolean): string {
  const charCount = Array.from(text).length;
  const isIndic = lang === 'hi' || lang === 'mr' || lang === 'bn';

  if (compact) {
    if (isIndic) {
      if (charCount <= 18) return 'text-[clamp(20px,2.1vw,30px)] leading-[1.36]';
      if (charCount <= 30) return 'text-[clamp(17px,1.75vw,25px)] leading-[1.38]';
      return 'text-[clamp(15px,1.5vw,21px)] leading-[1.4]';
    }
    if (charCount <= 22) return 'text-[clamp(24px,2.45vw,34px)] leading-[1.18]';
    if (charCount <= 36) return 'text-[clamp(20px,2.05vw,28px)] leading-[1.22]';
    return 'text-[clamp(17px,1.7vw,24px)] leading-[1.26]';
  }

  if (isIndic) {
    if (charCount <= 18) return 'text-[clamp(24px,2.35vw,32px)] leading-[1.38]';
    if (charCount <= 30) return 'text-[clamp(21px,2.0vw,28px)] leading-[1.4]';
    return 'text-[clamp(18px,1.75vw,24px)] leading-[1.42]';
  }

  if (charCount <= 22) return 'text-[clamp(28px,2.75vw,36px)] leading-[1.18]';
  if (charCount <= 36) return 'text-[clamp(24px,2.3vw,31px)] leading-[1.22]';
  return 'text-[clamp(20px,1.95vw,26px)] leading-[1.26]';
}

interface TransientFamilyBanner {
  key: string;
  name: string;
  relation: string;
  fading: boolean;
}

export function RightEyeWaveguide({
  captionMode,
  languageMode,
  detectedLang,
  highContrast,
  cleanPov,
  glassesPov,
  audioOnlyMode,
  isDistilling,
  faceSummary,
  activeGist,
  gistHistory,
  captionEntries,
  liveCaptionDraft,
  doorbell,
  getVisualizerState,
}: RightEyeWaveguideProps) {
  const captionScrollRef = useRef<HTMLDivElement | null>(null);
  const [familyBanner, setFamilyBanner] = useState<TransientFamilyBanner | null>(null);
  const lastTriggeredFamilyKeyRef = useRef<string | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  const primaryKnown = Boolean(faceSummary.primaryFace?.known);
  const primaryMemberId = faceSummary.primaryFace?.memberId ?? '';
  const primaryName = faceSummary.primaryFace?.name ?? '';
  const primaryRelation = faceSummary.primaryFace?.relation ?? '';
  const primaryRecognizedAt = faceSummary.primaryFace?.recognizedAt ?? 0;

  // Show recognized family member's name cleanly for 5 seconds in Glasses POV mode
  useEffect(() => {
    const clearTimers = () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
    };

    if (!primaryKnown || !primaryName) {
      lastTriggeredFamilyKeyRef.current = null;
      clearTimers();
      setFamilyBanner(null);
      return clearTimers;
    }

    const identityKey = `${primaryMemberId || primaryName}_${primaryRecognizedAt}`;
    if (identityKey === lastTriggeredFamilyKeyRef.current) {
      return undefined;
    }

    lastTriggeredFamilyKeyRef.current = identityKey;
    clearTimers();

    setFamilyBanner({
      key: identityKey,
      name: primaryName,
      relation: primaryRelation,
      fading: false,
    });

    fadeTimerRef.current = window.setTimeout(() => {
      setFamilyBanner((prev) =>
        prev && prev.key === identityKey ? { ...prev, fading: true } : prev,
      );
      fadeTimerRef.current = null;
    }, FAMILY_NAME_DISPLAY_MS - FAMILY_NAME_FADE_MS);

    clearTimerRef.current = window.setTimeout(() => {
      setFamilyBanner((prev) => (prev && prev.key === identityKey ? null : prev));
      clearTimerRef.current = null;
    }, FAMILY_NAME_DISPLAY_MS);

    return clearTimers;
  }, [primaryKnown, primaryMemberId, primaryName, primaryRelation, primaryRecognizedAt]);

  const [glassesGistVisible, setGlassesGistVisible] = useState(false);
  const [glassesGistFading, setGlassesGistFading] = useState(false);
  const [glassesCaptionVisible, setGlassesCaptionVisible] = useState(false);
  const [glassesCaptionFading, setGlassesCaptionFading] = useState(false);

  const activeGistId = activeGist?.id ?? 0;
  const latestCaptionId = captionEntries.length > 0 ? captionEntries[captionEntries.length - 1].id : 0;

  // In Glasses POV mode, auto-clear the floating Gist after 5 seconds so the lens stays unobstructed
  useEffect(() => {
    if (!activeGistId) {
      setGlassesGistVisible(false);
      setGlassesGistFading(false);
      return undefined;
    }

    setGlassesGistVisible(true);
    setGlassesGistFading(false);

    const fadeTimer = window.setTimeout(() => {
      setGlassesGistFading(true);
    }, GLASSES_TEXT_DISPLAY_MS - GLASSES_TEXT_FADE_MS);

    const hideTimer = window.setTimeout(() => {
      setGlassesGistVisible(false);
      setGlassesGistFading(false);
    }, GLASSES_TEXT_DISPLAY_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [activeGistId]);

  // In Glasses POV mode, auto-clear floating Captions 5 seconds after the last utterance
  useEffect(() => {
    const hasCaptionContent = Boolean(liveCaptionDraft) || latestCaptionId > 0;
    if (!hasCaptionContent) {
      setGlassesCaptionVisible(false);
      setGlassesCaptionFading(false);
      return undefined;
    }

    setGlassesCaptionVisible(true);
    setGlassesCaptionFading(false);

    const fadeTimer = window.setTimeout(() => {
      setGlassesCaptionFading(true);
    }, GLASSES_TEXT_DISPLAY_MS - GLASSES_TEXT_FADE_MS);

    const hideTimer = window.setTimeout(() => {
      setGlassesCaptionVisible(false);
      setGlassesCaptionFading(false);
    }, GLASSES_TEXT_DISPLAY_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [latestCaptionId, liveCaptionDraft]);

  useEffect(() => {
    if (captionMode !== 'caption') return;
    const el = captionScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [captionMode, captionEntries, liveCaptionDraft, glassesPov]);

  const [doorbellRevealed, setDoorbellRevealed] = useState(false);

  // 2-phase doorbell arrival: ringing bell in top-right corner first, then visitor photo & message
  useEffect(() => {
    if (!doorbell.active || doorbell.unlocked) {
      setDoorbellRevealed(false);
      return undefined;
    }

    setDoorbellRevealed(false);
    const timer = window.setTimeout(() => {
      setDoorbellRevealed(true);
    }, DOORBELL_BELL_INTRO_MS);

    return () => window.clearTimeout(timer);
  }, [doorbell.active, doorbell.triggeredAt, doorbell.unlocked]);

  const previousGists = useMemo(() => {
    if (!activeGist) return gistHistory.slice(-2);
    return gistHistory.filter((item) => item.id !== activeGist.id).slice(-2);
  }, [activeGist, gistHistory]);

  const targetLangCode = languageMode.toUpperCase() as LangCode;
  const outputBadgeLabel =
    languageMode === 'en' && detectedLang === 'HI' ? 'HINGLISH' : targetLangCode;
  const heroColorClass = highContrast
    ? 'text-[#FFD54F] waveguide-amber-glow'
    : 'text-[#F4F8FB] waveguide-white-glow';
  const accentTextClass = highContrast ? 'text-[#FFD54F]' : 'text-cyan-300';
  const accentDotClass = highContrast
    ? 'bg-[#FFD54F] shadow-[0_0_8px_rgba(255,213,79,0.9)]'
    : 'bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.9)]';

  const doorbellMessage = getDoorbellMessage(
    doorbell.visitorKnown,
    doorbell.visitorName,
    languageMode,
  );

  const extraFacesCount = Math.max(0, faceSummary.totalFaces - 1);

  /* =========================================================================
     PURE ADDITIVE THROUGH-THE-GLASSES PROJECTION (ZERO BLACK BOX)
     When glassesPov === true: projects ONLY glowing light directly onto the
     transparent right eyeglass lens:
       1. Recognized family member name (strictly for 5 seconds, then hidden)
       2. Pure floating Gist text or Live Captions
       3. Pure floating live audio listening waveform directly below
     ========================================================================= */
  if (glassesPov) {
    return (
      <aside
        className="pointer-events-none absolute top-[50.5%] left-[73.6%] z-20 flex h-[50%] aspect-square -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center"
        aria-label="Right-Eye Optical Waveguide Projection"
      >
        {doorbell.active ? (
          /* Pure unboxed additive Doorbell alert directly on the transparent right lens (ZERO black patch) */
          doorbell.unlocked ? (
            <div
              className="animate-hud-enter flex flex-col items-center justify-center px-4 text-center"
              role="status"
              aria-live="assertive"
            >
              <CheckCircle2 className="mb-2.5 h-10 w-10 text-emerald-300 drop-shadow-[0_0_16px_rgba(16,185,129,0.9)]" />
              <p className="font-waveguide text-[clamp(20px,2.1vw,28px)] font-extrabold tracking-[0.02em] text-emerald-300 drop-shadow-[0_2px_12px_rgba(0,0,0,0.98)]">
                ✓ DOOR UNLOCKED
              </p>
              {doorbell.visitorKnown && doorbell.visitorName && (
                <p className="font-waveguide waveguide-family-glow mt-1.5 text-[13px] font-bold tracking-[0.06em] text-white uppercase">
                  {doorbell.visitorName}
                </p>
              )}
            </div>
          ) : (
            <div
              className="relative flex h-full w-full flex-col items-center justify-between px-3 py-2"
              role="alertdialog"
              aria-label="Front Doorbell Alert"
            >
              {/* Phase 1: Ringing amber bell icon arrives first at top-right corner with subtle optical ripple */}
              <div className="flex w-full items-center justify-end pr-1 pt-0.5">
                <div
                  key={`bell-${doorbell.triggeredAt}`}
                  className="relative flex h-9 w-9 items-center justify-center"
                >
                  <span className="animate-bell-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-amber-300/80" />
                  <BellRing className="animate-bell-ring h-6 w-6 text-[#FFD54F] drop-shadow-[0_0_14px_rgba(255,213,79,0.9),0_2px_6px_rgba(0,0,0,0.98)]" />
                </div>
              </div>

              {/* Phase 2: Circular visitor photo + clean presence text (ZERO black box, NO fake name) */}
              <div
                className={`my-auto flex w-full flex-col items-center gap-2.5 text-center transition-all duration-400 ${
                  doorbellRevealed
                    ? 'translate-y-0 opacity-100'
                    : 'translate-y-2 opacity-0'
                }`}
              >
                <div className="h-[68px] w-[68px] shrink-0 overflow-hidden rounded-full border-2 border-[#FFD54F]/75 shadow-[0_0_20px_rgba(255,213,79,0.35),0_4px_14px_rgba(0,0,0,0.9)]">
                  {doorbell.snapshotDataUrl ? (
                    <img
                      src={doorbell.snapshotDataUrl}
                      alt="Visitor at front door"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-black/35">
                      <User className="h-8 w-8 text-white/80" />
                    </div>
                  )}
                </div>

                <p
                  className={`font-waveguide text-[clamp(19px,2vw,26px)] font-extrabold tracking-[-0.01em] leading-[1.24] text-balance ${heroColorClass}`}
                >
                  {doorbellMessage}
                </p>
              </div>

              {/* Unboxed 2-Step Unlock Progress Rail floating cleanly below */}
              <div
                className={`w-[86%] space-y-1 pb-1 transition-opacity duration-400 ${
                  doorbellRevealed ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`font-hud-mono waveguide-subtle-shadow text-[9.5px] font-bold tracking-[0.08em] uppercase ${
                      doorbell.cancelNotice
                        ? 'text-rose-300'
                        : doorbell.holdProgress > 0
                          ? 'text-emerald-300'
                          : 'text-[#FFD54F]'
                    }`}
                  >
                    {doorbell.cancelNotice
                      ? 'RELEASED — UNLOCK CANCELLED'
                      : doorbell.holdProgress > 0
                        ? `HOLDING • ${doorbell.holdSeconds.toFixed(1)}s / 2.0s`
                        : 'HOLD ENTER 2s TO UNLOCK'}
                  </span>
                  {doorbell.cancelNotice && (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/22 shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.95)]"
                    style={{ width: `${Math.round(doorbell.holdProgress * 100)}%` }}
                  />
                </div>
                <p className="font-hud-mono waveguide-subtle-shadow pt-0.5 text-center text-[8.5px] font-semibold tracking-[0.12em] text-white/85 uppercase">
                  ESC TO IGNORE
                </p>
              </div>
            </div>
          )
        ) : (
          /* Pure Unboxed Additive Optical Projection:
             - Family Name (strictly 5 seconds when recognized, else empty)
             - Gist text OR scrolling Live Captions
             - Live Audio Listening Waveform directly underneath */
          <div className="flex h-full w-full flex-col items-center justify-center px-3 py-2 text-center">
            {/* 1. Vivid 5-Second Family Member Name (completely absent for strangers or after 5s) */}
            <div className="mb-3 flex min-h-[26px] items-center justify-center">
              {familyBanner && (
                <div
                  key={familyBanner.key}
                  className={`flex items-center gap-2 transition-opacity duration-500 ${
                    familyBanner.fading ? 'opacity-0' : 'animate-hud-enter opacity-100'
                  }`}
                  aria-live="polite"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,1),0_1px_4px_rgba(0,0,0,0.95)]" />
                  <span className="font-waveguide waveguide-family-glow text-[clamp(14px,1.25vw,17px)] font-extrabold tracking-[0.06em] text-white uppercase">
                    {familyBanner.name}
                    {familyBanner.relation && (
                      <span className="text-emerald-300"> • {familyBanner.relation}</span>
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* 2. Pure Glowing Projected Gist Text OR Live Captions (auto-clears after 5s, NO background box) */}
            <div className="flex max-h-[62%] w-full flex-col items-center justify-center overflow-hidden">
              {captionMode === 'gist' ? (
                <div
                  className="flex w-full flex-col items-center justify-center"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {activeGist && glassesGistVisible && (
                    <p
                      key={activeGist.id}
                      className={`font-waveguide font-extrabold tracking-[-0.01em] text-center text-balance transition-opacity duration-400 ${
                        glassesGistFading ? 'opacity-0' : 'animate-hud-enter opacity-100'
                      } ${heroColorClass} ${getHeroGistSizeClass(
                        activeGist.text,
                        languageMode,
                        true,
                      )}`}
                    >
                      {activeGist.text}
                    </p>
                  )}
                </div>
              ) : (
                <div
                  ref={captionScrollRef}
                  className={`waveguide-caption-mask flex max-h-full w-full flex-col justify-end overflow-y-auto px-1 text-center transition-opacity duration-400 ${
                    !glassesCaptionVisible
                      ? 'opacity-0'
                      : glassesCaptionFading
                        ? 'opacity-0'
                        : 'opacity-100'
                  }`}
                  role="log"
                  aria-live="polite"
                >
                  {glassesCaptionVisible && (
                    <div className="space-y-1.5 pt-4 pb-0.5">
                      {captionEntries.slice(-4).map((item, idx, arr) => {
                        const isLatest = idx === arr.length - 1 && !liveCaptionDraft;
                        return (
                          <p
                            key={item.id}
                            className={`font-waveguide leading-[1.4] ${
                              isLatest
                                ? `text-[15.5px] font-semibold ${heroColorClass}`
                                : 'waveguide-subtle-shadow text-[14px] font-medium text-white/75'
                            }`}
                          >
                            {item.text}
                          </p>
                        );
                      })}
                      {liveCaptionDraft && (
                        <p
                          className={`font-waveguide text-[16px] leading-[1.4] font-semibold ${heroColorClass}`}
                        >
                          {liveCaptionDraft}
                          <span className="animate-hud-caret ml-1 inline-block h-[0.8em] w-[2px] align-[-0.08em] bg-cyan-300" />
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3. Pure Floating Live Audio Listening Waveform directly below the text */}
            <div className="mt-4 flex items-center justify-center">
              <LiveWaveformBars
                getVisualizerState={getVisualizerState}
                variant="glasses"
                highContrast={highContrast}
                isDistilling={isDistilling}
              />
            </div>
          </div>
        )}
      </aside>
    );
  }

  /* =========================================================================
     STANDARD WIDESCREEN ERGONOMICS SIMULATOR MODE (600×600px WAVEGUIDE)
     ========================================================================= */
  return (
    <aside
      className="pointer-events-none fixed top-[47%] right-[4vw] z-20 flex -translate-y-1/2 flex-col items-end sm:right-[5vw]"
      aria-label="Right-Eye Waveguide Optical Display (600 by 600 pixels)"
    >
      {/* Tiny Technical Optical Spec Label above top edge (hidden in Clean POV mode) */}
      <div
        className={`mb-1.5 flex w-full items-center justify-between px-1 transition-opacity duration-200 ${
          cleanPov ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <span className="font-hud-mono waveguide-subtle-shadow text-[9.5px] font-medium tracking-[0.14em] text-cyan-200/80 uppercase">
          RIGHT-EYE WAVEGUIDE • 600×600px • 20° FOV
        </span>
      </div>

      {/* Strictly Constrained 1:1 Square Additive-Light Waveguide Lens */}
      <div
        className={`relative aspect-square w-[min(392px,86vw,64vh)] sm:w-[min(396px,44vw,66vh)] overflow-hidden rounded-[22px] border bg-[#040911]/74 backdrop-blur-[5px] transition-all duration-300 ${
          doorbell.active
            ? doorbell.unlocked
              ? 'border-emerald-400/75 shadow-[0_0_38px_rgba(16,185,129,0.28),inset_0_0_28px_rgba(16,185,129,0.12)]'
              : 'border-amber-400/70 shadow-[0_0_38px_rgba(251,191,36,0.26),inset_0_0_26px_rgba(251,191,36,0.1)]'
            : highContrast
              ? 'border-cyan-200/32 shadow-[0_0_30px_rgba(34,211,238,0.14),inset_0_0_26px_rgba(6,18,32,0.55)]'
              : 'border-white/30 shadow-[0_0_28px_rgba(224,247,255,0.12),inset_0_0_24px_rgba(6,18,32,0.5)]'
        }`}
      >
        {/* Subtle Optical Waveguide Corner Ticks */}
        <span className="pointer-events-none absolute top-2 left-2 h-2.5 w-2.5 border-t border-l border-cyan-200/45" />
        <span className="pointer-events-none absolute top-2 right-2 h-2.5 w-2.5 border-t border-r border-cyan-200/45" />
        <span className="pointer-events-none absolute bottom-2 left-2 h-2.5 w-2.5 border-b border-l border-cyan-200/45" />
        <span className="pointer-events-none absolute bottom-2 right-2 h-2.5 w-2.5 border-b border-r border-cyan-200/45" />

        {/* Subtle radial optical glass vignette */}
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_48%,rgba(14,26,42,0.14)_0%,rgba(2,6,12,0.56)_100%)]"
          aria-hidden="true"
        />

        {doorbell.active ? (
          doorbell.unlocked ? (
            <div
              className="animate-hud-enter relative z-10 flex h-full w-full flex-col items-center justify-center px-6 text-center"
              role="status"
              aria-live="assertive"
            >
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-emerald-400/55 bg-emerald-500/18 shadow-[0_0_28px_rgba(16,185,129,0.4)]">
                <CheckCircle2 className="h-9 w-9 text-emerald-300" />
              </div>
              <p className="font-waveguide text-[clamp(24px,2.4vw,32px)] font-extrabold tracking-[0.02em] text-emerald-300 drop-shadow-[0_0_16px_rgba(16,185,129,0.55)]">
                ✓ DOOR UNLOCKED
              </p>
              <p className="font-hud-mono mt-2.5 text-[11px] font-medium tracking-[0.12em] text-emerald-100/80 uppercase">
                {doorbell.visitorKnown
                  ? `${doorbell.visitorName}${doorbell.visitorRelation ? ` • ${doorbell.visitorRelation}` : ''}`
                  : 'FRONT DOOR • ACCESS GRANTED'}
              </p>
              <p className="font-hud-mono mt-5 text-[10px] tracking-[0.12em] text-white/45 uppercase">
                RETURNING TO CONVERSATION...
              </p>
            </div>
          ) : (
            <div
              className="animate-hud-enter relative z-10 flex h-full w-full flex-col justify-between p-4"
              role="alertdialog"
              aria-label="Front Doorbell Alert"
            >
              <div className="flex items-center justify-between rounded-xl border border-amber-400/40 bg-amber-500/14 px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.95)]" />
                  <span className="font-hud-mono text-[11px] font-semibold tracking-[0.13em] text-amber-300 uppercase">
                    DOORBELL • FRONT DOOR
                  </span>
                </div>
                <BellRing
                  key={`std-bell-${doorbell.triggeredAt}`}
                  className="animate-bell-ring h-4 w-4 text-amber-300"
                />
              </div>

              <div
                className={`my-2 flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-white/12 bg-black/32 px-4 py-3 text-center transition-opacity duration-300 ${
                  doorbellRevealed ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <div className="flex w-full items-center justify-center gap-3">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border-2 border-amber-300/60 bg-zinc-900/90">
                    {doorbell.snapshotDataUrl ? (
                      <img
                        src={doorbell.snapshotDataUrl}
                        alt="Front door visitor snapshot"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-slate-800 to-slate-950">
                        <User className="h-8 w-8 text-white/45" />
                      </div>
                    )}
                  </div>

                  {doorbell.visitorKnown && doorbell.visitorName && (
                    <div className="flex min-w-0 flex-col items-start text-left">
                      <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/14 px-2.5 py-0.5 text-emerald-200">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                        <span className="font-hud-mono truncate text-[10.5px] font-semibold tracking-[0.08em] uppercase">
                          {doorbell.visitorName}
                          {doorbell.visitorRelation ? ` • ${doorbell.visitorRelation}` : ''}
                        </span>
                      </div>
                      <span className="font-hud-mono mt-1.5 text-[9.5px] tracking-[0.1em] text-white/48 uppercase">
                        ON-DEVICE FAMILY CIRCLE
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-1 w-full border-t border-white/10 pt-2.5">
                  <p
                    className={`font-waveguide text-[clamp(20px,2vw,26px)] font-extrabold tracking-[-0.01em] leading-[1.25] text-balance ${heroColorClass}`}
                  >
                    {doorbellMessage}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div
                  className={`relative overflow-hidden rounded-xl border px-3 py-2.5 transition-colors ${
                    doorbell.holdProgress > 0
                      ? 'border-emerald-400/65 bg-emerald-950/35'
                      : doorbell.cancelNotice
                        ? 'border-rose-400/55 bg-rose-950/30'
                        : 'border-amber-300/40 bg-amber-500/10'
                  }`}
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-amber-400/35 via-emerald-400/45 to-emerald-400/65 transition-[width] duration-75"
                    style={{ width: `${Math.round(doorbell.holdProgress * 100)}%` }}
                  />
                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <span
                      className={`font-hud-mono text-[10.5px] font-bold tracking-[0.08em] uppercase ${
                        doorbell.cancelNotice
                          ? 'text-rose-200'
                          : doorbell.holdProgress > 0
                            ? 'text-emerald-200'
                            : 'text-[#FFD54F]'
                      }`}
                    >
                      {doorbell.cancelNotice
                        ? 'RELEASED — UNLOCK CANCELLED'
                        : doorbell.holdProgress > 0
                          ? `HOLDING PINCH • ${doorbell.holdSeconds.toFixed(1)}s / 2.0s`
                          : 'HOLD PINCH (ENTER 2s) TO UNLOCK'}
                    </span>
                    {doorbell.cancelNotice && (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                    )}
                  </div>
                  <div className="relative z-10 mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/14">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]"
                      style={{ width: `${Math.round(doorbell.holdProgress * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] py-1.5">
                  <span className="font-hud-mono text-[10px] font-medium tracking-[0.11em] text-white/65 uppercase">
                    FLICK (ESC) TO IGNORE
                  </span>
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="relative z-10 flex h-full w-full flex-col justify-between p-4">
            {/* TOP BAR (~18% height): Active Identity Anchor */}
            <div className="flex h-[18%] shrink-0 items-center justify-between gap-2 border-b border-white/10 pb-2">
              <div className="flex min-w-0 items-center gap-2 rounded-full border border-white/14 bg-black/40 px-3 py-1.5">
                {faceSummary.primaryFace ? (
                  faceSummary.primaryFace.known ? (
                    <>
                      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]" />
                      <span className="font-hud-mono waveguide-subtle-shadow truncate text-[11px] font-semibold tracking-[0.09em] text-emerald-100 uppercase">
                        {faceSummary.primaryFace.name}
                        {faceSummary.primaryFace.relation
                          ? ` • ${faceSummary.primaryFace.relation}`
                          : ''}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300/85 shadow-[0_0_8px_rgba(252,211,77,0.75)]" />
                      <span className="font-hud-mono waveguide-subtle-shadow truncate text-[11px] font-semibold tracking-[0.09em] text-amber-100/90 uppercase">
                        UNKNOWN PERSON
                      </span>
                    </>
                  )
                ) : (
                  <>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-300/50" />
                    <span className="font-hud-mono truncate text-[10.5px] font-medium tracking-[0.1em] text-white/55 uppercase">
                      {audioOnlyMode ? 'AUDIO-ONLY LENS' : 'NO FACE LOCKED'}
                    </span>
                  </>
                )}
              </div>

              {extraFacesCount > 0 && (
                <span className="font-hud-mono shrink-0 rounded-full border border-cyan-300/28 bg-cyan-500/12 px-2 py-1 text-[10px] font-semibold tracking-[0.08em] text-cyan-200 uppercase">
                  +{extraFacesCount} IN FRAME
                </span>
              )}
            </div>

            {/* CENTER HERO AREA (~64% height) */}
            <div className="relative flex h-[64%] min-h-0 flex-col justify-center overflow-hidden py-2">
              {captionMode === 'gist' ? (
                <div className="flex h-full flex-col justify-between py-1">
                  <div className="flex min-h-[46px] flex-col justify-end gap-1.5 overflow-hidden">
                    {previousGists.map((entry, idx) => {
                      const isOlder = previousGists.length === 2 && idx === 0;
                      return (
                        <p
                          key={entry.id}
                          className={`font-waveguide waveguide-subtle-shadow truncate text-[13px] font-medium leading-[1.35] transition-all duration-300 ${
                            isOlder ? 'text-white/32' : 'text-white/58'
                          }`}
                        >
                          {entry.text}
                        </p>
                      );
                    })}
                  </div>

                  <div
                    className="my-auto flex flex-col justify-center py-2"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    {activeGist ? (
                      <p
                        key={activeGist.id}
                        className={`animate-hud-enter font-waveguide font-extrabold tracking-[-0.01em] text-balance ${heroColorClass} ${getHeroGistSizeClass(
                          activeGist.text,
                          languageMode,
                          false,
                        )}`}
                      >
                        {activeGist.text}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <p
                          className={`font-waveguide text-[clamp(21px,1.9vw,26px)] font-bold leading-[1.3] ${
                            highContrast ? 'text-[#FFD54F]/45' : 'text-white/40'
                          }`}
                        >
                          {isDistilling ? 'Distilling meaning...' : 'Listening for speech...'}
                        </p>
                        <p className="font-hud-mono text-[10px] tracking-[0.11em] text-white/38 uppercase">
                          EN • HI • MR • BN → {targetLangCode}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="h-1" aria-hidden="true" />
                </div>
              ) : (
                <div
                  ref={captionScrollRef}
                  className="waveguide-caption-mask flex h-full flex-col justify-end overflow-y-auto pr-1"
                  role="log"
                  aria-live="polite"
                >
                  <div className="space-y-2 pt-6 pb-1">
                    {captionEntries.length === 0 && !liveCaptionDraft ? (
                      <p className="font-waveguide text-[16px] leading-[1.45] font-medium text-white/42">
                        Live verbatim captions &amp; translations stream here continuously...
                      </p>
                    ) : (
                      <>
                        {captionEntries.map((item, idx) => {
                          const isRecent = idx >= captionEntries.length - 2;
                          return (
                            <p
                              key={item.id}
                              className={`font-waveguide waveguide-subtle-shadow text-[16.5px] leading-[1.46] font-medium ${
                                isRecent ? 'text-white/86' : 'text-white/52'
                              }`}
                            >
                              {item.text}
                            </p>
                          );
                        })}
                        {liveCaptionDraft && (
                          <p
                            className={`font-waveguide text-[17px] leading-[1.46] font-semibold ${
                              highContrast
                                ? 'text-[#FFD54F] waveguide-amber-glow'
                                : 'text-white waveguide-white-glow'
                            }`}
                          >
                            {liveCaptionDraft}
                            <span className="animate-hud-caret ml-1 inline-block h-[0.82em] w-[2px] align-[-0.08em] bg-cyan-300" />
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* BOTTOM STRIP (~18% height) */}
            <div className="flex h-[18%] shrink-0 items-center justify-between gap-2 border-t border-white/10 pt-2">
              <div className="font-hud-mono flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.09em] uppercase">
                <span className={captionMode === 'gist' ? accentTextClass : 'text-white/34'}>
                  {captionMode === 'gist' ? '[GIST]' : 'GIST'}
                </span>
                <span className={captionMode === 'caption' ? accentTextClass : 'text-white/34'}>
                  {captionMode === 'caption' ? '[CAPTION]' : 'CAPTION'}
                </span>
              </div>

              <div className="font-hud-mono flex items-center gap-1 rounded-md border border-white/14 bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-[0.08em] text-white/85 uppercase">
                <span>{detectedLang}</span>
                <span className="text-white/40">→</span>
                <span className={accentTextClass}>{outputBadgeLabel}</span>
              </div>

              <div className="flex items-center gap-1.5">
                {isDistilling && (
                  <span className={`h-1.5 w-1.5 animate-pulse rounded-full ${accentDotClass}`} />
                )}
                <LiveWaveformBars
                  getVisualizerState={getVisualizerState}
                  variant="lens"
                  highContrast={highContrast}
                  isDistilling={isDistilling}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
