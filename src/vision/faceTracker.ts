import { FaceDetector as MpFaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';

export interface RawPixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TrackedFace {
  trackId: number;
  /** Normalized [0..1] within the rendered viewport container */
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  bottomY: number;
  /** Raw video pixel bounding box for crisp face cropping */
  rawBox: RawPixelBox;
  lastSeenMs: number;
}

interface NativeFaceDetectorResult {
  boundingBox: DOMRectReadOnly;
}

interface NativeFaceDetectorInstance {
  detect(image: HTMLVideoElement): Promise<NativeFaceDetectorResult[]>;
}

interface WindowWithNativeFaceDetector extends Window {
  FaceDetector?: new (options?: {
    fastMode?: boolean;
    maxDetectedFaces?: number;
  }) => NativeFaceDetectorInstance;
}

const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const BLAZEFACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const MAX_TRACKED_FACES = 4;
const SMOOTHING_ALPHA = 0.26;
const FACE_HOLD_MS = 1200;
const DETECT_INTERVAL_MS = 60; // ~16-18 Hz detection, 60fps interpolated rendering

/**
 * Crops a single detected face from the live video element with generous head/hair/chin
 * padding and encodes it as a compact 224x224 JPEG Base64 string for Family Circle matching.
 */
export function cropFaceFromVideo(
  video: HTMLVideoElement,
  rawBox: RawPixelBox,
  size = 224,
): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const padX = rawBox.width * 0.34;
  const padTop = rawBox.height * 0.42;
  const padBottom = rawBox.height * 0.28;

  const sx = Math.max(0, rawBox.x - padX);
  const sy = Math.max(0, rawBox.y - padTop);
  const ex = Math.min(vw, rawBox.x + rawBox.width + padX);
  const ey = Math.min(vh, rawBox.y + rawBox.height + padBottom);
  const sw = Math.max(24, ex - sx);
  const sh = Math.max(24, ey - sy);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Preserve aspect ratio within square crop
  const side = Math.max(sw, sh);
  const cx = sx + sw / 2;
  const cy = sy + sh / 2;
  const cropX = Math.max(0, Math.min(vw - side, cx - side / 2));
  const cropY = Math.max(0, Math.min(vh - side, cy - side / 2));
  const cropW = Math.min(side, vw - cropX);
  const cropH = Math.min(side, vh - cropY);

  ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, size, size);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return dataUrl.replace(/^data:image\/\w+;base64,/, '');
}

export class SpatialFaceTracker {
  private mpDetector: MpFaceDetector | null = null;
  private nativeDetector: NativeFaceDetectorInstance | null = null;
  private initStarted = false;
  private mpFailed = false;

  private sampleCanvas: HTMLCanvasElement | null = null;
  private sampleCtx: CanvasRenderingContext2D | null = null;

  private lastDetectMs = 0;
  private lastVideoTime = -1;
  private nativeDetectInFlight = false;
  private latestRawBoxes: RawPixelBox[] = [];
  private latestRawSeenMs = 0;

  private nextTrackId = 1;
  private tracks: TrackedFace[] = [];

  public async init(): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;

    const win = window as WindowWithNativeFaceDetector;
    if (typeof win.FaceDetector === 'function') {
      try {
        this.nativeDetector = new win.FaceDetector({
          fastMode: true,
          maxDetectedFaces: MAX_TRACKED_FACES,
        });
      } catch {
        this.nativeDetector = null;
      }
    }

    try {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      this.mpDetector = await MpFaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: BLAZEFACE_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.48,
      });
    } catch {
      try {
        const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
        this.mpDetector = await MpFaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: BLAZEFACE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.48,
        });
      } catch {
        this.mpFailed = true;
      }
    }
  }

  private projectToContainer(
    box: RawPixelBox,
    videoWidth: number,
    videoHeight: number,
    containerWidth: number,
    containerHeight: number,
    mirrored: boolean,
  ): Omit<TrackedFace, 'trackId' | 'lastSeenMs'> {
    const scale = Math.max(containerWidth / videoWidth, containerHeight / videoHeight);
    const renderedW = videoWidth * scale;
    const renderedH = videoHeight * scale;
    const offsetX = (containerWidth - renderedW) / 2;
    const offsetY = (containerHeight - renderedH) / 2;

    const rawX = box.x * scale + offsetX;
    const rawY = box.y * scale + offsetY;
    const pw = box.width * scale;
    const ph = box.height * scale;

    const finalX = mirrored ? containerWidth - (rawX + pw) : rawX;

    const nx = Math.max(0.02, Math.min(0.94, finalX / containerWidth));
    const ny = Math.max(0.03, Math.min(0.85, rawY / containerHeight));
    const nw = Math.max(0.1, Math.min(0.88, pw / containerWidth));
    const nh = Math.max(0.1, Math.min(0.75, ph / containerHeight));

    return {
      x: nx,
      y: ny,
      width: nw,
      height: nh,
      centerX: Math.max(0.06, Math.min(0.94, nx + nw / 2)),
      bottomY: Math.max(0.12, Math.min(0.84, ny + nh)),
      rawBox: box,
    };
  }

  private detectSkinFallback(video: HTMLVideoElement): RawPixelBox[] {
    const sw = 80;
    const sh = 60;
    if (!this.sampleCanvas) {
      this.sampleCanvas = document.createElement('canvas');
      this.sampleCanvas.width = sw;
      this.sampleCanvas.height = sh;
      this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.sampleCtx) return [];

    this.sampleCtx.drawImage(video, 0, 0, sw, sh);
    const { data } = this.sampleCtx.getImageData(0, 0, sw, sh);

    let sumX = 0;
    let sumY = 0;
    let count = 0;
    let minX = sw;
    let maxX = 0;
    let minY = sh;
    let maxY = 0;

    const yLimit = Math.floor(sh * 0.78);
    for (let y = 2; y < yLimit; y++) {
      for (let x = 4; x < sw - 4; x++) {
        const idx = (y * sw + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const yLum = 0.299 * r + 0.587 * g + 0.114 * b;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

        if (yLum > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
          sumX += x;
          sumY += y;
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (count < 55) return [];

    const cx = sumX / count;
    const cy = sumY / count;
    const boxW = Math.max(14, Math.min(34, (maxX - minX) * 0.72));
    const boxH = Math.max(18, Math.min(38, boxW * 1.22));
    const scaleX = video.videoWidth / sw;
    const scaleY = video.videoHeight / sh;

    return [
      {
        x: Math.max(0, (cx - boxW / 2) * scaleX),
        y: Math.max(0, (cy - boxH * 0.48) * scaleY),
        width: boxW * scaleX,
        height: boxH * scaleY,
      },
    ];
  }

  /**
   * Updates multi-face tracking and returns up to 4 smoothly tracked faces
   * sorted with the largest/most prominent face first.
   */
  public update(
    video: HTMLVideoElement | null,
    container: HTMLElement | null,
    mirrored: boolean,
    nowMs: number,
  ): TrackedFace[] {
    if (
      !video ||
      !container ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0 ||
      container.clientWidth === 0 ||
      container.clientHeight === 0
    ) {
      this.tracks = this.tracks.filter((t) => nowMs - t.lastSeenMs <= FACE_HOLD_MS);
      return this.tracks;
    }

    if (nowMs - this.lastDetectMs >= DETECT_INTERVAL_MS && video.currentTime !== this.lastVideoTime) {
      this.lastDetectMs = nowMs;
      this.lastVideoTime = video.currentTime;

      if (this.mpDetector) {
        try {
          const result = this.mpDetector.detectForVideo(video, nowMs);
          const boxes: RawPixelBox[] = [];
          for (const det of result.detections ?? []) {
            const bb = det.boundingBox;
            if (!bb || bb.width < 20 || bb.height < 20) continue;
            boxes.push({
              x: bb.originX,
              y: bb.originY,
              width: bb.width,
              height: bb.height,
            });
          }
          boxes.sort((a, b) => b.width * b.height - a.width * a.height);
          this.latestRawBoxes = boxes.slice(0, MAX_TRACKED_FACES);
          if (this.latestRawBoxes.length > 0) {
            this.latestRawSeenMs = nowMs;
          }
        } catch {
          // Ignore single-frame inference hiccups
        }
      } else if (this.nativeDetector && !this.nativeDetectInFlight) {
        this.nativeDetectInFlight = true;
        void this.nativeDetector
          .detect(video)
          .then((faces) => {
            const boxes = faces
              .map((f) => ({
                x: f.boundingBox.x,
                y: f.boundingBox.y,
                width: f.boundingBox.width,
                height: f.boundingBox.height,
              }))
              .sort((a, b) => b.width * b.height - a.width * a.height)
              .slice(0, MAX_TRACKED_FACES);
            this.latestRawBoxes = boxes;
            if (boxes.length > 0) {
              this.latestRawSeenMs = performance.now();
            }
          })
          .catch(() => {})
          .finally(() => {
            this.nativeDetectInFlight = false;
          });
      } else if (this.mpFailed) {
        const fallback = this.detectSkinFallback(video);
        this.latestRawBoxes = fallback;
        if (fallback.length > 0) {
          this.latestRawSeenMs = nowMs;
        }
      }
    }

    // Associate projected detections to existing persistent tracks
    const hasFreshDetections =
      this.latestRawBoxes.length > 0 && nowMs - this.latestRawSeenMs <= 350;

    if (hasFreshDetections) {
      const projected = this.latestRawBoxes.map((box) =>
        this.projectToContainer(
          box,
          video.videoWidth,
          video.videoHeight,
          container.clientWidth,
          container.clientHeight,
          mirrored,
        ),
      );

      const usedTrackIds = new Set<number>();

      for (const det of projected) {
        let bestTrack: TrackedFace | null = null;
        let bestDist = 0.28; // max normalized center shift between frames

        for (const track of this.tracks) {
          if (usedTrackIds.has(track.trackId)) continue;
          const dx = track.centerX - det.centerX;
          const dy = track.y + track.height / 2 - (det.y + det.height / 2);
          const dist = Math.hypot(dx, dy);
          if (dist < bestDist) {
            bestDist = dist;
            bestTrack = track;
          }
        }

        if (bestTrack) {
          usedTrackIds.add(bestTrack.trackId);
          const a = SMOOTHING_ALPHA;
          bestTrack.x += (det.x - bestTrack.x) * a;
          bestTrack.y += (det.y - bestTrack.y) * a;
          bestTrack.width += (det.width - bestTrack.width) * a;
          bestTrack.height += (det.height - bestTrack.height) * a;
          bestTrack.centerX = bestTrack.x + bestTrack.width / 2;
          bestTrack.bottomY = bestTrack.y + bestTrack.height;
          bestTrack.rawBox = det.rawBox;
          bestTrack.lastSeenMs = nowMs;
        } else if (this.tracks.length < MAX_TRACKED_FACES) {
          const created: TrackedFace = {
            trackId: this.nextTrackId++,
            ...det,
            lastSeenMs: nowMs,
          };
          usedTrackIds.add(created.trackId);
          this.tracks.push(created);
        }
      }
    }

    // Prune tracks that left the frame for longer than FACE_HOLD_MS
    this.tracks = this.tracks
      .filter((t) => nowMs - t.lastSeenMs <= FACE_HOLD_MS)
      .sort((a, b) => b.width * b.height - a.width * a.height);

    return this.tracks;
  }

  public dispose(): void {
    try {
      this.mpDetector?.close();
    } catch {
      // Ignore cleanup errors
    }
    this.mpDetector = null;
    this.nativeDetector = null;
    this.latestRawBoxes = [];
    this.tracks = [];
  }
}
