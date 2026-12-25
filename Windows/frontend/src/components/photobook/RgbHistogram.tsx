import React, { useEffect, useRef, useState } from 'react';
import { corsThumbUrl } from '../../api';

export interface RgbHistogramProps {
  imageUrl?: string | null;
}

/** Real-time HTML5 Canvas RGB & Luminance Exposure Histogram. */
export const RgbHistogram: React.FC<RgbHistogramProps> = ({ imageUrl }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const resolvedUrl = corsThumbUrl(imageUrl, 320);

  useEffect(() => {
    setReady(false);
    if (!resolvedUrl) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      if (cancelled) return;
      const cv = canvasRef.current;
      if (!cv) return;

      const off = document.createElement('canvas');
      const w = 160;
      const h = Math.max(40, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (!octx) return;
      octx.drawImage(img, 0, 0, w, h);

      let data: Uint8ClampedArray;
      try {
        data = octx.getImageData(0, 0, w, h).data;
      } catch {
        return;
      }

      const bins = 64;
      const rH = new Float32Array(bins);
      const gH = new Float32Array(bins);
      const bH = new Float32Array(bins);
      const lH = new Float32Array(bins);

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        rH[r >> 2] += 1;
        gH[g >> 2] += 1;
        bH[b >> 2] += 1;
        lH[l >> 2] += 1;
      }

      let peak = 1;
      for (let i = 1; i < bins - 1; i++) {
        peak = Math.max(peak, rH[i], gH[i], bH[i], lH[i]);
      }

      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const cw = cv.width;
      const ch = cv.height;
      ctx.clearRect(0, 0, cw, ch);

      // Subtle quartile grid guides
      ctx.strokeStyle = 'rgba(148,163,184,0.14)';
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 4; gx++) {
        ctx.beginPath();
        ctx.moveTo((cw * gx) / 4, 0);
        ctx.lineTo((cw * gx) / 4, ch);
        ctx.stroke();
      }

      const drawChannel = (hist: Float32Array, fill: string, stroke: string) => {
        ctx.beginPath();
        ctx.moveTo(0, ch);
        for (let i = 0; i < bins; i++) {
          const x = (i / (bins - 1)) * cw;
          const y = ch - Math.min(1, hist[i] / peak) * (ch - 4);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(cw, ch);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      };

      ctx.globalCompositeOperation = 'lighter';
      drawChannel(rH, 'rgba(244,63,94,0.28)', 'rgba(251,113,133,0.85)');
      drawChannel(gH, 'rgba(16,185,129,0.28)', 'rgba(52,211,153,0.85)');
      drawChannel(bH, 'rgba(56,189,248,0.28)', 'rgba(56,189,248,0.85)');
      ctx.globalCompositeOperation = 'source-over';
      drawChannel(lH, 'rgba(255,255,255,0.08)', 'rgba(226,232,240,0.45)');
      setReady(true);
    };

    img.src = resolvedUrl;
    return () => {
      cancelled = true;
    };
  }, [resolvedUrl]);

  return (
    <div className="relative h-16 w-full rounded-lg bg-inset border border-border-subtle overflow-hidden">
      <canvas ref={canvasRef} width={256} height={64} className="w-full h-full block" />
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-ink-muted">
          计算 RGB 直方图...
        </div>
      )}
    </div>
  );
};
