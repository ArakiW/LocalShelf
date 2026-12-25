export interface CollectionItem {
  id: string;
  name: string;
  description?: string;
  color?: string;
  itemCount: number;
}

export interface PhotoLite {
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

export interface PhotoItem extends PhotoLite {
  camera: string | null;
  lens: string | null;
  iso: number | null;
  aperture: string | null;
  shutter: string | null;
  focalLength?: number | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  rawFilename?: string | null;
  folderPath?: string;
  lat?: number | null;
  lng?: number | null;
  takenAt?: number;
  resourceId?: string;
  hasRaw: boolean;
  isBurstLead: boolean;
  species?: string;
  speciesEN?: string;
  birdFamilyZH?: string;
  protectionLevel?: string;
  protectionZH?: string;
  confidence?: number;
  userRating?: number;
  favorite?: boolean;
  tags?: string[];
  notes?: string;
  collectionIds?: string[];
  url: string;
}

export interface TimelineMonth {
  month: number;
  count: number;
}

export interface TimelineYear {
  year: string;
  total: number;
  months: TimelineMonth[];
}

export interface TimelineData {
  years: TimelineYear[];
}

export interface OnThisDayYear {
  year: number | string;
  yearsAgo: number;
  count: number;
  photos: PhotoItem[];
}

export interface OnThisDayData {
  month: number;
  day: number;
  total: number;
  exactMatch?: boolean;
  years: OnThisDayYear[];
}

export interface MapPhotoPoint {
  assetId: string;
  resourceId?: string | null;
  lat: number;
  lng: number;
  takenAt?: number | null;
  title: string;
  filename: string;
  folder: string;
  camera?: string | null;
  lens?: string | null;
  thumbUrl?: string | null;
  url?: string | null;
  cityZH?: string;
  regionZH?: string;
  countryZH?: string;
  flag?: string;
  placeZH?: string;
  isWetland?: boolean;
  species?: string | null;
  speciesZH?: string | null;
  birdFamilyZH?: string | null;
  protectionLevel?: string | null;
  protectionZH?: string | null;
  birdConfirmed?: boolean;
  confidence?: number | null;
  favorite?: boolean;
  userRating?: number;
}

export interface MapPointsResponse {
  isSample: boolean;
  total: number;
  matched: number;
  birdTotal: number;
  countriesCount?: number;
  citiesCount?: number;
  wetlandsCount?: number;
  years: { value: string; count: number }[];
  countries?: { value: string; flag: string; count: number }[];
  cities?: { value: string; countryZH: string; flag: string; count: number }[];
  folders: { value: string; count: number }[];
  species: { scientificName: string; commonNameZH: string; count: number }[];
  points: MapPhotoPoint[];
}

export interface DynamicCluster {
  id: string;
  lat: number;
  lng: number;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  points: MapPhotoPoint[];
  birdCount: number;
  coverThumb: string | null;
  label: string;
  subtitle: string;
  flag: string;
  dateSpan: string;
  topSpecies: { name: string; count: number; protectionLevel?: string | null }[];
}
