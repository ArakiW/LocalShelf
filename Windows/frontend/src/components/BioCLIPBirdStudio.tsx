import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Award, Bird, Cpu, Sparkles, Upload } from 'lucide-react';
import { apiGet, apiSend, buildQuery, isAbortError } from '../api';
import { useFacets } from '../hooks';
import type {
  BirdAnalysisResult,
  BirdBatchStatus,
  BirdChecklistData,
  BirdObservation,
  CropBox,
  EngineStatus,
  PhotoLite,
  SimilarBirdHit,
} from '../types';
import { Button, Panel, SegmentedControl, StudioHeader, useToast } from './ui';
import { BirdPhotoPicker, type BirdInferenceMode, type PickerStatusFilter } from './birds/BirdPhotoPicker';
import { BirdRoiCanvas } from './birds/BirdRoiCanvas';
import { BirdResultPanel, type ConfirmCandidateInput } from './birds/BirdResultPanel';
import { BirdLifeListTab } from './birds/BirdLifeListTab';
import { BirdBatchTab } from './birds/BirdBatchTab';

interface Props {
  photos?: PhotoLite[];
  engineStatus: EngineStatus;
  onSaved: () => void;
  initialAssetId?: string | null;
  onClearInitialAsset?: () => void;
}

type BirdSubTab = 'workbench' | 'lifelist' | 'batch';

export const BioCLIPBirdStudio: React.FC<Props> = ({
  engineStatus,
  onSaved,
  initialAssetId,
  onClearInitialAsset,
}) => {
  const toast = useToast();
  const { facets } = useFacets();

  const [subTab, setSubTab] = useState<BirdSubTab>('workbench');
  const [analyzing, setAnalyzing] = useState(false);
  const [mode, setMode] = useState<BirdInferenceMode>('smart');
  const [bypassGate, setBypassGate] = useState(false);
  const [usePersonalPrototypes, setUsePersonalPrototypes] = useState(true);
  const [confirmedName, setConfirmedName] = useState<string | null>(null);
  const [result, setResult] = useState<BirdAnalysisResult | null>(null);
  const [similarBirds, setSimilarBirds] = useState<SimilarBirdHit[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [selectedPhotoMeta, setSelectedPhotoMeta] = useState<PhotoLite | null>(null);
  const [manualCrop, setManualCrop] = useState<CropBox | null>(null);
  const [fieldNotes, setFieldNotes] = useState('');
  const [applyToBurst, setApplyToBurst] = useState(false);

  // Paginated photo picker state
  const [pickerPhotos, setPickerPhotos] = useState<PhotoLite[]>([]);
  const [pickerTotal, setPickerTotal] = useState(0);
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerPages, setPickerPages] = useState(1);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFolder, setPickerFolder] = useState('');
  const [pickerStatus, setPickerStatus] = useState<PickerStatusFilter>('all');

  // Observations & Life List state
  const [observations, setObservations] = useState<BirdObservation[]>([]);
  const [obsFilterSpecies, setObsFilterSpecies] = useState('');
  const [obsSearch, setObsSearch] = useState('');
  const [obsConfirmedOnly, setObsConfirmedOnly] = useState(false);
  const [checklist, setChecklist] = useState<BirdChecklistData | null>(null);

  // Batch scanner state
  const [batch, setBatch] = useState<BirdBatchStatus | null>(null);

  // Refs for abort-safe, race-free async operations
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const analyzeSeqRef = useRef<number>(0);
  const similarAbortRef = useRef<AbortController | null>(null);
  const pickerAbortRef = useRef<AbortController | null>(null);
  const obsAbortRef = useRef<AbortController | null>(null);
  const lastBatchBirdsRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadPickerPhotos = useCallback(() => {
    pickerAbortRef.current?.abort();
    const controller = new AbortController();
    pickerAbortRef.current = controller;

    const qs = buildQuery({
      q: pickerQuery,
      folder: pickerFolder,
      hasBird: pickerStatus === 'birds' ? 'true' : undefined,
      confirmedOnly: pickerStatus === 'confirmed' ? 'true' : undefined,
      unanalyzedOnly: pickerStatus === 'unanalyzed' ? 'true' : undefined,
      page: pickerPage,
      pageSize: 18,
    });

    apiGet<{ items?: PhotoLite[]; total?: number; totalPages?: number }>(`/api/photos${qs}`, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setPickerPhotos(res.items || []);
        setPickerTotal(res.total || 0);
        setPickerPages(res.totalPages || 1);
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          /* ignore transient offline state */
        }
      });
  }, [pickerQuery, pickerFolder, pickerStatus, pickerPage]);

  const loadObservations = useCallback(() => {
    obsAbortRef.current?.abort();
    const controller = new AbortController();
    obsAbortRef.current = controller;

    const qs = buildQuery({
      q: obsSearch,
      species: obsFilterSpecies,
      confirmedOnly: obsConfirmedOnly ? 'true' : undefined,
      limit: 300,
    });

    apiGet<BirdObservation[]>(`/api/birds/observations${qs}`, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setObservations(list);
      })
      .catch(() => {});

    apiGet<BirdChecklistData>('/api/birds/checklist', controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setChecklist(data);
      })
      .catch(() => {});
  }, [obsSearch, obsFilterSpecies, obsConfirmedOnly]);

  const loadSimilarBirds = useCallback((assetId?: string | null) => {
    similarAbortRef.current?.abort();
    if (!assetId) {
      setSimilarBirds([]);
      return;
    }
    const controller = new AbortController();
    similarAbortRef.current = controller;
    apiGet<SimilarBirdHit[]>(`/api/birds/similar${buildQuery({ assetId, limit: 8 })}`, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setSimilarBirds(list);
      })
      .catch((err) => {
        if (!isAbortError(err) && !controller.signal.aborted) setSimilarBirds([]);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<BirdBatchStatus>('/api/birds/batch', controller.signal)
      .then((st) => {
        if (!controller.signal.aborted) setBatch(st);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      analyzeAbortRef.current?.abort();
      similarAbortRef.current?.abort();
      pickerAbortRef.current?.abort();
      obsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(loadPickerPhotos, 100);
    return () => window.clearTimeout(timer);
  }, [loadPickerPhotos]);

  useEffect(() => {
    const timer = window.setTimeout(loadObservations, 100);
    return () => window.clearTimeout(timer);
  }, [loadObservations]);

  // Poll batch status while running
  useEffect(() => {
    if (batch?.state !== 'running') return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const next = await apiGet<BirdBatchStatus>('/api/birds/batch');
        if (cancelled) return;
        if (next.birds !== lastBatchBirdsRef.current || next.state !== 'running') {
          loadObservations();
          loadPickerPhotos();
        }
        if (next.state !== 'running') onSaved();
        lastBatchBirdsRef.current = next.birds;
        setBatch(next);
      } catch {
        /* ignore transient errors */
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [batch?.state, loadObservations, loadPickerPhotos, onSaved]);

  const analyze = useCallback(
    async (body: Record<string, unknown>, customCrop?: CropBox | null) => {
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const reqSeq = ++analyzeSeqRef.current;

      setAnalyzing(true);
      setConfirmedName(null);
      if (customCrop === undefined) setManualCrop(null);

      try {
        const payload: Record<string, unknown> = {
          ...body,
          mode,
          bypassGate: bypassGate || mode === 'diagnostic',
          usePersonalPrototypes,
        };
        if (customCrop && customCrop.w >= 0.03 && customCrop.h >= 0.03) {
          payload.crop = { x: customCrop.x, y: customCrop.y, w: customCrop.w, h: customCrop.h };
        }
        const data = await apiSend<BirdAnalysisResult>('POST', '/api/analyze/bird', payload, controller.signal);
        if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;

        setResult(data);
        setSelectedAsset(data.assetId);
        setSubTab('workbench');
        loadSimilarBirds(data.assetId);
        if (data.saved) {
          loadObservations();
          loadPickerPhotos();
          onSaved();
        }
      } catch (err) {
        if (isAbortError(err) || reqSeq !== analyzeSeqRef.current) return;
        toast.error(err instanceof Error ? err.message : '鸟类推理分析失败');
      } finally {
        if (reqSeq === analyzeSeqRef.current) setAnalyzing(false);
      }
    },
    [mode, bypassGate, usePersonalPrototypes, loadObservations, loadPickerPhotos, loadSimilarBirds, onSaved, toast]
  );

  const analyzeBurstConsensus = useCallback(
    async (burstGroupId: string) => {
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const reqSeq = ++analyzeSeqRef.current;

      setAnalyzing(true);
      setConfirmedName(null);
      setManualCrop(null);
      try {
        const data = await apiSend<BirdAnalysisResult>(
          'POST',
          '/api/analyze/bird/burst',
          { burstGroupId, usePersonalPrototypes },
          controller.signal
        );
        if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;

        setResult(data);
        setSelectedAsset(data.assetId);
        setApplyToBurst(true);
        loadSimilarBirds(data.assetId);
        toast.success(`已完成连拍多帧联合识别，最佳合焦帧 #${(data.bestKeeperIndex ?? 0) + 1}`);
      } catch (err) {
        if (isAbortError(err) || reqSeq !== analyzeSeqRef.current) return;
        toast.error(err instanceof Error ? err.message : '连拍联合识别失败');
      } finally {
        if (reqSeq === analyzeSeqRef.current) setAnalyzing(false);
      }
    },
    [usePersonalPrototypes, loadSimilarBirds, toast]
  );

  // Deep-link from Photo Workbench / Travel Map / Search
  useEffect(() => {
    if (initialAssetId) {
      setSelectedPhotoMeta(null);
      setApplyToBurst(false);
      void analyze({ assetId: initialAssetId });
      onClearInitialAsset?.();
    }
  }, [initialAssetId, analyze, onClearInitialAsset]);

  const pickFileElectron = async () => {
    if (window.electronAPI) {
      const path = await window.electronAPI.selectImage();
      if (path) {
        setSelectedPhotoMeta(null);
        setApplyToBurst(false);
        void analyze({ imagePath: path });
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFile = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedPhotoMeta(null);
        setApplyToBurst(false);
        void analyze({ imageBase64: reader.result, filename: file.name });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = async (cand: ConfirmCandidateInput) => {
    if (!result) return;
    try {
      const resp = await apiSend<{ status: string; confirmedCount: number }>('POST', '/api/birds/confirm', {
        assetId: result.assetId,
        scientificName: cand.scientificName,
        commonNameZH: cand.commonNameZH,
        commonNameEN: cand.commonNameEN,
        family: cand.family,
        familyZH: cand.familyZH,
        notes: fieldNotes,
        crop: manualCrop || result.detectedCrop,
        applyToBurst,
      });
      const label = `${cand.commonNameZH || cand.scientificName}${
        resp.confirmedCount > 1 ? ` (已同步连拍组 ${resp.confirmedCount} 张)` : ''
      }`;
      setConfirmedName(label);
      toast.success(`已确认鸟种：${label}`);
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '确认物种失败');
    }
  };

  const handleDismissNotABird = async () => {
    if (!result) return;
    try {
      await apiSend('POST', '/api/birds/confirm', { assetId: result.assetId, notABird: true });
      setConfirmedName('已标记为非鸟类 (已移除误报)');
      toast.info('已标记为非鸟类并移除自动记录');
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '标记失败');
    }
  };

  const handleDeleteObs = async (obsId: string) => {
    try {
      await apiSend('DELETE', `/api/birds/observations?id=${encodeURIComponent(obsId)}`);
      toast.info('已删除该条观测记录');
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除观测记录失败');
    }
  };

  const handleRunBatch = async (body: Record<string, unknown>) => {
    try {
      const next = await apiSend<BirdBatchStatus>('POST', '/api/birds/batch', body);
      setBatch(next);
      if (body.action === 'cancel') toast.info('已请求停止批量寻鸟任务');
      else toast.success('已启动 GPU 批量寻鸟任务');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批量任务操作失败');
    }
  };

  const subTabOptions = [
    { value: 'workbench' as const, label: '识别工坊', icon: <Sparkles className="w-3.5 h-3.5" /> },
    {
      value: 'lifelist' as const,
      label: '观鸟名录',
      icon: <Award className="w-3.5 h-3.5" />,
      count: checklist?.uniqueSpecies ?? 0,
    },
    {
      value: 'batch' as const,
      label: '全库批量扫描',
      icon: <Cpu className="w-3.5 h-3.5" />,
      dot: batch?.state === 'running',
    },
  ];

  const personalProtoCount =
    engineStatus?.birdSummary?.personalPrototypeSpecies ?? result?.personalPrototypeCount ?? 0;

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          handleBrowserFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <StudioHeader
        icon={Bird}
        iconTone="bio"
        title="BioCLIP 2++ 东亚鸟类 AI 识别工坊"
        subtitleEn="Bird AI Studio"
        description={`全量 ${engineStatus?.candidateVocabularySize || 325} 种东亚鸟类（含国家一/二级保护名录） · 14视图多鸟定位 · 连拍合焦联合识别 · 离线少样本自学习 · 相似羽色检索`}
        actions={
          <>
            <SegmentedControl<BirdSubTab>
              tone="bio"
              value={subTab}
              onChange={setSubTab}
              options={subTabOptions}
              ariaLabel="鸟类识别工坊视图切换"
            />
            <Button
              variant="bio"
              size="sm"
              loading={analyzing}
              onClick={pickFileElectron}
              leftIcon={<Upload className="w-3.5 h-3.5" />}
            >
              打开/上传鸟片
            </Button>
          </>
        }
      />

      {engineStatus?.classifierError && (
        <Panel variant="danger" padding="sm" className="text-xs text-danger flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>鸟类推理模型未就绪：{engineStatus.classifierError}</span>
        </Panel>
      )}

      {subTab === 'workbench' && (
        <div className="space-y-4">
          <BirdPhotoPicker
            photos={pickerPhotos}
            total={pickerTotal}
            page={pickerPage}
            totalPages={pickerPages}
            query={pickerQuery}
            folder={pickerFolder}
            status={pickerStatus}
            facets={facets}
            mode={mode}
            usePersonalPrototypes={usePersonalPrototypes}
            personalPrototypeSpeciesCount={personalProtoCount}
            bypassGate={bypassGate}
            selectedAsset={selectedAsset}
            analyzing={analyzing}
            onQueryChange={(v) => {
              setPickerQuery(v);
              setPickerPage(1);
            }}
            onFolderChange={(v) => {
              setPickerFolder(v);
              setPickerPage(1);
            }}
            onStatusChange={(v) => {
              setPickerStatus(v);
              setPickerPage(1);
            }}
            onPageChange={setPickerPage}
            onModeChange={setMode}
            onUsePersonalPrototypesChange={setUsePersonalPrototypes}
            onBypassGateChange={setBypassGate}
            onSelectPhoto={(p) => {
              setSelectedPhotoMeta(p);
              setApplyToBurst(false);
              void analyze({ assetId: p.assetId });
            }}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5">
              <BirdRoiCanvas
                result={result}
                engineStatus={engineStatus}
                selectedPhotoMeta={selectedPhotoMeta}
                manualCrop={manualCrop}
                analyzing={analyzing}
                onManualCropChange={setManualCrop}
                onAnalyzeCrop={(crop) => {
                  if (!result) return;
                  void analyze({ assetId: result.assetId, resourceId: result.resourceId }, crop);
                }}
                onAnalyzeBurst={analyzeBurstConsensus}
                onDropFile={handleBrowserFile}
              />
            </div>

            <div className="lg:col-span-7">
              <BirdResultPanel
                result={result}
                mode={mode}
                bypassGate={bypassGate}
                confirmedName={confirmedName}
                selectedPhotoMeta={selectedPhotoMeta}
                fieldNotes={fieldNotes}
                applyToBurst={applyToBurst}
                similarBirds={similarBirds}
                observations={observations}
                onFieldNotesChange={setFieldNotes}
                onApplyToBurstChange={setApplyToBurst}
                onConfirm={handleConfirm}
                onDismissNotABird={handleDismissNotABird}
                onSelectDetection={(box) => {
                  if (!result) return;
                  setManualCrop(box);
                  void analyze({ assetId: result.assetId, resourceId: result.resourceId }, box);
                }}
                onInspectAsset={(assetId) => {
                  setSelectedPhotoMeta(null);
                  setApplyToBurst(false);
                  void analyze({ assetId });
                }}
                onDeleteObservation={handleDeleteObs}
                onOpenLifeList={() => setSubTab('lifelist')}
              />
            </div>
          </div>
        </div>
      )}

      {subTab === 'lifelist' && (
        <BirdLifeListTab
          checklist={checklist}
          observations={observations}
          obsFilterSpecies={obsFilterSpecies}
          obsSearch={obsSearch}
          obsConfirmedOnly={obsConfirmedOnly}
          onFilterSpeciesChange={setObsFilterSpecies}
          onObsSearchChange={setObsSearch}
          onObsConfirmedOnlyChange={setObsConfirmedOnly}
          onInspectAsset={(assetId) => {
            setSelectedPhotoMeta(null);
            setApplyToBurst(false);
            void analyze({ assetId });
          }}
          onDeleteObservation={handleDeleteObs}
          onGoToWorkbench={() => setSubTab('workbench')}
        />
      )}

      {subTab === 'batch' && (
        <BirdBatchTab
          batch={batch}
          facets={facets}
          engineStatus={engineStatus}
          onRunBatch={handleRunBatch}
          onInspectAsset={(assetId) => {
            setSelectedPhotoMeta(null);
            setApplyToBurst(false);
            void analyze({ assetId });
          }}
        />
      )}
    </div>
  );
};
