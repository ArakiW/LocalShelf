export interface SubtitleTrack {
  resourceId: string;
  filename: string;
  format: string;
}

export interface EmbeddedSubtitleTrack {
  streamIndex: number;
  label: string;
}

export interface Scene {
  timestamp: string;
  timestampSeconds?: number;
  title: string;
  mood: string;
}

export interface EditionRef {
  assetId: string;
  resourceId?: string;
  edition?: string;
  quality?: string;
  hdr?: string | null;
  container?: string;
  filename?: string;
}

export interface FilmItem {
  assetId: string;
  title: string;
  year: number | null;
  edition: string;
  quality: string;
  hdr: string | null;
  audio: string | null;
  plot: string;
  poster: string | null;
  scenes: Scene[];
  directors?: string[];
  actors?: string[];
  genres?: string[];
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  container?: string;
  duration?: string | null;
  filename?: string;
  folder?: string;
  sizeBytes?: number;
  isCameraClip?: boolean;
  hasNfo?: boolean;
  userRating?: number;
  favorite?: boolean;
  watched?: boolean;
  resumeTimeSeconds?: number;
  alternateEditions?: EditionRef[];
  subtitles?: (SubtitleTrack & { cues: number })[];
  isSample?: boolean;
}

export interface MediaProbeInfo {
  durationDisplay?: string | null;
  sizeBytes?: number;
  video?: {
    codec?: string;
    width?: number;
    height?: number;
    fps?: string | number;
    hdr?: string | null;
    pixFmt?: string | null;
  }[];
  audio?: {
    codec?: string;
    channels?: number;
    language?: string;
    title?: string;
  }[];
  subtitles?: {
    codec?: string;
    language?: string;
    title?: string;
  }[];
}

export interface Episode {
  episodeNumber: number;
  title: string;
  duration: string;
  audio: string;
  sub: string;
  season?: number;
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  filename?: string;
  resumeTimeSeconds?: number;
  subtitles?: SubtitleTrack[];
}

export interface AnimeSeries {
  id: string;
  title: string;
  originalTitle: string;
  creator: string;
  seasonsCount: number;
  seasons?: number[];
  episodesCount: number;
  status: string;
  genre: string;
  poster: string | null;
  plot?: string | null;
  episodes: Episode[];
}

export interface DialogueQuote {
  id: string;
  film: string;
  year: number | null;
  timestamp: string;
  timestampSeconds?: number;
  speaker: string;
  textEn: string;
  textZh: string;
  badge: string;
  poster: string | null;
  assetId?: string;
  resourceId?: string;
}

export interface CreatorWork {
  assetId?: string;
  title: string;
  kind?: string;
  year?: number | null;
  quality?: string | null;
  hdr?: string | null;
  edition?: string | null;
  poster?: string | null;
  genres?: string[];
}

export interface Creator {
  name: string;
  role: string;
  worksCount: number;
  topGenres: string[];
  notableWorks: string[];
  works?: CreatorWork[];
}

export interface Track {
  trackNo: number;
  title: string;
  artist: string;
  duration: string;
  sampleRate: string;
  bitDepth: string;
  durationSeconds?: number | null;
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  format?: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  genre: string;
  format: string;
  cover: string | null;
  favorite?: boolean;
  tracks: Track[];
}

export interface NowPlayingMeta {
  trackTitle: string;
  artist: string;
  albumTitle: string;
  cover: string | null;
  format: string;
  isPlaying: boolean;
}

export interface AudioProgress {
  position: number;
  length: number;
}

export interface NowPlayingState extends NowPlayingMeta, AudioProgress {}

export interface MusicController {
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  stop: () => void;
  /** Optional high-frequency progress pub-sub so MiniAudioPlayer never triggers App re-renders. */
  subscribeProgress?: (listener: (progress: AudioProgress) => void) => () => void;
}

export interface TranscodePreset {
  id: string;
  name: string;
  description?: string;
  codec: string;
  container?: string;
  bitrate: string;
  savings: string;
  accel: string;
}

export interface TranscodeJob {
  id: string;
  title: string;
  sourcePath: string;
  outputPath: string;
  presetId: string;
  presetName: string;
  status: 'queued' | 'transcoding' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  fps: number;
  speed: string;
  eta: string;
  sourceBytes: number;
  outputBytes: number;
  error?: string | null;
  createdDate?: number;
}

export interface TranscodeCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  h264Encoder: string;
  hevcEncoder: string;
  av1Encoder: string;
  gpuBackend: string;
  exportDir: string;
  probed: boolean;
}

export interface NetworkNode {
  id: string;
  type: string;
  name: string;
  url: string;
  hasApiKey?: boolean;
  username?: string;
  readOnly: boolean;
  status: string;
  lastChecked?: number | null;
  latencyMs?: number | null;
  info?: Record<string, unknown>;
  assets: number;
}
