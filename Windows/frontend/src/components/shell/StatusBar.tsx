import React from 'react';
import { Cpu, ShieldCheck } from 'lucide-react';
import type { EngineStatus } from '../../types';

export interface StatusBarProps {
  engineStatus: EngineStatus;
}

export const StatusBar: React.FC<StatusBarProps> = ({ engineStatus }) => {
  const online = engineStatus.status === 'ONLINE';
  const connecting = engineStatus.status === 'CONNECTING';

  return (
    <footer className="h-7 border-t border-border-subtle bg-shell px-4 flex items-center justify-between text-[11px] text-ink-muted tabular-nums shrink-0 select-none z-20 gap-3 overflow-hidden whitespace-nowrap">
      <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
        <span
          className={`flex items-center gap-1.5 font-medium shrink-0 ${
            online ? 'text-bio' : connecting ? 'text-warning' : 'text-danger'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              online ? 'bg-bio' : connecting ? 'bg-warning animate-pulse' : 'bg-danger'
            }`}
            aria-hidden="true"
          />
          引擎: {engineStatus.status}
        </span>

        <span className="text-ink-subtle shrink-0" aria-hidden="true">·</span>

        <span className="flex items-center gap-1.5 text-ink-secondary truncate">
          <Cpu className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
          <span className="truncate">
            {engineStatus.provider || '—'} · {engineStatus.candidateVocabularySize ?? '—'} 种鸟类
          </span>
        </span>

        {engineStatus.ffmpegAvailable && (
          <>
            <span className="hidden lg:inline text-ink-subtle shrink-0" aria-hidden="true">·</span>
            <span className="hidden lg:inline text-ink-secondary font-mono shrink-0">
              FFmpeg: {engineStatus.gpuTranscodeBackend}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <span
          className="flex items-center gap-1 text-bio font-medium"
          title="严禁对原始 NTFS 硬盘与 NAS 写入缓存或转码产物，杜绝数据修改与硬盘损耗"
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ADR-001 只读保护
        </span>
        <span className="hidden sm:inline text-ink-subtle" aria-hidden="true">·</span>
        <span className="hidden sm:inline font-mono text-ink-muted">
          LocalShelf v{engineStatus.version || '1.4.0'}
        </span>
      </div>
    </footer>
  );
};
