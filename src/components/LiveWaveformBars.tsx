import { useEffect, useRef } from 'react';
import { LiveAudioVisualizerState } from '../audio/liveAudioEngine';

interface LiveWaveformBarsProps {
  getVisualizerState: () => LiveAudioVisualizerState;
  variant: 'lens' | 'dock' | 'glasses';
  highContrast?: boolean;
  isDistilling?: boolean;
}

export function LiveWaveformBars({
  getVisualizerState,
  variant,
  highContrast = true,
  isDistilling = false,
}: LiveWaveformBarsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const distillingRef = useRef(isDistilling);
  const highContrastRef = useRef(highContrast);

  useEffect(() => {
    distillingRef.current = isDistilling;
  }, [isDistilling]);

  useEffect(() => {
    highContrastRef.current = highContrast;
  }, [highContrast]);

  const width = variant === 'glasses' ? 76 : variant === 'lens' ? 42 : 52;
  const height = variant === 'glasses' ? 22 : variant === 'lens' ? 16 : 20;
  const barCount = variant === 'glasses' ? 11 : variant === 'lens' ? 7 : 9;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const smoothed = new Float32Array(barCount).fill(2);
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let rafId = 0;

    const draw = (timeMs: number) => {
      const { analyser, rms, vadState, micEnabled } = getVisualizerState();
      ctx.clearRect(0, 0, width, height);

      const barW = variant === 'glasses' ? 3 : variant === 'lens' ? 2.6 : 2.8;
      const gap = (width - barCount * barW) / Math.max(1, barCount - 1);
      const centerY = height / 2;
      const maxH = height - 4;
      const centerIdx = (barCount - 1) / 2;

      if (analyser && (!freqData || freqData.length !== analyser.frequencyBinCount)) {
        freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      }
      if (analyser && freqData && micEnabled) {
        analyser.getByteFrequencyData(freqData);
      }

      const isSpeaking = micEnabled && vadState === 'SPEAKING';
      const isProcessing = distillingRef.current;
      const useAmber = (variant === 'lens' || variant === 'glasses') && highContrastRef.current;

      // In pure additive Glasses POV, add subtle optical glow so bars remain crisp on bright backgrounds with zero box
      if (variant === 'glasses') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;
      } else {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }

      for (let i = 0; i < barCount; i++) {
        let targetH = 2.6;

        if (!micEnabled) {
          targetH = 2.0;
        } else if (isSpeaking && freqData) {
          const bin = Math.min(freqData.length - 1, 2 + i * 3);
          const norm = freqData[bin] / 255;
          const shape = 1 - Math.abs(i - centerIdx) / (centerIdx + 1.2);
          const energy = Math.min(1, norm * 0.82 + rms * 5.4);
          targetH = 3.4 + energy * (maxH - 3.4) * (0.45 + 0.55 * shape);
        } else if (isProcessing) {
          const wave = 0.5 + 0.5 * Math.sin(timeMs * 0.011 - i * 0.65);
          targetH = 3.2 + wave * (maxH * 0.48);
        } else {
          const breath = 0.5 + 0.5 * Math.sin(timeMs * 0.0038 + i * 0.68);
          targetH = 2.8 + breath * 2.8;
        }

        smoothed[i] += (targetH - smoothed[i]) * 0.3;
        const h = Math.max(2, Math.min(maxH, smoothed[i]));
        const x = i * (barW + gap);
        const y = centerY - h / 2;

        if (!micEnabled) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
        } else if (isSpeaking) {
          ctx.fillStyle = useAmber ? 'rgba(255, 213, 79, 0.98)' : 'rgba(244, 248, 251, 0.98)';
        } else if (isProcessing) {
          ctx.fillStyle = useAmber ? 'rgba(255, 213, 79, 0.82)' : 'rgba(165, 243, 252, 0.88)';
        } else {
          ctx.fillStyle = useAmber ? 'rgba(255, 213, 79, 0.56)' : 'rgba(244, 248, 251, 0.58)';
        }

        ctx.beginPath();
        ctx.roundRect(x, y, barW, h, barW / 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [barCount, getVisualizerState, height, variant, width]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width, height }}
      className="block shrink-0"
      aria-hidden="true"
    />
  );
}
