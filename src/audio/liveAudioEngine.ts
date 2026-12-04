import { encodeChunksToWavBase64, encodeFloat32ToPcm16Base64 } from './wavEncoder';

export type VadState = 'IDLE' | 'SPEAKING';
export type AudioPipelineMode = 'gist' | 'caption';

export interface LiveAudioVisualizerState {
  analyser: AnalyserNode | null;
  rms: number;
  vadState: VadState;
  micEnabled: boolean;
}

export interface LiveAudioEngineOptions {
  /** Fired speculatively after a short pause so distillation pre-computes in the background */
  onSpeculativeTurn: (turnId: number, wavBase64: string) => void;
  /** Fired if the speaker resumes talking after a brief (~1s) mid-sentence pause */
  onSpeculativeCancel: (turnId: number) => void;
  /** Fired when the speaker genuinely finishes their pause; wavBase64 is null if speculative audio is already exact */
  onCommitTurn: (turnId: number, wavBase64: string | null) => void;
  /** Fired in Caption mode only when real vocal speech is active */
  onLivePcmChunk?: (pcm16Base64: string) => void;
  onVadStateChange?: (state: VadState) => void;
}

interface PinnedAudioGraph {
  audioContext: AudioContext;
  sourceNode: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  processorNode: ScriptProcessorNode;
  silentGain: GainNode;
  audioStream: MediaStream;
  originalStream?: MediaStream;
}

declare global {
  interface Window {
    __liveGistAudio?: PinnedAudioGraph;
    webkitAudioContext?: typeof AudioContext;
  }
}

const BUFFER_SIZE = 4096;
const PRE_ROLL_SECONDS = 0.65;
// Start background speculative distillation at 680ms silence (invisible to user)
const SPECULATIVE_SILENCE_MS = 680;
// Commit & display only after 1.35s silence so a ~1s conversational pause never cuts the speaker off
const FINAL_SILENCE_MS = 1350;
const MAX_UTTERANCE_MS = 18000;
// Strict voice-only noise rejection gates (rejects fan hum, clicks, rustles, ambient room noise)
const MIN_SPEECH_FRAMES = 5; // ~420ms of real vocal-band speech
const MIN_PEAK_RMS = 0.024;
const MIN_PEAK_TO_NOISE_RATIO = 3.2;
const CAPTION_IDLE_TAIL_MS = 900;
// Keep ~250ms of natural trailing breath after the last active speech frame, trimming dead silence
const TRAILING_PAD_CHUNKS = 3;

export function createUnlockedAudioContext(): AudioContext {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

export class LiveAudioEngine {
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private audioStream: MediaStream | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;

  private vadState: VadState = 'IDLE';
  private pipelineMode: AudioPipelineMode = 'gist';
  private micEnabled = true;
  private noiseFloor = 0.006;
  private currentRms = 0;

  private preRollChunks: Float32Array[] = [];
  private preRollSamples = 0;
  private speechChunks: Float32Array[] = [];
  private lastSpeechChunkIndex = 0;
  private speechStartTime = 0;
  private lastSpeechTime = 0;
  private speechFrameCount = 0;
  private consecutiveVocalFrames = 0;
  private peakRms = 0;
  private turnBaselineNoise = 0.006;

  private activeTurnId = 0;
  private speculativeTurnSent = false;

  private readonly onSpeculativeTurn: (turnId: number, wavBase64: string) => void;
  private readonly onSpeculativeCancel: (turnId: number) => void;
  private readonly onCommitTurn: (turnId: number, wavBase64: string | null) => void;
  private readonly onLivePcmChunk?: (pcm16Base64: string) => void;
  private readonly onVadStateChange?: (state: VadState) => void;
  private readonly handleVisibilityChange: () => void;
  private readonly handleGestureResume: () => void;

  constructor(options: LiveAudioEngineOptions) {
    this.onSpeculativeTurn = options.onSpeculativeTurn;
    this.onSpeculativeCancel = options.onSpeculativeCancel;
    this.onCommitTurn = options.onCommitTurn;
    this.onLivePcmChunk = options.onLivePcmChunk;
    this.onVadStateChange = options.onVadStateChange;
    this.handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && this.audioContext?.state === 'suspended') {
        void this.audioContext.resume().catch(() => {});
      }
    };
    this.handleGestureResume = () => {
      if (this.audioContext?.state === 'suspended') {
        void this.audioContext.resume().catch(() => {});
      }
    };
  }

  public async start(
    audioTrack: MediaStreamTrack,
    existingContext?: AudioContext,
    originalStream?: MediaStream,
  ): Promise<void> {
    this.stop();

    const audioContext = existingContext ?? createUnlockedAudioContext();
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {});
    }

    const audioStream = new MediaStream([audioTrack]);
    const sourceNode = audioContext.createMediaStreamSource(audioStream);

    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.65;
    this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    const processorNode = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);

    const silentGain = audioContext.createGain();
    silentGain.gain.value = 1e-6;

    sourceNode.connect(analyser);
    analyser.connect(processorNode);
    processorNode.connect(silentGain);
    silentGain.connect(audioContext.destination);

    this.audioContext = audioContext;
    this.sourceNode = sourceNode;
    this.analyser = analyser;
    this.processorNode = processorNode;
    this.silentGain = silentGain;
    this.audioStream = audioStream;

    window.__liveGistAudio = {
      audioContext,
      sourceNode,
      analyser,
      processorNode,
      silentGain,
      audioStream,
      originalStream,
    };

    const maxPreRollSamples = Math.ceil(audioContext.sampleRate * PRE_ROLL_SECONDS);

    processorNode.onaudioprocess = (event: AudioProcessingEvent) => {
      event.outputBuffer.getChannelData(0).fill(0);
      this.processAudioFrame(event.inputBuffer.getChannelData(0), maxPreRollSamples);
    };

    audioContext.onstatechange = () => {
      if (audioContext.state === 'suspended' && document.visibilityState === 'visible') {
        void audioContext.resume().catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pointerdown', this.handleGestureResume, { passive: true });
  }

  public setMode(mode: AudioPipelineMode): void {
    if (this.pipelineMode !== mode) {
      if (this.speculativeTurnSent) {
        this.onSpeculativeCancel(this.activeTurnId);
      }
      this.pipelineMode = mode;
      this.clearBuffersAndResetIdle();
    }
  }

  private setVadState(next: VadState): void {
    if (this.vadState !== next) {
      this.vadState = next;
      this.onVadStateChange?.(next);
    }
  }

  /**
   * Spectral voice-band check: distinguishes human vocal formants (280Hz–3400Hz)
   * from low-frequency fan/AC rumble (<220Hz) and high-frequency clicks/hiss (>4500Hz).
   */
  private isVocalBandDominant(): boolean {
    if (!this.analyser || !this.freqBins || !this.audioContext) {
      return true;
    }

    this.analyser.getByteFrequencyData(this.freqBins);
    const binHz = this.audioContext.sampleRate / this.analyser.fftSize;
    const binCount = this.freqBins.length;

    const voiceStart = Math.max(1, Math.floor(280 / binHz));
    const voiceEnd = Math.min(binCount - 1, Math.ceil(3400 / binHz));
    const highStart = Math.min(binCount - 1, Math.ceil(4600 / binHz));

    let lowSum = 0;
    let lowCount = 0;
    for (let i = 0; i < voiceStart; i++) {
      lowSum += this.freqBins[i];
      lowCount += 1;
    }

    let voiceSum = 0;
    let voicePeak = 0;
    let voiceCount = 0;
    for (let i = voiceStart; i <= voiceEnd; i++) {
      const val = this.freqBins[i];
      voiceSum += val;
      if (val > voicePeak) voicePeak = val;
      voiceCount += 1;
    }

    let highSum = 0;
    let highCount = 0;
    for (let i = highStart; i < binCount; i++) {
      highSum += this.freqBins[i];
      highCount += 1;
    }

    const lowAvg = lowCount > 0 ? lowSum / lowCount : 0;
    const voiceAvg = voiceCount > 0 ? voiceSum / voiceCount : 0;
    const highAvg = highCount > 0 ? highSum / highCount : 0;

    // Require clear vocal-band energy that isn't drowned out by low rumble or broadband hiss
    const hasVocalEnergy = voicePeak >= 42 && voiceAvg >= 14;
    const notPureRumble = voicePeak >= lowAvg * 0.9;
    const notPureHiss = voiceAvg >= highAvg * 1.15;

    return hasVocalEnergy && notPureRumble && notPureHiss;
  }

  private getTrimmedSpeechChunks(): Float32Array[] {
    const endIdx = Math.min(
      this.speechChunks.length,
      this.lastSpeechChunkIndex + 1 + TRAILING_PAD_CHUNKS,
    );
    return this.speechChunks.slice(0, endIdx);
  }

  private processAudioFrame(inputData: Float32Array, maxPreRollSamples: number): void {
    if (!this.micEnabled) {
      this.currentRms = 0;
      if (this.vadState === 'SPEAKING' || this.speechChunks.length > 0 || this.preRollChunks.length > 0) {
        if (this.speculativeTurnSent) {
          this.onSpeculativeCancel(this.activeTurnId);
        }
        this.clearBuffersAndResetIdle();
      }
      return;
    }

    let sumSquares = 0;
    for (let i = 0; i < inputData.length; i++) {
      const sample = inputData[i];
      sumSquares += sample * sample;
    }
    const rms = Math.sqrt(sumSquares / inputData.length);
    this.currentRms = rms;

    const speechThreshold = Math.max(0.018, this.noiseFloor * 3.1);
    const vocalDominant = rms > speechThreshold * 0.7 ? this.isVocalBandDominant() : false;
    const now = performance.now();

    // Real-time streaming Caption mode: only stream PCM while real human voice is active (+ brief tail)
    if (this.pipelineMode === 'caption') {
      const isSpeechFrame = rms > speechThreshold && vocalDominant;
      const sampleRate = this.audioContext?.sampleRate ?? 48000;

      if (isSpeechFrame) {
        this.consecutiveVocalFrames += 1;
        this.lastSpeechTime = now;

        if (this.vadState === 'IDLE' && this.consecutiveVocalFrames >= 2) {
          this.setVadState('SPEAKING');
          // Flush pre-roll frames first so the beginning of the first word isn't clipped
          if (this.onLivePcmChunk) {
            for (const prevChunk of this.preRollChunks) {
              this.onLivePcmChunk(encodeFloat32ToPcm16Base64(prevChunk, sampleRate));
            }
          }
          this.preRollChunks = [];
          this.preRollSamples = 0;
        }
      } else {
        this.consecutiveVocalFrames = 0;
        const clampedRms = Math.min(rms, 0.04);
        this.noiseFloor = Math.min(0.035, Math.max(0.0025, 0.95 * this.noiseFloor + 0.05 * clampedRms));
        if (this.vadState === 'SPEAKING' && now - this.lastSpeechTime > CAPTION_IDLE_TAIL_MS) {
          this.setVadState('IDLE');
        }
      }

      if (this.vadState === 'SPEAKING') {
        if (this.onLivePcmChunk) {
          this.onLivePcmChunk(encodeFloat32ToPcm16Base64(inputData, sampleRate));
        }
      } else {
        // Keep short rolling pre-roll buffer while idle, never sending room noise to Gemini Live
        const chunkCopy = new Float32Array(inputData);
        this.preRollChunks.push(chunkCopy);
        this.preRollSamples += chunkCopy.length;
        const captionPreRollMax = Math.ceil(sampleRate * 0.35);
        while (this.preRollSamples > captionPreRollMax && this.preRollChunks.length > 1) {
          const removed = this.preRollChunks.shift();
          if (removed) {
            this.preRollSamples -= removed.length;
          }
        }
      }
      return;
    }

    // Gist mode: strict vocal-band adaptive VAD + speculative background pre-distillation
    const chunkCopy = new Float32Array(inputData);

    if (this.vadState === 'IDLE') {
      if (rms > speechThreshold && vocalDominant) {
        this.consecutiveVocalFrames += 1;
        // Require 2 consecutive vocal frames (~170ms) before triggering SPEAKING to reject sharp clicks/taps
        if (this.consecutiveVocalFrames >= 2) {
          this.activeTurnId += 1;
          this.speculativeTurnSent = false;
          this.speechChunks = [...this.preRollChunks, chunkCopy];
          this.lastSpeechChunkIndex = this.speechChunks.length - 1;
          this.preRollChunks = [];
          this.preRollSamples = 0;
          this.speechStartTime = now;
          this.lastSpeechTime = now;
          this.speechFrameCount = 2;
          this.peakRms = rms;
          this.turnBaselineNoise = this.noiseFloor;
          this.setVadState('SPEAKING');
          return;
        }
      } else {
        this.consecutiveVocalFrames = 0;
        const clampedRms = Math.min(rms, 0.04);
        this.noiseFloor = Math.min(0.035, Math.max(0.0025, 0.95 * this.noiseFloor + 0.05 * clampedRms));
      }

      this.preRollChunks.push(chunkCopy);
      this.preRollSamples += chunkCopy.length;
      while (this.preRollSamples > maxPreRollSamples && this.preRollChunks.length > 1) {
        const removed = this.preRollChunks.shift();
        if (removed) {
          this.preRollSamples -= removed.length;
        }
      }
      return;
    }

    // While SPEAKING: never adapt noiseFloor
    this.speechChunks.push(chunkCopy);

    const continueThreshold = Math.max(speechThreshold * 0.72, this.turnBaselineNoise * 2.2);
    if (rms > continueThreshold && vocalDominant) {
      this.lastSpeechTime = now;
      this.lastSpeechChunkIndex = this.speechChunks.length - 1;
      this.speechFrameCount += 1;

      // Speaker resumed talking after a brief (~1s) mid-sentence pause -> discard speculative draft
      if (this.speculativeTurnSent) {
        const canceledId = this.activeTurnId;
        this.speculativeTurnSent = false;
        this.activeTurnId += 1;
        this.onSpeculativeCancel(canceledId);
      }
    }
    if (rms > this.peakRms) {
      this.peakRms = rms;
    }

    const silenceElapsed = now - this.lastSpeechTime;
    const utteranceElapsed = now - this.speechStartTime;
    const peakToNoise = this.peakRms / Math.max(0.003, this.turnBaselineNoise);
    const passesNoiseGate =
      this.speechFrameCount >= MIN_SPEECH_FRAMES &&
      this.peakRms >= MIN_PEAK_RMS &&
      peakToNoise >= MIN_PEAK_TO_NOISE_RATIO;

    // 1. Speculative pre-distillation at 680ms pause (pre-warms Gemini while waiting to confirm pause > 1s)
    if (
      !this.speculativeTurnSent &&
      passesNoiseGate &&
      silenceElapsed >= SPECULATIVE_SILENCE_MS &&
      silenceElapsed < FINAL_SILENCE_MS &&
      utteranceElapsed < MAX_UTTERANCE_MS
    ) {
      const sampleRate = this.audioContext?.sampleRate ?? 48000;
      const trimmed = this.getTrimmedSpeechChunks();
      this.speculativeTurnSent = true;
      const wavBase64 = encodeChunksToWavBase64(trimmed, sampleRate);
      this.onSpeculativeTurn(this.activeTurnId, wavBase64);
      return;
    }

    // 2. Final turn commit after 1.35s silence (ignores ~1s natural pauses) or 18s max utterance
    if (silenceElapsed >= FINAL_SILENCE_MS || utteranceElapsed >= MAX_UTTERANCE_MS) {
      const turnId = this.activeTurnId;
      const alreadySpeculated = this.speculativeTurnSent;
      const trimmedChunks = alreadySpeculated ? null : this.getTrimmedSpeechChunks();
      const validSpeech = passesNoiseGate;
      const sampleRate = this.audioContext?.sampleRate ?? 48000;

      this.clearBuffersAndResetIdle();

      if (!validSpeech) {
        if (alreadySpeculated) {
          this.onSpeculativeCancel(turnId);
        }
        return;
      }

      if (alreadySpeculated) {
        this.onCommitTurn(turnId, null);
      } else if (trimmedChunks) {
        const wavBase64 = encodeChunksToWavBase64(trimmedChunks, sampleRate);
        this.onCommitTurn(turnId, wavBase64);
      }
    }
  }

  private clearBuffersAndResetIdle(): void {
    this.speechChunks = [];
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.lastSpeechChunkIndex = 0;
    this.speechFrameCount = 0;
    this.consecutiveVocalFrames = 0;
    this.peakRms = 0;
    this.speechStartTime = 0;
    this.lastSpeechTime = 0;
    this.speculativeTurnSent = false;
    this.setVadState('IDLE');
  }

  public setMicEnabled(enabled: boolean): void {
    this.micEnabled = enabled;
    if (!enabled) {
      this.currentRms = 0;
      if (this.speculativeTurnSent) {
        this.onSpeculativeCancel(this.activeTurnId);
      }
      this.clearBuffersAndResetIdle();
    } else if (this.audioContext?.state === 'suspended') {
      void this.audioContext.resume().catch(() => {});
    }
  }

  public getVisualizerState(): LiveAudioVisualizerState {
    return {
      analyser: this.analyser,
      rms: this.currentRms,
      vadState: this.vadState,
      micEnabled: this.micEnabled,
    };
  }

  public stop(): void {
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pointerdown', this.handleGestureResume);

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      this.processorNode.disconnect();
    }
    this.sourceNode?.disconnect();
    this.analyser?.disconnect();
    this.silentGain?.disconnect();

    if (this.audioContext && this.audioContext.state !== 'closed') {
      void this.audioContext.close();
    }

    this.processorNode = null;
    this.sourceNode = null;
    this.analyser = null;
    this.silentGain = null;
    this.audioContext = null;
    this.audioStream = null;
    this.freqBins = null;
    this.clearBuffersAndResetIdle();

    if (window.__liveGistAudio) {
      delete window.__liveGistAudio;
    }
  }
}
