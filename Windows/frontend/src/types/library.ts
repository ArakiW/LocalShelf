import type { Album, AnimeSeries, Creator, DialogueQuote, FilmItem, NetworkNode, TranscodePreset } from './media';
import type { PhotoItem } from './photo';

export type StudioSection =
  | 'cinema'
  | 'anime'
  | 'quotes'
  | 'graph'
  | 'photos'
  | 'birds'
  | 'travel'
  | 'music'
  | 'transcoder'
  | 'cloud'
  | 'drives';

export interface FacetBucket {
  value: string;
  count: number;
}

export interface BirdSpeciesFacet {
  scientificName: string;
  commonNameZH: string;
  count: number;
}

export interface RootFacet {
  id: string;
  label?: string;
  path: string;
}

export interface Facets {
  photoFolders?: FacetBucket[];
  cameras?: FacetBucket[];
  lenses?: FacetBucket[];
  photoYears?: FacetBucket[];
  photoCities?: FacetBucket[];
  birdSpecies?: BirdSpeciesFacet[];
  roots?: RootFacet[];
  telephoto200Count?: number;
  filmContainers?: FacetBucket[];
  filmQualities?: FacetBucket[];
  movieCount?: number;
  clipCount?: number;
  musicFormats?: FacetBucket[];
}

export interface ExternalPlayer {
  id: string;
  name: string;
  path: string | null;
  supportsSeek: boolean;
}

export interface BirdSummary {
  uniqueSpecies?: number;
  totalObservations?: number;
  confirmedObservations?: number;
  personalPrototypeSpecies?: number;
}

export interface EngineStatus {
  status: 'CONNECTING' | 'ONLINE' | 'OFFLINE' | string;
  version?: string;
  provider?: string;
  candidateVocabularySize?: number;
  presenceGateCosine?: number;
  hasExternalDetector?: boolean;
  birdDetectorMode?: string;
  classifierError?: string | null;
  ffmpegAvailable?: boolean;
  gpuTranscodeBackend?: string;
  catalogDir?: string;
  roots?: number;
  birdSummary?: BirdSummary;
}

export interface LibraryCounts {
  films?: number;
  photos?: number;
  series?: number;
  albums?: number;
  quotes?: number;
  [key: string]: number | undefined;
}

export interface LibraryData {
  counts?: LibraryCounts;
  sampleCategories?: string[];
  films?: FilmItem[];
  photos?: PhotoItem[];
  anime?: AnimeSeries[];
  music?: Album[];
  quotes?: DialogueQuote[];
  creators?: Creator[];
  travelPins?: unknown[];
  birdTravelPins?: unknown[];
  transcodePresets?: TranscodePreset[];
  networkServers?: NetworkNode[];
}

export interface PendingTranscodeItem {
  resourceId: string;
  assetId: string;
  title: string;
  presetId?: string;
}

export interface SearchHit {
  assetId: string;
  kind: string;
  title: string;
  snippet: string;
  thumbUrl?: string;
  poster?: string;
  cover?: string;
  timestamp?: string;
  timestampSeconds?: number;
  year?: number | null;
  artist?: string;
  film?: string;
  resourceId?: string;
}
