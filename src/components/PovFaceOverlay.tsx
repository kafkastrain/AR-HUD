import { RefObject, useEffect, useRef } from 'react';
import { LiveAudioVisualizerState } from '../audio/liveAudioEngine';
import { FamilyMember } from '../family/familyStore';
import { FaceSummaryState } from '../types/hud';
import { cropFaceFromVideo, SpatialFaceTracker, TrackedFace } from '../vision/faceTracker';

interface PovFaceOverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  viewportRef: RefObject<HTMLElement | null>;
  mirrored: boolean;
  audioOnlyMode: boolean;
  familyMembers: FamilyMember[];
  getVisualizerState: () => LiveAudioVisualizerState;
  onFaceSummaryChange: (summary: FaceSummaryState) => void;
}

const MAX_FACE_SLOTS = 4;
const RECOGNIZE_RETRY_COOLDOWN_MS = 4800;

interface MatchedIdentity {
  memberId: string;
  name: string;
  relation: string;
  recognizedAt: number;
}

export function PovFaceOverlay({
  videoRef,
  viewportRef,
  mirrored,
  audioOnlyMode,
  familyMembers,
  getVisualizerState,
  onFaceSummaryChange,
}: PovFaceOverlayProps) {
  const reticleRefs = useRef<(HTMLDivElement | null)[]>([]);
  const trackerRef = useRef<SpatialFaceTracker | null>(null);

  const mirroredRef = useRef(mirrored);
  const audioOnlyRef = useRef(audioOnlyMode);
  const familyMembersRef = useRef<FamilyMember[]>(familyMembers);
  const onFaceSummaryChangeRef = useRef(onFaceSummaryChange);

  const recognizedMapRef = useRef<Map<number, MatchedIdentity>>(new Map());
  const trackFirstSeenRef = useRef<Map<number, number>>(new Map());
  const trackLastAttemptRef = useRef<Map<number, number>>(new Map());
  const recognizeInFlightRef = useRef(false);
  const latestTracksRef = useRef<TrackedFace[]>([]);
  const lastSummaryKeyRef = useRef<string>('');

  useEffect(() => {
    mirroredRef.current = mirrored;
  }, [mirrored]);

  useEffect(() => {
    audioOnlyRef.current = audioOnlyMode;
  }, [audioOnlyMode]);

  useEffect(() => {
    onFaceSummaryChangeRef.current = onFaceSummaryChange;
  }, [onFaceSummaryChange]);

  useEffect(() => {
    familyMembersRef.current = familyMembers;
    recognizedMapRef.current.clear();
    trackLastAttemptRef.current.clear();
  }, [familyMembers]);

  // Emit face summary into the Right-Eye Waveguide identity anchor only when state changes
  const emitSummary = (faces: TrackedFace[]) => {
    let summary: FaceSummaryState;
    if (faces.length === 0) {
      summary = { totalFaces: 0, primaryFace: null };
    } else {
      const primaryTrack = faces[0];
      const matchedPrimary = recognizedMapRef.current.get(primaryTrack.trackId);
      if (matchedPrimary) {
        summary = {
          totalFaces: faces.length,
          primaryFace: {
            known: true,
            memberId: matchedPrimary.memberId,
            name: matchedPrimary.name,
            relation: matchedPrimary.relation,
            recognizedAt: matchedPrimary.recognizedAt,
          },
        };
      } else {
        let fallbackMatch: MatchedIdentity | null = null;
        for (const f of faces) {
          const hit = recognizedMapRef.current.get(f.trackId);
          if (hit) {
            fallbackMatch = hit;
            break;
          }
        }
        if (fallbackMatch) {
          summary = {
            totalFaces: faces.length,
            primaryFace: {
              known: true,
              memberId: fallbackMatch.memberId,
              name: fallbackMatch.name,
              relation: fallbackMatch.relation,
              recognizedAt: fallbackMatch.recognizedAt,
            },
          };
        } else {
          summary = {
            totalFaces: faces.length,
            primaryFace: {
              known: false,
              name: 'UNKNOWN PERSON',
              relation: '',
            },
          };
        }
      }
    }

    const key = `${summary.totalFaces}|${summary.primaryFace?.known ?? 'none'}|${summary.primaryFace?.memberId ?? ''}|${summary.primaryFace?.recognizedAt ?? 0}`;
    if (key !== lastSummaryKeyRef.current) {
      lastSummaryKeyRef.current = key;
      onFaceSummaryChangeRef.current(summary);
    }
  };

  // Background Family Circle matching loop against local enrolled profiles via /api/recognize-faces
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = performance.now();
      const family = familyMembersRef.current;
      const video = videoRef.current;

      if (
        family.length === 0 ||
        audioOnlyRef.current ||
        !video ||
        recognizeInFlightRef.current
      ) {
        return;
      }

      const tracks = latestTracksRef.current;
      if (tracks.length === 0) return;

      const candidates = tracks.filter((t) => {
        if (recognizedMapRef.current.has(t.trackId)) return false;
        const firstSeen = trackFirstSeenRef.current.get(t.trackId) ?? now;
        if (now - firstSeen < 350) return false;
        const lastAttempt = trackLastAttemptRef.current.get(t.trackId) ?? 0;
        return now - lastAttempt >= RECOGNIZE_RETRY_COOLDOWN_MS;
      });

      if (candidates.length === 0) return;

      const croppedFaces: Array<{ trackId: number; imageBase64: string }> = [];
      for (const face of candidates) {
        const b64 = cropFaceFromVideo(video, face.rawBox);
        if (b64) {
          croppedFaces.push({ trackId: face.trackId, imageBase64: b64 });
          trackLastAttemptRef.current.set(face.trackId, now);
        }
      }

      if (croppedFaces.length === 0) return;

      recognizeInFlightRef.current = true;
      void fetch('/api/recognize-faces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          faces: croppedFaces,
          family: family.map((m) => ({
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
            if (!data?.matches) return;
            const memberById = new Map(familyMembersRef.current.map((m) => [m.id, m]));
            const recognizedNow = Date.now();
            let updated = false;

            for (const match of data.matches) {
              if (!match.memberId) continue;
              const member = memberById.get(match.memberId);
              if (!member) continue;
              recognizedMapRef.current.set(match.trackId, {
                memberId: member.id,
                name: member.name,
                relation: member.relation,
                recognizedAt: recognizedNow,
              });
              updated = true;
            }

            if (updated) {
              emitSummary(latestTracksRef.current);
            }
          },
        )
        .catch(() => {})
        .finally(() => {
          recognizeInFlightRef.current = false;
        });
    }, 240);

    return () => window.clearInterval(interval);
  }, [videoRef]);

  // 60fps multi-face tracking with clean corner-bracket overlays (no text labels on brackets)
  useEffect(() => {
    const tracker = new SpatialFaceTracker();
    trackerRef.current = tracker;
    void tracker.init();

    let rafId = 0;

    const tick = (nowMs: number) => {
      const viewport = viewportRef.current;
      const video = videoRef.current;

      if (viewport) {
        const cw = viewport.clientWidth;
        const ch = viewport.clientHeight;
        const faces = audioOnlyRef.current
          ? []
          : tracker.update(video, viewport, mirroredRef.current, nowMs);

        latestTracksRef.current = faces;

        const activeIds = new Set<number>();
        for (const face of faces) {
          activeIds.add(face.trackId);
          if (!trackFirstSeenRef.current.has(face.trackId)) {
            trackFirstSeenRef.current.set(face.trackId, nowMs);
          }
        }
        for (const id of Array.from(trackFirstSeenRef.current.keys())) {
          if (!activeIds.has(id)) {
            trackFirstSeenRef.current.delete(id);
            trackLastAttemptRef.current.delete(id);
            recognizedMapRef.current.delete(id);
          }
        }

        emitSummary(faces);

        const { vadState, micEnabled } = getVisualizerState();
        const isSpeaking = micEnabled && vadState === 'SPEAKING';

        for (let i = 0; i < MAX_FACE_SLOTS; i++) {
          const reticleEl = reticleRefs.current[i];
          if (!reticleEl) continue;

          const face = faces[i];
          if (face) {
            const rx = face.x * cw;
            const ry = face.y * ch;
            const rw = face.width * cw;
            const rh = face.height * ch;
            const isPrimary = i === 0;
            const opacity = isPrimary && isSpeaking ? 0.62 : isPrimary ? 0.38 : 0.25;

            reticleEl.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0)`;
            reticleEl.style.width = `${rw.toFixed(1)}px`;
            reticleEl.style.height = `${rh.toFixed(1)}px`;
            reticleEl.style.opacity = opacity.toFixed(2);
          } else {
            reticleEl.style.opacity = '0';
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      tracker.dispose();
      trackerRef.current = null;
    };
  }, [getVisualizerState, videoRef, viewportRef]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
      {Array.from({ length: MAX_FACE_SLOTS }).map((_, idx) => (
        <div
          key={`pov-reticle-${idx}`}
          ref={(el) => {
            reticleRefs.current[idx] = el;
          }}
          className="absolute top-0 left-0 opacity-0 transition-opacity duration-150 will-change-transform"
        >
          <span className="absolute top-0 left-0 h-3.5 w-3.5 border-t-[1.5px] border-l-[1.5px] border-cyan-300/75 shadow-[0_0_6px_rgba(34,211,238,0.45)]" />
          <span className="absolute top-0 right-0 h-3.5 w-3.5 border-t-[1.5px] border-r-[1.5px] border-cyan-300/75 shadow-[0_0_6px_rgba(34,211,238,0.45)]" />
          <span className="absolute bottom-0 left-0 h-3.5 w-3.5 border-b-[1.5px] border-l-[1.5px] border-cyan-300/75 shadow-[0_0_6px_rgba(34,211,238,0.45)]" />
          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 border-b-[1.5px] border-r-[1.5px] border-cyan-300/75 shadow-[0_0_6px_rgba(34,211,238,0.45)]" />
        </div>
      ))}
    </div>
  );
}
