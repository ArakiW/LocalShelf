import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bird, Camera, Globe, MapPin, Navigation, WifiOff } from 'lucide-react';
import { apiGet, apiUrl, buildQuery, isAbortError } from '../api';
import {
  MAP_PROVIDERS,
  MapProviderId,
  buildProviderTileLayers,
  getBaiduCRS,
  haversineKm,
  providerToWgs84,
  wgs84ToProvider,
} from '../utils/geoCoords';
import { Badge, Button, Panel, SegmentedControl, StudioHeader } from './ui';
import { MapToolbar } from './map/MapToolbar';
import { MapClusterInspector } from './map/MapClusterInspector';
import { MapPhotoPreviewModal } from './map/MapPhotoPreviewModal';
import type { DynamicCluster, MapPhotoPoint, MapPointsResponse } from '../types';

export type { MapPhotoPoint };

interface Props {
  pins?: unknown[];
  birdPins?: unknown[];
  onInspectBird?: (assetId: string) => void;
}

const SVG_BIRD_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/></svg>';
const SVG_CAMERA_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>';
const SVG_BIRD_MINI =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/></svg>';

function summarizeCluster(id: string, pts: MapPhotoPoint[]): DynamicCluster {
  let latSum = 0;
  let lngSum = 0;
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  let birdCount = 0;
  const placeCounts = new Map<string, { label: string; sub: string; flag: string; n: number }>();
  const speciesCounts = new Map<string, { name: string; count: number; protectionLevel?: string | null }>();
  const dates: number[] = [];

  for (const p of pts) {
    latSum += p.lat;
    lngSum += p.lng;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
    const cityKey = p.cityZH || p.folder || '';
    if (cityKey) {
      const existing = placeCounts.get(cityKey) || {
        label: p.cityZH || p.folder || '',
        sub: p.placeZH || p.countryZH || p.folder || '',
        flag: p.flag || '',
        n: 0,
      };
      existing.n += 1;
      placeCounts.set(cityKey, existing);
    }
    if (p.takenAt) dates.push(p.takenAt);
    if (p.species) {
      birdCount += 1;
      const key = p.speciesZH || p.species;
      const cur = speciesCounts.get(key) || { name: key, count: 0, protectionLevel: p.protectionLevel };
      cur.count += 1;
      speciesCounts.set(key, cur);
    }
  }

  let topPlace = {
    label: `${(latSum / pts.length).toFixed(2)}, ${(lngSum / pts.length).toFixed(2)}`,
    sub: '',
    flag: '',
    n: -1,
  };
  placeCounts.forEach((v) => {
    if (v.n > topPlace.n) topPlace = v;
  });

  dates.sort((a, b) => a - b);
  let dateSpan = '—';
  if (dates.length) {
    const fmt = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
    const a = fmt(dates[0]);
    const b = fmt(dates[dates.length - 1]);
    dateSpan = a === b ? a : `${a} → ${b}`;
  }

  const coverPoint = pts.find((p) => p.species && p.thumbUrl) || pts.find((p) => p.thumbUrl) || pts[0];
  const topSpecies = Array.from(speciesCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    id,
    lat: latSum / pts.length,
    lng: lngSum / pts.length,
    minLat,
    maxLat,
    minLng,
    maxLng,
    points: pts,
    birdCount,
    coverThumb: coverPoint?.thumbUrl ? apiUrl(coverPoint.thumbUrl) : null,
    label:
      pts.length === 1
        ? pts[0].cityZH
          ? `${pts[0].cityZH} · ${pts[0].title}`
          : pts[0].title
        : topPlace.label,
    subtitle: topPlace.sub,
    flag: topPlace.flag,
    dateSpan,
    topSpecies,
  };
}

/** Escape HTML for Leaflet DivIcon labels */
function esc(str: string): string {
  return str.replace(
    /[&<>"']/g,
    (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m] || m)
  );
}

export const TravelFootprintMap: React.FC<Props> = ({ onInspectBird }) => {
  const [providerId, setProviderId] = useState<MapProviderId>(() => {
    const saved =
      typeof window !== 'undefined'
        ? (localStorage.getItem('localshelf_map_provider') as MapProviderId | null)
        : null;
    return saved && MAP_PROVIDERS.some((p) => p.id === saved) ? saved : 'google_hybrid';
  });

  // Filters & Layer controls
  const [layer, setLayer] = useState<'all' | 'birds'>('all');
  const [yearFilter, setYearFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [speciesFilter, setSpeciesFilter] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [showRoute, setShowRoute] = useState(false);

  // Backend GPS dataset
  const [mapData, setMapData] = useState<MapPointsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tileErrors, setTileErrors] = useState(0);

  // Interactive selection & Lightbox preview
  const [selectedCluster, setSelectedCluster] = useState<DynamicCluster | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<MapPhotoPoint | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number>(5);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayersRef = useRef<L.Layer[]>([]);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const activeCrsRef = useRef<'epsg3857' | 'baidu' | null>(null);
  const prevCoordSysRef = useRef<'wgs84' | 'gcj02' | 'bd09'>('gcj02');
  const lastViewWgsRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null);
  const hasFittedRef = useRef<boolean>(false);

  const providerCfg = useMemo(
    () => MAP_PROVIDERS.find((p) => p.id === providerId) || MAP_PROVIDERS[0],
    [providerId]
  );

  useEffect(() => {
    try {
      localStorage.setItem('localshelf_map_provider', providerId);
    } catch {
      /* ignore */
    }
  }, [providerId]);

  const mapFilterQuery = useMemo(
    () => ({
      birdsOnly: layer === 'birds' ? 'true' : undefined,
      year: yearFilter || undefined,
      cityZH: cityFilter || undefined,
      species: speciesFilter || undefined,
      favorite: favOnly ? 'true' : undefined,
      q: searchText.trim() || undefined,
    }),
    [layer, yearFilter, cityFilter, speciesFilter, favOnly, searchText]
  );

  // Fetch exact WGS-84 GPS photo records with AbortController cancellation
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      apiGet<MapPointsResponse>(`/api/map/points${buildQuery(mapFilterQuery)}`, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setMapData(res);
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            /* preserve previous dataset on transient error */
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mapFilterQuery]);

  const points = mapData?.points || [];

  // Coarse destination hubs & chronological route distance
  const { quickHubs, totalDistanceKm, routeStops } = useMemo(() => {
    const buckets = new Map<string, MapPhotoPoint[]>();
    for (const p of points) {
      const k = `${Math.round(p.lat * 4) / 4}_${Math.round(p.lng * 4) / 4}`;
      const arr = buckets.get(k);
      if (arr) arr.push(p);
      else buckets.set(k, [p]);
    }
    const hubs: DynamicCluster[] = [];
    buckets.forEach((pts, k) => hubs.push(summarizeCluster(`hub_${k}`, pts)));
    hubs.sort((a, b) => b.points.length - a.points.length);

    const chrono: MapPhotoPoint[] = [];
    let dist = 0;
    for (const p of points) {
      if (!chrono.length) {
        chrono.push(p);
      } else {
        const last = chrono[chrono.length - 1];
        const d = haversineKm(last.lat, last.lng, p.lat, p.lng);
        if (d >= 5) {
          dist += d;
          chrono.push(p);
        }
      }
    }
    return { quickHubs: hubs.slice(0, 10), totalDistanceKm: Math.round(dist), routeStops: chrono };
  }, [points]);

  const fitAllPoints = useCallback(
    (pts: MapPhotoPoint[], sys = providerCfg.coordSystem) => {
      const map = mapRef.current;
      if (!map || !pts.length) return;
      const latlngs = pts.map((p) => wgs84ToProvider(p.lat, p.lng, sys));
      if (latlngs.length === 1) {
        map.setView(latlngs[0], Math.min(13, providerCfg.maxZoom), { animate: true });
      } else {
        const bounds = L.latLngBounds(latlngs);
        map.fitBounds(bounds, { padding: [55, 55], maxZoom: 14, animate: true });
      }
    },
    [providerCfg.coordSystem, providerCfg.maxZoom]
  );

  // Render zoom-aware pixel clusters & travel route polyline onto Leaflet
  const renderMapOverlays = useCallback(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    const routeLayer = routeLayerRef.current;
    if (!map || !markersLayer || !routeLayer) return;

    markersLayer.clearLayers();
    routeLayer.clearLayers();

    const sys = providerCfg.coordSystem;
    const zoom = map.getZoom();
    setCurrentZoom((prev) => (prev === zoom ? prev : zoom));

    if (!points.length) {
      setSelectedCluster(null);
      return;
    }

    if (showRoute && routeStops.length >= 2) {
      const latlngs = routeStops.map((p) => wgs84ToProvider(p.lat, p.lng, sys));
      L.polyline(latlngs, {
        color: layer === 'birds' ? '#34d399' : '#38bdf8',
        weight: 2.5,
        opacity: 0.72,
        dashArray: '6 8',
      }).addTo(routeLayer);
    }

    const radiusPx = zoom >= 17 ? 16 : zoom >= 14 ? 38 : 54;
    const projected = points.map((p) => {
      const [dLat, dLng] = wgs84ToProvider(p.lat, p.lng, sys);
      const pt = map.latLngToLayerPoint([dLat, dLng]);
      return { p, dLat, dLng, x: pt.x, y: pt.y };
    });

    const clusterBuckets: { cx: number; cy: number; items: MapPhotoPoint[] }[] = [];
    for (const item of projected) {
      let best: { cx: number; cy: number; items: MapPhotoPoint[] } | null = null;
      let bestD2 = radiusPx * radiusPx;
      for (const b of clusterBuckets) {
        const dx = item.x - b.cx;
        const dy = item.y - b.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = b;
        }
      }
      if (best) {
        const n = best.items.length;
        best.cx = (best.cx * n + item.x) / (n + 1);
        best.cy = (best.cy * n + item.y) / (n + 1);
        best.items.push(item.p);
      } else {
        clusterBuckets.push({ cx: item.x, cy: item.y, items: [item.p] });
      }
    }

    const clusters: DynamicCluster[] = clusterBuckets.map((b, idx) =>
      summarizeCluster(`cl_${zoom}_${idx}_${b.items[0].assetId}`, b.items)
    );

    setSelectedCluster((prev) => {
      if (!prev) return clusters[0] || null;
      const prevIds = new Set(prev.points.map((x) => x.assetId));
      const match = clusters.find((c) => c.points.some((x) => prevIds.has(x.assetId)));
      return match || clusters[0] || null;
    });

    for (const cl of clusters) {
      const [dLat, dLng] = wgs84ToProvider(cl.lat, cl.lng, sys);
      const count = cl.points.length;
      const isBird = cl.birdCount > 0;
      const size = count >= 100 ? 54 : count >= 20 ? 48 : count > 1 ? 44 : 40;
      const borderColor = isBird ? '#34d399' : '#38bdf8';
      const badgeBg = isBird ? '#34d399' : '#38bdf8';

      const thumbHtml = cl.coverThumb
        ? `<img src="${esc(cl.coverThumb)}" style="width:100%;height:100%;object-fit:cover;display:block;border-radius:9px;" />`
        : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#141923;color:${borderColor};border-radius:9px;">${
            isBird ? SVG_BIRD_ICON : SVG_CAMERA_ICON
          }</div>`;

      const html = `
        <div style="position:relative;width:${size}px;height:${size}px;cursor:pointer;transform:translate(-50%,-50%);transition:transform 0.15s ease;">
          <div style="width:100%;height:100%;border-radius:11px;padding:2px;background:${borderColor};box-shadow:0 8px 20px rgba(2,6,14,0.72);">
            <div style="width:100%;height:100%;border-radius:9px;overflow:hidden;background:#0b0e14;">
              ${thumbHtml}
            </div>
          </div>
          ${
            count > 1
              ? `<span style="position:absolute;top:-7px;right:-8px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:${badgeBg};color:#06131f;font-weight:700;font-size:10px;display:flex;align-items:center;justify-content:center;border:2px solid #0b0e14;font-family:monospace;">${count}</span>`
              : ''
          }
          ${
            isBird
              ? `<span style="position:absolute;bottom:-6px;left:-6px;padding:1px 5px;border-radius:6px;background:#0f131b;color:#34d399;font-size:9px;font-weight:700;border:1px solid #34d399;display:inline-flex;align-items:center;gap:2px;white-space:nowrap;font-family:monospace;">${SVG_BIRD_MINI}${cl.birdCount > 1 ? cl.birdCount : ''}</span>`
              : ''
          }
          <div style="position:absolute;left:50%;bottom:-5px;transform:translateX(-50%) rotate(45deg);width:8px;height:8px;background:${borderColor};z-index:-1;"></div>
        </div>
      `;

      const icon = L.divIcon({
        className: 'ls-photo-marker',
        html,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([dLat, dLng], { icon });
      marker.bindTooltip(
        `<div style="font-size:11px;font-weight:600;">${esc(cl.label)}</div><div style="font-size:10px;opacity:0.85;">${count} 张照片${
          cl.birdCount ? ` · 含 ${cl.birdCount} 鸟类观测` : ''
        }</div>`,
        { direction: 'top', offset: [0, -Math.round(size / 2) - 4] }
      );
      marker.on('click', () => {
        setSelectedCluster(cl);
        const span = Math.max(cl.maxLat - cl.minLat, cl.maxLng - cl.minLng);
        if (count > 1 && span > 0.002 && map.getZoom() < 14) {
          const b = L.latLngBounds([
            wgs84ToProvider(cl.minLat, cl.minLng, sys),
            wgs84ToProvider(cl.maxLat, cl.maxLng, sys),
          ]);
          map.fitBounds(b, { padding: [70, 70], maxZoom: 15, animate: true });
        } else {
          map.panTo([dLat, dLng], { animate: true });
        }
      });
      marker.addTo(markersLayer);
    }
  }, [points, routeStops, showRoute, layer, providerCfg.coordSystem]);

  const renderOverlaysRef = useRef(renderMapOverlays);
  renderOverlaysRef.current = renderMapOverlays;

  // Initialize / Re-initialize Leaflet Map when switching CRS (EPSG:3857 <-> Baidu BD09MC) or TileLayer
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const targetCrsType = providerCfg.crsType;
    const needRecreate = !mapRef.current || activeCrsRef.current !== targetCrsType;

    if (mapRef.current) {
      const c = mapRef.current.getCenter();
      const [wLat, wLng] = providerToWgs84(c.lat, c.lng, prevCoordSysRef.current);
      lastViewWgsRef.current = { lat: wLat, lng: wLng, zoom: mapRef.current.getZoom() };
    }

    if (needRecreate) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      const crs = targetCrsType === 'baidu' ? getBaiduCRS() : L.CRS.EPSG3857;
      const initCenterWgs = lastViewWgsRef.current || { lat: 33.5, lng: 126.0, zoom: 5 };
      const [initLat, initLng] = wgs84ToProvider(
        initCenterWgs.lat,
        initCenterWgs.lng,
        providerCfg.coordSystem
      );

      const map = L.map(container, {
        crs,
        center: [initLat, initLng],
        zoom: Math.max(providerCfg.minZoom, Math.min(providerCfg.maxZoom, initCenterWgs.zoom)),
        zoomControl: true,
        attributionControl: true,
        preferCanvas: true,
      });

      const routeGrp = L.layerGroup().addTo(map);
      const markersGrp = L.layerGroup().addTo(map);

      map.on('zoomend moveend', () => {
        renderOverlaysRef.current();
      });

      mapRef.current = map;
      routeLayerRef.current = routeGrp;
      markersLayerRef.current = markersGrp;
      activeCrsRef.current = targetCrsType;
    } else if (
      mapRef.current &&
      lastViewWgsRef.current &&
      prevCoordSysRef.current !== providerCfg.coordSystem
    ) {
      const [nLat, nLng] = wgs84ToProvider(
        lastViewWgsRef.current.lat,
        lastViewWgsRef.current.lng,
        providerCfg.coordSystem
      );
      mapRef.current.setView([nLat, nLng], mapRef.current.getZoom(), { animate: false });
    }

    const map = mapRef.current!;
    for (const tl of tileLayersRef.current) {
      map.removeLayer(tl);
    }
    setTileErrors(0);
    const nextLayers = buildProviderTileLayers(providerId);
    for (const tl of nextLayers) {
      tl.on('tileerror', () => setTileErrors((n) => n + 1));
      tl.addTo(map);
    }
    tileLayersRef.current = nextLayers;
    prevCoordSysRef.current = providerCfg.coordSystem;

    // Cleanly clear timeout on provider switch or unmount so invalidateSize never hits a destroyed map
    const resizeTimer = window.setTimeout(() => {
      if (mapRef.current === map) {
        map.invalidateSize();
        renderOverlaysRef.current();
      }
    }, 50);

    return () => {
      window.clearTimeout(resizeTimer);
    };
  }, [providerId, providerCfg]);

  // Cleanup Leaflet map on unmount
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        activeCrsRef.current = null;
      }
    };
  }, []);

  // Re-fit when user changes filters
  useEffect(() => {
    hasFittedRef.current = false;
  }, [layer, yearFilter, cityFilter, speciesFilter, favOnly]);

  // Re-render overlays & auto-fit bounds when filtered points arrive
  useEffect(() => {
    if (!mapRef.current) return;
    if (points.length && !hasFittedRef.current) {
      hasFittedRef.current = true;
      fitAllPoints(points, providerCfg.coordSystem);
    }
    renderMapOverlays();
  }, [points, renderMapOverlays, fitAllPoints, providerCfg.coordSystem]);

  const flyToHub = (hub: DynamicCluster) => {
    const map = mapRef.current;
    setSelectedCluster(hub);
    if (!map) return;
    const sys = providerCfg.coordSystem;
    const span = Math.max(hub.maxLat - hub.minLat, hub.maxLng - hub.minLng);
    if (hub.points.length > 1 && span > 0.005) {
      const bounds = L.latLngBounds([
        wgs84ToProvider(hub.minLat, hub.minLng, sys),
        wgs84ToProvider(hub.maxLat, hub.maxLng, sys),
      ]);
      map.fitBounds(bounds, { padding: [65, 65], maxZoom: 14, animate: true });
    } else {
      const [dLat, dLng] = wgs84ToProvider(hub.lat, hub.lng, sys);
      map.flyTo([dLat, dLng], Math.min(13, providerCfg.maxZoom), { duration: 0.7 });
    }
  };

  const zoomIntoSelected = () => {
    const map = mapRef.current;
    if (!map || !selectedCluster) return;
    const sys = providerCfg.coordSystem;
    const curZoom = map.getZoom();
    const span = Math.max(
      selectedCluster.maxLat - selectedCluster.minLat,
      selectedCluster.maxLng - selectedCluster.minLng
    );
    if (span > 0.0005) {
      const bounds = L.latLngBounds([
        wgs84ToProvider(selectedCluster.minLat, selectedCluster.minLng, sys),
        wgs84ToProvider(selectedCluster.maxLat, selectedCluster.maxLng, sys),
      ]);
      const targetZoom = map.getBoundsZoom(bounds, false, L.point(120, 120));
      if (targetZoom > curZoom) {
        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 17, animate: true });
        return;
      }
    }
    const [dLat, dLng] = wgs84ToProvider(selectedCluster.lat, selectedCluster.lng, sys);
    map.flyTo([dLat, dLng], Math.min(providerCfg.maxZoom, Math.max(curZoom + 2, 14)), {
      duration: 0.5,
    });
  };

  const coordBadge =
    providerCfg.coordSystem === 'bd09'
      ? 'WGS84 → BD-09 百度纠偏'
      : providerCfg.coordSystem === 'gcj02'
        ? 'WGS84 → GCJ-02 精准纠偏'
        : 'WGS84 全球原生坐标';

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Globe}
        title="足迹与观鸟 GPS 地图"
        subtitleEn="Travel & Birding Map"
        description="Google / 百度 / 高德多源真实底图 · 中国大陆自动坐标纠偏 · 缩放动态照片聚类 · 行程轨迹与观鸟热点"
        badge={
          mapData?.isSample ? (
            <Badge tone="warning" size="xs">
              示例足迹（本地暂无 GPS 照片）
            </Badge>
          ) : undefined
        }
        actions={
          <>
            <SegmentedControl<'all' | 'birds'>
              ariaLabel="地图图层切换"
              value={layer}
              onChange={setLayer}
              tone={layer === 'birds' ? 'bio' : 'accent'}
              options={[
                {
                  value: 'all',
                  label: '全部足迹',
                  icon: <Camera className="w-3.5 h-3.5" aria-hidden="true" />,
                  count: mapData?.total ?? 0,
                },
                {
                  value: 'birds',
                  label: '观鸟点',
                  icon: <Bird className="w-3.5 h-3.5" aria-hidden="true" />,
                  count: mapData?.birdTotal ?? 0,
                },
              ]}
            />

            <Badge
              tone="bio"
              size="sm"
              mono
              icon={<Navigation className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {mapData?.countriesCount
                ? `已点亮 ${mapData.countriesCount} 国 · ${mapData.citiesCount || 0} 城 · `
                : ''}
              {points.length.toLocaleString()} 张 · {totalDistanceKm.toLocaleString()} km
            </Badge>
          </>
        }
      />

      <MapToolbar
        providerId={providerId}
        onSelectProvider={setProviderId}
        showRoute={showRoute}
        onToggleRoute={() => setShowRoute((v) => !v)}
        onFitBounds={() => fitAllPoints(points, providerCfg.coordSystem)}
        hasPoints={points.length > 0}
        exportQuery={mapFilterQuery}
        searchText={searchText}
        onSearchTextChange={setSearchText}
        cityFilter={cityFilter}
        onCityFilterChange={setCityFilter}
        yearFilter={yearFilter}
        onYearFilterChange={setYearFilter}
        speciesFilter={speciesFilter}
        onSpeciesFilterChange={setSpeciesFilter}
        favOnly={favOnly}
        onToggleFavOnly={() => setFavOnly((v) => !v)}
        mapData={mapData}
        loading={loading}
        coordBadge={coordBadge}
        currentZoom={currentZoom}
      />

      {/* Main Split Workspace: Interactive Leaflet Map (Left) + Hotspot Inspector (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 space-y-3">
          <div className="relative rounded-xl overflow-hidden border border-border-subtle bg-canvas">
            <div ref={mapContainerRef} className="w-full h-[540px] z-0" />

            {tileErrors >= 6 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] px-3 py-1.5 rounded-lg bg-shell/95 border border-warning-border text-warning text-xs flex items-center gap-2 shadow-popover">
                <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>当前地图底图加载受阻，可切换“高德地图 / 百度地图 / Google 地图”重试</span>
              </div>
            )}

            {!loading && points.length === 0 && (
              <div className="absolute inset-0 z-[400] bg-canvas/85 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
                <Bird className="w-9 h-9 text-ink-subtle" aria-hidden="true" />
                <div className="text-sm font-semibold text-ink-primary">
                  {layer === 'birds'
                    ? '当前暂无同时包含 GPS 坐标与鸟类识别标签的照片'
                    : '当前筛选条件下暂无带 GPS 坐标的照片'}
                </div>
                <p className="text-xs text-ink-muted max-w-md leading-5">
                  在“BioCLIP 鸟类识别”中扫描或识别带有 EXIF GPS 的照片后，观鸟观测点将自动呈现在真实卫星地图上。
                </p>
                {layer === 'birds' && (
                  <Button
                    variant="bio"
                    size="sm"
                    onClick={() => setLayer('all')}
                  >
                    切换查看全部摄影足迹 ({mapData?.total ?? 0})
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Quick Destination Hub Jump Chips */}
          {quickHubs.length > 0 && (
            <Panel padding="sm" className="flex items-center gap-1.5 overflow-x-auto">
              <span className="text-[11px] font-semibold text-ink-muted shrink-0 flex items-center gap-1.5 mr-1">
                <MapPin className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                热门足迹:
              </span>
              {quickHubs.map((hub) => {
                const isSel = Boolean(
                  selectedCluster &&
                    hub.points.some((p) => p.assetId === selectedCluster.points[0]?.assetId)
                );
                return (
                  <button
                    key={hub.id}
                    type="button"
                    onClick={() => flyToHub(hub)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border shrink-0 text-[11px] transition-colors ${
                      isSel
                        ? 'bg-accent-tint text-accent border-accent-border font-semibold'
                        : 'bg-inset text-ink-secondary border-border-subtle hover:border-border-strong hover:text-ink-primary font-medium'
                    }`}
                  >
                    {hub.birdCount > 0 ? (
                      <Bird className="w-3 h-3 text-bio shrink-0" aria-hidden="true" />
                    ) : hub.flag ? (
                      <span aria-hidden="true">{hub.flag}</span>
                    ) : (
                      <MapPin className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                    )}
                    <span>{hub.label}</span>
                    <span className="font-mono tabular-nums opacity-75">({hub.points.length})</span>
                  </button>
                );
              })}
            </Panel>
          )}
        </div>

        <MapClusterInspector
          cluster={selectedCluster}
          onZoomIntoCluster={zoomIntoSelected}
          onSelectPhoto={setPreviewPhoto}
        />
      </div>

      <MapPhotoPreviewModal
        photo={previewPhoto}
        onClose={() => setPreviewPhoto(null)}
        onInspectBird={onInspectBird}
      />
    </div>
  );
};

export default TravelFootprintMap;
