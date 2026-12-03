// Helpers and styles shared by the Raw data views. Styles follow the module
// template (docs/MFF-Core_module-ui-guide.md): plain inline style objects.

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

// Every date MX shows goes through formatDate: always day month year,
// "dd/MM/yyyy HH:mm" in the browser's local time (user's rule, 30/11/2026;
// never the locale default). The server sends UTC ISO text with its Z, used
// only for storage, APIs and sorting. Core's shared formatter
// (coreApi.dates.formatDateTime, core v0.1.247) is used once frontend/index.js
// hands it over; the local version below is only for an older core.
let coreDates = null;
export function setCoreDates(dates) {
  coreDates = dates && typeof dates.formatDateTime === 'function' ? dates : null;
}
const pad = n => String(n).padStart(2, '0');
export function formatDate(iso) {
  if (!iso) return '';
  if (coreDates) return coreDates.formatDateTime(iso, '');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// A UTC time written without a zone ("2026-11-30 14:05:00", as the scanner may
// write its heartbeat) gets its Z, so it is read as UTC and not as local time.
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

// Colours are core's theme variables (core v0.1.275, docs/MFF-Core_module-ui-guide.md
// "Colours"): no hex colours, and dark mode follows core's.
export const styles = {
  wrapper: { border: '1px solid var(--line)', borderRadius: '4px', overflow: 'auto', marginBottom: '16px' },
  table: { width: '100%', borderCollapse: 'collapse', color: 'var(--ink)' },
  thead: { backgroundColor: 'var(--surface-alt)' },
  th: { padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: '13px', whiteSpace: 'nowrap' },
  td: { padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: '13px', verticalAlign: 'top' },
  tdNum: { padding: '8px 10px', textAlign: 'right', borderBottom: '1px solid var(--line)', fontSize: '13px', verticalAlign: 'top', whiteSpace: 'nowrap' },
  goneRow: { color: 'var(--ink-muted)', textDecoration: 'line-through' },
  loading: { textAlign: 'center', padding: '20px' },
  error: { padding: '10px 12px', color: 'var(--danger)', border: '1px solid var(--danger)', borderRadius: '4px', margin: '10px 0', fontSize: '13px' },
  hint: { fontSize: '12px', color: 'var(--ink-muted)', margin: '6px 0 12px' },
  warn: { fontSize: '12px', color: 'var(--ink)', backgroundColor: 'var(--surface-alt)', border: '1px solid var(--status-warn)', borderRadius: '4px', padding: '8px 12px', margin: '0 0 12px' },
  toolbar: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', margin: '0 0 12px' },
  input: { padding: '5px 8px', fontSize: '13px', border: '1px solid var(--line)', borderRadius: '4px', color: 'var(--ink)', backgroundColor: 'var(--surface)' },
  button: { padding: '5px 10px', color: 'var(--on-chrome)', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: 'var(--brand)' },
  buttonPlain: { padding: '5px 10px', border: '1px solid var(--line)', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', color: 'var(--ink)', backgroundColor: 'transparent' },
  buttonDanger: { padding: '3px 8px', color: 'var(--on-chrome)', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: 'var(--danger)' },
  link: { background: 'none', border: 'none', padding: 0, color: 'var(--brand)', cursor: 'pointer', fontSize: '13px', textAlign: 'left' },
  subTabs: { display: 'flex', gap: '6px', margin: '0 0 14px' },
  subTab: active => ({ padding: '6px 12px', fontSize: '13px', cursor: 'pointer', borderRadius: '4px', border: '1px solid ' + (active ? 'var(--brand)' : 'var(--line)'), color: active ? 'var(--brand)' : 'var(--ink)', backgroundColor: active ? 'var(--surface)' : 'transparent', fontWeight: active ? 600 : 'normal' }),
  section: { margin: '18px 0 8px', fontSize: '14px' },
  facts: { display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: '13px', margin: '0 0 14px' },
  crumbs: { fontSize: '13px', margin: '0 0 10px', wordBreak: 'break-all' },
  muted: { color: 'var(--ink-muted)' },
  danger: { color: 'var(--danger)' }
};
