import React from 'react';
import { Bird, FolderOpen, MapPin, Sparkles } from 'lucide-react';
import { apiUrl, revealInExplorer } from '../../api';
import { Badge, Button, Modal, ProtectionBadge, useToast } from '../ui';
import type { MapPhotoPoint } from '../../types';

const fmtCoord = (v: number, pos: string, neg: string) =>
  `${Math.abs(v).toFixed(5)}°${v >= 0 ? pos : neg}`;

export interface MapPhotoPreviewModalProps {
  photo: MapPhotoPoint | null;
  onClose: () => void;
  onInspectBird?: (assetId: string) => void;
}

export const MapPhotoPreviewModal: React.FC<MapPhotoPreviewModalProps> = ({
  photo,
  onClose,
  onInspectBird,
}) => {
  const toast = useToast();

  if (!photo) return null;

  const handleReveal = async () => {
    if (!photo.resourceId) return;
    try {
      await revealInExplorer({ resourceId: photo.resourceId });
      toast.info('已在 Windows 资源管理器中定位源文件');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '定位源文件失败');
    }
  };

  const previewUrl = apiUrl(
    photo.thumbUrl ? photo.thumbUrl.replace(/size=\d+/, 'size=1080') : photo.url
  );

  return (
    <Modal
      open={Boolean(photo)}
      onClose={onClose}
      size="lg"
      zClass="z-[1000]"
      icon={<MapPin className="w-4 h-4" />}
      title={photo.title}
      subtitle={
        <span className="font-mono tabular-nums text-bio">
          {fmtCoord(photo.lat, 'N', 'S')}, {fmtCoord(photo.lng, 'E', 'W')}
          {photo.camera ? ` · ${photo.camera}` : ''}
        </span>
      }
      bodyClassName="p-0 flex flex-col"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {photo.speciesZH && (
              <Badge
                tone="bio"
                size="sm"
                icon={<Bird className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                {photo.speciesZH}
                {photo.species ? ` (${photo.species})` : ''}
              </Badge>
            )}
            <ProtectionBadge level={photo.protectionLevel} labelZH={photo.protectionZH} />
            {photo.takenAt && (
              <span className="text-[11px] text-ink-muted font-mono tabular-nums">
                {new Date(photo.takenAt * 1000).toLocaleString()}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {photo.resourceId && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleReveal()}
                leftIcon={<FolderOpen className="w-3.5 h-3.5 text-accent" />}
              >
                资源管理器定位
              </Button>
            )}
            {onInspectBird && (
              <Button
                variant="bio"
                size="sm"
                onClick={() => {
                  const aid = photo.assetId;
                  onClose();
                  onInspectBird(aid);
                }}
                leftIcon={<Sparkles className="w-3.5 h-3.5" />}
              >
                BioCLIP AI 识鸟
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="bg-black flex items-center justify-center max-h-[65vh] overflow-hidden">
        <img
          src={previewUrl}
          alt={photo.title}
          className="max-h-[65vh] w-auto object-contain"
        />
      </div>
    </Modal>
  );
};
