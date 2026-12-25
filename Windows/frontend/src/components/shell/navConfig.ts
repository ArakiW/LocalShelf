import type React from 'react';
import {
  Bird,
  Camera,
  Cloud,
  Film,
  Globe,
  HardDrive,
  Layers,
  Music,
  Quote,
  Sliders,
  Tv,
} from 'lucide-react';
import type { StudioSection } from '../../types';

export interface NavItemConfig {
  id: StudioSection;
  label: string;
  subtitleEn: string;
  icon: React.ComponentType<{ className?: string }>;
  groupId: string;
  groupLabel: string;
}

export interface NavGroupConfig {
  id: string;
  label: string;
  items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'cinema-tv',
    label: '影视典藏',
    items: [
      {
        id: 'cinema',
        label: '电影原盘',
        subtitleEn: 'Cinema Rail',
        icon: Film,
        groupId: 'cinema-tv',
        groupLabel: '影视典藏',
      },
      {
        id: 'anime',
        label: '动漫追番',
        subtitleEn: 'Anime & Series',
        icon: Tv,
        groupId: 'cinema-tv',
        groupLabel: '影视典藏',
      },
      {
        id: 'quotes',
        label: '台词金句',
        subtitleEn: 'Dialogue Studio',
        icon: Quote,
        groupId: 'cinema-tv',
        groupLabel: '影视典藏',
      },
      {
        id: 'graph',
        label: '影视知识图谱',
        subtitleEn: 'Knowledge Graph',
        icon: Layers,
        groupId: 'cinema-tv',
        groupLabel: '影视典藏',
      },
    ],
  },
  {
    id: 'wildlife-photo',
    label: '摄影与生态',
    items: [
      {
        id: 'photos',
        label: '相册与 RAW',
        subtitleEn: 'Photobook Workbench',
        icon: Camera,
        groupId: 'wildlife-photo',
        groupLabel: '摄影与生态',
      },
      {
        id: 'birds',
        label: 'BioCLIP 鸟类识别',
        subtitleEn: 'Bird AI Studio',
        icon: Bird,
        groupId: 'wildlife-photo',
        groupLabel: '摄影与生态',
      },
      {
        id: 'travel',
        label: '足迹 GPS 地图',
        subtitleEn: 'Travel & Birding Map',
        icon: Globe,
        groupId: 'wildlife-photo',
        groupLabel: '摄影与生态',
      },
    ],
  },
  {
    id: 'audio',
    label: '无损音乐',
    items: [
      {
        id: 'music',
        label: '黑胶音乐工坊',
        subtitleEn: 'Vinyl & Hi-Res Audio',
        icon: Music,
        groupId: 'audio',
        groupLabel: '无损音乐',
      },
    ],
  },
  {
    id: 'storage-tools',
    label: '存储与工具',
    items: [
      {
        id: 'transcoder',
        label: 'FFmpeg 硬件转码',
        subtitleEn: 'Hardware Transcoder',
        icon: Sliders,
        groupId: 'storage-tools',
        groupLabel: '存储与工具',
      },
      {
        id: 'cloud',
        label: '私有云节点',
        subtitleEn: 'Immich & NAS',
        icon: Cloud,
        groupId: 'storage-tools',
        groupLabel: '存储与工具',
      },
      {
        id: 'drives',
        label: '硬盘仓与体检',
        subtitleEn: 'Storage & Health',
        icon: HardDrive,
        groupId: 'storage-tools',
        groupLabel: '存储与工具',
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItemConfig[] = NAV_GROUPS.flatMap((g) => g.items);

export function getNavItem(id: StudioSection): NavItemConfig {
  return ALL_NAV_ITEMS.find((item) => item.id === id) || ALL_NAV_ITEMS[0];
}

export const SEARCH_KIND_TAB: Record<string, StudioSection> = {
  film: 'cinema',
  quote: 'quotes',
  series: 'anime',
  album: 'music',
  photo: 'photos',
  bird: 'birds',
};
