import React, { useEffect, useRef } from 'react';

export interface AudioSpectrumCanvasProps {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  isPlaying: boolean;
  hasSrc: boolean;
  className?: string;
}

const BAR_COUNT = 18;

/**
 * Zero-React-rerender HTML5 Canvas spectrum analyzer.
 * Draws directly via requestAnimationFrame to the canvas ref so playback
 * never triggers 60 FPS component re-renders in LocalMusicStudio.
 */
export const AudioSpectrumCanvas: React.FC<AudioSpectrumCanvasProps> = ({
  analyserRef,
  isPlaying,
  hasSrc,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = canvas.clientWidth || 160;
    const cssHeight = canvas.clientHeight || 32;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const freqData = new Uint8Array(32);
    const drawBars = (levels: number[], active: boolean) => {
      ctx.clearRect(0, 0, cssWidth, cssHeight);
      const gap = 3;
      const barW = Math.max(2, (cssWidth - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const grad = ctx.createLinearGradient(0, cssHeight, 0, 0);
      grad.addColorStop(0, active ? '#38bdf8' : 'rgba(139, 155, 176, 0.35)');
      grad.addColorStop(0.75, active ? '#60ccf9' : 'rgba(139, 155, 176, 0.25)');
      grad.addColorStop(1, active ? '#f59e0b' : 'rgba(139, 155, 176, 0.2)');
      ctx.fillStyle = grad;

      for (let i = 0; i < BAR_COUNT; i++) {
        const norm = Math.max(0.12, Math.min(1, levels[i] ?? 0.12));
        const barH = Math.max(3, Math.round(norm * (cssHeight - 2)));
        const x = i * (barW + gap);
        const y = cssHeight - barH;
        const r = Math.min(barW / 2, 2);
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, r);
        ctx.fill();
      }
    };

    if (!isPlaying) {
      drawBars(Array(BAR_COUNT).fill(0.14), false);
      return;
    }

    if (reducedMotion) {
      drawBars(
        Array.from({ length: BAR_COUNT }, (_, i) => 0.3 + ((i * 7) % 5) * 0.12),
        true
      );
      return;
    }

    let rafId = 0;
    const levels = new Array<number>(BAR_COUNT).fill(0.14);

    const tick = () => {
      const analyser = analyserRef.current;
      if (analyser && hasSrc) {
        analyser.getByteFrequencyData(freqData);
        for (let i = 0; i < BAR_COUNT; i++) {
          const raw = (freqData[i] || 0) / 255;
          levels[i] = levels[i] * 0.45 + Math.max(0.12, raw) * 0.55;
        }
      } else {
        const t = performance.now() / 190;
        for (let i = 0; i < BAR_COUNT; i++) {
          levels[i] = 0.24 + Math.abs(Math.sin(t + i * 0.65)) * 0.62;
        }
      }
      drawBars(levels, true);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [analyserRef, isPlaying, hasSrc]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={isPlaying ? '实时音频频谱正在播放' : '音频频谱已暂停'}
      className={`w-44 h-8 block ${className}`}
    />
  );
};
