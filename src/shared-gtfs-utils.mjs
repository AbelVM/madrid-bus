import { PowerMemoizer } from 'performance-helpers/powerCache';

export function parseTimeToSec(str) {
  if (!str) return 0;
  const parts = String(str).trim().split(':').map(Number);
  if (parts.length !== 3) return 0;
  const [h, m, s] = parts;
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return 0;
  return h * 3600 + m * 60 + s;
}

export function haversineDistance(lon1, lat1, lon2, lat2) {
  const R = 6371000; // meters
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function rgbArrayToHex(rgb = [255, 255, 255]) {
  if (!Array.isArray(rgb) || rgb.length < 3) return '#ffffff';
  return `#${rgb.slice(0, 3).map((value) => {
    const v = Number.isFinite(value) ? Math.round(value) : 255;
    return `${Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')}`;
  }).join('')}`;
}

const routeColorMemo = new PowerMemoizer(
  (str, alpha = 255) => {
    const s = String(str ?? '');
    let hash = 5381;
    for (let i = 0; i < s.length; i += 1) {
      hash = ((hash << 5) + hash) + s.charCodeAt(i);
      hash = hash >>> 0;
    }

    const h = hash % 360;
    const sSat = 50 + ((hash >>> 8) % 40);
    let l = 60 + ((hash >>> 16) % 20);

    function hslToRgb(hh, ss, ll) {
      const h0 = ((hh % 360) + 360) % 360;
      const s0 = Math.max(0, Math.min(1, ss / 100));
      const l0 = Math.max(0, Math.min(1, ll / 100));
      const c = (1 - Math.abs(2 * l0 - 1)) * s0;
      const x = c * (1 - Math.abs(((h0 / 60) % 2) - 1));
      const m = l0 - c / 2;
      let r1 = 0;
      let g1 = 0;
      let b1 = 0;
      if (h0 < 60) {
        r1 = c; g1 = x; b1 = 0;
      } else if (h0 < 120) {
        r1 = x; g1 = c; b1 = 0;
      } else if (h0 < 180) {
        r1 = 0; g1 = c; b1 = x;
      } else if (h0 < 240) {
        r1 = 0; g1 = x; b1 = c;
      } else if (h0 < 300) {
        r1 = x; g1 = 0; b1 = c;
      } else {
        r1 = c; g1 = 0; b1 = x;
      }
      return [
        Math.round((r1 + m) * 255),
        Math.round((g1 + m) * 255),
        Math.round((b1 + m) * 255)
      ];
    }

    function relativeLuminance([r, g, b]) {
      const rs = r / 255;
      const gs = g / 255;
      const bs = b / 255;
      const rl = rs <= 0.04045 ? rs / 12.92 : Math.pow((rs + 0.055) / 1.055, 2.4);
      const gl = gs <= 0.04045 ? gs / 12.92 : Math.pow((gs + 0.055) / 1.055, 2.4);
      const bl = bs <= 0.04045 ? bs / 12.92 : Math.pow((bs + 0.055) / 1.055, 2.4);
      return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
    }

    let rgb = hslToRgb(h, sSat, l);
    let lum = relativeLuminance(rgb);
    let attempts = 0;
    while (lum < 0.5 && l < 97 && attempts < 10) {
      l = Math.min(97, l + 6);
      rgb = hslToRgb(h, sSat, l);
      lum = relativeLuminance(rgb);
      attempts += 1;
    }
    return [rgb[0], rgb[1], rgb[2], alpha];
  },
  { keyResolver: (str, alpha = 255) => `${String(str)}|${alpha}` }
);

export function stringToRgbArray(str, alpha = 255) {
  return routeColorMemo.run(str, alpha);
}

export function mapToObject(map) {
  return Object.fromEntries(map.entries());
}

export function nestedMapToObject(nestedMap) {
  return Object.fromEntries(
    Array.from(nestedMap.entries(), ([key, value]) => [key, Object.fromEntries(value.entries())])
  );
}
