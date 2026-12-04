export type LanguageMode = 'en' | 'hi' | 'mr' | 'bn';
export type LangCode = 'EN' | 'HI' | 'MR' | 'BN';
export type CaptionMode = 'gist' | 'caption';

export interface PrimaryFaceIdentity {
  known: boolean;
  name: string;
  relation: string;
  memberId?: string;
  recognizedAt?: number;
}

export interface FaceSummaryState {
  totalFaces: number;
  primaryFace: PrimaryFaceIdentity | null;
}

export interface GistEntry {
  id: number;
  text: string;
  sourceLang: LangCode;
}

export interface CaptionEntry {
  id: number;
  text: string;
}

export interface DoorbellState {
  active: boolean;
  triggeredAt: number;
  snapshotDataUrl: string | null;
  visitorKnown: boolean;
  visitorName: string;
  visitorRelation: string;
  holdProgress: number; // 0 to 1
  holdSeconds: number; // 0 to 2.0
  cancelNotice: boolean;
  unlocked: boolean;
}

export interface NeuralBandEvent {
  id: number;
  kind: 'idle' | 'pinch' | 'swipe' | 'haptic' | 'hold' | 'flick';
  label: string;
  holdProgress?: number;
}
