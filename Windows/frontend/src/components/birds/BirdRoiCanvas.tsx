import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bird, Cpu, Crop, Focus, Zap } from 'lucide-react';
import { apiUrl } from '../../api';
import type { BirdAnalysisResult, CropBox, EngineStatus, PhotoLite } from '../../types';
import { Button, Panel } from '../ui';

export interface BirdRoiCanvasProps {
  result: BirdAnalysisResult | null;
  engineStatus: EngineStatus;
  selectedPhotoMeta: PhotoLite | null;
  manualCrop: CropBox | null;
  analyzing: boolean;
  onManualCropChange: (crop: CropBox | null) => void;
  onAnalyzeCrop: (crop: CropBox | null) => void;
  onAnalyzeBurst: (burstGroupId: string) => void;
  onDropFile: (file?: File | null) => void;
}

interface ImageBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const BirdRoiCanvas: React.FC<BirdRoiCanvasProps> = ({
  result,
  engineStatus,
  selectedPhotoMeta,
  manualCrop,
  analyzing,
  onManualCropChange,
  onAnalyzeCrop,
  onAnalyzeBurst,
  onDropFile,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [imgRect, setImgRect] = useState<ImageBox | null>(null);

  // Ref-backed pointer drag tracking so fast pointer release never reads stale React state
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const liveCropRef = useRef<CropBox | null>(manualCrop);
  const activePointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    liveCropRef.current = manualCrop;
  }, [manualCrop]);

  const computeImageBox = useCallback(() => {
    const container = containerRef.current;
    const img = imgRef.current;
    if (!container || !img || !img.naturalWidth || !img.naturalHeight) return;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (!cw || !ch) return;
    const ir = img.naturalWidth / img.naturalHeight;
    const cr = cw / ch;
    let width = cw;
    let height = ch;
    if (ir > cr) {
      height = cw / ir;
    } else {
      width = ch * ir;
    }
    setImgRect({
      left: (cw - width) / 2,
      top: (ch - height) / 2,
      width,
      height,
    });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', computeImageBox);
      return () => window.removeEventListener('resize', computeImageBox);
    }
    const ro = new ResizeObserver(() => computeImageBox());
    ro.observe(container);
    return () => ro.disconnect();
  }, [computeImageBox]);

  const pointerToNorm = (e: React.PointerEvent): { x: number; y: number } | null => {
    const container = containerRef.current;
    if (!container || !imgRect || !imgRect.width || !imgRect.height) return null;
    const bounds = container.getBoundingClientRect();
    const rx = (e.clientX - bounds.left - imgRect.left) / imgRect.width;
    const ry = (e.clientY - bounds.top - imgRect.top) / imgRect.height;
    return {
      x: Math.max(0, Math.min(1, rx)),
      y: Math.max(0, Math.min(1, ry)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!result || analyzing || e.button !== 0) return;
    const pt = pointerToNorm(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    dragStartRef.current = pt;
    const nextBox: CropBox = { x: pt.x, y: pt.y, w: 0, h: 0 };
    liveCropRef.current = nextBox;
    onManualCropChange(nextBox);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || activePointerIdRef.current !== e.pointerId) return;
    const pt = pointerToNorm(e);
    if (!pt) return;
    const start = dragStartRef.current;
    const nextBox: CropBox = {
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      w: Math.abs(pt.x - start.x),
      h: Math.abs(pt.y - start.y),
    };
    liveCropRef.current = nextBox;
    onManualCropChange(nextBox);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || activePointerIdRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStartRef.current = null;
    activePointerIdRef.current = null;
    const finalCrop = liveCropRef.current;
    if (finalCrop && (finalCrop.w < 0.03 || finalCrop.h < 0.03)) {
      liveCropRef.current = null;
      onManualCropChange(null);
    }
  };

  const personalProtoCount =
    engineStatus?.birdSummary?.personalPrototypeSpecies ?? result?.personalPrototypeCount ?? 0;

  return (
    <div className="space-y-4">
      <Panel
        padding="none"
        className="overflow-hidden"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onDropFile(e.dataTransfer.files?.[0]);
        }}
      >
        {/* Canvas Toolbar Header */}
        <div className="px-4 py-2.5 bg-shell border-b border-border-subtle flex items-center justify-between gap-2 text-xs">
          <span className="text-ink-secondary font-medium flex items-center gap-1.5 min-w-0 truncate">
            <Crop className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
            <span className="truncate">鼠标拖拽框选局部鸟类 (ROI 聚焦放大)</span>
          </span>

          {result && manualCrop && manualCrop.w >= 0.03 && manualCrop.h >= 0.03 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="primary"
                size="xs"
                disabled={analyzing}
                onClick={() => onAnalyzeCrop(manualCrop)}
              >
                识别框选区域
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={analyzing}
                onClick={() => {
                  onManualCropChange(null);
                  onAnalyzeCrop(null);
                }}
              >
                全图重识
              </Button>
            </div>
          )}
        </div>

        {/* Interactive Image + ROI Stage */}
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className="aspect-[4/3] w-full bg-black relative flex items-center justify-center select-none touch-none cursor-crosshair overflow-hidden"
        >
          {result ? (
            <>
              <img
                ref={imgRef}
                src={apiUrl(result.imageUrl)}
                alt={result.filename}
                draggable={false}
                onLoad={computeImageBox}
                className="w-full h-full object-contain pointer-events-none"
              />

              {/* Multi-Bird Deep Detection Boxes (Clickable to focus/re-run single bird) */}
              {imgRect && result.detections && result.detections.length > 0 && !manualCrop ? (
                result.detections.map((det, idx) => (
                  <button
                    key={`${det.scientificName}-${idx}`}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onManualCropChange(det.box);
                      onAnalyzeCrop(det.box);
                    }}
                    title={`点击聚焦单鸟复核: ${det.commonNameZH} (${(det.confidence * 100).toFixed(0)}%)`}
                    className={`absolute border-2 cursor-pointer rounded-md transition-colors ${
                      idx === 0
                        ? 'border-bio bg-bio/5 hover:bg-bio/15'
                        : 'border-accent bg-accent/5 hover:bg-accent/15'
                    }`}
                    style={{
                      left: imgRect.left + det.box.x * imgRect.width,
                      top: imgRect.top + det.box.y * imgRect.height,
                      width: det.box.w * imgRect.width,
                      height: det.box.h * imgRect.height,
                    }}
                  >
                    <span
                      className={`absolute ${
                        det.box.y < 0.08 ? 'top-1 left-1' : '-top-6 left-0'
                      } px-1.5 py-0.5 rounded text-[11px] leading-none font-semibold font-mono tabular-nums whitespace-nowrap ${
                        idx === 0 ? 'bg-bio text-bio-ink' : 'bg-accent text-accent-ink'
                      }`}
                    >
                      #{idx + 1} {det.commonNameZH} {(det.confidence * 100).toFixed(0)}%
                    </span>
                  </button>
                ))
              ) : imgRect && result.detectedCrop && !manualCrop ? (
                <div
                  className="absolute border-2 border-dashed border-bio/80 bg-bio/5 pointer-events-none rounded-md"
                  style={{
                    left: imgRect.left + result.detectedCrop.x * imgRect.width,
                    top: imgRect.top + result.detectedCrop.y * imgRect.height,
                    width: result.detectedCrop.w * imgRect.width,
                    height: result.detectedCrop.h * imgRect.height,
                  }}
                >
                  <span
                    className={`absolute ${
                      result.detectedCrop.y < 0.08 ? 'top-1.5 left-1.5' : '-top-6 left-0'
                    } px-1.5 py-0.5 rounded bg-bio text-bio-ink text-[11px] leading-none font-semibold font-mono whitespace-nowrap`}
                  >
                    AI Focus: {result.detectedCrop.label || 'auto'}
                  </span>
                </div>
              ) : null}

              {/* User Manual ROI Box */}
              {imgRect && manualCrop && manualCrop.w > 0.01 && manualCrop.h > 0.01 && (
                <div
                  className="absolute border-2 border-warning bg-warning/15 pointer-events-none rounded-md"
                  style={{
                    left: imgRect.left + manualCrop.x * imgRect.width,
                    top: imgRect.top + manualCrop.y * imgRect.height,
                    width: manualCrop.w * imgRect.width,
                    height: manualCrop.h * imgRect.height,
                  }}
                >
                  <span
                    className={`absolute ${
                      manualCrop.y < 0.08 ? 'top-1.5 left-1.5' : '-top-6 left-0'
                    } px-1.5 py-0.5 rounded bg-warning text-warning-ink text-[11px] leading-none font-semibold font-mono tabular-nums whitespace-nowrap`}
                  >
                    Manual ROI ({Math.round(manualCrop.w * 100)}% × {Math.round(manualCrop.h * 100)}%)
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-ink-muted flex flex-col items-center gap-2.5 text-center px-6">
              <Bird className="w-10 h-10 text-ink-subtle" aria-hidden="true" />
              <span className="leading-5">
                选择上方图库照片、点击“打开/上传鸟片”，或将本地鸟片拖拽到此处
              </span>
            </div>
          )}
        </div>

        {/* Image Inference Telemetry Footer */}
        {result && (
          <div className="p-3.5 bg-shell border-t border-border-subtle grid grid-cols-2 gap-2 text-[11px] tabular-nums">
            <div className="truncate select-text">
              <span className="text-ink-muted">文件: </span>
              <span className="text-ink-primary font-mono">{result.filename}</span>
            </div>
            <div className="text-right">
              <span className="text-ink-muted">分辨率: </span>
              <span className="text-ink-primary font-mono">
                {result.imageWidth}×{result.imageHeight}
              </span>
            </div>
            <div className="truncate">
              <span className="text-ink-muted">模式: </span>
              <span className="text-bio font-mono">
                {result.inferenceMode} ({result.viewsEvaluated} views
                {result.usedAdaptiveTiles ? ' + tiles' : ''})
              </span>
            </div>
            <div className="text-right flex items-center justify-end gap-2">
              {result.sharpnessScore != null && (
                <span
                  className="text-accent font-mono inline-flex items-center gap-1"
                  title="拉普拉斯合焦锐度评分 (0-100)"
                >
                  <Focus className="w-3 h-3" aria-hidden="true" /> 锐度 {result.sharpnessScore.toFixed(0)}
                </span>
              )}
              <span className="text-ink-primary font-mono">{result.inferenceMs} ms</span>
            </div>
          </div>
        )}
      </Panel>

      {/* Burst Consensus Trigger Card */}
      {selectedPhotoMeta?.burstGroupId && (
        <Panel variant="accent" padding="sm" className="flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0">
            <div className="font-semibold text-accent flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>检测到高速连拍组 ({selectedPhotoMeta.burstCount || '多'} 张)</span>
            </div>
            <div className="text-[11px] text-ink-secondary mt-0.5">
              多帧联合特征融合 + 自动评选最佳合焦锐度帧
            </div>
          </div>
          <Button
            variant="primary"
            size="xs"
            loading={analyzing}
            onClick={() => onAnalyzeBurst(selectedPhotoMeta.burstGroupId!)}
          >
            连拍联合识别
          </Button>
        </Panel>
      )}

      {/* ONNX Inference Engine Hardware Specs */}
      <Panel padding="md" className="space-y-2 text-xs tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted flex items-center gap-1.5 font-medium">
            <Cpu className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
            ONNX 推理引擎
          </span>
          <span className="text-bio font-mono font-semibold">
            {engineStatus?.provider || 'Offline'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">支持鸟种词表</span>
          <span className="text-ink-primary font-mono font-semibold">
            {engineStatus?.candidateVocabularySize || 325} 种 (一级 9 / 二级 51)
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">离线少样本自学习原型</span>
          <span className="text-warning font-mono font-semibold">
            {personalProtoCount} 个已习得鸟种
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted shrink-0">多鸟定位架构</span>
          <span
            className={`font-mono text-[11px] truncate ${
              engineStatus?.hasExternalDetector ? 'text-bio font-semibold' : 'text-accent'
            }`}
          >
            {engineStatus?.birdDetectorMode || '14-View Spatial Pyramid + Stage-2 Saliency'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">存在性门控 (Peak Cosine)</span>
          <span className="text-ink-primary font-mono">
            &ge; {(engineStatus?.presenceGateCosine ?? 0.7).toFixed(2)}
          </span>
        </div>
      </Panel>
    </div>
  );
};
