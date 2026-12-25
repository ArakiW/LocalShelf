import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cloud,
  FolderPlus,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { Badge, Button, EmptyState, Panel, SelectField, StudioHeader, useToast } from './ui';
import type { NetworkNode } from '../types';

interface Props {
  servers?: NetworkNode[];
  onLibraryChanged?: () => void;
}

const NODE_TYPE_LABELS: Record<string, string> = {
  immich: 'Immich 私有云相册 (REST API)',
  smb: 'SMB / Windows UNC 局域网共享',
  webdav: 'WebDAV HTTPS 远程挂载',
  feiniu: 'Feiniu fnOS 飞牛影视 / Jellyfin',
};

const NODE_TYPE_OPTIONS = [
  { value: 'immich', label: 'Immich 私有云相册' },
  { value: 'smb', label: 'SMB / Windows UNC 共享' },
  { value: 'webdav', label: 'WebDAV HTTPS' },
  { value: 'feiniu', label: '飞牛 fnOS / Jellyfin / Emby' },
];

export const ImmichCloudManager: React.FC<Props> = ({ onLibraryChanged }) => {
  const toast = useToast();

  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [saving, setSaving] = useState(false);

  // Add Node Form
  const [nodeType, setNodeType] = useState<string>('immich');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');

  const loadNodes = useCallback((signal?: AbortSignal) => {
    apiGet<NetworkNode[]>('/api/network', signal)
      .then((list) => !signal?.aborted && setNodes(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadNodes(controller.signal);
    return () => controller.abort();
  }, [loadNodes]);

  const handleTestNode = useCallback(
    async (id: string) => {
      setTestingId(id);
      try {
        const res = await apiSend<{ ok?: boolean; message?: string; status?: string }>(
          'POST',
          '/api/network/test',
          { id }
        );
        if (res.ok) {
          toast.success(res.message || res.status || '节点连通正常');
        } else {
          toast.warning(res.message || res.status || '节点暂不可达');
        }
        loadNodes();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '节点探测失败');
      } finally {
        setTestingId(null);
      }
    },
    [loadNodes, toast]
  );

  const handleSaveNode = async () => {
    if (!name.trim() || !url.trim()) {
      toast.warning('请填写节点名称与服务器地址 / UNC 共享路径。');
      return;
    }
    setSaving(true);
    try {
      const saved = await apiSend<NetworkNode>('POST', '/api/network', {
        type: nodeType,
        name: name.trim(),
        url: url.trim(),
        apiKey: apiKey.trim(),
      });
      setName('');
      setUrl('');
      setApiKey('');
      loadNodes();
      if (saved?.id) {
        await handleTestNode(saved.id);
      } else {
        toast.success('已保存网络媒体节点');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存节点失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTestDraft = async () => {
    if (!url.trim()) {
      toast.warning('请先输入地址或路径再测试连通性。');
      return;
    }
    setTestingId('draft');
    try {
      const res = await apiSend<{ ok?: boolean; message?: string; status?: string }>(
        'POST',
        '/api/network/test',
        {
          type: nodeType,
          url: url.trim(),
          apiKey: apiKey.trim(),
        }
      );
      if (res.ok) {
        toast.success(res.message || res.status || '连通性测试通过');
      } else {
        toast.warning(res.message || res.status || '无法连接到目标节点');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '连通性探测失败');
    } finally {
      setTestingId(null);
    }
  };

  const handleTestAll = async () => {
    setSyncingAll(true);
    let onlineCount = 0;
    for (const n of nodes) {
      try {
        const res = await apiSend<{ ok?: boolean }>('POST', '/api/network/test', { id: n.id });
        if (res.ok) onlineCount += 1;
      } catch {
        /* continue inspecting remaining nodes */
      }
    }
    loadNodes();
    setSyncingAll(false);
    toast.info(`全部节点巡检完成：${onlineCount} / ${nodes.length} 在线`);
  };

  const handleDeleteNode = async (id: string, nodeName: string) => {
    try {
      await apiSend('DELETE', `/api/network?id=${encodeURIComponent(id)}`);
      toast.info(`已删除网络节点「${nodeName}」`);
      loadNodes();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除节点失败');
    }
  };

  const mountSmbAsRoot = async (smbPath: string) => {
    try {
      await apiSend('POST', '/api/roots', { path: smbPath });
      toast.success(`已将 ${smbPath} 添加为只读媒体库根目录并开始后台扫描`);
      onLibraryChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'SMB 挂载入库失败');
    }
  };

  return (
    <div className="space-y-5">
      <StudioHeader
        icon={Cloud}
        title="私有云与 NAS 媒体节点"
        subtitleEn="Immich & Network Nodes"
        description="本地持久化节点管理 · Immich API 连通性与统计探测 · SMB/UNC 一键只读挂载入库 · WebDAV 与飞牛 fnOS 在线巡检"
        actions={
          <Button
            variant="primary"
            size="sm"
            loading={syncingAll}
            disabled={nodes.length === 0}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void handleTestAll()}
          >
            {syncingAll ? '正在巡检节点...' : '巡检全部节点连通性'}
          </Button>
        }
      />

      {/* Saved Network Nodes Grid */}
      {nodes.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {nodes.map((srv) => {
            const isSmb = srv.type === 'smb' || srv.url.startsWith('\\\\');
            const isOnline = srv.status === 'SYNCED' || srv.status === 'ONLINE';
            const isOffline = srv.status === 'OFFLINE';
            const info = (srv.info || {}) as {
              version?: string;
              photos?: number;
              videos?: number;
              topLevelItems?: number;
              error?: string;
            };

            return (
              <Panel
                key={srv.id}
                variant="surface"
                padding="md"
                className="flex flex-col justify-between space-y-3.5 hover:border-border-default transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-accent-tint border border-accent-border text-accent flex items-center justify-center shrink-0">
                      <Server className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-[13px] font-semibold text-ink-primary truncate">
                        {srv.name}
                      </h2>
                      <p className="text-[11px] text-ink-muted font-mono truncate mt-0.5">
                        {NODE_TYPE_LABELS[srv.type] || srv.type}
                      </p>
                    </div>
                  </div>

                  <Badge
                    tone={isOnline ? 'bio' : isOffline ? 'danger' : 'neutral'}
                    size="xs"
                    mono
                    icon={<Radio className="w-3 h-3" />}
                  >
                    {srv.status}
                    {srv.latencyMs != null ? ` · ${srv.latencyMs}ms` : ''}
                  </Badge>
                </div>

                <div className="px-3 py-2.5 rounded-lg bg-inset border border-border-subtle font-mono text-[11px] text-ink-secondary break-all">
                  {srv.url}
                </div>

                {(info.version ||
                  info.photos != null ||
                  info.videos != null ||
                  info.topLevelItems != null ||
                  info.error) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted tabular-nums">
                    {info.version && (
                      <span>
                        版本: <span className="text-ink-primary font-mono">v{info.version}</span>
                      </span>
                    )}
                    {info.photos != null && (
                      <span>
                        照片:{' '}
                        <span className="text-bio font-mono">
                          {info.photos.toLocaleString()}
                        </span>
                      </span>
                    )}
                    {info.videos != null && (
                      <span>
                        视频:{' '}
                        <span className="text-accent font-mono">
                          {info.videos.toLocaleString()}
                        </span>
                      </span>
                    )}
                    {info.topLevelItems != null && (
                      <span>
                        顶层目录项:{' '}
                        <span className="text-ink-primary font-mono">
                          {info.topLevelItems.toLocaleString()}
                        </span>
                      </span>
                    )}
                    {info.error && <span className="text-danger">{info.error}</span>}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
                  <div className="flex items-center gap-1.5 text-bio font-medium text-[11px]">
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>ADR-001 只读</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isSmb && srv.status === 'ONLINE' && (
                      <Button
                        variant="bio"
                        size="xs"
                        leftIcon={<FolderPlus className="w-3.5 h-3.5" />}
                        onClick={() => void mountSmbAsRoot(srv.url)}
                      >
                        挂载入库
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="xs"
                      loading={testingId === srv.id}
                      leftIcon={<Activity className="w-3.5 h-3.5 text-accent" />}
                      onClick={() => void handleTestNode(srv.id)}
                    >
                      测试
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      aria-label={`删除节点 ${srv.name}`}
                      title="删除节点"
                      onClick={() => void handleDeleteNode(srv.id, srv.name)}
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                    />
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<Cloud className="w-5 h-5" />}
          title="尚未添加网络媒体节点"
          description="在下方添加您的 Immich 私有相册、群晖/威联通 SMB 共享 (\\192.168.x.x\Media)、WebDAV 或飞牛 fnOS，即可实时测速并接入。"
        />
      )}

      {/* Add New Network Node Form */}
      <Panel
        variant="surface"
        padding="md"
        title="添加网络媒体节点 / Immich 凭据"
        icon={<Plus className="w-4 h-4 text-accent" aria-hidden="true" />}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="space-y-1.5">
              <label htmlFor="ls-node-type" className="block text-[11px] font-semibold text-ink-muted">
                节点类型
              </label>
              <SelectField
                id="ls-node-type"
                value={nodeType}
                onChange={setNodeType}
                options={NODE_TYPE_OPTIONS}
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ls-node-name" className="block text-[11px] font-semibold text-ink-muted">
                节点名称
              </label>
              <input
                id="ls-node-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={nodeType === 'smb' ? '群晖 DS923+ 影视库' : '我的 Immich 相册'}
                className="w-full h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ls-node-url" className="block text-[11px] font-semibold text-ink-muted">
                {nodeType === 'smb' ? 'UNC 共享路径' : '服务器地址 (URL)'}
              </label>
              <input
                id="ls-node-url"
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={
                  nodeType === 'smb' ? '\\\\192.168.1.100\\Media' : 'http://192.168.1.120:2283'
                }
                className="w-full h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ls-node-apikey" className="block text-[11px] font-semibold text-ink-muted">
                API Key / Token（可选）
              </label>
              <input
                id="ls-node-apikey"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={nodeType === 'immich' ? 'Immich x-api-key' : '留空即可'}
                className="w-full h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted font-mono"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
            <span>所有网络节点配置均仅保存在本地 SQLite 目录中，LocalShelf 严格只读访问远程媒体。</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={testingId === 'draft'}
                onClick={() => void handleTestDraft()}
              >
                {testingId === 'draft' ? '探测中...' : '先测试连通性'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => void handleSaveNode()}
              >
                保存并检测
              </Button>
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
};

export default ImmichCloudManager;
