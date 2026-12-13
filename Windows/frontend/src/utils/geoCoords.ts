import L from 'leaflet';

export type MapProviderId =
  | 'google_hybrid'
  | 'google_road'
  | 'google_terrain'
  | 'baidu_road'
  | 'gaode_road'
  | 'gaode_sat'
  | 'carto_dark';

export type CoordSystem = 'wgs84' | 'gcj02' | 'bd09';

export interface MapProviderConfig {
  id: MapProviderId;
  label: string;
  shortLabel: string;
  group: 'google' | 'baidu' | 'gaode' | 'global';
  coordSystem: CoordSystem;
  crsType: 'epsg3857' | 'baidu';
  maxZoom: number;
  minZoom: number;
  attribution: string;
}

export const MAP_PROVIDERS: MapProviderConfig[] = [
  {
    id: 'google_hybrid',
    label: 'Google 卫星混合',
    shortLabel: 'Google 卫星',
    group: 'google',
    coordSystem: 'gcj02',
    crsType: 'epsg3857',
    maxZoom: 20,
    minZoom: 2,
    attribution: '© Google Maps',
  },
  {
    id: 'google_road',
    label: 'Google 标准地图',
    shortLabel: 'Google 地图',
    group: 'google',
    coordSystem: 'gcj02',
    crsType: 'epsg3857',
    maxZoom: 20,
    minZoom: 2,
    attribution: '© Google Maps',
  },
  {
    id: 'google_terrain',
    label: 'Google 地形图',
    shortLabel: 'Google 地形',
    group: 'google',
    coordSystem: 'gcj02',
    crsType: 'epsg3857',
    maxZoom: 16,
    minZoom: 2,
    attribution: '© Google Maps Terrain',
  },
  {
    id: 'baidu_road',
    label: '百度地图 (Baidu)',
    shortLabel: '百度地图',
    group: 'baidu',
    coordSystem: 'bd09',
    crsType: 'baidu',
    maxZoom: 18,
    minZoom: 3,
    attribution: '© Baidu Maps 百度地图',
  },
  {
    id: 'gaode_road',
    label: '高德地图 (Amap)',
    shortLabel: '高德地图',
    group: 'gaode',
    coordSystem: 'gcj02',
    crsType: 'epsg3857',
    maxZoom: 18,
    minZoom: 3,
    attribution: '© AutoNavi 高德地图',
  },
  {
    id: 'gaode_sat',
    label: '高德卫星混合',
    shortLabel: '高德卫星',
    group: 'gaode',
    coordSystem: 'gcj02',
    crsType: 'epsg3857',
    maxZoom: 18,
    minZoom: 3,
    attribution: '© AutoNavi 高德卫星',
  },
  {
    id: 'carto_dark',
    label: '暗夜矢量 (WGS84)',
    shortLabel: '暗夜矢量',
    group: 'global',
    coordSystem: 'wgs84',
    crsType: 'epsg3857',
    maxZoom: 19,
    minZoom: 2,
    attribution: '© OpenStreetMap · CARTO',
  },
];

// ----------------------------------------------------------------------
// Exact WGS-84 <-> GCJ-02 (China Mars) <-> BD-09 (Baidu) conversions
// Coordinates outside Mainland China (e.g. Japan, Europe, Americas) are untouched.
// ----------------------------------------------------------------------

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;
const X_PI = (PI * 3000.0) / 180.0;

export function outOfChina(lat: number, lng: number): boolean {
  if (lng < 72.004 || lng > 137.8347) return true;
  if (lat < 0.8293 || lat > 55.8271) return true;
  // Exclude Taiwan / Okinawa / Korea / Japan inside the coarse bounding box
  if (lng > 124.5 && lat < 39.5 && lat > 20.0) return true;
  if (lng > 120.0 && lng < 122.2 && lat > 21.8 && lat < 25.4) return true;
  return false;
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(lat: number, lng: number): [number, number] {
  if (outOfChina(lat, lng)) return [lat, lng];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lat + dLat, lng + dLng];
}

export function gcj02ToWgs84(lat: number, lng: number): [number, number] {
  if (outOfChina(lat, lng)) return [lat, lng];
  const [gLat, gLng] = wgs84ToGcj02(lat, lng);
  return [lat * 2 - gLat, lng * 2 - gLng];
}

export function gcj02ToBd09(lat: number, lng: number): [number, number] {
  const z = Math.hypot(lng, lat) + 0.00002 * Math.sin(lat * X_PI);
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * X_PI);
  return [z * Math.sin(theta) + 0.006, z * Math.cos(theta) + 0.0065];
}

export function bd09ToGcj02(lat: number, lng: number): [number, number] {
  const x = lng - 0.0065;
  const y = lat - 0.006;
  const z = Math.hypot(x, y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return [z * Math.sin(theta), z * Math.cos(theta)];
}

export function wgs84ToBd09(lat: number, lng: number): [number, number] {
  if (outOfChina(lat, lng)) {
    return gcj02ToBd09(lat, lng);
  }
  const [gLat, gLng] = wgs84ToGcj02(lat, lng);
  return gcj02ToBd09(gLat, gLng);
}

export function bd09ToWgs84(lat: number, lng: number): [number, number] {
  const [gLat, gLng] = bd09ToGcj02(lat, lng);
  return gcj02ToWgs84(gLat, gLng);
}

/** Converts canonical EXIF WGS-84 coordinates into the active map provider's display projection. */
export function wgs84ToProvider(lat: number, lng: number, sys: CoordSystem): [number, number] {
  if (sys === 'gcj02') return wgs84ToGcj02(lat, lng);
  if (sys === 'bd09') return wgs84ToBd09(lat, lng);
  return [lat, lng];
}

/** Inverse converts the map viewport center back to WGS-84 so switching map providers preserves exact position. */
export function providerToWgs84(lat: number, lng: number, sys: CoordSystem): [number, number] {
  if (sys === 'gcj02') return gcj02ToWgs84(lat, lng);
  if (sys === 'bd09') return bd09ToWgs84(lat, lng);
  return [lat, lng];
}

// ----------------------------------------------------------------------
// Leaflet CRS & Tile Layers (Google Maps, Baidu Maps BD09MC, Gaode, Carto)
// ----------------------------------------------------------------------

let cachedBaiduCRS: L.CRS | null = null;

/**
 * Baidu Maps Ellipsoidal Mercator CRS (BD09MC) for Leaflet:
 * Uses Leaflet's built-in L.Projection.Mercator (EPSG:3395) with Baidu's
 * origin (0,0) and resolution pyramid 2^(18 - zoom) meters/pixel.
 */
export function getBaiduCRS(): L.CRS {
  if (cachedBaiduCRS) return cachedBaiduCRS;
  cachedBaiduCRS = L.Util.extend({}, L.CRS.Simple, {
    code: 'EPSG:BD09MC',
    projection: L.Projection.Mercator,
    transformation: new L.Transformation(1, 0, -1, 0),
    scale(zoom: number) {
      return 1 / Math.pow(2, 18 - zoom);
    },
    zoom(scale: number) {
      return 18 - Math.log(1 / scale) / Math.LN2;
    },
    distance: L.CRS.Earth.distance,
    infinite: false,
  }) as L.CRS;
  return cachedBaiduCRS;
}

class BaiduTileLayer extends L.TileLayer {
  getTileUrl(coords: L.Coords): string {
    const z = coords.z;
    const x = coords.x;
    const y = -coords.y - 1;
    const sx = String(x).replace('-', 'M');
    const sy = String(y).replace('-', 'M');
    const s = Math.abs(x + y) % 4;
    return `https://maponline${s}.bdimg.com/tile/?qt=vtile&x=${sx}&y=${sy}&z=${z}&styles=pl&scaler=2&udt=20240101`;
  }
}

export function buildProviderTileLayers(providerId: MapProviderId): L.Layer[] {
  const cfg = MAP_PROVIDERS.find((p) => p.id === providerId) || MAP_PROVIDERS[0];
  switch (providerId) {
    case 'google_hybrid':
      return [
        L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&hl=zh-CN&x={x}&y={y}&z={z}', {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
      ];
    case 'google_road':
      return [
        L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=zh-CN&x={x}&y={y}&z={z}', {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
      ];
    case 'google_terrain':
      return [
        L.tileLayer('https://mt{s}.google.com/vt/lyrs=p&hl=zh-CN&x={x}&y={y}&z={z}', {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
      ];
    case 'baidu_road':
      return [
        new BaiduTileLayer('', {
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
      ];
    case 'gaode_road':
      return [
        L.tileLayer(
          'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=2&style=8&x={x}&y={y}&z={z}',
          {
            subdomains: ['1', '2', '3', '4'],
            maxZoom: cfg.maxZoom,
            minZoom: cfg.minZoom,
            attribution: cfg.attribution,
          }
        ),
      ];
    case 'gaode_sat':
      return [
        L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
        L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}', {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          opacity: 0.9,
        }),
      ];
    case 'carto_dark':
    default:
      return [
        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png', {
          subdomains: ['a', 'b', 'c', 'd'],
          maxZoom: cfg.maxZoom,
          minZoom: cfg.minZoom,
          attribution: cfg.attribution,
        }),
      ];
  }
}

export function externalMapUrls(lat: number, lng: number, label: string) {
  const [gLat, gLng] = wgs84ToGcj02(lat, lng);
  const [bLat, bLng] = wgs84ToBd09(lat, lng);
  const name = encodeURIComponent(label || 'LocalShelf GPS');
  return {
    google: `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`,
    baidu: `https://api.map.baidu.com/marker?location=${bLat.toFixed(6)},${bLng.toFixed(6)}&title=${name}&content=${name}&output=html&coord_type=bd09ll`,
    gaode: `https://uri.amap.com/marker?position=${gLng.toFixed(6)},${gLat.toFixed(6)}&name=${name}`,
  };
}

/** Haversine distance in kilometers between two WGS-84 coordinates. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
