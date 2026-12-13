import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud, RefreshCw, Server, Lock, Radio, Plus, Trash2, CheckCircle2,
  AlertCircle, FolderPlus, Activity, X,
} from 'lucide-react';
import { apiGet, apiSend } from '../api';

interface NetworkNode {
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
  info?: Record<string, any>;
  assets: number;
}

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

export const ImmichCloudManager: React.FC<Props> = ({ onLibraryChanged }) => {
  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  // Add / Edit Form
  const [nodeType, setNodeType] = useState<string>('immich');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadNodes = useCallback(() => {
    apiGet<NetworkNode[]>('/api/network').then(setNodes).catch(() => {});
  }, []);

  useEffect(() => {
    loadNodes();
  }, [loadNodes]);

  const handleSaveNode = async () => {
    setError(null);
    setTestFeedback(null);
    if (!name.trim() || !url.trim()) {
      setError('请填写节点名称与服务器地址 / UNC 共享路径。');
      return;
    }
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
      // Immediately test the newly added node
      if (saved?.id) handleTestNode(saved.id);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleTestDraft = async () => {
    setError(null);
    setTestFeedback(null);
    if (!url.trim()) {
      setError('请先输入地址或路径再测试连通性。');
      return;
    }
    setTestingId('draft');
    try {
      const res = await apiSend<any>('POST', '/api/network/test', {
        type: nodeType,
        url: url.trim(),
        apiKey: apiKey.trim(),
      });
      setTestFeedback({ ok: !!res.ok, message: res.message || res.status });
    } catch (e: any) {
      setTestFeedback({ ok: false, message: e.message });
    } finally {
      setTestingId(null);
    }
  };

  const handleTestNode = async (id: string) => {
    setTestingId(id);
    setError(null);
    try {
      const res = await apiSend<any>('POST', '/api/network/test', { id });
      setTestFeedback({ ok: !!res.ok, message: res.message || res.status });
      loadNodes();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setTestingId(null);
    }
  };

  const handleTestAll = async () => {
    setSyncingAll(true);
    setError(null);
    for (const n of nodes) {
      try {
        await apiSend('POST', '/api/network/test', { id: n.id });
      } catch {
        /* continue */
      }
    }
    loadNodes();
    setSyncingAll(false);
  };

  const handleDeleteNode = async (id: string) => {
    try {
      await apiSend('DELETE', `/api/network?id=${encodeURIComponent(id)}`);
      loadNodes();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const mountSmbAsRoot = async (smbPath: string) => {
    setError(null);
    try {
      await apiSend('POST', '/api/roots', { path: smbPath });
      setTestFeedback({ ok: true, message: `已将 ${smbPath} 添加为只读媒体库根目录并开始后台扫描！` });
      onLibraryChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Cloud className="w-6 h-6 text-cyan-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">私有云与 NAS 媒体网络管理 (Immich &amp; Network Nodes)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            真实节点持久化存储 · Immich API 连通性与统计探测 · SMB/UNC 一键只读挂载入库 · WebDAV / 飞牛 fnOS 在线巡检
          </p>
        </div>

        <button
          onClick={handleTestAll}
          disabled={syncingAll || nodes.length === 0}
          className="px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-semibold text-xs transition-colors flex items-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
          {syncingAll ? '正在巡检节点...' : '巡检全部节点连通性'}
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{error}</span>
          <button onClick={() => setError(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {testFeedback && (
        <div className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
          testFeedback.ok
            ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
            : 'bg-amber-950/40 border-amber-500/30 text-amber-300'
        }`}>
          <span className="flex items-center gap-2">
            {testFeedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            {testFeedback.message}
          </span>
          <button onClick={() => setTestFeedback(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Saved Real Nodes */}
      {nodes.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {nodes.map((srv) => {
            const isSmb = srv.type === 'smb' || srv.url.startsWith('\\\\');
            return (
              <div
                key={srv.id}
                className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 shadow-xl flex flex-col justify-between space-y-4 hover:border-cyan-500/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 shrink-0">
                      <Server className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-white truncate">{srv.name}</h4>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                        {NODE_TYPE_LABELS[srv.type] || srv.type}
                      </p>
                    </div>
                  </div>

                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border flex items-center gap-1 shrink-0 ${
                    srv.status === 'SYNCED' || srv.status === 'ONLINE'
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                      : srv.status === 'OFFLINE'
                      ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}>
                    <Radio className="w-2.5 h-2.5" />
                    {srv.status}{srv.latencyMs != null ? ` · ${srv.latencyMs}ms` : ''}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 font-mono text-[11px] text-slate-300 break-all select-text">
                  {srv.url}
                </div>

                {srv.info && (srv.info.version || srv.info.photos || srv.info.topLevelItems || srv.info.error) && (
                  <div className="text-[11px] text-slate-400">
                    {srv.info.version && <span className="mr-3">版本: <span className="text-white font-mono">v{srv.info.version}</span></span>}
                    {srv.info.photos != null && <span className="mr-3">照片: <span className="text-emerald-300 font-mono">{srv.info.photos}</span></span>}
                    {srv.info.videos != null && <span className="mr-3">视频: <span className="text-sky-300 font-mono">{srv.info.videos}</span></span>}
                    {srv.info.topLevelItems != null && <span>顶层目录项: <span className="text-white font-mono">{srv.info.topLevelItems}</span></span>}
                    {srv.info.error && <span className="text-rose-400">{srv.info.error}</span>}
                  </div>
                )}

                <div className="flex items-center justify-between text-xs border-t border-slate-800/80 pt-3 gap-2">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-medium text-[11px]">
                    <Lock className="w-3.5 h-3.5" />
                    <span>ADR-001 只读</span>
                  </div>

                  <div className="flex items-center gap-2">
                    {isSmb && srv.status === 'ONLINE' && (
                      <button
                        onClick={() => mountSmbAsRoot(srv.url)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <FolderPlus className="w-3.5 h-3.5" /> 挂载入库
                      </button>
                    )}
                    <button
                      onClick={() => handleTestNode(srv.id)}
                      disabled={testingId === srv.id}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[11px] font-medium flex items-center gap-1"
                    >
                      <Activity className={`w-3.5 h-3.5 ${testingId === srv.id ? 'animate-spin' : ''}`} /> 测试
                    </button>
                    <button
                      onClick={() => handleDeleteNode(srv.id)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 text-slate-400 hover:text-rose-300"
                      title="删除节点"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-6 rounded-2xl bg-slate-900/50 border border-dashed border-slate-800 text-center space-y-1">
          <div className="text-sm font-semibold text-slate-300">尚未添加网络媒体节点</div>
          <p className="text-xs text-slate-500">在下方添加您的 Immich 私有相册、群晖/威联通 SMB 共享 (\\192.168.x.x\Media)、WebDAV 或飞牛 fnOS 即可实时测速并接入。</p>
        </div>
      )}

      {/* Add New Network Node Form */}
      <div className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 shadow-2xl space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
          <Plus className="w-5 h-5 text-cyan-400" />
          <h4 className="text-sm font-bold text-white">添加网络媒体节点 / Immich 凭据</h4>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-400">节点类型</label>
            <select
              value={nodeType}
              onChange={(e) => setNodeType(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
            >
              <option value="immich">Immich 私有云相册</option>
              <option value="smb">SMB / Windows UNC 共享</option>
              <option value="webdav">WebDAV HTTPS</option>
              <option value="feiniu">飞牛 fnOS / Jellyfin / Emby</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-400">节点名称</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={nodeType === 'smb' ? '群晖 DS923+ 影视库' : '我的 Immich 相册'}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 select-text"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-400">
              {nodeType === 'smb' ? 'UNC 共享路径' : '服务器地址 (URL)'}
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={nodeType === 'smb' ? '\\\\192.168.1.100\\Media' : 'http://192.168.1.120:2283'}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-500 select-text"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-400">API Key / Token（可选）</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={nodeType === 'immich' ? 'Immich x-api-key' : '留空即可'}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-cyan-500 select-text"
            />
          </div>
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>所有网络节点配置均仅保存在本地 SQLite 目录中，LocalShelf 严格只读访问远程媒体。</span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleTestDraft}
              disabled={testingId === 'draft'}
              className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 font-medium text-xs"
            >
              {testingId === 'draft' ? '探测中...' : '先测试连通性'}
            </button>
            <button
              onClick={handleSaveNode}
              className="px-4 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> 保存并检测
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
export default ImmichCloudManager;
