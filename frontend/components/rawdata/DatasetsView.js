// Every dataset (visit folder, e.g. lbNNNNN-NN) the scanner has recorded.
import React, { useEffect, useMemo, useState } from 'react';
import { errorText, formatBytes, formatCount, styles } from './shared';
import { helpFor } from '../help';

const DEFAULT_FILTERS = { year: '', trip: '', q: '', showGone: false };
const isFilters = v => v && typeof v === 'object' && typeof v.year === 'string' && typeof v.trip === 'string' && typeof v.q === 'string' && typeof v.showGone === 'boolean';

const STATE_LABELS = { ok: 'Scanned', incomplete: 'Incomplete', error: 'Error' };

function DatasetsView({ coreApi, onOpen }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'rawdata');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = usePageState('mx.rawdata.datasets.filters', DEFAULT_FILTERS, isFilters);

  useEffect(() => {
    api.get('/mx/rawdata/datasets')
      .then(res => setData(res.data))
      .catch(err => setError(errorText(err)));
  }, [api]);

  const datasets = useMemo(() => (data ? data.datasets : []), [data]);
  const years = useMemo(() => [...new Set(datasets.map(d => d.year).filter(Boolean))].sort((a, b) => b - a), [datasets]);
  const trips = useMemo(() => [...new Set(datasets.map(d => d.trip).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [datasets]);

  // A saved year or trip that is no longer in the data counts as "all".
  const year = years.map(String).includes(filters.year) ? filters.year : '';
  const trip = trips.includes(filters.trip) ? filters.trip : '';
  const q = filters.q.trim().toLowerCase();
  const shown = useMemo(() => datasets.filter(d =>
    (filters.showGone || !d.gone_at) &&
    (!year || String(d.year) === year) &&
    (!trip || d.trip === trip) &&
    (!q || [d.visit, d.bag, d.trip, d.dir_path].some(v => v && String(v).toLowerCase().includes(q)))
  ), [datasets, filters.showGone, year, trip, q]);

  const table = useSortedRows(shown, {
    year: { value: d => d.year, type: 'number' },
    trip: d => d.trip,
    visit: { value: d => d.visit, type: 'text' },
    files: { value: d => d.n_files, type: 'number' },
    size: { value: d => d.total_bytes, type: 'number' },
    series: { value: d => d.n_series, type: 'number' },
    images: { value: d => d.n_images, type: 'number' },
    formats: d => d.formats,
    lastChange: { value: d => d.last_mtime, type: 'date' },
    lastScan: { value: d => d.last_scan_at, type: 'date' },
    state: d => (d.gone_at ? 'Gone' : STATE_LABELS[d.scan_state] || d.scan_state)
  }, { rememberAs: 'mx.rawdata.datasets.table', defaultSort: { column: 'year', direction: 'desc' } });

  if (error) return <div style={styles.error}>{error}</div>;
  if (!data) return <div style={styles.loading}>Loading...</div>;

  const totalBytes = shown.reduce((sum, d) => sum + Number(d.total_bytes || 0), 0);
  const set = patch => setFilters({ ...filters, ...patch });

  return (
    <div>
      <div style={styles.toolbar}>
        <select style={styles.input} aria-label="Year" value={year} onChange={e => set({ year: e.target.value })}>
          <option value="">All years</option>
          {years.map(y => <option key={y} value={String(y)}>{y}</option>)}
        </select>
        <select style={styles.input} aria-label="Trip" value={trip} onChange={e => set({ trip: e.target.value })}>
          <option value="">All trips</option>
          {trips.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <input style={styles.input} placeholder="Visit, BAG or path" aria-label="Filter datasets" value={filters.q} onChange={e => set({ q: e.target.value })} />
        <label style={{ fontSize: '13px' }}>
          <input type="checkbox" checked={filters.showGone} onChange={e => set({ showGone: e.target.checked })} /> {h.tip('show_gone', 'Show gone', 'gone')}
        </label>
        <span style={{ fontSize: '13px', ...styles.muted }}>{formatCount(shown.length)} of {formatCount(datasets.length)} datasets, {formatBytes(totalBytes)}</span>
      </div>
      {data.truncated && <div style={styles.warn}>Only the first {formatCount(data.limit)} datasets are listed.</div>}

      {datasets.length === 0 ? (
        <p style={styles.hint}>No datasets yet. They appear once the scanner has looked at a folder on the Folders list.</p>
      ) : (
        <div style={styles.wrapper}>
          <table style={styles.table}>
            <thead style={styles.thead}>
              <tr>
                <SortHeader table={table} column="year" label="Year" style={styles.th}>{h.tip('year', 'Year', 'datasets')}</SortHeader>
                <SortHeader table={table} column="trip" label="Trip" style={styles.th}>{h.tip('trip', 'Trip', 'datasets')}</SortHeader>
                <SortHeader table={table} column="visit" label="Visit" style={styles.th}>{h.tip('visit', 'Visit', 'datasets')}</SortHeader>
                <SortHeader table={table} column="files" label="Files" style={styles.th}>{h.tip('files', 'Files', 'datasets')}</SortHeader>
                <SortHeader table={table} column="size" label="Size" style={styles.th}>{h.tip('size', 'Size', 'datasets')}</SortHeader>
                <SortHeader table={table} column="series" label="Series" style={styles.th}>{h.tip('series', 'Series', 'datasets')}</SortHeader>
                <SortHeader table={table} column="images" label="Images" style={styles.th}>{h.tip('images', 'Images', 'datasets')}</SortHeader>
                <SortHeader table={table} column="formats" label="Formats" style={styles.th}>{h.tip('formats', 'Formats', 'datasets')}</SortHeader>
                <SortHeader table={table} column="lastChange" label="Last change" style={styles.th}>{h.tip('last_change', 'Last change', 'datasets')}</SortHeader>
                <SortHeader table={table} column="lastScan" label="Last scan" style={styles.th}>{h.tip('last_scan', 'Last scan', 'datasets')}</SortHeader>
                <SortHeader table={table} column="state" label="State" style={styles.th}>{h.tip('state', 'State', 'datasets')}</SortHeader>
              </tr>
            </thead>
            <tbody>
              {table.rows.map(d => (
                <tr key={d.id} style={d.gone_at ? styles.goneRow : undefined}>
                  <td style={styles.td}>{d.year || ''}</td>
                  <td style={styles.td}>{d.trip || ''}</td>
                  <td style={styles.td}>
                    <button type="button" style={styles.link} onClick={() => onOpen(d.id)} title={d.dir_path}>{d.visit}</button>
                    {d.in_archive && <span style={{ fontSize: '11px', ...styles.muted }}> (archive)</span>}
                  </td>
                  <td style={styles.tdNum}>{formatCount(d.n_files)}</td>
                  <td style={styles.tdNum}>{formatBytes(d.total_bytes)}</td>
                  <td style={styles.tdNum}>{formatCount(d.n_series)}</td>
                  <td style={styles.tdNum}>{formatCount(d.n_images)}</td>
                  <td style={styles.td}>{d.formats || ''}</td>
                  <td style={styles.td}>{formatDateTime(d.last_mtime, '')}</td>
                  <td style={styles.td}>{formatDateTime(d.last_scan_at, '')}</td>
                  <td style={styles.td} title={d.scan_error || undefined}>{d.gone_at ? 'Gone' : STATE_LABELS[d.scan_state] || d.scan_state}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default DatasetsView;
