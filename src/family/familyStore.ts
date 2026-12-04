export interface FamilyMember {
  id: string;
  name: string;
  relation: string;
  photoDataUrl: string;
  createdAt: number;
}

const STORAGE_KEY = 'live_gist_family_circle_v1';

export function loadFamilyCircle(): FamilyMember[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is FamilyMember =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as FamilyMember).id === 'string' &&
        typeof (item as FamilyMember).name === 'string' &&
        typeof (item as FamilyMember).photoDataUrl === 'string',
    );
  } catch {
    return [];
  }
}

export function saveFamilyCircle(members: FamilyMember[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(members));
  } catch {
    // Ignore quota errors gracefully
  }
}

/**
 * Center-crops and compresses an uploaded image file to a compact 256x256 JPEG
 * so it stores cleanly in localStorage and transfers rapidly for face recognition.
 */
export function compressImageFileToDataUrl(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = Math.max(0, (img.height - side) * 0.35);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Captures a centered portrait snapshot directly from the active webcam video feed.
 */
export function capturePortraitFromVideo(video: HTMLVideoElement, size = 256): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const side = Math.min(video.videoWidth, video.videoHeight) * 0.72;
  const sx = (video.videoWidth - side) / 2;
  const sy = Math.max(0, (video.videoHeight - side) * 0.32);
  ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.84);
}
