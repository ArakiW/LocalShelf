export interface BirdCandidate {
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

export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  peakCosine?: number;
}

export interface BirdDetection {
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

export interface BurstFrameReport {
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

export interface SimilarBirdHit {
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

export interface GeoTemporalAdvisory {
  seasonality: string;
  rarity: string;
  message: string;
}

export interface BirdAnalysisResult {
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
  geoTemporalAdvisory?: GeoTemporalAdvisory | null;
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
  candidates: BirdCandidate[];
  imageWidth: number;
  imageHeight: number;
  inferenceMs: number;
  assetId: string;
  resourceId: string;
  filename: string;
  imageUrl: string;
  saved: boolean;
}

export interface BirdObservation {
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

export interface ChecklistSpecies {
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

export interface ChecklistFamily {
  family: string;
  familyZH: string;
  sightings: number;
  speciesCount: number;
}

export interface BirdChecklistData {
  totalObservations: number;
  confirmedObservations: number;
  uniqueSpecies: number;
  uniqueFamilies: number;
  species: ChecklistSpecies[];
  families: ChecklistFamily[];
}

export interface TaxonEntry {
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

export interface BirdBatchRecentFind {
  assetId: string;
  filename: string;
  scientificName: string;
  commonNameZH: string;
  confidence: number;
  state: string;
  thumbUrl: string;
}

export interface BirdBatchStatus {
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
  recentFinds?: BirdBatchRecentFind[];
}

export interface BirdBatchPreview {
  matchingCount: number;
  alreadyAnalyzedCount?: number;
  libraryTotal: number;
  skippedCount: number;
}
