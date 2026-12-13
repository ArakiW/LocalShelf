import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bird, Cpu, CheckCircle2, AlertCircle, FileSearch, RefreshCw,
  Images, History, Sparkles, Play, Square, Crop, Download, Search, Trash2,
  Award, BookOpen, Upload, X, AlertTriangle, EyeOff, Layers, ChevronLeft, ChevronRight,
  Shield, Focus, Zap, Eye,
} from 'lucide-react';
import { API_BASE, apiGet, apiSend, apiUrl, buildQuery } from '../api';

interface Candidate {
  scientificName: string;
  commonNameZH: string;
  commonNameEN: string;
  family: string;
  familyZH: string;
  order?: string;
  orderZH?: string;
  protectionLevel?: string;
  protectionZH?: string;
  guild?: string;
  guildZH?: string;
  confidence: number;
  cosine?: number;
  logit: number;
}

interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  peakCosine?: number;
}

interface BirdDetection {
  box: CropBox;
  label: string;
  peakCosine: number;
  scientificName: string;
  commonNameZH: string;
  commonNameEN: string;
  family: string;
  familyZH: string;
  protectionLevel?: string;
  protectionZH?: string;
  confidence: number;
}

interface BurstFrameReport {
  index: number;
  assetId?: string;
  resourceId?: string;
  filename?: string;
  thumbUrl?: string;
  sharpnessScore: number;
  peakCosine: number;
  top1Species: string;
  commonNameZH: string;
  confidence: number;
}

interface SimilarBirdHit {
  assetId: string;
  scientificName: string | null;
  commonNameZH: string;
  commonNameEN: string;
  familyZH: string;
  protectionLevel?: string;
  protectionZH?: string;
  confirmed: boolean;
  similarity: number;
  filename: string;
  thumbUrl: string | null;
}

interface AnalysisResult {
  status: string;
  activeProvider: string;
  inferenceMode: string;
  viewsEvaluated: number;
  usedAdaptiveTiles: boolean;
  manualCropApplied: boolean;
  personalPrototypeBoosted?: boolean;
  personalPrototypeCount?: number;
  sharpnessScore?: number | null;
  detectedCrop?: CropBox;
  detections?: BirdDetection[];
  burstFrames?: BurstFrameReport[];
  bestKeeperIndex?: number;
  bestKeeperAssetId?: string;
  presenceGateStatus: string;
  presenceGatePassed: boolean;
  top1Cosine: number;
  peakCosine?: number;
  marginTop1Top2?: number;
  entropy?: number;
  confidenceTier?: string;
  lookAlikeAlert?: string | null;
  geoTemporalAdvisory?: {
    seasonality: string;
    rarity: string;
    message: string;
  } | null;
  emittedState: string;
  emittedScientificName: string | null;
  emittedCommonNameZH: string | null;
  emittedCommonNameEN: string | null;
  emittedTaxonRank: string | null;
  emittedConfidence: number;
  family: string | null;
  familyZH: string | null;
  familyConfidence?: number;
  order?: string | null;
  orderZH?: string | null;
  protectionLevel?: string | null;
  protectionZH?: string | null;
  guild?: string | null;
  guildZH?: string | null;
  genus: string | null;
  genusConfidence?: number;
  rawTop1Species: string;
  rawTop1Confidence: number;
  rawTop1Logit: number;
  candidateVocabularySize: number;
  candidates: Candidate[];
  imageWidth: number;
  imageHeight: number;
  inferenceMs: number;
  assetId: string;
  resourceId: string;
  filename: string;
  imageUrl: string;
  saved: boolean;
}

interface Observation {
  id: string;
  assetId: string;
  filename?: string;
  scientificName: string;
  commonNameZH: string | null;
  commonNameEN: string | null;
  family: string | null;
  familyZH?: string | null;
  state: string;
  confidence: number;
  confirmed: boolean;
  thumbUrl: string | null;
  observationDate: number;
  notes?: string;
  confidenceTier?: string;
}

interface ChecklistSpecies {
  scientificName: string;
  commonNameZH: string;
  commonNameEN: string;
  family: string;
  familyZH: string;
  order: string;
  orderZH: string;
  protectionLevel?: string;
  protectionZH?: string;
  guildZH?: string;
  count: number;
  confirmedCount: number;
  maxConfidence: number;
  firstSeen: number;
  lastSeen: number;
  sampleAssetId: string;
  thumbUrl: string | null;
}

interface ChecklistData {
  totalObservations: number;
  confirmedObservations: number;
  uniqueSpecies: number;
  uniqueFamilies: number;
  species: ChecklistSpecies[];
  families: { family: string; familyZH: string; sightings: number; speciesCount: number }[];
}

interface TaxonEntry {
  scientificName: string;
  genus: string;
  commonNameZH: string;
  commonNameEN: string;
  family: string;
  familyZH: string;
  order: string;
  orderZH: string;
  protectionLevel?: string;
  protectionZH?: string;
  guildZH?: string;
}

interface PhotoLite {
  assetId: string;
  title: string;
  filename: string;
  folder?: string;
  thumbUrl?: string;
  speciesZH?: string;
  birdConfirmed?: boolean;
  burstGroupId?: string | null;
  burstCount?: number;
  isSample?: boolean;
}

interface BatchStatus {
  state: 'idle' | 'running' | 'finished' | 'cancelled';
  total: number;
  done: number;
  birds: number;
  noBird: number;
  errors: number;
  current: string | null;
  mode?: string;
  scope?: string;
  photosPerSec?: number;
  etaSeconds?: number | null;
  recentFinds?: {
    assetId: string;
    filename: string;
    scientificName: string;
    commonNameZH: string;
    confidence: number;
    state: string;
    thumbUrl: string;
  }[];
}

interface Props {
  photos?: PhotoLite[];
  engineStatus: any;
  onSaved: () => void;
  initialAssetId?: string | null;
  onClearInitialAsset?: () => void;
}

const STATE_STYLE: Record<string, string> = {
  SPECIES_CANDIDATE: 'bg-emerald-500 text-black',
  GENUS_CANDIDATE: 'bg-sky-400 text-black',
  FAMILY_CANDIDATE: 'bg-indigo-400 text-black',
  UNIDENTIFIED_BIRD: 'bg-amber-400 text-black',
  NO_BIRD_DETECTED: 'bg-slate-600 text-white',
};

const TIER_STYLE: Record<string, string> = {
  HIGH: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  MODERATE: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  AMBIGUOUS: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  LOW: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

const PROTECTION_BADGE = (level?: string | null, zh?: string | null) => {
  if (level === 'CN-I') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/50 text-[10px] font-bold inline-flex items-center gap-0.5 shrink-0">
        <Shield className="w-2.5 h-2.5" /> {zh || '国家一级保护'}
      </span>
    );
  }
  if (level === 'CN-II') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/40 text-[10px] font-semibold inline-flex items-center gap-0.5 shrink-0">
        <Shield className="w-2.5 h-2.5" /> {zh || '国家二级保护'}
      </span>
    );
  }
  return null;
};

export const BioCLIPBirdStudio: React.FC<Props> = ({
  engineStatus,
  onSaved,
  initialAssetId,
  onClearInitialAsset,
}) => {
  const [subTab, setSubTab] = useState<'workbench' | 'lifelist' | 'batch'>('workbench');
  const [analyzing, setAnalyzing] = useState(false);
  const [mode, setMode] = useState<'smart' | 'deep' | 'fast' | 'diagnostic'>('smart');
  const [bypassGate, setBypassGate] = useState(false);
  const [usePersonalPrototypes, setUsePersonalPrototypes] = useState(true);
  const [confirmedName, setConfirmedName] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [similarBirds, setSimilarBirds] = useState<SimilarBirdHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [selectedPhotoMeta, setSelectedPhotoMeta] = useState<PhotoLite | null>(null);

  // Manual ROI crop drawing state
  const imgContainerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [manualCrop, setManualCrop] = useState<CropBox | null>(null);
  const [draggingStart, setDraggingStart] = useState<{ x: number; y: number } | null>(null);
  const [imgRect, setImgRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Birder curation state
  const [fieldNotes, setFieldNotes] = useState('');
  const [applyToBurst, setApplyToBurst] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualMatches, setManualMatches] = useState<TaxonEntry[]>([]);
  const [showManualPicker, setShowManualPicker] = useState(false);

  // Paginated photo picker state
  const [pickerPhotos, setPickerPhotos] = useState<PhotoLite[]>([]);
  const [pickerTotal, setPickerTotal] = useState(0);
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerPages, setPickerPages] = useState(1);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFolder, setPickerFolder] = useState('');
  const [pickerStatus, setPickerStatus] = useState<'all' | 'unanalyzed' | 'birds' | 'confirmed'>('all');
  const [folders, setFolders] = useState<{ value: string; count: number }[]>([]);
  const [roots, setRoots] = useState<{ id: string; label: string; path: string }[]>([]);
  const [cameras, setCameras] = useState<{ value: string; count: number }[]>([]);
  const [lenses, setLenses] = useState<{ value: string; count: number }[]>([]);
  const [photoYears, setPhotoYears] = useState<{ value: string; count: number }[]>([]);
  const [telephoto200Count, setTelephoto200Count] = useState(0);

  // Observations & Life List state
  const [observations, setObservations] = useState<Observation[]>([]);
  const [obsFilterSpecies, setObsFilterSpecies] = useState('');
  const [obsSearch, setObsSearch] = useState('');
  const [obsConfirmedOnly, setObsConfirmedOnly] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistData | null>(null);
  const [atlasQuery, setAtlasQuery] = useState('');
  const [atlasProtection, setAtlasProtection] = useState<'' | 'CN-I' | 'CN-II'>('');
  const [atlasSpecies, setAtlasSpecies] = useState<TaxonEntry[]>([]);
  const [showAtlas, setShowAtlas] = useState(false);

  // Batch state (with Telephoto & EXIF Smart Pre-Filter)
  const [batch, setBatch] = useState<BatchStatus | null>(null);
  const [batchMode, setBatchMode] = useState<'fast' | 'smart'>('fast');
  const [batchScopeFolder, setBatchScopeFolder] = useState('');
  const [batchScopeRoot, setBatchScopeRoot] = useState('');
  const [batchMinFocal, setBatchMinFocal] = useState<number>(0);
  const [batchCamera, setBatchCamera] = useState('');
  const [batchLens, setBatchLens] = useState('');
  const [batchYear, setBatchYear] = useState('');
  const [batchPreview, setBatchPreview] = useState<{ matchingCount: number; alreadyAnalyzedCount?: number; libraryTotal: number; skippedCount: number } | null>(null);
  const lastBirds = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadFacets = useCallback(() => {
    apiGet<any>('/api/facets')
      .then((f) => {
        setFolders(f.photoFolders || []);
        setRoots(f.roots || []);
        setCameras(f.cameras || []);
        setLenses(f.lenses || []);
        setPhotoYears(f.photoYears || []);
        setTelephoto200Count(f.telephoto200Count || 0);
      })
      .catch(() => {});
  }, []);

  const loadPickerPhotos = useCallback(() => {
    const qs = buildQuery({
      q: pickerQuery,
      folder: pickerFolder,
      hasBird: pickerStatus === 'birds' ? 'true' : undefined,
      confirmedOnly: pickerStatus === 'confirmed' ? 'true' : undefined,
      unanalyzedOnly: pickerStatus === 'unanalyzed' ? 'true' : undefined,
      page: pickerPage,
      pageSize: 18,
    });
    apiGet<any>(`/api/photos${qs}`)
      .then((res) => {
        setPickerPhotos(res.items || []);
        setPickerTotal(res.total || 0);
        setPickerPages(res.totalPages || 1);
      })
      .catch(() => {});
  }, [pickerQuery, pickerFolder, pickerStatus, pickerPage]);

  const loadObservations = useCallback(() => {
    const qs = buildQuery({
      q: obsSearch,
      species: obsFilterSpecies,
      confirmedOnly: obsConfirmedOnly ? 'true' : undefined,
      limit: 300,
    });
    apiGet<Observation[]>(`/api/birds/observations${qs}`).then(setObservations).catch(() => {});
    apiGet<ChecklistData>('/api/birds/checklist').then(setChecklist).catch(() => {});
  }, [obsSearch, obsFilterSpecies, obsConfirmedOnly]);

  useEffect(() => {
    loadFacets();
    apiGet<BatchStatus>('/api/birds/batch').then(setBatch).catch(() => {});
  }, [loadFacets]);

  useEffect(() => {
    loadPickerPhotos();
  }, [loadPickerPhotos]);

  useEffect(() => {
    loadObservations();
  }, [loadObservations]);

  // Live preview of matching candidate count for Smart Telephoto/EXIF Batch Scanner
  useEffect(() => {
    if (subTab !== 'batch') return;
    const qs = buildQuery({
      rootId: batchScopeRoot || undefined,
      folder: batchScopeFolder || undefined,
      camera: batchCamera || undefined,
      lens: batchLens || undefined,
      year: batchYear || undefined,
      minFocalLength: batchMinFocal > 0 ? batchMinFocal : undefined,
    });
    apiGet<{ matchingCount: number; alreadyAnalyzedCount?: number; libraryTotal: number; skippedCount: number }>(`/api/birds/batch/preview${qs}`)
      .then(setBatchPreview)
      .catch(() => {});
  }, [subTab, batchScopeRoot, batchScopeFolder, batchCamera, batchLens, batchYear, batchMinFocal, batch?.state]);

  // Manual 325-species search
  useEffect(() => {
    if (!showManualPicker) return;
    const t = setTimeout(() => {
      apiGet<TaxonEntry[]>(`/api/birds/taxonomy${buildQuery({ q: manualQuery, limit: 25 })}`)
        .then(setManualMatches)
        .catch(() => {});
    }, 120);
    return () => clearTimeout(t);
  }, [manualQuery, showManualPicker]);

  // Atlas 325-species browse
  useEffect(() => {
    if (!showAtlas) return;
    const t = setTimeout(() => {
      apiGet<TaxonEntry[]>(`/api/birds/taxonomy${buildQuery({ q: atlasQuery, protection: atlasProtection, limit: 325 })}`)
        .then(setAtlasSpecies)
        .catch(() => {});
    }, 120);
    return () => clearTimeout(t);
  }, [atlasQuery, atlasProtection, showAtlas]);

  // Poll batch status
  useEffect(() => {
    if (batch?.state !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const next = await apiGet<BatchStatus>('/api/birds/batch');
        if (next.birds !== lastBirds.current || next.state !== 'running') {
          loadObservations();
          loadPickerPhotos();
        }
        if (next.state !== 'running') onSaved();
        lastBirds.current = next.birds;
        setBatch(next);
      } catch {
        /* ignore transient errors */
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [batch?.state, loadObservations, loadPickerPhotos, onSaved]);

  const computeImageBox = useCallback(() => {
    const container = imgContainerRef.current;
    const img = imgRef.current;
    if (!container || !img || !img.naturalWidth || !img.naturalHeight) return;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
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
    window.addEventListener('resize', computeImageBox);
    return () => window.removeEventListener('resize', computeImageBox);
  }, [computeImageBox]);

  const loadSimilarBirds = useCallback((assetId?: string | null) => {
    if (!assetId) {
      setSimilarBirds([]);
      return;
    }
    apiGet<SimilarBirdHit[]>(`/api/birds/similar${buildQuery({ assetId, limit: 8 })}`)
      .then(setSimilarBirds)
      .catch(() => setSimilarBirds([]));
  }, []);

  const analyze = useCallback(async (body: Record<string, unknown>, customCrop?: CropBox | null) => {
    setAnalyzing(true);
    setConfirmedName(null);
    setError(null);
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
      const data = await apiSend<AnalysisResult>('POST', '/api/analyze/bird', payload);
      setResult(data);
      setSelectedAsset(data.assetId);
      setSubTab('workbench');
      loadSimilarBirds(data.assetId);
      if (data.saved) {
        loadObservations();
        loadPickerPhotos();
        onSaved();
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setAnalyzing(false);
    }
  }, [mode, bypassGate, usePersonalPrototypes, loadObservations, loadPickerPhotos, loadSimilarBirds, onSaved]);

  const analyzeBurstConsensus = useCallback(async (burstGroupId: string) => {
    setAnalyzing(true);
    setConfirmedName(null);
    setError(null);
    setManualCrop(null);
    try {
      const data = await apiSend<AnalysisResult>('POST', '/api/analyze/bird/burst', {
        burstGroupId,
        usePersonalPrototypes,
      });
      setResult(data);
      setSelectedAsset(data.assetId);
      setApplyToBurst(true);
      loadSimilarBirds(data.assetId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setAnalyzing(false);
    }
  }, [usePersonalPrototypes, loadSimilarBirds]);

  // Deep-link from Photo Workbench ("Identify Bird")
  useEffect(() => {
    if (initialAssetId) {
      analyze({ assetId: initialAssetId });
      onClearInitialAsset?.();
    }
  }, [initialAssetId, analyze, onClearInitialAsset]);

  const pickFileElectron = async () => {
    if (window.electronAPI) {
      const path = await window.electronAPI.selectImage();
      if (path) {
        setSelectedPhotoMeta(null);
        analyze({ imagePath: path });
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
        analyze({ imageBase64: reader.result, filename: file.name });
      }
    };
    reader.readAsDataURL(file);
  };

  const confirm = async (cand: {
    scientificName: string;
    commonNameZH?: string | null;
    commonNameEN?: string | null;
    family?: string | null;
    familyZH?: string | null;
  }) => {
    if (!result) return;
    setError(null);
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
      setConfirmedName(
        `${cand.commonNameZH || cand.scientificName}${resp.confirmedCount > 1 ? ` (已同步连拍组 ${resp.confirmedCount} 张)` : ''}`
      );
      setShowManualPicker(false);
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const dismissNotABird = async () => {
    if (!result) return;
    try {
      await apiSend('POST', '/api/birds/confirm', { assetId: result.assetId, notABird: true });
      setConfirmedName('已标记为非鸟类 (已移除误报)');
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const deleteObs = async (obsId: string) => {
    try {
      await apiSend('DELETE', `/api/birds/observations?id=${encodeURIComponent(obsId)}`);
      loadObservations();
      loadPickerPhotos();
      onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const runBatch = async (body: Record<string, unknown>) => {
    setError(null);
    try {
      setBatch(await apiSend<BatchStatus>('POST', '/api/birds/batch', body));
    } catch (e: any) {
      setError(e.message);
    }
  };

  // Mouse-drag manual ROI box coordinates normalized to the rendered image rect
  const eventToNorm = (e: React.MouseEvent): { x: number; y: number } | null => {
    if (!imgContainerRef.current || !imgRect) return null;
    const bounds = imgContainerRef.current.getBoundingClientRect();
    const rx = (e.clientX - bounds.left - imgRect.left) / imgRect.width;
    const ry = (e.clientY - bounds.top - imgRect.top) / imgRect.height;
    return { x: Math.max(0, Math.min(1, rx)), y: Math.max(0, Math.min(1, ry)) };
  };

  const onCanvasMouseDown = (e: React.MouseEvent) => {
    if (!result || analyzing) return;
    const pt = eventToNorm(e);
    if (!pt) return;
    setDraggingStart(pt);
    setManualCrop({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const onCanvasMouseMove = (e: React.MouseEvent) => {
    if (!draggingStart) return;
    const pt = eventToNorm(e);
    if (!pt) return;
    setManualCrop({
      x: Math.min(draggingStart.x, pt.x),
      y: Math.min(draggingStart.y, pt.y),
      w: Math.abs(pt.x - draggingStart.x),
      h: Math.abs(pt.y - draggingStart.y),
    });
  };

  const onCanvasMouseUp = () => {
    if (!draggingStart) return;
    setDraggingStart(null);
    if (manualCrop && (manualCrop.w < 0.03 || manualCrop.h < 0.03)) {
      setManualCrop(null);
    }
  };

  const noBird = result?.emittedState === 'NO_BIRD_DETECTED';
  const top = result?.candidates?.[0];

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleBrowserFile(e.target.files?.[0])}
      />

      {/* Studio Header + Sub-Tab Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Bird className="w-5 h-5 text-emerald-400" />
            BioCLIP 2++ 东亚鸟类 AI 识别工坊
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            全量 {engineStatus?.candidateVocabularySize || 325} 种东亚鸟类（含国家一/二级保护名录） · 14视图多鸟定位 · 连拍合焦联合识别 · 离线少样本自学习 · 相似羽色检索
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-900 border border-slate-800 p-1 rounded-xl text-xs">
            <button
              onClick={() => setSubTab('workbench')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
                subTab === 'workbench' ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              识别工坊
            </button>
            <button
              onClick={() => setSubTab('lifelist')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
                subTab === 'lifelist' ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              观鸟名录 ({checklist?.uniqueSpecies ?? 0})
            </button>
            <button
              onClick={() => setSubTab('batch')}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-all ${
                subTab === 'batch' ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              全库批量扫描
              {batch?.state === 'running' && <span className="w-2 h-2 rounded-full bg-amber-300 animate-ping" />}
            </button>
          </div>

          <button
            onClick={pickFileElectron}
            disabled={analyzing}
            className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs rounded-xl flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 disabled:opacity-50"
          >
            {analyzing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            打开/上传鸟片
          </button>
        </div>
      </div>

      {engineStatus?.classifierError && (
        <div className="px-4 py-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Classifier not loaded: {engineStatus.classifierError}
        </div>
      )}
      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{error}</span>
          <button onClick={() => setError(null)} className="text-rose-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* ==================== TAB 1: AI WORKBENCH ==================== */}
      {subTab === 'workbench' && (
        <div className="space-y-5">
          {/* Mode Bar + Searchable Paginated Photo Picker */}
          <div className="p-4 bg-slate-900/80 border border-slate-800 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400 font-semibold flex items-center gap-1.5">
                  <Images className="w-4 h-4 text-sky-400" />
                  图库选片 ({pickerTotal.toLocaleString()})
                </span>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                  <input
                    value={pickerQuery}
                    onChange={(e) => { setPickerQuery(e.target.value); setPickerPage(1); }}
                    placeholder="搜索文件名、鸟种、镜头..."
                    className="pl-8 pr-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white w-48 focus:outline-none focus:border-emerald-500 select-text"
                  />
                </div>
                <select
                  value={pickerFolder}
                  onChange={(e) => { setPickerFolder(e.target.value); setPickerPage(1); }}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  <option value="">全部文件夹</option>
                  {folders.map((f) => (
                    <option key={f.value} value={f.value}>{f.value} ({f.count})</option>
                  ))}
                </select>
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  {([
                    ['all', '全部'],
                    ['unanalyzed', '未识别'],
                    ['birds', '含鸟类'],
                    ['confirmed', '已确认'],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => { setPickerStatus(k); setPickerPage(1); }}
                      className={`px-2 py-0.5 rounded-md transition-colors ${
                        pickerStatus === k ? 'bg-sky-500 text-black font-semibold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Inference Mode Controls */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                  {([
                    ['smart', '智能多尺度 TTA'],
                    ['deep', '深度多鸟 14视图'],
                    ['fast', '极速双视图'],
                    ['diagnostic', '1:1 诊断'],
                  ] as const).map(([m, lbl]) => (
                    <button
                      key={m}
                      onClick={() => setMode(m)}
                      className={`px-2 py-0.5 rounded-md transition-colors ${
                        mode === m ? 'bg-emerald-500 text-black font-semibold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-amber-300 cursor-pointer" title="利用您已人工确认的鸟类照片离线微调原型特征">
                  <input
                    type="checkbox"
                    checked={usePersonalPrototypes}
                    onChange={(e) => setUsePersonalPrototypes(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-700 text-amber-400"
                  />
                  <span>少样本增益 ({engineStatus?.birdSummary?.personalPrototypeSpecies ?? result?.personalPrototypeCount ?? 0}种)</span>
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bypassGate}
                    onChange={(e) => setBypassGate(e.target.checked)}
                    className="rounded bg-slate-800 border-slate-700 text-emerald-500"
                  />
                  <span>跳过非鸟过滤</span>
                </label>
              </div>
            </div>

            {/* Paginated Photo Filmstrip */}
            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-2">
              {pickerPhotos.map((p) => (
                <button
                  key={p.assetId}
                  onClick={() => {
                    setSelectedPhotoMeta(p);
                    setApplyToBurst(false);
                    analyze({ assetId: p.assetId });
                  }}
                  disabled={analyzing}
                  title={p.filename}
                  className={`relative rounded-xl overflow-hidden border text-left transition-all disabled:opacity-60 ${
                    selectedAsset === p.assetId
                      ? 'border-emerald-400 ring-2 ring-emerald-400/30'
                      : 'border-slate-800 hover:border-sky-500/60'
                  }`}
                >
                  {p.thumbUrl ? (
                    <img
                      src={apiUrl(p.thumbUrl.replace(/size=\d+/, 'size=160'))}
                      alt={p.title}
                      loading="lazy"
                      className="w-full h-16 object-cover bg-slate-950"
                    />
                  ) : (
                    <div className="w-full h-16 bg-slate-950 flex items-center justify-center">
                      <Bird className="w-4 h-4 text-slate-700" />
                    </div>
                  )}
                  {p.speciesZH && (
                    <span className={`absolute top-1 left-1 px-1 py-0.2 rounded text-[9px] font-bold truncate max-w-[90%] ${
                      p.birdConfirmed ? 'bg-emerald-500 text-black' : 'bg-black/75 text-emerald-300'
                    }`}>
                      {p.speciesZH}
                    </span>
                  )}
                  <div className="px-1.5 py-0.5 text-[10px] text-slate-300 truncate bg-slate-950">{p.title}</div>
                </button>
              ))}
              {pickerPhotos.length === 0 && (
                <div className="col-span-full py-4 text-center text-xs text-slate-500">当前筛选条件下暂无照片。</div>
              )}
            </div>

            {pickerPages > 1 && (
              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span>第 {pickerPage} / {pickerPages} 页 · 共 {pickerTotal.toLocaleString()} 张</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPickerPage((p) => Math.max(1, p - 1))}
                    disabled={pickerPage <= 1}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> 上一页
                  </button>
                  <button
                    onClick={() => setPickerPage((p) => Math.min(pickerPages, p + 1))}
                    disabled={pickerPage >= pickerPages}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 flex items-center gap-1"
                  >
                    下一页 <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Main Workbench Grid: Left Canvas + Right Prediction & Curation */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Interactive Photo Canvas with AI Focus Box & Manual ROI Drawing */}
            <div className="lg:col-span-5 space-y-4">
              <div
                className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleBrowserFile(e.dataTransfer.files?.[0]);
                }}
              >
                <div className="px-4 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold flex items-center gap-1.5">
                    <Crop className="w-3.5 h-3.5 text-amber-400" />
                    鼠标拖拽框选局部鸟类 (ROI 聚焦放大)
                  </span>
                  {result && (
                    <div className="flex items-center gap-1.5">
                      {manualCrop && manualCrop.w >= 0.03 && (
                        <>
                          <button
                            onClick={() => analyze({ assetId: result.assetId, resourceId: result.resourceId }, manualCrop)}
                            disabled={analyzing}
                            className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-black font-bold text-[11px]"
                          >
                            识别框选区域
                          </button>
                          <button
                            onClick={() => {
                              setManualCrop(null);
                              analyze({ assetId: result.assetId, resourceId: result.resourceId }, null);
                            }}
                            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                          >
                            全图重识
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div
                  ref={imgContainerRef}
                  onMouseDown={onCanvasMouseDown}
                  onMouseMove={onCanvasMouseMove}
                  onMouseUp={onCanvasMouseUp}
                  onMouseLeave={onCanvasMouseUp}
                  className="aspect-[4/3] w-full bg-black relative flex items-center justify-center select-none cursor-crosshair overflow-hidden"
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
                      {/* Multi-Bird Deep Detection Boxes (Clickable to zoom/focus each bird!) */}
                      {imgRect && result.detections && result.detections.length > 0 && !manualCrop ? (
                        result.detections.map((det, idx) => (
                          <div
                            key={`${det.scientificName}-${idx}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setManualCrop(det.box);
                              analyze({ assetId: result.assetId, resourceId: result.resourceId }, det.box);
                            }}
                            title={`点击聚焦单鸟复核: ${det.commonNameZH} (${(det.confidence * 100).toFixed(0)}%)`}
                            className={`absolute border-2 cursor-pointer rounded-md transition-all hover:bg-emerald-400/15 ${
                              idx === 0 ? 'border-emerald-400 bg-emerald-400/5' : 'border-sky-400 bg-sky-400/5'
                            }`}
                            style={{
                              left: imgRect.left + det.box.x * imgRect.width,
                              top: imgRect.top + det.box.y * imgRect.height,
                              width: det.box.w * imgRect.width,
                              height: det.box.h * imgRect.height,
                            }}
                          >
                            <span
                              className={`absolute ${det.box.y < 0.08 ? 'top-1 left-1' : '-top-5 left-0'} px-1.5 py-0.5 rounded text-[9px] font-bold font-mono whitespace-nowrap ${
                                idx === 0 ? 'bg-emerald-500 text-black' : 'bg-sky-400 text-black'
                              }`}
                            >
                              #{idx + 1} {det.commonNameZH} {(det.confidence * 100).toFixed(0)}%
                            </span>
                          </div>
                        ))
                      ) : imgRect && result.detectedCrop && !manualCrop ? (
                        <div
                          className="absolute border-2 border-dashed border-emerald-400/80 bg-emerald-400/5 pointer-events-none rounded-md"
                          style={{
                            left: imgRect.left + result.detectedCrop.x * imgRect.width,
                            top: imgRect.top + result.detectedCrop.y * imgRect.height,
                            width: result.detectedCrop.w * imgRect.width,
                            height: result.detectedCrop.h * imgRect.height,
                          }}
                        >
                          <span className={`absolute ${result.detectedCrop.y < 0.08 ? 'top-1.5 left-1.5' : '-top-5 left-0'} px-1.5 py-0.5 rounded bg-emerald-500/90 text-black text-[9px] font-bold font-mono whitespace-nowrap`}>
                            AI Focus: {result.detectedCrop.label || 'auto'}
                          </span>
                        </div>
                      ) : null}
                      {/* User Manual ROI Box */}
                      {imgRect && manualCrop && manualCrop.w > 0.01 && (
                        <div
                          className="absolute border-2 border-amber-400 bg-amber-400/15 pointer-events-none rounded-md shadow-lg"
                          style={{
                            left: imgRect.left + manualCrop.x * imgRect.width,
                            top: imgRect.top + manualCrop.y * imgRect.height,
                            width: manualCrop.w * imgRect.width,
                            height: manualCrop.h * imgRect.height,
                          }}
                        >
                          <span className={`absolute ${manualCrop.y < 0.08 ? 'top-1.5 left-1.5' : '-top-5 left-0'} px-1.5 py-0.5 rounded bg-amber-400 text-black text-[9px] font-bold font-mono whitespace-nowrap`}>
                            Manual ROI ({Math.round(manualCrop.w * 100)}% × {Math.round(manualCrop.h * 100)}%)
                          </span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-xs text-slate-500 flex flex-col items-center gap-2 text-center px-6">
                      <Bird className="w-10 h-10 text-slate-700" />
                      <span>选择上方图库照片、点击“打开/上传鸟片”，或将本地鸟片拖拽到此处</span>
                    </div>
                  )}
                </div>

                {result && (
                  <div className="p-3.5 bg-slate-950/80 border-t border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="truncate"><span className="text-slate-500">文件: </span><span className="text-white font-mono">{result.filename}</span></div>
                    <div className="text-right"><span className="text-slate-500">分辨率: </span><span className="text-white font-mono">{result.imageWidth}×{result.imageHeight}</span></div>
                    <div><span className="text-slate-500">模式: </span><span className="text-emerald-300 font-mono">{result.inferenceMode} ({result.viewsEvaluated} views{result.usedAdaptiveTiles ? ' + tiles' : ''})</span></div>
                    <div className="text-right flex items-center justify-end gap-2">
                      {result.sharpnessScore != null && (
                        <span className="text-sky-300 font-mono inline-flex items-center gap-0.5" title="拉普拉斯合焦锐度评分 (0-100)">
                          <Focus className="w-3 h-3" /> 锐度 {result.sharpnessScore.toFixed(0)}
                        </span>
                      )}
                      <span className="text-white font-mono">{result.inferenceMs} ms</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Burst Consensus Trigger Card (if photo belongs to a rapid shutter burst) */}
              {selectedPhotoMeta?.burstGroupId && (
                <div className="p-3.5 bg-sky-950/30 border border-sky-500/35 rounded-2xl flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-sky-300 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5" /> 检测到高速连拍组 ({selectedPhotoMeta.burstCount || '多'} 张)
                    </div>
                    <div className="text-[11px] text-slate-400">多帧联合特征融合 + 自动评选最佳合焦锐度帧</div>
                  </div>
                  <button
                    onClick={() => analyzeBurstConsensus(selectedPhotoMeta.burstGroupId!)}
                    disabled={analyzing}
                    className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-[11px] shrink-0 disabled:opacity-50"
                  >
                    连拍联合识别
                  </button>
                </div>
              )}

              {/* Engine Hardware Card */}
              <div className="p-4 bg-slate-900/80 border border-slate-800 rounded-2xl space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 flex items-center gap-1.5 font-medium">
                    <Cpu className="w-4 h-4 text-sky-400" />
                    ONNX 推理引擎:
                  </span>
                  <span className="text-emerald-400 font-mono font-semibold">{engineStatus?.provider || 'Offline'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">支持鸟种词表:</span>
                  <span className="text-white font-mono font-semibold">{engineStatus?.candidateVocabularySize || 325} 种 (含一级 9 / 二级 51)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">离线少样本自学习原型:</span>
                  <span className="text-amber-300 font-mono font-semibold">
                    {engineStatus?.birdSummary?.personalPrototypeSpecies ?? result?.personalPrototypeCount ?? 0} 个已习得鸟种
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 shrink-0">多鸟定位架构:</span>
                  <span className={`font-mono text-[11px] truncate ${engineStatus?.hasExternalDetector ? 'text-emerald-300 font-bold' : 'text-sky-300'}`}>
                    {engineStatus?.birdDetectorMode || '14-View Spatial Pyramid + Stage-2 Saliency'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">存在性门控 (Peak Cosine):</span>
                  <span className="text-white font-mono">&ge; {(engineStatus?.presenceGateCosine ?? 0.7).toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* Right: Prediction, Look-alike Alert, Candidates & Manual 325-Species Override */}
            <div className="lg:col-span-7 space-y-4">
              {result && (
                <>
                  <div
                    className={`p-5 bg-gradient-to-r ${
                      noBird ? 'from-slate-800/60 border-slate-700' : 'from-emerald-950/40 border-emerald-500/40'
                    } via-slate-900 to-slate-900 border rounded-2xl shadow-xl space-y-3`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-2.5 py-0.5 font-bold text-[11px] rounded-full uppercase tracking-wider ${STATE_STYLE[result.emittedState] || 'bg-slate-700'}`}>
                          {result.emittedTaxonRank ? `${result.emittedTaxonRank}: ` : ''}{result.emittedState}
                        </span>
                        {result.confidenceTier && result.confidenceTier !== 'NONE' && (
                          <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${TIER_STYLE[result.confidenceTier] || 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                            {result.confidenceTier}
                          </span>
                        )}
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                          peak cos {(result.peakCosine ?? result.top1Cosine).toFixed(3)}
                        </span>
                        {result.personalPrototypeBoosted && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40 font-bold">
                            ✨ 个人样本增益
                          </span>
                        )}
                      </div>
                      {!noBird && (
                        <div className="text-right shrink-0">
                          <div className="text-2xl font-black font-mono text-emerald-400">{(result.emittedConfidence * 100).toFixed(1)}%</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            Margin: {((result.marginTop1Top2 ?? 0) * 100).toFixed(1)}% · Logit {result.rawTop1Logit.toFixed(1)}
                          </div>
                        </div>
                      )}
                    </div>

                    {noBird ? (
                      <p className="text-sm text-slate-300">
                        未检测到明显鸟类特征（Peak Cosine {(result.peakCosine ?? result.top1Cosine).toFixed(3)}）。
                        如果画面中鸟类很小，请切换<span className="text-emerald-300 font-semibold">深度多鸟 14视图</span>模式，或在左侧直接<span className="text-amber-300 font-semibold">鼠标拖拽框选鸟类区域</span>后点击“识别框选区域”。
                      </p>
                    ) : (
                      <div>
                        <h3 className="text-2xl font-black text-white flex items-center gap-2 flex-wrap">
                          <span>{result.emittedCommonNameZH || result.emittedScientificName}</span>
                          {result.emittedScientificName && (
                            <span className="text-base font-normal italic text-slate-300">({result.emittedScientificName})</span>
                          )}
                          {PROTECTION_BADGE(result.protectionLevel, result.protectionZH)}
                        </h3>
                        <div className="text-xs text-slate-400 font-medium mt-1 flex flex-wrap items-center gap-2">
                          {result.emittedCommonNameEN && <span>{result.emittedCommonNameEN}</span>}
                          {result.family && (
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300">
                              {result.familyZH ? `${result.familyZH} (${result.family})` : result.family}
                            </span>
                          )}
                          {result.orderZH && (
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                              {result.orderZH} ({result.order})
                            </span>
                          )}
                          {result.guildZH && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                              生态型: {result.guildZH}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Multi-Bird Detections Strip (Deep Mode) */}
                    {result.detections && result.detections.length > 1 && (
                      <div className="p-3 rounded-xl bg-slate-950/70 border border-emerald-500/30 space-y-2">
                        <div className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
                          <Eye className="w-3.5 h-3.5" />
                          深度空间金字塔检测到同框多鸟 ({result.detections.length} 处 · 点击可直接单鸟聚焦或确认)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {result.detections.map((d, i) => (
                            <div
                              key={`${d.scientificName}-${i}`}
                              className="p-2 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                            >
                              <button
                                onClick={() => {
                                  setManualCrop(d.box);
                                  analyze({ assetId: result.assetId, resourceId: result.resourceId }, d.box);
                                }}
                                className="text-left min-w-0 flex-1 hover:text-emerald-300"
                              >
                                <div className="font-bold text-white truncate">
                                  #{i + 1} {d.commonNameZH} <span className="text-emerald-400 font-mono">{(d.confidence * 100).toFixed(0)}%</span>
                                </div>
                                <div className="text-[10px] text-slate-400 italic truncate">{d.scientificName} · cos {d.peakCosine.toFixed(3)}</div>
                              </button>
                              <button
                                onClick={() => confirm(d)}
                                className="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 text-[10px] font-semibold shrink-0"
                              >
                                确认
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Burst Consensus Sharpness Keeper Ranking Strip */}
                    {result.burstFrames && result.burstFrames.length > 1 && (
                      <div className="p-3 rounded-xl bg-slate-950/70 border border-sky-500/30 space-y-2">
                        <div className="text-[11px] font-bold text-sky-300 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Zap className="w-3.5 h-3.5" />
                            连拍多帧合焦联合评分 ({result.burstFrames.length} 帧 · 已自动锁定最佳合焦帧)
                          </span>
                          <span className="font-mono text-amber-300">🏆 最佳帧 #{(result.bestKeeperIndex ?? 0) + 1}</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {result.burstFrames.map((fr) => {
                            const isBest = fr.index === result.bestKeeperIndex;
                            return (
                              <button
                                key={fr.assetId || fr.index}
                                onClick={() => fr.assetId && analyze({ assetId: fr.assetId })}
                                className={`rounded-xl overflow-hidden border text-left transition-all ${
                                  isBest
                                    ? 'border-amber-400 ring-2 ring-amber-400/30 bg-amber-950/20'
                                    : 'border-slate-800 bg-slate-900 hover:border-sky-500/50'
                                }`}
                              >
                                {fr.thumbUrl && (
                                  <img src={apiUrl(fr.thumbUrl)} alt={fr.filename} className="w-full h-16 object-cover" />
                                )}
                                <div className="p-1.5 text-[10px] space-y-0.5">
                                  <div className="flex items-center justify-between font-bold">
                                    <span className={isBest ? 'text-amber-300' : 'text-white'}>
                                      {isBest ? '🏆 最佳' : `帧 #${fr.index + 1}`}
                                    </span>
                                    <span className="font-mono text-sky-300">锐度 {fr.sharpnessScore.toFixed(0)}</span>
                                  </div>
                                  <div className="text-slate-400 truncate">{fr.commonNameZH} {(fr.confidence * 100).toFixed(0)}%</div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {result.geoTemporalAdvisory && (
                      <div
                        className={`px-3 py-2 rounded-xl border text-xs flex items-start gap-2 ${
                          result.geoTemporalAdvisory.rarity === 'unusual' || result.geoTemporalAdvisory.rarity === 'rare_protected'
                            ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                            : 'bg-sky-950/35 border-sky-500/30 text-sky-200'
                        }`}
                      >
                        <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                        <div className="space-y-0.5">
                          <span className="font-bold mr-1.5">[{result.geoTemporalAdvisory.seasonality}]</span>
                          <span>{result.geoTemporalAdvisory.message}</span>
                        </div>
                      </div>
                    )}

                    {result.lookAlikeAlert && (
                      <div className="px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <span>{result.lookAlikeAlert}</span>
                      </div>
                    )}

                    {/* Curation & Confirmation Controls */}
                    <div className="pt-3 border-t border-slate-800 space-y-2.5">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          value={fieldNotes}
                          onChange={(e) => setFieldNotes(e.target.value)}
                          placeholder="添加观鸟笔记（如：雄鸟繁殖羽 / 湿地芦苇丛 / 鸣叫行为）..."
                          className="flex-1 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-500 select-text"
                        />
                        {selectedPhotoMeta?.burstGroupId && (
                          <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-sky-300 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={applyToBurst}
                              onChange={(e) => setApplyToBurst(e.target.checked)}
                              className="rounded bg-slate-800 border-slate-700"
                            />
                            <Layers className="w-3.5 h-3.5" />
                            同步整组连拍 ({selectedPhotoMeta.burstCount || '多'}张)
                          </label>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-slate-400">
                          {confirmedName ? (
                            <span className="text-emerald-400 font-semibold flex items-center gap-1">
                              <CheckCircle2 className="w-4 h-4" /> {confirmedName}
                            </span>
                          ) : (
                            <span>可确认 Top-1、点选下方候选，或从 325 种名录手动指定</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => setShowManualPicker((v) => !v)}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                          >
                            325种手动校正
                          </button>
                          <button
                            onClick={dismissNotABird}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-900/50 text-slate-300 hover:text-rose-300 text-xs flex items-center gap-1"
                            title="标记此照片不含鸟类并移除自动记录"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            非鸟类
                          </button>
                          {!noBird && top && (
                            <button
                              onClick={() => confirm(top)}
                              className="px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black text-xs font-bold flex items-center gap-1.5 shadow-md shadow-sky-500/20"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              确认: {top.commonNameZH || top.scientificName}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Manual 325-species override combobox */}
                      {showManualPicker && (
                        <div className="p-3 rounded-xl bg-slate-950 border border-sky-500/40 space-y-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                            <input
                              autoFocus
                              value={manualQuery}
                              onChange={(e) => setManualQuery(e.target.value)}
                              placeholder="搜索全部 325 种东亚鸟类（中文名 / 英文名 / 拉丁学名 / 科名）..."
                              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-400 select-text"
                            />
                          </div>
                          <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/80">
                            {manualMatches.map((t) => (
                              <button
                                key={t.scientificName}
                                onClick={() => confirm(t)}
                                className="w-full py-1.5 px-2 hover:bg-slate-800/70 flex items-center justify-between text-xs text-left rounded"
                              >
                                <span className="truncate">
                                  <span className="text-white font-semibold">{t.commonNameZH}</span>{' '}
                                  <span className="text-slate-400 italic">{t.scientificName}</span>{' '}
                                  <span className="text-slate-500">· {t.commonNameEN}</span>
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 shrink-0 ml-2">
                                  {t.familyZH}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Top-K Candidates */}
                  {(!noBird || bypassGate || mode === 'diagnostic') && result.candidates?.length > 0 && (
                    <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-3.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-white flex items-center gap-2">
                          <FileSearch className="w-4 h-4 text-sky-400" />
                          Top-{result.candidates.length} 物种置信度分布
                        </h4>
                        <span className="text-[11px] text-slate-400 font-mono">
                          属聚合 {((result.genusConfidence || 0) * 100).toFixed(0)}% · 科聚合 {((result.familyConfidence || 0) * 100).toFixed(0)}%
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {result.candidates.map((cand, idx) => {
                          const pct = (cand.confidence * 100).toFixed(1);
                          return (
                            <div key={cand.scientificName} className="space-y-1">
                              <div className="flex items-center justify-between text-xs gap-2">
                                <div className="flex items-center gap-2 font-medium min-w-0">
                                  <span className="w-4 text-slate-500 font-mono">{idx + 1}.</span>
                                  <span className="text-white font-semibold">{cand.commonNameZH}</span>
                                  {PROTECTION_BADGE(cand.protectionLevel, cand.protectionZH)}
                                  <span className="text-slate-400 italic font-normal truncate">{cand.scientificName}</span>
                                  <span className="hidden sm:inline text-slate-500 text-[11px] truncate">· {cand.commonNameEN}</span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">{cand.familyZH}</span>
                                </div>
                                <div className="font-mono text-slate-300 flex items-center gap-2 shrink-0">
                                  <span className="text-[10px] text-slate-500">{cand.cosine ? `cos ${cand.cosine.toFixed(3)}` : ''}</span>
                                  <span className="font-semibold text-white w-12 text-right">{pct}%</span>
                                  <button
                                    onClick={() => confirm(cand)}
                                    className="text-[10px] px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 text-sky-300"
                                  >
                                    确认
                                  </button>
                                </div>
                              </div>
                              <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800/80">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${idx === 0 ? 'bg-emerald-400' : 'bg-sky-500/60'}`}
                                  style={{ width: `${Math.max(Number(pct), 1)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {/* Visual Similar Birds Search Strip (768-dim Embedding Cosine Search) */}
                  {similarBirds.length > 0 && (
                    <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold text-white flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-amber-400" />
                          相似羽色以图搜鸟 (Visual Similarity · 768D 向量检索)
                        </h4>
                        <span className="text-[11px] text-slate-500">点击卡片跳转复核</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {similarBirds.map((sb) => (
                          <button
                            key={sb.assetId}
                            onClick={() => analyze({ assetId: sb.assetId })}
                            className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-amber-400/60 text-left transition-all group"
                          >
                            <div className="relative h-20 bg-black overflow-hidden">
                              {sb.thumbUrl ? (
                                <img src={apiUrl(sb.thumbUrl)} alt={sb.commonNameZH} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center"><Bird className="w-5 h-5 text-slate-700" /></div>
                              )}
                              <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[9px] font-mono font-bold">
                                {(sb.similarity * 100).toFixed(0)}%
                              </span>
                            </div>
                            <div className="p-2 text-[11px]">
                              <div className="font-bold text-white truncate">{sb.commonNameZH || sb.filename}</div>
                              <div className="text-[10px] text-slate-500 truncate">{sb.familyZH || sb.filename}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Recent Saved Observations */}
              <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-400" />
                    最近观测记录 ({observations.length})
                  </h4>
                  <button
                    onClick={() => setSubTab('lifelist')}
                    className="text-xs text-emerald-400 hover:text-emerald-300 font-medium"
                  >
                    查看完整观鸟名录 &rarr;
                  </button>
                </div>
                {observations.length === 0 ? (
                  <p className="text-xs text-slate-500">暂无观测记录。点击上方照片或启动全库批量扫描即可自动归档鸟种。</p>
                ) : (
                  <div className="divide-y divide-slate-800 max-h-64 overflow-y-auto">
                    {observations.slice(0, 15).map((o) => (
                      <div key={o.id} className="py-2 flex items-center gap-3 text-xs group">
                        {o.thumbUrl ? (
                          <img
                            src={apiUrl(o.thumbUrl)}
                            alt=""
                            onClick={() => analyze({ assetId: o.assetId })}
                            className="w-12 h-9 rounded object-cover shrink-0 cursor-pointer border border-slate-800 hover:border-emerald-400"
                          />
                        ) : (
                          <div className="w-12 h-9 rounded bg-slate-800 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => analyze({ assetId: o.assetId })}>
                          <div className="text-white font-semibold truncate">
                            {o.commonNameZH || o.commonNameEN || o.scientificName}{' '}
                            <span className="italic font-normal text-slate-400">{o.scientificName}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {o.familyZH ? `${o.familyZH} · ` : ''}{new Date(o.observationDate * 1000).toLocaleString()}
                            {o.notes ? ` · 📝 ${o.notes}` : ''}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                          o.confirmed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-300'
                        }`}>
                          {o.confirmed ? '✓ 已确认' : `${(o.confidence * 100).toFixed(0)}%`}
                        </span>
                        <button
                          onClick={() => deleteObs(o.id)}
                          title="删除此记录"
                          className="p-1 text-slate-600 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: LIFE LIST & SPECIES ATLAS ==================== */}
      {subTab === 'lifelist' && (
        <div className="space-y-5">
          {/* KPI Cards + Export */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="p-4 rounded-2xl bg-slate-900 border border-emerald-500/30">
              <div className="text-[11px] text-slate-400">已点亮鸟种 (Life List)</div>
              <div className="text-2xl font-black text-emerald-400 font-mono mt-1">
                {checklist?.uniqueSpecies ?? 0} <span className="text-xs text-slate-500">/ 325</span>
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[11px] text-slate-400">涵盖鸟科 (Families)</div>
              <div className="text-2xl font-black text-sky-400 font-mono mt-1">
                {checklist?.uniqueFamilies ?? 0} <span className="text-xs text-slate-500">/ 56</span>
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[11px] text-slate-400">总观测记录</div>
              <div className="text-2xl font-black text-white font-mono mt-1">{checklist?.totalObservations ?? 0}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[11px] text-slate-400">人工复核确认</div>
              <div className="text-2xl font-black text-amber-400 font-mono mt-1">{checklist?.confirmedObservations ?? 0}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col justify-center gap-2">
              <div className="flex gap-1.5">
                <a
                  href={`${API_BASE}/api/birds/export?format=birdreport`}
                  download="localshelf_birdreport_cn.csv"
                  title="中国观鸟记录中心 (birdreport.cn) 标准中文地理表格 CSV"
                  className="flex-1 px-2 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-[11px] flex items-center justify-center gap-1"
                >
                  <Download className="w-3 h-3" /> 中国观鸟中心
                </a>
                <a
                  href={`${API_BASE}/api/birds/export?format=ebird`}
                  download="localshelf_ebird_checklist.csv"
                  title="标准 19 列 eBird Record Format CSV，可直接上传 eBird.org"
                  className="flex-1 px-2 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-[11px] flex items-center justify-center gap-1"
                >
                  <Download className="w-3 h-3" /> eBird CSV
                </a>
              </div>
              <div className="flex gap-1.5">
                <a
                  href={`${API_BASE}/api/birds/export?format=csv`}
                  download="localshelf_bird_observations.csv"
                  className="flex-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] text-center"
                >
                  Excel CSV
                </a>
                <a
                  href={`${API_BASE}/api/birds/export?format=json`}
                  download="localshelf_bird_observations.json"
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] text-center"
                >
                  JSON
                </a>
                <button
                  onClick={() => setShowAtlas((v) => !v)}
                  className="flex-1 px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[11px] flex items-center justify-center gap-1"
                >
                  <BookOpen className="w-3 h-3" /> 325图鉴
                </button>
              </div>
            </div>
          </div>

          {/* 325-Species Reference Field Guide Drawer */}
          {showAtlas && (
            <div className="p-5 rounded-2xl bg-slate-900 border border-sky-500/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-sky-400" />
                  内置东亚 325 种鸟类标准分类与保护名录 ({atlasSpecies.length} 种)
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px]">
                    {([
                      ['', '全部'],
                      ['CN-I', '国家一级'],
                      ['CN-II', '国家二级'],
                    ] as const).map(([code, lbl]) => (
                      <button
                        key={code}
                        onClick={() => setAtlasProtection(code)}
                        className={`px-2 py-0.5 rounded-md transition-colors ${
                          atlasProtection === code ? 'bg-amber-400 text-black font-bold' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    value={atlasQuery}
                    onChange={(e) => setAtlasQuery(e.target.value)}
                    placeholder="过滤中文 / 英文 / 拉丁 / 科 / 生态..."
                    className="px-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white w-56 select-text"
                  />
                  <button onClick={() => setShowAtlas(false)} className="text-slate-400 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                {atlasSpecies.map((sp) => {
                  const seen = checklist?.species.some((s) => s.scientificName === sp.scientificName);
                  return (
                    <div
                      key={sp.scientificName}
                      className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                        seen ? 'bg-emerald-950/30 border-emerald-500/40' : 'bg-slate-950/60 border-slate-800/80'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate flex items-center gap-1">
                          {seen && <span className="text-emerald-400">★</span>}
                          <span className="truncate">{sp.commonNameZH}</span>
                          {PROTECTION_BADGE(sp.protectionLevel, sp.protectionLevel === 'CN-I' ? '一级' : sp.protectionLevel === 'CN-II' ? '二级' : '')}
                        </div>
                        <div className="text-[10px] text-slate-400 italic truncate">{sp.scientificName} · {sp.guildZH || sp.commonNameEN}</div>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">{sp.familyZH}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Family Breakdown + Observed Species Grid */}
          {checklist && checklist.species.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Species Cards */}
              <div className="lg:col-span-8 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">已观测鸟种图鉴 ({checklist.species.length})</h3>
                  {obsFilterSpecies && (
                    <button
                      onClick={() => setObsFilterSpecies('')}
                      className="text-xs text-sky-400 hover:text-sky-300"
                    >
                      清除鸟种筛选 ({obsFilterSpecies}) ×
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {checklist.species.map((sp) => {
                    const active = obsFilterSpecies === sp.scientificName;
                    return (
                      <div
                        key={sp.scientificName}
                        onClick={() => setObsFilterSpecies(active ? '' : sp.scientificName)}
                        className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-center gap-3 ${
                          active
                            ? 'bg-emerald-950/30 border-emerald-400'
                            : 'bg-slate-900 border-slate-800 hover:border-emerald-500/50'
                        }`}
                      >
                        {sp.thumbUrl ? (
                          <img src={apiUrl(sp.thumbUrl)} alt={sp.commonNameZH} className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-700" />
                        ) : (
                          <div className="w-16 h-16 rounded-xl bg-slate-800 flex items-center justify-center shrink-0">
                            <Bird className="w-6 h-6 text-slate-600" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-white flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{sp.commonNameZH}</span>
                            {PROTECTION_BADGE(sp.protectionLevel, sp.protectionLevel === 'CN-I' ? '一级' : sp.protectionLevel === 'CN-II' ? '二级' : '')}
                          </div>
                          <div className="text-[11px] italic text-slate-400 truncate">{sp.scientificName}</div>
                          <div className="text-[10px] text-slate-500 truncate">{sp.guildZH ? `${sp.guildZH} · ` : ''}{sp.commonNameEN}</div>
                          <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">{sp.familyZH}</span>
                            <span className="font-mono text-emerald-400 font-semibold">{sp.count} 次</span>
                            {sp.confirmedCount > 0 && (
                              <span className="text-emerald-300">✓{sp.confirmedCount}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Family Distribution + Filtered Sightings */}
              <div className="lg:col-span-4 space-y-4">
                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">科属分布 (Family Breakdown)</h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {checklist.families.map((f) => {
                      const maxS = checklist.families[0]?.sightings || 1;
                      return (
                        <div key={f.family} className="space-y-1 text-xs">
                          <div className="flex justify-between">
                            <span className="text-slate-200 font-medium">{f.familyZH} <span className="text-slate-500 text-[10px]">{f.family}</span></span>
                            <span className="font-mono text-slate-400">{f.speciesCount}种 · {f.sightings}次</span>
                          </div>
                          <div className="h-1.5 bg-slate-950 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${(f.sightings / maxS) * 100}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-white">观测明细 ({observations.length})</h4>
                    <label className="text-[11px] text-slate-400 flex items-center gap-1 cursor-pointer">
                      <input type="checkbox" checked={obsConfirmedOnly} onChange={(e) => setObsConfirmedOnly(e.target.checked)} />
                      仅已确认
                    </label>
                  </div>
                  <input
                    value={obsSearch}
                    onChange={(e) => setObsSearch(e.target.value)}
                    placeholder="过滤鸟种/笔记/文件名..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white select-text"
                  />
                  <div className="divide-y divide-slate-800 max-h-80 overflow-y-auto">
                    {observations.map((o) => (
                      <div key={o.id} className="py-2 flex items-center gap-2.5 text-xs">
                        {o.thumbUrl && (
                          <img
                            src={apiUrl(o.thumbUrl)}
                            alt=""
                            onClick={() => analyze({ assetId: o.assetId })}
                            className="w-10 h-8 rounded object-cover cursor-pointer shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => analyze({ assetId: o.assetId })}>
                          <div className="text-white font-semibold truncate">{o.commonNameZH || o.scientificName}</div>
                          <div className="text-[10px] text-slate-500 truncate">{o.filename || o.scientificName}{o.notes ? ` · ${o.notes}` : ''}</div>
                        </div>
                        <button onClick={() => deleteObs(o.id)} className="text-slate-500 hover:text-rose-400 p-1">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-10 rounded-2xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
              <Bird className="w-10 h-10 text-slate-700 mx-auto" />
              <div className="text-sm font-semibold text-slate-300">观鸟名录尚未点亮任何鸟种</div>
              <p className="text-xs text-slate-500">前往“识别工坊”分析单张照片，或在“全库批量扫描”中一键识别整个摄影库。</p>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: HIGH-THROUGHPUT BATCH SCANNER ==================== */}
      {subTab === 'batch' && (
        <div className="space-y-5">
          <div className="p-6 bg-emerald-950/25 border border-emerald-500/30 rounded-2xl space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-emerald-400" />
                  GPU 批量自动寻鸟与分类归档
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  极速模式使用 DirectML 8 图并行批处理 + 多线程预解码，速度提升 3–5 倍；智能模式启用显著性与多尺度平铺定位远景小鸟。
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {batch?.state === 'running' ? (
                  <button
                    onClick={() => runBatch({ action: 'cancel' })}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs rounded-xl flex items-center gap-2"
                  >
                    <Square className="w-3.5 h-3.5" /> 停止扫描
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() =>
                        runBatch({
                          mode: batchMode,
                          rootId: batchScopeRoot || undefined,
                          folder: batchScopeFolder || undefined,
                          camera: batchCamera || undefined,
                          lens: batchLens || undefined,
                          year: batchYear || undefined,
                          minFocalLength: batchMinFocal > 0 ? batchMinFocal : undefined,
                        })
                      }
                      disabled={!!engineStatus?.classifierError || batchPreview?.matchingCount === 0}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl flex items-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5 fill-black" />
                      扫描未识别照片{batchPreview ? ` (${batchPreview.matchingCount.toLocaleString()})` : ''}
                    </button>
                    <button
                      onClick={() =>
                        runBatch({
                          reanalyze: true,
                          mode: batchMode,
                          rootId: batchScopeRoot || undefined,
                          folder: batchScopeFolder || undefined,
                          camera: batchCamera || undefined,
                          lens: batchLens || undefined,
                          year: batchYear || undefined,
                          minFocalLength: batchMinFocal > 0 ? batchMinFocal : undefined,
                        })
                      }
                      disabled={!!engineStatus?.classifierError}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-xl disabled:opacity-50"
                    >
                      全部重新识别
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Smart Telephoto Focal-Length Presets + Live Match Counter */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-500/20 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-emerald-300 mr-1">焦距智能预筛 (跳过手机/广角):</span>
                {[
                  { val: 0, label: '全部焦距' },
                  { val: 100, label: '≥100mm 中长焦' },
                  { val: 200, label: `🔭 ≥200mm 打鸟主力${telephoto200Count ? ` (${telephoto200Count.toLocaleString()})` : ''}` },
                  { val: 400, label: '🦅 ≥400mm 超长焦' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    onClick={() => setBatchMinFocal(opt.val)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                      batchMinFocal === opt.val
                        ? 'bg-emerald-500 text-black border-transparent'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-emerald-500/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {batchPreview && (
                <div className="px-3 py-1 rounded-xl bg-slate-950/90 border border-emerald-500/30 text-[11px] font-mono text-slate-200">
                  已锁定 <span className="text-emerald-400 font-bold">{batchPreview.matchingCount.toLocaleString()}</span> 张待扫
                  {(batchPreview.alreadyAnalyzedCount ?? 0) > 0 && (
                    <> · 断点续扫跳过 <span className="text-amber-300 font-bold">{batchPreview.alreadyAnalyzedCount?.toLocaleString()}</span> 张已识</>
                  )}
                  {' '}· 过滤跳过 <span className="text-sky-400 font-bold">{batchPreview.skippedCount.toLocaleString()}</span> 张
                </div>
              )}
            </div>

            {/* Scope & Mode Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">识别模式</label>
                <select
                  value={batchMode}
                  onChange={(e) => setBatchMode(e.target.value as 'fast' | 'smart')}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="fast">Fast GPU Batch (极速双视图 8x 批处理，推荐大库)</option>
                  <option value="smart">Smart Multi-Crop (智能显著性+小鸟平铺，精度最高)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">媒体库根目录范围</label>
                <select
                  value={batchScopeRoot}
                  onChange={(e) => setBatchScopeRoot(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="">全部已挂载目录</option>
                  {roots.map((r) => (
                    <option key={r.id} value={r.id}>{r.path}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">指定子文件夹（可选）</label>
                <select
                  value={batchScopeFolder}
                  onChange={(e) => setBatchScopeFolder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="">不限文件夹</option>
                  {folders.map((f) => (
                    <option key={f.value} value={f.value}>{f.value} ({f.count})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">按机身筛选（可选）</label>
                <select
                  value={batchCamera}
                  onChange={(e) => setBatchCamera(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="">全部相机机身</option>
                  {cameras.map((c) => (
                    <option key={c.value} value={c.value}>{c.value} ({c.count})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">按镜头筛选（可选）</label>
                <select
                  value={batchLens}
                  onChange={(e) => setBatchLens(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="">全部摄影镜头</option>
                  {lenses.map((l) => (
                    <option key={l.value} value={l.value}>{l.value} ({l.count})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 font-semibold">按年份筛选（可选）</label>
                <select
                  value={batchYear}
                  onChange={(e) => setBatchYear(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                >
                  <option value="">全部拍摄年份</option>
                  {photoYears.map((y) => (
                    <option key={y.value} value={y.value}>{y.value} ({y.count})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Progress */}
            {batch && batch.state !== 'idle' && (
              <div className="space-y-2 pt-2">
                <div className="h-2.5 w-full bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-sky-400 transition-all duration-300"
                    style={{ width: `${batch.total ? (batch.done / batch.total) * 100 : 100}%` }}
                  />
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-xs font-mono text-slate-300">
                  <span>
                    {batch.state === 'running' ? '扫描中' : batch.state === 'cancelled' ? '已停止' : '已完成'}:{' '}
                    {batch.done} / {batch.total} 张
                    {batch.photosPerSec ? ` · ${batch.photosPerSec} 张/秒` : ''}
                    {batch.etaSeconds ? ` · 预计剩余 ${Math.floor(batch.etaSeconds / 60)}m ${batch.etaSeconds % 60}s` : ''}
                  </span>
                  <span>
                    <span className="text-emerald-400 font-bold">{batch.birds} 鸟类</span> · {batch.noBird} 非鸟跳过 · {batch.errors} 无法解码
                  </span>
                </div>
                {batch.current && <div className="text-[11px] text-slate-500 truncate">正在分析: {batch.current}</div>}
              </div>
            )}
          </div>

          {/* Live Discovered Birds Feed */}
          {batch?.recentFinds && batch.recentFinds.length > 0 && (
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Bird className="w-4 h-4 text-emerald-400" />
                最新发现的鸟类 ({batch.recentFinds.length})
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {batch.recentFinds.map((f) => (
                  <div
                    key={f.assetId}
                    onClick={() => analyze({ assetId: f.assetId })}
                    className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-emerald-400 cursor-pointer transition-all"
                  >
                    <img src={apiUrl(f.thumbUrl)} alt={f.commonNameZH} className="w-full h-24 object-cover" />
                    <div className="p-2 text-xs">
                      <div className="font-bold text-emerald-300 truncate">{f.commonNameZH}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{(f.confidence * 100).toFixed(0)}% · {f.filename}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
