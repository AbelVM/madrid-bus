import { PowerMemoizer } from 'performance-helpers/powerCache';
import { stringToRgbArray, haversineDistance } from './shared-gtfs-utils.mjs';

export function formatSeconds(seconds, { includeSeconds = true } = {}) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const hh = String(h).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return includeSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
}

export function hexToRgbArray(hex, alpha = 255) {
  if (!hex) return [0, 128, 255, alpha];
  const h = hex.replace('#', '');
  const bigint = parseInt(h, 16);
  if (h.length === 6) {
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return [r, g, b, alpha];
  }
  return [0, 128, 255, alpha];
}

const parseYmdValueMemo = new PowerMemoizer(
  (ymd) => {
    if (!ymd) return null;
    const value = typeof ymd === 'number' ? String(ymd) : String(ymd).trim();
    const normalized = value.replace(/-/g, '');
    if (normalized.length !== 8 || !/^[0-9]{8}$/.test(normalized)) return null;
    const year = Number(normalized.slice(0, 4));
    const month = Number(normalized.slice(4, 6)) - 1;
    const day = Number(normalized.slice(6, 8));
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
    return new Date(year, month, day);
  },
  { keyResolver: (ymd) => String(ymd).trim().replace(/-/g, '') }
);

export function parseYmdValue(ymd) {
  return parseYmdValueMemo.run(ymd);
}

export function toDateInputValue(ymd) {
  const dateObj = ymd instanceof Date ? ymd : parseYmdValue(ymd);
  if (!dateObj) return '';
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateForServiceDate(date, exampleFormat = '') {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return exampleFormat.includes('-') ? `${year}-${month}-${day}` : `${year}${month}${day}`;
}

export function getDefaultServiceDate(serviceDates = []) {
  if (!Array.isArray(serviceDates) || serviceDates.length === 0) return '';
  const normalizedDates = serviceDates.map(toDateInputValue).filter(Boolean).sort();
  if (normalizedDates.length === 0) return '';
  const minDate = normalizedDates[0];
  const maxDate = normalizedDates[normalizedDates.length - 1];
  const today = toDateInputValue(new Date());
  const todayObj = parseYmdValue(today);
  const minDateObj = parseYmdValue(minDate);
  const maxDateObj = parseYmdValue(maxDate);
  if (!todayObj || !minDateObj || !maxDateObj) return minDate;
  if (todayObj >= minDateObj && todayObj <= maxDateObj) return today;
  if (todayObj > maxDateObj) return maxDate;
  return minDate;
}

export function stableSetKey(valueSet) {
  return JSON.stringify(Array.from(valueSet).sort());
}

export function stableSetArray(valueSet) {
  return Array.from(valueSet).sort();
}

export { stringToRgbArray, haversineDistance };

