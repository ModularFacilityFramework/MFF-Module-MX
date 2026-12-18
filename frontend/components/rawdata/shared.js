// Helpers shared by the Raw data views. Styles are core's shared mff- classes.

export function formatBytes(value) {
  if (value === null || value === undefined || value === '') return '';
  let n = Number(value);
  if (!Number.isFinite(n)) return '';
  const units = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i += 1; }
  return i === 0 ? `${n} B` : `${n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0)} ${units[i]}`;
}

export function formatCount(value) {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-GB') : '';
}

// Dates are shown with core's coreApi.dates.formatDateTime (day month year).
// A UTC time written without a zone ("2026-11-30 14:05:00", as the scanner may
// write its heartbeat) gets its Z first, so core reads it as UTC and not as local time.
export function asUtc(v) {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t) ? `${t.replace(' ', 'T')}Z` : t;
}

// A folder inside an archive is shown as "<archive path> ▸ <path inside>".
export function displayPath(path, memberPath) {
  if (!memberPath) return path || '';
  return memberPath === '/' ? `${path} ▸` : `${path} ▸ ${memberPath}`;
}

// Path of a folder relative to the dataset folder ('' for the dataset folder itself).
export function relativePath(row, dataset) {
  const full = displayPath(row.path, row.member_path);
  const base = displayPath(dataset.dir_path, dataset.dir_member_path);
  if (full === base) return '.';
  if (full.startsWith(base + '/')) return full.slice(base.length + 1);
  if (full.startsWith(base + ' ▸')) return full.slice(base.length).replace(/^ ▸ ?/, '▸ ');
  return full;
}

export function errorText(err) {
  return (err && err.response && err.response.data && err.response.data.error) || (err && err.message) || 'Something went wrong.';
}

export const SCAN_STATE_LABELS = {
  never: 'Not scanned yet',
  running: 'Scanning',
  ok: 'Scanned',
  incomplete: 'Incomplete',
  error: 'Error',
  unreachable: 'Not reachable'
};

// What core's standalone SearchBox gives onChange: the text (or, if it passes the event, its value).
export const textOf = v => (v && v.target ? v.target.value : String(v === null || v === undefined ? '' : v));
