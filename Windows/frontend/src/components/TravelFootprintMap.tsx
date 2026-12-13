import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin, Camera, Navigation, Globe, Bird, Layers, Search, Maximize2,
  Route, ExternalLink, FolderOpen, Sparkles, ZoomIn, X, Shield, Heart, WifiOff, Download,
} from 'lucide-react';
import { API_BASE, apiGet, apiSend, apiUrl, buildQuery } from '../api';
import {
  MAP_PROVIDERS,
  MapProviderId,
  buildProviderTileLayers,
  externalMapUrls,
  getBaiduCRS,
  haversineKm,
  providerToWgs84,
  wgs84ToProvider,
} from '../utils/geoCoords';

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

interface MapPointsResponse {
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

interface DynamicCluster {
  id: string;
  lat: number; // average WGS-84
  lng: number; // average WGS-84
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

interface Props {
  pins?: any[];
  birdPins?: any[];
  onInspectBird?: (assetId: string) => void;
}

const fmtCoord = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}°${v >= 0 ? pos : neg}`;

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
        flag: p.flag || '📍',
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

  let topPlace = { label: `${(latSum / pts.length).toFixed(2)}, ${(lngSum / pts.length).toFixed(2)}`, sub: '', flag: '📍', n: -1 };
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
    label: pts.length === 1 ? (pts[0].cityZH ? `${pts[0].cityZH} · ${pts[0].title}` : pts[0].title) : topPlace.label,
    subtitle: topPlace.sub,
    flag: topPlace.flag,
    dateSpan,
    topSpecies,
  };
}

/** Escape HTML for Leaflet DivIcon labels */
function esc(str: string): string {
  return str.replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m] || m));
}

export const TravelFootprintMap: React.FC<Props> = ({ onInspectBird }) => {
  // Persisted basemap choice (default: Google Hybrid Satellite — real satellite + roads + Chinese labels)
  const [providerId, setProviderId] = useState<MapProviderId>(() => {
    const saved = typeof window !== 'undefined' ? (localStorage.getItem('localshelf_map_provider') as MapProviderId | null) : null;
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

  // Fetch exact WGS-84 GPS photo records from backend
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

  const loadMapPoints = useCallback(() => {
    setLoading(true);
    apiGet<MapPointsResponse>(`/api/map/points${buildQuery(mapFilterQuery)}`)
      .then((res) => {
        setMapData(res);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [mapFilterQuery]);

  useEffect(() => {
    const t = setTimeout(loadMapPoints, 120);
    return () => clearTimeout(t);
  }, [loadMapPoints]);

  const points = mapData?.points || [];

  // Compute coarse top destination hubs for quick-jump chips & chronological route distance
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

    // Chronological route stops (merge consecutive points within 5km so route stays crisp)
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

  // Fit map bounds to all active points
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

  // Render zoom-aware pixel clusters & travel route polyline onto the active Leaflet map
  const renderMapOverlays = useCallback(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    const routeLayer = routeLayerRef.current;
    if (!map || !markersLayer || !routeLayer) return;

    markersLayer.clearLayers();
    routeLayer.clearLayers();

    const sys = providerCfg.coordSystem;
    const zoom = map.getZoom();
    setCurrentZoom(zoom);

    if (!points.length) {
      setSelectedCluster(null);
      return;
    }

    // 1. Optional Chronological Travel Route Polyline
    if (showRoute && routeStops.length >= 2) {
      const latlngs = routeStops.map((p) => wgs84ToProvider(p.lat, p.lng, sys));
      L.polyline(latlngs, {
        color: layer === 'birds' ? '#34d399' : '#38bdf8',
        weight: 2.5,
        opacity: 0.72,
        dashArray: '6 8',
      }).addTo(routeLayer);
    }

    // 2. Dynamic Screen-Space Pixel Clustering (54px radius at current zoom!)
    // At high zoom (>= 17), reduce radius to 16px so individual shots separate cleanly.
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

    // Ensure selectedCluster stays synchronized if empty
    setSelectedCluster((prev) => {
      if (!prev) return clusters[0] || null;
      // Keep previous selection if its first photo still exists in current filtered points
      const prevIds = new Set(prev.points.map((x) => x.assetId));
      const match = clusters.find((c) => c.points.some((x) => prevIds.has(x.assetId)));
      return match || clusters[0] || null;
    });

    // 3. Create crisp Photo-Thumbnail Markers
    for (const cl of clusters) {
      const [dLat, dLng] = wgs84ToProvider(cl.lat, cl.lng, sys);
      const count = cl.points.length;
      const isBird = cl.birdCount > 0;
      const size = count >= 100 ? 54 : count >= 20 ? 48 : count > 1 ? 44 : 40;
      const borderColor = isBird ? '#34d399' : '#38bdf8';
      const badgeBg = isBird ? '#10b981' : '#0ea5e9';

      const thumbHtml = cl.coverThumb
        ? `<img src="${esc(cl.coverThumb)}" style="width:100%;height:100%;object-fit:cover;display:block;border-radius:10px;" />`
        : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#0f172a;color:${borderColor};font-size:16px;border-radius:10px;">${isBird ? '🐦' : '📷'}</div>`;

      const html = `
        <div style="position:relative;width:${size}px;height:${size}px;cursor:pointer;transform:translate(-50%,-50%);transition:transform 0.15s ease;">
          <div style="width:100%;height:100%;border-radius:12px;padding:2px;background:${borderColor};box-shadow:0 8px 20px rgba(0,0,0,0.65);">
            <div style="width:100%;height:100%;border-radius:10px;overflow:hidden;background:#020617;">
              ${thumbHtml}
            </div>
          </div>
          ${
            count > 1
              ? `<span style="position:absolute;top:-7px;right:-8px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:${badgeBg};color:#020617;font-weight:800;font-size:10px;display:flex;align-items:center;justify-content:center;border:2px solid #090d16;box-shadow:0 2px 6px rgba(0,0,0,0.6);font-family:monospace;">${count}</span>`
              : ''
          }
          ${
            isBird
              ? `<span style="position:absolute;bottom:-6px;left:-6px;padding:1px 4px;border-radius:6px;background:#064e3b;color:#6ee7b7;font-size:9px;font-weight:700;border:1px solid #10b981;white-space:nowrap;">🐦${cl.birdCount > 1 ? cl.birdCount : ''}</span>`
              : ''
          }
          <div style="position:absolute;left:50%;bottom:-6px;transform:translateX(-50%) rotate(45deg);width:8px;height:8px;background:${borderColor};z-index:-1;"></div>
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
        `<div style="font-size:11px;font-weight:700;">${esc(cl.label)}</div><div style="font-size:10px;opacity:0.85;">${count} 张照片${cl.birdCount ? ` · 🐦 ${cl.birdCount} 鸟类` : ''}</div>`,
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

  // Keep latest render callback ref so Leaflet moveend/zoomend listeners never go stale
  const renderOverlaysRef = useRef(renderMapOverlays);
  renderOverlaysRef.current = renderMapOverlays;

  // Initialize / Re-initialize Leaflet Map when switching CRS (EPSG:3857 <-> Baidu BD09MC) or swapping TileLayer
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const targetCrsType = providerCfg.crsType;
    const needRecreate = !mapRef.current || activeCrsRef.current !== targetCrsType;

    // Save current center in WGS-84 before CRS change or tile switch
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
      const [initLat, initLng] = wgs84ToProvider(initCenterWgs.lat, initCenterWgs.lng, providerCfg.coordSystem);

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
    } else if (mapRef.current && lastViewWgsRef.current && prevCoordSysRef.current !== providerCfg.coordSystem) {
      // Same EPSG:3857 CRS, but datum changed (e.g. Carto WGS-84 <-> Google/Gaode GCJ-02) -> re-center smoothly
      const [nLat, nLng] = wgs84ToProvider(
        lastViewWgsRef.current.lat,
        lastViewWgsRef.current.lng,
        providerCfg.coordSystem
      );
      mapRef.current.setView([nLat, nLng], mapRef.current.getZoom(), { animate: false });
    }

    // Swap tile layers cleanly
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

    // Force layout recalc & redraw overlays
    setTimeout(() => {
      map.invalidateSize();
      renderOverlaysRef.current();
    }, 50);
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

  // Re-render overlays & auto-fit bounds when filtered points arrive
  useEffect(() => {
    if (!mapRef.current) return;
    if (points.length && !hasFittedRef.current) {
      hasFittedRef.current = true;
      fitAllPoints(points, providerCfg.coordSystem);
    }
    renderMapOverlays();
  }, [points, renderMapOverlays, fitAllPoints, providerCfg.coordSystem]);

  // Re-fit when user changes filter layer/year/city/species
  useEffect(() => {
    hasFittedRef.current = false;
  }, [layer, yearFilter, cityFilter, speciesFilter, favOnly]);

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
    const span = Math.max(selectedCluster.maxLat - selectedCluster.minLat, selectedCluster.maxLng - selectedCluster.minLng);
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
    map.flyTo([dLat, dLng], Math.min(providerCfg.maxZoom, Math.max(curZoom + 2, 14)), { duration: 0.5 });
  };

  const revealInExplorer = async (resId?: string | null) => {
    if (!resId) return;
    await apiSend('POST', '/api/system/reveal', { resourceId: resId }).catch(() => {});
  };

  const coordBadge =
    providerCfg.coordSystem === 'bd09'
      ? 'WGS84 → BD-09 百度精准纠偏'
      : providerCfg.coordSystem === 'gcj02'
        ? 'WGS84 → GCJ-02 精准纠偏'
        : 'WGS84 原生全球坐标';

  const extUrls = selectedCluster
    ? externalMapUrls(selectedCluster.lat, selectedCluster.lng, selectedCluster.label)
    : null;

  return (
    <div className="space-y-4">
      {/* Studio Header + Layer Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Globe className="w-6 h-6 text-emerald-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">旅行足迹与观鸟实景 GPS 地图 (Travel &amp; Birding Map)</h2>
            {mapData?.isSample && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                示例足迹（本地暂无 GPS 照片）
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            真实 Google Maps / 百度地图 / 高德卫星多源底图 · 中国大陆自动坐标纠偏 · 缩放动态照片聚类 · 行程轨迹与观鸟热点
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center bg-slate-900 border border-slate-800 p-1 rounded-xl">
            <button
              onClick={() => setLayer('all')}
              className={`px-3 py-1 rounded-lg font-semibold flex items-center gap-1.5 transition-colors ${
                layer === 'all' ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" /> 全部足迹 ({mapData?.total ?? 0})
            </button>
            <button
              onClick={() => setLayer('birds')}
              className={`px-3 py-1 rounded-lg font-semibold flex items-center gap-1.5 transition-colors ${
                layer === 'birds' ? 'bg-emerald-500 text-black' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Bird className="w-3.5 h-3.5" /> 观鸟点 ({mapData?.birdTotal ?? 0})
            </button>
          </div>

          <span className="px-2.5 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono text-[11px] flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5" />
            {mapData?.countriesCount ? `已点亮 ${mapData.countriesCount} 国 · ${mapData.citiesCount || 0} 城 · ` : ''}
            {points.length.toLocaleString()} 张 · {totalDistanceKm.toLocaleString()} km
          </span>
        </div>
      </div>

      {/* Real Basemap Switcher + Filters Toolbar */}
      <div className="p-3 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Map Source Pills (Google / Baidu / Gaode / Dark) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1 mr-1">
              <Layers className="w-3.5 h-3.5 text-sky-400" /> 真实底图:
            </span>
            {MAP_PROVIDERS.map((mp) => (
              <button
                key={mp.id}
                onClick={() => setProviderId(mp.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                  providerId === mp.id
                    ? mp.group === 'baidu'
                      ? 'bg-blue-500 text-white border-blue-400 shadow-md shadow-blue-500/20'
                      : mp.group === 'gaode'
                        ? 'bg-cyan-400 text-black border-cyan-300 shadow-md shadow-cyan-400/20'
                        : 'bg-emerald-500 text-black border-emerald-400 shadow-md shadow-emerald-500/20'
                    : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600 hover:text-white'
                }`}
              >
                {mp.shortLabel}
              </button>
            ))}
          </div>

          {/* Map Actions: Route + Fit Bounds + GPX/KML Export */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setShowRoute((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 ${
                showRoute
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              <Route className="w-3.5 h-3.5" /> 行程轨迹线
            </button>
            <button
              onClick={() => fitAllPoints(points, providerCfg.coordSystem)}
              disabled={!points.length}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center gap-1 disabled:opacity-40"
            >
              <Maximize2 className="w-3.5 h-3.5 text-emerald-400" /> 全景适配
            </button>
            <a
              href={`${API_BASE}/api/map/export${buildQuery({ ...mapFilterQuery, format: 'gpx' })}`}
              download="localshelf_footprints.gpx"
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-mono flex items-center gap-1"
              title="导出标准 GPX 1.1 轨迹（兼容两步路/奥维地图/Garmin）"
            >
              <Download className="w-3 h-3 text-sky-400" /> GPX
            </a>
            <a
              href={`${API_BASE}/api/map/export${buildQuery({ ...mapFilterQuery, format: 'kml' })}`}
              download="localshelf_footprints.kml"
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-mono flex items-center gap-1"
              title="导出标准 KML 2.2 文件（兼容 Google Earth）"
            >
              <Download className="w-3 h-3 text-amber-400" /> KML
            </a>
          </div>
        </div>

        {/* Filter Row: Search + City + Year + Species + Favorites */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索城市、湿地、国家、相机、鸟种..."
              className="w-full pl-8 pr-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-500 select-text"
            />
          </div>

          {(mapData?.cities || []).length > 0 && (
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-xs max-w-[180px]"
            >
              <option value="">全部城市/湿地</option>
              {mapData!.cities!.map((c) => (
                <option key={`${c.countryZH}-${c.value}`} value={c.value}>
                  {c.flag} {c.value} ({c.count})
                </option>
              ))}
            </select>
          )}

          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-xs"
          >
            <option value="">全部年份</option>
            {(mapData?.years || []).map((y) => (
              <option key={y.value} value={y.value}>{y.value} ({y.count})</option>
            ))}
          </select>

          {(mapData?.species || []).length > 0 && (
            <select
              value={speciesFilter}
              onChange={(e) => setSpeciesFilter(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-slate-950 border border-emerald-500/40 text-emerald-300 text-xs max-w-[180px]"
            >
              <option value="">全部观测鸟种</option>
              {mapData!.species.map((s) => (
                <option key={s.scientificName} value={s.scientificName}>
                  {s.commonNameZH} ({s.count})
                </option>
              ))}
            </select>
          )}

          <button
            onClick={() => setFavOnly((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 ${
              favOnly ? 'bg-rose-500 text-white border-transparent' : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Heart className={`w-3 h-3 ${favOnly ? 'fill-current' : ''}`} /> 仅收藏
          </button>

          <span className="ml-auto text-[10px] font-mono text-slate-400 px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
            {coordBadge} · Z{currentZoom}
          </span>
        </div>
      </div>

      {/* Main Split Workspace: Interactive Real Map (Left) + Rich Location Inspector (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Real Interactive Leaflet Map */}
        <div className="lg:col-span-8 space-y-3">
          <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-2xl bg-[#090d16]">
            {/* Map Canvas */}
            <div ref={mapContainerRef} className="w-full h-[540px] z-0" />

            {/* Tile offline warning badge */}
            {tileErrors >= 6 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] px-3 py-1.5 rounded-xl bg-amber-950/90 border border-amber-500/50 text-amber-200 text-xs flex items-center gap-2 shadow-xl backdrop-blur-md">
                <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>当前地图底图加载受阻，可切换“高德地图 / 百度地图 / Google 地图”重试</span>
              </div>
            )}

            {/* Empty birds-only overlay hint */}
            {!loading && points.length === 0 && (
              <div className="absolute inset-0 z-[400] bg-slate-950/75 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-2">
                <Bird className="w-10 h-10 text-slate-600" />
                <div className="text-sm font-bold text-slate-200">
                  {layer === 'birds' ? '当前暂无同时包含 GPS 坐标与鸟类识别标签的照片' : '当前筛选条件下暂无带 GPS 坐标的照片'}
                </div>
                <p className="text-xs text-slate-400 max-w-md">
                  在“BioCLIP 2++ 鸟类识别”中扫描或识别带有 EXIF GPS 的照片后，观鸟观测点将自动呈现在真实卫星地图上。
                </p>
                {layer === 'birds' && (
                  <button
                    onClick={() => setLayer('all')}
                    className="mt-2 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs"
                  >
                    切换查看全部摄影足迹 ({mapData?.total ?? 0})
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Quick Destination Hub Jump Chips */}
          {quickHubs.length > 0 && (
            <div className="p-3 rounded-2xl bg-slate-900/60 border border-slate-800 flex items-center gap-2 overflow-x-auto text-xs">
              <span className="text-[11px] font-semibold text-slate-400 shrink-0 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-emerald-400" /> 热门足迹速达:
              </span>
              {quickHubs.map((hub) => {
                const isSel = selectedCluster && hub.points.some((p) => p.assetId === selectedCluster.points[0]?.assetId);
                return (
                  <button
                    key={hub.id}
                    onClick={() => flyToHub(hub)}
                    className={`px-2.5 py-1 rounded-lg border shrink-0 transition-colors flex items-center gap-1.5 text-[11px] ${
                      isSel
                        ? 'bg-emerald-500 text-black border-emerald-400 font-bold'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-sky-500/60 hover:text-white'
                    }`}
                  >
                    <span>{hub.birdCount > 0 ? '🐦' : hub.flag || '📍'}</span>
                    <span>{hub.label}</span>
                    <span className="font-mono text-[10px] opacity-75">({hub.points.length})</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected Hotspot / Photo Cluster Inspector */}
        <div className="lg:col-span-4 bg-slate-900/70 border border-slate-800 rounded-2xl p-5 shadow-2xl flex flex-col justify-between space-y-4 max-h-[612px]">
          {selectedCluster ? (
            <>
              <div className="space-y-3.5 overflow-y-auto pr-1 flex-1">
                {/* Title & Coords */}
                <div className="border-b border-slate-800 pb-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-extrabold text-white leading-tight truncate flex items-center gap-1.5">
                        <span>{selectedCluster.flag}</span>
                        <span className="truncate">{selectedCluster.label}</span>
                      </h3>
                      {selectedCluster.subtitle && (
                        <div className="text-[11px] text-slate-400 truncate">{selectedCluster.subtitle}</div>
                      )}
                      <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                        {fmtCoord(selectedCluster.lat, 'N', 'S')}, {fmtCoord(selectedCluster.lng, 'E', 'W')}
                      </div>
                    </div>
                    {selectedCluster.points.length > 1 && (
                      <button
                        onClick={zoomIntoSelected}
                        className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-semibold flex items-center gap-1 shrink-0"
                        title="放大地图展开此聚类的精确坐标点"
                      >
                        <ZoomIn className="w-3.5 h-3.5" /> 展开此区域
                      </button>
                    )}
                  </div>

                  {/* External Real Map Deep Links (Google / Baidu / Gaode) */}
                  {extUrls && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px]">
                      <span className="text-slate-500">外部地图定位:</span>
                      <a
                        href={extUrls.google}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 inline-flex items-center gap-1"
                      >
                        Google 地图 <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                      <a
                        href={extUrls.baidu}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-blue-300 inline-flex items-center gap-1"
                      >
                        百度地图 <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                      <a
                        href={extUrls.gaode}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 inline-flex items-center gap-1"
                      >
                        高德地图 <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  )}
                </div>

                {/* Stats */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">区域照片 / 鸟类</div>
                    <div className="text-sm font-extrabold text-white mt-0.5 font-mono">
                      {selectedCluster.points.length} 张
                      {selectedCluster.birdCount > 0 && (
                        <span className="text-emerald-400 ml-1.5">· 🐦{selectedCluster.birdCount}</span>
                      )}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">拍摄时间跨度</div>
                    <div className="text-[11px] font-semibold text-sky-300 mt-1 truncate font-mono">
                      {selectedCluster.dateSpan}
                    </div>
                  </div>
                </div>

                {/* Observed Bird Species at this Hotspot */}
                {selectedCluster.topSpecies.length > 0 && (
                  <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 space-y-2">
                    <div className="text-[10px] uppercase font-bold text-emerald-400 flex items-center gap-1">
                      <Bird className="w-3.5 h-3.5" /> 此观测点已识别鸟种 ({selectedCluster.topSpecies.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCluster.topSpecies.map((s) => (
                        <span
                          key={s.name}
                          className="px-2 py-0.5 rounded-full bg-slate-900 border border-emerald-500/30 text-[11px] text-emerald-200 inline-flex items-center gap-1"
                        >
                          {s.protectionLevel === 'CN-I' || s.protectionLevel === 'CN-II' ? (
                            <Shield className="w-3 h-3 text-amber-400" />
                          ) : null}
                          {s.name} ({s.count})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Photos Grid in this Cluster */}
                <div className="space-y-2">
                  <div className="text-[11px] text-slate-400 font-semibold flex items-center justify-between">
                    <span>此区域实拍照片 ({selectedCluster.points.length})</span>
                    <span className="text-[10px] text-slate-500">点击预览大图 / AI 识鸟</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {selectedCluster.points.slice(0, 48).map((ph) => (
                      <button
                        key={ph.assetId}
                        onClick={() => setPreviewPhoto(ph)}
                        title={`${ph.title}${ph.speciesZH ? ` · ${ph.speciesZH}` : ''}`}
                        className="group relative aspect-square rounded-xl overflow-hidden border border-slate-800 hover:border-emerald-400 bg-slate-950 transition-all"
                      >
                        {ph.thumbUrl ? (
                          <img
                            src={apiUrl(ph.thumbUrl)}
                            alt={ph.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Camera className="w-5 h-5 text-slate-700" />
                          </div>
                        )}
                        {ph.speciesZH && (
                          <span className="absolute bottom-0 inset-x-0 bg-black/80 text-[9px] text-emerald-300 font-semibold truncate px-1 py-0.5">
                            {ph.speciesZH}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {selectedCluster.points.length > 48 && (
                    <div className="text-[10px] text-center text-slate-500 pt-1">
                      仅展示前 48 张；点击“展开此区域”或在地图上放大可细分更精确位置。
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-500 space-y-2 py-12">
              <MapPin className="w-8 h-8 text-slate-700" />
              <span>点击左侧真实地图上的照片气泡即可查看该地点详情、鸟种与实拍大图</span>
            </div>
          )}
        </div>
      </div>

      {/* Inline Photo Preview Modal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[1000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="bg-slate-950 border border-slate-700 max-w-3xl w-full rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{previewPhoto.title}</div>
                <div className="text-[11px] font-mono text-emerald-400">
                  {fmtCoord(previewPhoto.lat, 'N', 'S')}, {fmtCoord(previewPhoto.lng, 'E', 'W')}
                  {previewPhoto.camera ? ` · ${previewPhoto.camera}` : ''}
                </div>
              </div>
              <button
                onClick={() => setPreviewPhoto(null)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[65vh] overflow-hidden">
              <img
                src={apiUrl(
                  previewPhoto.thumbUrl
                    ? previewPhoto.thumbUrl.replace(/size=\d+/, 'size=1080')
                    : previewPhoto.url
                )}
                alt={previewPhoto.title}
                className="max-h-[65vh] w-auto object-contain"
              />
            </div>
            <div className="px-4 py-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                {previewPhoto.speciesZH && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                    🐦 {previewPhoto.speciesZH} ({previewPhoto.species})
                  </span>
                )}
                {previewPhoto.takenAt && (
                  <span className="text-slate-400 font-mono">
                    {new Date(previewPhoto.takenAt * 1000).toLocaleString()}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {previewPhoto.resourceId && (
                  <button
                    onClick={() => revealInExplorer(previewPhoto.resourceId)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> 资源管理器定位
                  </button>
                )}
                {onInspectBird && (
                  <button
                    onClick={() => {
                      const aid = previewPhoto.assetId;
                      setPreviewPhoto(null);
                      onInspectBird(aid);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> BioCLIP AI 识鸟
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default TravelFootprintMap;
