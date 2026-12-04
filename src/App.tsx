import { useCallback, useEffect, useRef, useState } from 'react';
import { Glasses, Play } from 'lucide-react';
import {
  createUnlockedAudioContext,
  LiveAudioEngine,
  LiveAudioVisualizerState,
} from './audio/liveAudioEngine';
import { CompanionControlDock } from './components/CompanionControlDock';
import { FamilyCircleModal } from './components/FamilyCircleModal';
import { GlassesFrameOverlay } from './components/GlassesFrameOverlay';
import { NeuralBandWidget } from './components/NeuralBandWidget';
import { PovFaceOverlay } from './components/PovFaceOverlay';
import { RightEyeWaveguide } from './components/RightEyeWaveguide';
import {
  capturePortraitFromVideo,
  FamilyMember,
  loadFamilyCircle,
  saveFamilyCircle,
} from './family/familyStore';
import {
  CaptionEntry,
  CaptionMode,
  DoorbellState,
  FaceSummaryState,
  GistEntry,
  LangCode,
  LanguageMode,
  NeuralBandEvent,
} from './types/hud';

const TOAST_DURATION_MS = 4200;
const CAPTION_COMMIT_IDLE_MS = 1650;
const DOORBELL_HOLD_MS = 2000;
const DOORBELL_UNLOCK_AUTO_RETURN_MS = 3000;
const NEURAL_RESET_MS = 3200;
const MAX_GIST_HISTORY = 12;
const MAX_CAPTION_ENTRIES = 14;

const LANGUAGE_CYCLE: LanguageMode[] = ['en', 'hi', 'mr', 'bn'];

const JURY_DEMO_SCRIPTS: Record<
  '1' | '2' | '3' | '4',
  { sourceLang: LangCode; text: string }
> = {
  '1': {
    sourceLang: 'EN',
    text: 'I am heading to the medical store now and I will bring your evening blood pressure tablets by 7 PM.',
  },
  '2': {
    sourceLang: 'HI',
    text: 'Aaj shaam ko chacha aur bua chai pe aa rahe hain, toh hum sab 6 baje hall mein milenge.',
  },
  '3': {
    sourceLang: 'MR',
    text: 'Aaji, aaj sandhyakali doctorankade jaycha ahe, saha vajta tayar raha.',
  },
  '4': {
    sourceLang: 'BN',
    text: 'Thamma, bikal chhotay mashi aschhe, oshudh-ta chaa-er por kheye niyo.',
  },
};

interface SpeculativeEntry {
  seq: number;
  controller: AbortController;
  status: 'pending' | 'resolved' | 'empty' | 'error';
  gist: string | null;
  detectedLang: LangCode | null;
  errorToast: string | null;
  committed: boolean;
}

const IDLE_VISUALIZER_STATE: LiveAudioVisualizerState = {
  analyser: null,
  rms: 0,
  vadState: 'IDLE',
  micEnabled: false,
};

const INITIAL_DOORBELL: DoorbellState = {
  active: false,
  triggeredAt: 0,
  snapshotDataUrl: null,
  visitorKnown: false,
  visitorName: '',
  visitorRelation: '',
  holdProgress: 0,
  holdSeconds: 0,
  cancelNotice: false,
  unlocked: false,
};

const INITIAL_NEURAL_EVENT: NeuralBandEvent = {
  id: 0,
  kind: 'idle',
  label: 'sEMG READY • PINCH / SWIPE / FLICK',
};

function normalizeLangCode(raw: unknown): LangCode | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'EN' || upper === 'HI' || upper === 'MR' || upper === 'BN') {
    return upper;
  }
  return null;
}

export default function App() {
  const [hasStarted, setHasStarted] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [audioOnlyMode, setAudioOnlyMode] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);

  // Output defaults: English display language, High-Contrast Amber Gist Mode
  const [languageMode, setLanguageMode] = useState<LanguageMode>('en');
  const [detectedLang, setDetectedLang] = useState<LangCode>('EN');
  const [captionMode, setCaptionMode] = useState<CaptionMode>('gist');
  const [highContrast, setHighContrast] = useState(true);
  const [glassesPov, setGlassesPov] = useState(false);
  const [cleanPov, setCleanPov] = useState(false);

  const [micEnabled, setMicEnabled] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>(() => loadFamilyCircle());
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [faceSummary, setFaceSummary] = useState<FaceSummaryState>({
    totalFaces: 0,
    primaryFace: null,
  });

  // In-lens conversation state
  const [activeGist, setActiveGist] = useState<GistEntry | null>(null);
  const [gistHistory, setGistHistory] = useState<GistEntry[]>([]);
  const [captionEntries, setCaptionEntries] = useState<CaptionEntry[]>([]);
  const [liveCaptionDraft, setLiveCaptionDraft] = useState('');

  // Smart Doorbell + 2-Step Unlock Modal state
  const [doorbell, setDoorbell] = useState<DoorbellState>(INITIAL_DOORBELL);
  // Meta Neural Band telemetry state
  const [neuralEvent, setNeuralEvent] = useState<NeuralBandEvent>(INITIAL_NEURAL_EVENT);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioEngineRef = useRef<LiveAudioEngine | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);

  const languageModeRef = useRef<LanguageMode>('en');
  const captionModeRef = useRef<CaptionMode>('gist');
  const familyMembersRef = useRef<FamilyMember[]>(familyMembers);
  const familyModalOpenRef = useRef(false);
  const faceSummaryRef = useRef<FaceSummaryState>(faceSummary);
  const doorbellRef = useRef<DoorbellState>(INITIAL_DOORBELL);

  const requestSeqRef = useRef(0);
  const latestDisplayedSeqRef = useRef(0);
  const entryIdRef = useRef(0);
  const neuralIdRef = useRef(0);
  const speculativeMapRef = useRef<Map<number, SpeculativeEntry>>(new Map());

  const captionCommitTimerRef = useRef<number | null>(null);
  const latestCaptionDraftRef = useRef('');
  const toastTimerRef = useRef<number | null>(null);
  const neuralResetTimerRef = useRef<number | null>(null);
  const cancelNoticeTimerRef = useRef<number | null>(null);
  const unlockReturnTimerRef = useRef<number | null>(null);

  // Smooth 2.0s Hold-Pinch RAF state
  const holdActiveRef = useRef(false);
  const holdStartMsRef = useRef(0);
  const holdRafRef = useRef(0);

  useEffect(() => {
    familyMembersRef.current = familyMembers;
  }, [familyMembers]);

  useEffect(() => {
    familyModalOpenRef.current = familyModalOpen;
  }, [familyModalOpen]);

  useEffect(() => {
    faceSummaryRef.current = faceSummary;
  }, [faceSummary]);

  useEffect(() => {
    doorbellRef.current = doorbell;
  }, [doorbell]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  const triggerNeuralEvent = useCallback(
    (
      kind: NeuralBandEvent['kind'],
      label: string,
      options?: { holdProgress?: number; persist?: boolean },
    ) => {
      if (neuralResetTimerRef.current !== null) {
        window.clearTimeout(neuralResetTimerRef.current);
        neuralResetTimerRef.current = null;
      }

      neuralIdRef.current += 1;
      setNeuralEvent({
        id: neuralIdRef.current,
        kind,
        label,
        holdProgress: options?.holdProgress,
      });

      if (!options?.persist) {
        neuralResetTimerRef.current = window.setTimeout(() => {
          setNeuralEvent(INITIAL_NEURAL_EVENT);
          neuralResetTimerRef.current = null;
        }, NEURAL_RESET_MS);
      }
    },
    [],
  );

  const handleAddFamilyMember = useCallback((member: FamilyMember) => {
    setFamilyMembers((prev) => {
      const next = [member, ...prev];
      saveFamilyCircle(next);
      return next;
    });
  }, []);

  const handleRemoveFamilyMember = useCallback((id: string) => {
    setFamilyMembers((prev) => {
      const next = prev.filter((m) => m.id !== id);
      saveFamilyCircle(next);
      return next;
    });
  }, []);

  const presentGist = useCallback((text: string, sourceLang?: LangCode | null, seq?: number) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (typeof seq === 'number') {
      if (seq < latestDisplayedSeqRef.current) return;
      latestDisplayedSeqRef.current = seq;
    }

    const lang = sourceLang ?? 'EN';
    if (sourceLang) {
      setDetectedLang(sourceLang);
    }

    entryIdRef.current += 1;
    const nextEntry: GistEntry = {
      id: entryIdRef.current,
      text: trimmed,
      sourceLang: lang,
    };

    setActiveGist(nextEntry);
    setGistHistory((prev) => [...prev, nextEntry].slice(-MAX_GIST_HISTORY));
  }, []);

  const appendCaptionLine = useCallback((text: string, sourceLang?: LangCode | null) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (sourceLang) {
      setDetectedLang(sourceLang);
    }

    entryIdRef.current += 1;
    const nextId = entryIdRef.current;
    setCaptionEntries((prev) => [...prev, { id: nextId, text: trimmed }].slice(-MAX_CAPTION_ENTRIES));
  }, []);

  const presentLiveCaptionStream = useCallback(
    (text: string, sourceLang?: LangCode | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (captionModeRef.current !== 'caption') return;

      if (sourceLang) {
        setDetectedLang(sourceLang);
      }

      latestCaptionDraftRef.current = trimmed;
      setLiveCaptionDraft(trimmed);

      if (captionCommitTimerRef.current !== null) {
        window.clearTimeout(captionCommitTimerRef.current);
      }

      captionCommitTimerRef.current = window.setTimeout(() => {
        const toCommit = latestCaptionDraftRef.current.trim();
        latestCaptionDraftRef.current = '';
        setLiveCaptionDraft('');
        if (toCommit) {
          appendCaptionLine(toCommit);
        }
        captionCommitTimerRef.current = null;
      }, CAPTION_COMMIT_IDLE_MS);
    },
    [appendCaptionLine],
  );

  // Sync refs, audio engine mode, and live WebSocket language
  useEffect(() => {
    languageModeRef.current = languageMode;
    if (liveWsRef.current && liveWsRef.current.readyState === WebSocket.OPEN) {
      liveWsRef.current.send(JSON.stringify({ type: 'lang', lang: languageMode }));
    }
  }, [languageMode]);

  useEffect(() => {
    captionModeRef.current = captionMode;
    audioEngineRef.current?.setMode(captionMode);
    if (captionCommitTimerRef.current !== null) {
      window.clearTimeout(captionCommitTimerRef.current);
      captionCommitTimerRef.current = null;
    }
    if (captionMode === 'gist' && latestCaptionDraftRef.current.trim()) {
      appendCaptionLine(latestCaptionDraftRef.current.trim());
      latestCaptionDraftRef.current = '';
      setLiveCaptionDraft('');
    }
  }, [captionMode, appendCaptionLine]);

  // Manage real-time Gemini Live WebSocket strictly while in Caption mode
  useEffect(() => {
    if (!hasStarted || captionMode !== 'caption') {
      if (liveWsRef.current) {
        liveWsRef.current.close();
        liveWsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/api/live-caption?lang=${encodeURIComponent(
        languageModeRef.current,
      )}`;
      const ws = new WebSocket(wsUrl);
      liveWsRef.current = ws;

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            text?: string;
            detectedLang?: string;
            message?: string;
          };
          if (msg.type === 'caption' && typeof msg.text === 'string' && msg.text.trim()) {
            presentLiveCaptionStream(msg.text, normalizeLangCode(msg.detectedLang));
          } else if (msg.type === 'error' && typeof msg.message === 'string') {
            showToast(msg.message);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (liveWsRef.current === ws) {
          liveWsRef.current = null;
        }
        if (!cancelled && captionModeRef.current === 'caption') {
          reconnectTimer = window.setTimeout(connect, 900);
        }
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (liveWsRef.current) {
        liveWsRef.current.close();
        liveWsRef.current = null;
      }
    };
  }, [hasStarted, captionMode, presentLiveCaptionStream, showToast]);

  // Audio -> /api/distill with AbortSignal for speculative pre-distillation
  const fetchDistilledGist = useCallback(
    async (
      wavBase64: string,
      signal: AbortSignal,
    ): Promise<{ gist: string | null; detectedLang: LangCode | null; errorToast: string | null }> => {
      try {
        const response = await fetch('/api/distill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            audioBase64: wavBase64,
            languageMode: languageModeRef.current,
            captionMode: 'gist',
          }),
        });

        const payload = (await response.json().catch(() => null)) as {
          gist?: string | null;
          detectedLang?: string;
          noSpeech?: boolean;
          error?: string;
        } | null;

        if (!response.ok) {
          if (response.status === 429) {
            return { gist: null, detectedLang: null, errorToast: 'Rate limit reached — retrying next turn' };
          }
          if (response.status === 400 || response.status === 401 || response.status === 403) {
            return {
              gist: null,
              detectedLang: null,
              errorToast: payload?.error || 'Invalid Gemini API key — check Settings > Secrets',
            };
          }
          if (response.status === 503) {
            return {
              gist: null,
              detectedLang: null,
              errorToast: payload?.error || 'Service busy — listening continues',
            };
          }
          return {
            gist: null,
            detectedLang: null,
            errorToast: payload?.error || 'Could not process speech — listening continues',
          };
        }

        if (payload && !payload.noSpeech && typeof payload.gist === 'string' && payload.gist.trim()) {
          return {
            gist: payload.gist.trim(),
            detectedLang: normalizeLangCode(payload.detectedLang),
            errorToast: null,
          };
        }
        return { gist: null, detectedLang: null, errorToast: null };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { gist: null, detectedLang: null, errorToast: null };
        }
        return { gist: null, detectedLang: null, errorToast: 'Network error — check internet' };
      }
    },
    [],
  );

  // Speculative pre-distill fired quietly at 680ms silence
  const handleSpeculativeTurn = useCallback(
    (turnId: number, wavBase64: string) => {
      if (captionModeRef.current !== 'gist') return;

      requestSeqRef.current += 1;
      const seq = requestSeqRef.current;
      const controller = new AbortController();

      const entry: SpeculativeEntry = {
        seq,
        controller,
        status: 'pending',
        gist: null,
        detectedLang: null,
        errorToast: null,
        committed: false,
      };
      speculativeMapRef.current.set(turnId, entry);

      void fetchDistilledGist(wavBase64, controller.signal).then(
        ({ gist, detectedLang: lang, errorToast }) => {
          const current = speculativeMapRef.current.get(turnId);
          if (!current || current.controller !== controller) return;

          if (current.committed) {
            setPendingCount((c) => Math.max(0, c - 1));
            speculativeMapRef.current.delete(turnId);
            if (errorToast) {
              showToast(errorToast);
            } else if (gist && captionModeRef.current === 'gist') {
              presentGist(gist, lang, current.seq);
            }
            return;
          }

          if (errorToast) {
            current.status = 'error';
            current.errorToast = errorToast;
          } else if (gist) {
            current.status = 'resolved';
            current.gist = gist;
            current.detectedLang = lang;
          } else {
            current.status = 'empty';
          }
        },
      );
    },
    [fetchDistilledGist, presentGist, showToast],
  );

  const handleSpeculativeCancel = useCallback((turnId: number) => {
    const entry = speculativeMapRef.current.get(turnId);
    if (!entry) return;
    entry.controller.abort();
    if (entry.committed && entry.status === 'pending') {
      setPendingCount((c) => Math.max(0, c - 1));
    }
    speculativeMapRef.current.delete(turnId);
  }, []);

  const handleCommitTurn = useCallback(
    (turnId: number, fallbackWavBase64: string | null) => {
      if (captionModeRef.current !== 'gist') return;

      const existing = speculativeMapRef.current.get(turnId);
      if (existing) {
        if (existing.status === 'resolved') {
          speculativeMapRef.current.delete(turnId);
          if (existing.gist) {
            presentGist(existing.gist, existing.detectedLang, existing.seq);
          }
          return;
        }
        if (existing.status === 'empty') {
          speculativeMapRef.current.delete(turnId);
          return;
        }
        if (existing.status === 'error') {
          speculativeMapRef.current.delete(turnId);
          if (existing.errorToast) showToast(existing.errorToast);
          return;
        }
        existing.committed = true;
        setPendingCount((c) => c + 1);
        return;
      }

      if (!fallbackWavBase64) return;
      requestSeqRef.current += 1;
      const seq = requestSeqRef.current;
      const controller = new AbortController();

      setPendingCount((c) => c + 1);
      void fetchDistilledGist(fallbackWavBase64, controller.signal).then(
        ({ gist, detectedLang: lang, errorToast }) => {
          setPendingCount((c) => Math.max(0, c - 1));
          if (errorToast) {
            showToast(errorToast);
          } else if (gist && captionModeRef.current === 'gist') {
            presentGist(gist, lang, seq);
          }
        },
      );
    },
    [fetchDistilledGist, presentGist, showToast],
  );

  const forwardLivePcmChunk = useCallback((pcm16Base64: string) => {
    const ws = liveWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'audio', data: pcm16Base64 }));
    }
  }, []);

  // =========================================================================
  // SMART DOORBELL + 2-STEP COARSE UNLOCK STATE MACHINE
  // =========================================================================
  const stopHoldLoop = useCallback(() => {
    holdActiveRef.current = false;
    if (holdRafRef.current) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = 0;
    }
  }, []);

  const dismissDoorbell = useCallback(
    (showFlickTelemetry = false) => {
      stopHoldLoop();
      if (cancelNoticeTimerRef.current !== null) {
        window.clearTimeout(cancelNoticeTimerRef.current);
        cancelNoticeTimerRef.current = null;
      }
      if (unlockReturnTimerRef.current !== null) {
        window.clearTimeout(unlockReturnTimerRef.current);
        unlockReturnTimerRef.current = null;
      }
      setDoorbell((prev) => ({
        ...prev,
        active: false,
        holdProgress: 0,
        holdSeconds: 0,
        cancelNotice: false,
        unlocked: false,
      }));
      if (showFlickTelemetry) {
        triggerNeuralEvent('flick', 'WRIST FLICK → DISMISS');
      }
    },
    [stopHoldLoop, triggerNeuralEvent],
  );

  const triggerDoorbell = useCallback(() => {
    stopHoldLoop();
    if (cancelNoticeTimerRef.current !== null) {
      window.clearTimeout(cancelNoticeTimerRef.current);
      cancelNoticeTimerRef.current = null;
    }
    if (unlockReturnTimerRef.current !== null) {
      window.clearTimeout(unlockReturnTimerRef.current);
      unlockReturnTimerRef.current = null;
    }

    const triggeredAt = Date.now();
    const video = videoRef.current;
    const snapshot = video && !audioOnlyMode ? capturePortraitFromVideo(video) : null;

    // Only show a name if the person is genuinely recognized from the local Close Family Circle
    const liveRecognized = faceSummaryRef.current.primaryFace;
    const initialKnown = Boolean(liveRecognized?.known && liveRecognized.name);
    const initialName = initialKnown && liveRecognized ? liveRecognized.name : '';
    const initialRelation = initialKnown && liveRecognized ? liveRecognized.relation : '';

    setDoorbell({
      active: true,
      triggeredAt,
      snapshotDataUrl: snapshot,
      visitorKnown: initialKnown,
      visitorName: initialName,
      visitorRelation: initialRelation,
      holdProgress: 0,
      holdSeconds: 0,
      cancelNotice: false,
      unlocked: false,
    });

    triggerNeuralEvent('haptic', '⚡ DOUBLE-PULSE HAPTIC (DOORBELL)');

    // If not yet matched and user has enrolled Family Circle members, verify snapshot cleanly
    const enrolled = familyMembersRef.current;
    if (!initialKnown && snapshot && enrolled.length > 0) {
      void fetch('/api/recognize-faces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          faces: [{ trackId: 1, imageBase64: snapshot }],
          family: enrolled.map((m) => ({
            id: m.id,
            name: m.name,
            relation: m.relation,
            imageBase64: m.photoDataUrl,
          })),
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            data: {
              matches?: Array<{ trackId: number; memberId: string | null; confidence: number }>;
            } | null,
          ) => {
            const matchedId = data?.matches?.[0]?.memberId;
            if (!matchedId) return;
            const member = familyMembersRef.current.find((m) => m.id === matchedId);
            if (!member) return;
            setDoorbell((prev) =>
              prev.active && prev.triggeredAt === triggeredAt
                ? {
                    ...prev,
                    visitorKnown: true,
                    visitorName: member.name,
                    visitorRelation: member.relation,
                  }
                : prev,
            );
          },
        )
        .catch(() => {});
    }
  }, [audioOnlyMode, stopHoldLoop, triggerNeuralEvent]);

  const toggleDoorbellVisitor = useCallback(() => {
    const enrolledFirst = familyMembersRef.current[0];
    if (!enrolledFirst) return;
    setDoorbell((prev) => {
      if (!prev.active || prev.unlocked) return prev;
      if (prev.visitorKnown) {
        return {
          ...prev,
          visitorKnown: false,
          visitorName: '',
          visitorRelation: '',
        };
      }
      return {
        ...prev,
        visitorKnown: true,
        visitorName: enrolledFirst.name,
        visitorRelation: enrolledFirst.relation,
      };
    });
  }, []);

  const completeDoorUnlock = useCallback(() => {
    stopHoldLoop();
    setDoorbell((prev) => ({
      ...prev,
      holdProgress: 1,
      holdSeconds: 2.0,
      cancelNotice: false,
      unlocked: true,
    }));
    triggerNeuralEvent('pinch', 'HOLD-PINCH COMPLETE → DOOR UNLOCKED');

    if (unlockReturnTimerRef.current !== null) {
      window.clearTimeout(unlockReturnTimerRef.current);
    }
    unlockReturnTimerRef.current = window.setTimeout(() => {
      dismissDoorbell(false);
    }, DOORBELL_UNLOCK_AUTO_RETURN_MS);
  }, [dismissDoorbell, stopHoldLoop, triggerNeuralEvent]);

  const startHoldPinch = useCallback(() => {
    const current = doorbellRef.current;
    if (!current.active || current.unlocked || holdActiveRef.current) return;

    if (cancelNoticeTimerRef.current !== null) {
      window.clearTimeout(cancelNoticeTimerRef.current);
      cancelNoticeTimerRef.current = null;
    }

    holdActiveRef.current = true;
    holdStartMsRef.current = performance.now();
    setDoorbell((prev) => ({ ...prev, cancelNotice: false }));

    const step = (nowMs: number) => {
      if (!holdActiveRef.current) return;
      const elapsedMs = Math.max(0, nowMs - holdStartMsRef.current);
      const progress = Math.min(1, elapsedMs / DOORBELL_HOLD_MS);
      const seconds = Math.min(2.0, elapsedMs / 1000);

      setDoorbell((prev) => ({
        ...prev,
        holdProgress: progress,
        holdSeconds: seconds,
        cancelNotice: false,
      }));

      triggerNeuralEvent('hold', `HOLD-PINCH (${seconds.toFixed(1)}s / 2.0s)`, {
        holdProgress: progress,
        persist: true,
      });

      if (elapsedMs >= DOORBELL_HOLD_MS) {
        completeDoorUnlock();
        return;
      }

      holdRafRef.current = requestAnimationFrame(step);
    };

    holdRafRef.current = requestAnimationFrame(step);
  }, [completeDoorUnlock, triggerNeuralEvent]);

  const endHoldPinch = useCallback(() => {
    if (!holdActiveRef.current) return;
    const elapsedMs = performance.now() - holdStartMsRef.current;
    stopHoldLoop();

    if (elapsedMs < DOORBELL_HOLD_MS && doorbellRef.current.active && !doorbellRef.current.unlocked) {
      setDoorbell((prev) => ({
        ...prev,
        holdProgress: 0,
        holdSeconds: 0,
        cancelNotice: true,
      }));
      triggerNeuralEvent('flick', 'RELEASED EARLY — UNLOCK CANCELLED');

      if (cancelNoticeTimerRef.current !== null) {
        window.clearTimeout(cancelNoticeTimerRef.current);
      }
      cancelNoticeTimerRef.current = window.setTimeout(() => {
        setDoorbell((prev) => ({ ...prev, cancelNotice: false }));
        cancelNoticeTimerRef.current = null;
      }, 1900);
    }
  }, [stopHoldLoop, triggerNeuralEvent]);

  // =========================================================================
  // JURY BACKUP DEMO HOTKEYS (1, 2, 3, 4) THROUGH LIVE GEMINI PIPELINE
  // =========================================================================
  const runJuryDemoScript = useCallback(
    async (key: '1' | '2' | '3' | '4') => {
      const sample = JURY_DEMO_SCRIPTS[key];
      if (!sample) return;

      if (doorbellRef.current.active) {
        dismissDoorbell(false);
      }

      setDetectedLang(sample.sourceLang);
      setPendingCount((c) => c + 1);

      try {
        const res = await fetch('/api/distill-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: sample.text,
            sourceLang: sample.sourceLang,
            languageMode: languageModeRef.current,
          }),
        });

        const payload = (await res.json().catch(() => null)) as {
          gist?: string;
          caption?: string;
          detectedLang?: string;
          error?: string;
        } | null;

        if (!res.ok || !payload) {
          showToast(payload?.error || 'Demo distillation failed — check API key');
          return;
        }

        const lang = normalizeLangCode(payload.detectedLang) ?? sample.sourceLang;
        if (captionModeRef.current === 'caption') {
          appendCaptionLine(payload.caption || payload.gist || sample.text, lang);
        } else {
          if (payload.gist) {
            presentGist(payload.gist, lang);
          }
          // Also quietly populate caption history so switching modes shows immediate contrast
          if (payload.caption) {
            appendCaptionLine(payload.caption, lang);
          }
        }
      } catch {
        showToast('Network error during jury demo distillation');
      } finally {
        setPendingCount((c) => Math.max(0, c - 1));
      }
    },
    [appendCaptionLine, dismissDoorbell, presentGist, showToast],
  );

  // =========================================================================
  // MODE & LANGUAGE SWITCH HANDLERS WITH NEURAL BAND FEEDBACK
  // =========================================================================
  const handleModeChange = useCallback(
    (nextMode: CaptionMode) => {
      setCaptionMode(nextMode);
      triggerNeuralEvent(
        'pinch',
        `SINGLE PINCH → ${nextMode === 'gist' ? 'GIST MODE' : 'CAPTION MODE'}`,
      );
    },
    [triggerNeuralEvent],
  );

  const handleLanguageChange = useCallback(
    (nextLang: LanguageMode) => {
      setLanguageMode(nextLang);
      triggerNeuralEvent('swipe', `SWIPE → OUTPUT LANG (${nextLang.toUpperCase()})`);
    },
    [triggerNeuralEvent],
  );

  // Global Keyboard Shortcuts (G, L, D, Enter hold, Esc, H, 1-4)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      // Esc closes Family Circle modal even while focused in an input
      if (e.key === 'Escape') {
        if (familyModalOpenRef.current) {
          e.preventDefault();
          setFamilyModalOpen(false);
          return;
        }
        if (doorbellRef.current.active) {
          e.preventDefault();
          dismissDoorbell(true);
        }
        return;
      }

      if (isTypingTarget(e.target) || familyModalOpenRef.current) return;

      // Hold Enter (2.0s) for Doorbell Coarse Unlock
      if (e.key === 'Enter' && doorbellRef.current.active && !doorbellRef.current.unlocked) {
        e.preventDefault();
        if (!e.repeat) {
          startHoldPinch();
        }
        return;
      }

      if (e.repeat) return;

      const lower = e.key.toLowerCase();

      if (lower === 'g') {
        e.preventDefault();
        const nextMode: CaptionMode = captionModeRef.current === 'gist' ? 'caption' : 'gist';
        setCaptionMode(nextMode);
        triggerNeuralEvent('pinch', 'SINGLE PINCH → MODE TOGGLE');
        return;
      }

      if (lower === 'l') {
        e.preventDefault();
        const idx = LANGUAGE_CYCLE.indexOf(languageModeRef.current);
        const nextLang = LANGUAGE_CYCLE[(idx + 1) % LANGUAGE_CYCLE.length];
        setLanguageMode(nextLang);
        triggerNeuralEvent('swipe', `SWIPE → OUTPUT LANG (${nextLang.toUpperCase()})`);
        return;
      }

      if (lower === 'd') {
        e.preventDefault();
        triggerDoorbell();
        return;
      }

      if (lower === 'v') {
        e.preventDefault();
        setGlassesPov((prev) => !prev);
        return;
      }

      if (lower === 'h') {
        e.preventDefault();
        setCleanPov((prev) => !prev);
        return;
      }

      if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
        e.preventDefault();
        void runJuryDemoScript(e.key);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && holdActiveRef.current) {
        e.preventDefault();
        endHoldPinch();
      }
    };

    const handleWindowBlur = () => {
      if (holdActiveRef.current) {
        endHoldPinch();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [
    dismissDoorbell,
    endHoldPinch,
    runJuryDemoScript,
    startHoldPinch,
    triggerDoorbell,
    triggerNeuralEvent,
  ]);

  // =========================================================================
  // CAMERA & AUDIO STARTUP (PRESERVED SINGLE-PERMISSION PIPELINE)
  // =========================================================================
  const attachVideoTrack = useCallback((track: MediaStreamTrack | null) => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (!track) {
      videoEl.srcObject = null;
      return;
    }

    videoEl.srcObject = new MediaStream([track]);
    void videoEl.play().catch(() => {});
  }, []);

  const refreshCameraCount = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      setHasMultipleCameras(videoInputs.length > 1);
    } catch {
      setHasMultipleCameras(false);
    }
  }, []);

  const handleStart = useCallback(async () => {
    if (isStarting) return;
    setIsStarting(true);

    let unlockedContext: AudioContext | undefined;
    try {
      unlockedContext = createUnlockedAudioContext();
    } catch {
      showToast('Web Audio API unavailable in this browser');
      setIsStarting(false);
      return;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        void unlockedContext.close();
        showToast('Camera & Mic API unavailable in this browser');
        setIsStarting(false);
        return;
      }

      let originalStream: MediaStream | undefined;
      let videoTrack: MediaStreamTrack | null = null;
      let audioTrack: MediaStreamTrack | null = null;
      let isAudioOnly = false;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        originalStream = stream;
        videoTrack = stream.getVideoTracks()[0] ?? null;
        audioTrack = stream.getAudioTracks()[0] ?? null;
      } catch (primaryErr) {
        const errName = primaryErr instanceof DOMException ? primaryErr.name : '';

        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          void unlockedContext.close();
          showToast('Camera/Mic blocked — allow access in browser bar');
          setIsStarting(false);
          return;
        }

        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          originalStream = audioStream;
          audioTrack = audioStream.getAudioTracks()[0] ?? null;
          isAudioOnly = true;
          showToast('Camera unavailable — audio-only simulator active');
        } catch (audioErr) {
          void unlockedContext.close();
          const audioErrName = audioErr instanceof DOMException ? audioErr.name : '';
          if (audioErrName === 'NotAllowedError' || audioErrName === 'PermissionDeniedError') {
            showToast('Camera/Mic blocked — allow access in browser bar');
          } else if (audioErrName === 'NotReadableError' || audioErrName === 'AbortError') {
            showToast('Camera or Mic is in use by another app');
          } else {
            showToast('Microphone unavailable — check device settings');
          }
          setIsStarting(false);
          return;
        }
      }

      if (!audioTrack) {
        void unlockedContext.close();
        showToast('No microphone track available');
        setIsStarting(false);
        return;
      }

      videoTrackRef.current = videoTrack;
      audioTrackRef.current = audioTrack;
      setAudioOnlyMode(isAudioOnly);
      setFacingMode('user');

      const engine = new LiveAudioEngine({
        onSpeculativeTurn: handleSpeculativeTurn,
        onSpeculativeCancel: handleSpeculativeCancel,
        onCommitTurn: handleCommitTurn,
        onLivePcmChunk: forwardLivePcmChunk,
      });
      await engine.start(audioTrack, unlockedContext, originalStream);
      engine.setMode(captionModeRef.current);
      engine.setMicEnabled(true);
      audioEngineRef.current = engine;

      setMicEnabled(true);
      setHasStarted(true);
      setIsStarting(false);

      if (videoTrack) {
        attachVideoTrack(videoTrack);
      }

      void refreshCameraCount();

      void fetch('/api/health')
        .then((res) => res.json())
        .then((health: { configured?: boolean }) => {
          if (health && health.configured === false) {
            showToast('Add GEMINI_API_KEY in Settings > Secrets for live gists');
          }
        })
        .catch(() => {});
    } catch {
      void unlockedContext.close();
      showToast('Could not initialize audio pipeline');
      setIsStarting(false);
    }
  }, [
    attachVideoTrack,
    forwardLivePcmChunk,
    handleCommitTurn,
    handleSpeculativeCancel,
    handleSpeculativeTurn,
    isStarting,
    refreshCameraCount,
    showToast,
  ]);

  useEffect(() => {
    if (hasStarted && videoTrackRef.current && !audioOnlyMode) {
      attachVideoTrack(videoTrackRef.current);
    }
  }, [hasStarted, audioOnlyMode, attachVideoTrack]);

  // Software-only mic mute toggle (never stops media tracks)
  const handleToggleMic = useCallback(() => {
    setMicEnabled((prev) => {
      const next = !prev;
      audioEngineRef.current?.setMicEnabled(next);
      if (!next && liveWsRef.current?.readyState === WebSocket.OPEN) {
        liveWsRef.current.send(JSON.stringify({ type: 'reset' }));
      }
      return next;
    });
  }, []);

  // Switch only video track without touching audio stream
  const handleSwitchCamera = useCallback(async () => {
    const nextFacing: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextFacing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      const nextVideoTrack = videoStream.getVideoTracks()[0] ?? null;
      if (!nextVideoTrack) return;

      videoTrackRef.current?.stop();
      videoTrackRef.current = nextVideoTrack;
      setFacingMode(nextFacing);
      setAudioOnlyMode(false);
      attachVideoTrack(nextVideoTrack);
    } catch {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: nextFacing,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        const nextVideoTrack = videoStream.getVideoTracks()[0] ?? null;
        if (!nextVideoTrack) return;

        videoTrackRef.current?.stop();
        videoTrackRef.current = nextVideoTrack;
        setFacingMode(nextFacing);
        setAudioOnlyMode(false);
        attachVideoTrack(nextVideoTrack);
      } catch {
        showToast('Could not switch camera');
      }
    }
  }, [attachVideoTrack, facingMode, showToast]);

  const getVisualizerState = useCallback((): LiveAudioVisualizerState => {
    if (!audioEngineRef.current) {
      return IDLE_VISUALIZER_STATE;
    }
    return audioEngineRef.current.getVisualizerState();
  }, []);

  useEffect(() => {
    return () => {
      stopHoldLoop();
      if (captionCommitTimerRef.current !== null) window.clearTimeout(captionCommitTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (neuralResetTimerRef.current !== null) window.clearTimeout(neuralResetTimerRef.current);
      if (cancelNoticeTimerRef.current !== null) window.clearTimeout(cancelNoticeTimerRef.current);
      if (unlockReturnTimerRef.current !== null) window.clearTimeout(unlockReturnTimerRef.current);
      for (const entry of speculativeMapRef.current.values()) {
        entry.controller.abort();
      }
      speculativeMapRef.current.clear();
      liveWsRef.current?.close();
      audioEngineRef.current?.stop();
      videoTrackRef.current?.stop();
      audioTrackRef.current?.stop();
    };
  }, [stopHoldLoop]);

  return (
    <main
      className={`relative h-dvh w-screen overflow-hidden select-none transition-colors duration-300 ${
        glassesPov ? 'flex items-center justify-center bg-black' : 'bg-[#06080c]'
      }`}
      aria-label="Meta Ray-Ban Display — Right-Eye HUD Ergonomics Simulator"
    >
      {/* Unified Optical Stage: full-bleed widescreen POV or centered 16:9 spectacles POV over pure black */}
      <div
        ref={stageRef}
        className={
          glassesPov
            ? `relative aspect-[16/9] overflow-hidden bg-black transition-all duration-300 ${
                cleanPov
                  ? 'w-[min(98vw,calc(94vh*16/9))]'
                  : 'w-[min(95vw,calc(82vh*16/9))] -translate-y-[3.5vh]'
              }`
            : 'relative h-full w-full overflow-hidden'
        }
      >
        {/* Live First-Person POV Camera Feed */}
        <video
          id="webcamVideo"
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover transition-opacity duration-300 ${
            audioOnlyMode ? 'opacity-0' : 'opacity-100'
          } ${facingMode === 'user' ? '-scale-x-100' : 'scale-x-100'}`}
        />

        {/* Ambient Optical Studio Backdrop when Pre-Start or Audio-Only */}
        {(audioOnlyMode || !hasStarted) && (
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_35%_42%,rgba(16,28,44,0.92),rgba(6,8,12,1)_76%)]"
            aria-hidden="true"
          />
        )}

        {/* Subtle Optical Depth Vignette (only in full-bleed POV; spectacles mode uses its own lens edge vignette) */}
        {!glassesPov && (
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent via-35% to-black/22"
            aria-hidden="true"
          />
        )}

        {/* Active Stage Overlays (Face Tracking, Spectacles Mask, and Right-Eye Waveguide) */}
        {hasStarted && (
          <>
            {/* Multi-Face Corner Brackets aligned to the exact video stage */}
            <PovFaceOverlay
              videoRef={videoRef}
              viewportRef={stageRef}
              mirrored={facingMode === 'user'}
              audioOnlyMode={audioOnlyMode}
              familyMembers={familyMembers}
              getVisualizerState={getVisualizerState}
              onFaceSummaryChange={setFaceSummary}
            />

            {/* First-Person Wayfarer Spectacles Mask & Sculpted Frame (pure black surround outside lenses) */}
            {glassesPov && (
              <GlassesFrameOverlay
                highContrast={highContrast}
                doorbellActive={doorbell.active}
              />
            )}

            {/* Strictly Constrained 1:1 600x600px Right-Eye Waveguide HUD (projected inside right lens in Glasses POV) */}
            <RightEyeWaveguide
              captionMode={captionMode}
              languageMode={languageMode}
              detectedLang={detectedLang}
              highContrast={highContrast}
              cleanPov={cleanPov}
              glassesPov={glassesPov}
              audioOnlyMode={audioOnlyMode}
              isDistilling={captionMode === 'gist' && pendingCount > 0}
              faceSummary={faceSummary}
              activeGist={activeGist}
              gistHistory={gistHistory}
              captionEntries={captionEntries}
              liveCaptionDraft={liveCaptionDraft}
              doorbell={doorbell}
              getVisualizerState={getVisualizerState}
            />
          </>
        )}
      </div>

      {/* Top-Left Subtle Simulator Identifier (Hidden in Clean POV mode) */}
      {hasStarted && !cleanPov && (
        <div className="pointer-events-none fixed top-4 left-5 z-20 flex items-center gap-2 rounded-full border border-white/12 bg-[#060a12]/70 px-3 py-1.5 backdrop-blur-md">
          <Glasses className="h-3.5 w-3.5 text-cyan-300" />
          <span className="font-hud-mono text-[10px] font-semibold tracking-[0.12em] text-white/82 uppercase">
            {glassesPov
              ? 'META RAY-BAN DISPLAY • SPECTACLES POV'
              : 'META RAY-BAN DISPLAY • ERGONOMICS SIMULATOR'}
          </span>
        </div>
      )}

      {/* Non-Intrusive Top Center Toast */}
      {toastMessage && (
        <div
          className="pointer-events-none fixed top-4 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-full border border-cyan-300/26 bg-[#050912]/88 px-4 py-2 text-center text-[12.5px] font-medium text-white/95 shadow-[0_10px_28px_rgba(0,0,0,0.68)] backdrop-blur-xl"
          role="alert"
        >
          {toastMessage}
        </div>
      )}

      {/* Minimal Start Overlay (Single Camera & Mic Permission Prompt) */}
      {!hasStarted && (
        <div className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-[#06080e]/74 px-6 text-center backdrop-blur-xl">
          <div className="mb-5 flex items-center gap-2 rounded-full border border-cyan-300/28 bg-cyan-500/10 px-3.5 py-1.5">
            <Glasses className="h-4 w-4 text-cyan-300" />
            <span className="font-hud-mono text-[10.5px] font-semibold tracking-[0.14em] text-cyan-200 uppercase">
              RIGHT-EYE WAVEGUIDE • 600×600px • 20° FOV
            </span>
          </div>

          <h1 className="font-waveguide text-[clamp(24px,3vw,36px)] font-extrabold tracking-tight text-white">
            Meta Ray-Ban Display Simulator
          </h1>
          <p className="mt-2 max-w-md text-[14px] leading-relaxed text-white/62">
            Widescreen first-person POV with a constrained monocular right-eye waveguide HUD for
            multilingual Live Gist, Caption comparison, and 2-step Doorbell ergonomics.
          </p>

          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={isStarting}
            className="font-waveguide mt-7 flex min-h-[52px] items-center gap-2.5 rounded-full bg-white px-8 py-3.5 text-[15px] font-bold text-zinc-950 shadow-[0_14px_40px_rgba(0,0,0,0.55)] transition-all duration-150 hover:bg-cyan-50 active:scale-[0.97] disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Play className="h-[18px] w-[18px] fill-zinc-950" />
            <span>{isStarting ? 'Starting Simulator...' : 'Start Camera & Mic'}</span>
          </button>

          <p className="font-hud-mono mt-3 text-[11px] tracking-[0.06em] text-white/48">
            Requests camera &amp; mic once • Auto-listens EN • HI • MR • BN
          </p>
        </div>
      )}

      {/* External Simulator Controls & Telemetry (Outside the Optical Lenses) */}
      {hasStarted && (
        <>
          {/* Bottom-Left Meta Neural Band Telemetry Widget */}
          <NeuralBandWidget event={neuralEvent} hidden={cleanPov} />

          {/* Bottom-Center External Simulator Control Dock */}
          <CompanionControlDock
            hidden={cleanPov}
            captionMode={captionMode}
            onCaptionModeChange={handleModeChange}
            languageMode={languageMode}
            onLanguageChange={handleLanguageChange}
            micEnabled={micEnabled}
            onToggleMic={handleToggleMic}
            isDistilling={captionMode === 'gist' && pendingCount > 0}
            getVisualizerState={getVisualizerState}
            familyCount={familyMembers.length}
            onOpenFamilyCircle={() => setFamilyModalOpen(true)}
            hasMultipleCameras={hasMultipleCameras}
            onSwitchCamera={() => void handleSwitchCamera()}
            highContrast={highContrast}
            onToggleHighContrast={() => setHighContrast((prev) => !prev)}
            doorbell={doorbell}
            onTriggerDoorbell={triggerDoorbell}
            onToggleDoorbellVisitor={toggleDoorbellVisitor}
            onStartHoldPinch={startHoldPinch}
            onEndHoldPinch={endHoldPinch}
            glassesPov={glassesPov}
            onToggleGlassesPov={() => setGlassesPov((prev) => !prev)}
            onToggleCleanPov={() => setCleanPov((prev) => !prev)}
          />

          {/* Close Family Circle Local Enrollment Modal */}
          <FamilyCircleModal
            open={familyModalOpen}
            onClose={() => setFamilyModalOpen(false)}
            members={familyMembers}
            onAddMember={handleAddFamilyMember}
            onRemoveMember={handleRemoveFamilyMember}
            videoRef={videoRef}
            audioOnlyMode={audioOnlyMode}
          />
        </>
      )}
    </main>
  );
}
