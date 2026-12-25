export interface DriveInfo {
  id: string;
  path: string;
  label: string;
  filesystem: string;
  isReadOnlyAccess: boolean;
  type: string;
  totalBytes: number;
  freeBytes: number;
}

export interface LibraryRoot {
  id: string;
  path: string;
  addedDate: number;
  lastScanDate: number | null;
  lastScanSummary: {
    durationSeconds?: number;
    incremental?: boolean;
    skippedDirs?: number;
    [key: string]: unknown;
  } | null;
  counts: Record<string, number>;
}

export interface ScanStatus {
  state: string;
  rootId: string | null;
  path: string | null;
  phase: string | null;
  filesSeen: number;
  error: string | null;
  queued: string[];
}

export interface LibraryHealth {
  storageBytes?: {
    total?: number;
    film?: number;
    photo?: number;
    series?: number;
    album?: number;
    thumbCache?: number;
    thumbFiles?: number;
  };
  counts?: {
    resources?: number;
    films?: number;
    photos?: number;
    series?: number;
    albums?: number;
    rawPairedPhotos?: number;
    birdSpecies?: number;
    birdPhotos?: number;
    favorites?: number;
    rated?: number;
  };
  topCameras?: { name: string; count: number }[];
  topLenses?: { name: string; count: number }[];
}

export interface DuplicateFileRef {
  path: string;
  resourceId?: string;
}

export interface DuplicateGroup {
  hash: string;
  count: number;
  kind: string;
  byteSize: number;
  wastedBytes: number;
  files: DuplicateFileRef[];
}

export interface DuplicateAudit {
  groupCount: number;
  reclaimableBytes: number;
  groups: DuplicateGroup[];
}

export interface SimilarPhotoItem {
  assetId: string;
  resourceId?: string;
  title: string;
  filename: string;
  thumbUrl?: string;
  sharpnessScore: number;
  similarityPct: number;
  isSharpest?: boolean;
}

export interface SimilarPhotoGroup {
  groupId?: string;
  count: number;
  folder?: string;
  bestSharpness: number;
  items: SimilarPhotoItem[];
}

export interface SimilarPhotoAudit {
  scannedCount: number;
  newlyHashed: number;
  groupCount: number;
  groups: SimilarPhotoGroup[];
}

export interface CatalogBackup {
  filename: string;
  path: string;
  sizeBytes: number;
  createdAt: number;
}
