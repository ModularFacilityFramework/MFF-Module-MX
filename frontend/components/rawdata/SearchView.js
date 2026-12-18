// Search every recorded file by part of its name (or its visit), kind and year.
import React, { useEffect, useState } from 'react';
import { displayPath, errorText, formatBytes, formatCount, styles } from './shared';
import { helpFor } from '../help';

const DEFAULT_SEARCH = { q: '', kind: '', year: '', includeGone: false, page: 0, ran: false };
const isSearch = v => v && typeof v === 'object' && typeof v.q === 'string' && typeof v.kind === 'string' &&
  typeof v.year === 'string' && typeof v.includeGone === 'boolean' && Number.isInteger(v.page) && v.page >= 0 && typeof v.ran === 'boolean';

function SearchView({ coreApi, onOpenDataset }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'rawdata');
  // `search` is the form; `ran` with its values is the search last run, run again on return.
  const [search, setSearch] = usePageState('mx.rawdata.search', DEFAULT_SEARCH, isSearch);
  const [kinds, setKinds] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/mx/rawdata/kinds').then(res => setKinds(res.data.kinds)).catch(() => setKinds([]));
  }, [api]);

  useEffect(() => {
    if (!search.ran) return;
    setBusy(true);
    setError('');
    const params = { q: search.q, page: search.page };
    if (search.kind) params.kind = search.kind;
    if (/^\d{4}$/.test(search.year)) params.year = search.year;
    if (search.includeGone) params.includeGone = '1';
    // Only the latest search counts (fast paging can overtake an older answer).
    let stale = false;
    api.get('/mx/rawdata/search', { params })
      .then(res => { if (!stale) setResult(res.data); })
      .catch(err => { if (!stale) { setResult(null); setError(errorText(err)); } })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
    // Run when the remembered search changes, not on every keystroke in the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, search.ran, search.page, search.runId]);

  const table = useSortedRows(result ? result.files : [], {
    name: r => r.name,
    visit: { value: r => r.visit, type: 'text' },
    folder: r => displayPath(r.path, r.member_path),
    kind: r => r.kind,
    size: { value: r => r.size, type: 'number' },
    mtime: { value: r => r.mtime, type: 'date' }
  }, { rememberAs: 'mx.rawdata.search.table' });

  function run(e) {
    e.preventDefault();
    setSearch({ ...search, page: 0, ran: true, runId: Date.now() });
  }
  const set = patch => setSearch({ ...search, ...patch });

  return (
    <div>
      <form onSubmit={run} style={styles.toolbar} aria-label="Search files">
        <input style={{ ...styles.input, minWidth: '240px' }} placeholder="Part of a file name or visit" aria-label="Name" value={search.q} onChange={e => set({ q: e.target.value })} />
        <select style={styles.input} aria-label="Kind" value={kinds.includes(search.kind) ? search.kind : ''} onChange={e => set({ kind: e.target.value })}>
          <option value="">Any kind</option>
          {kinds.map(k => <option key={k} value={k}>{k}</option>)}
        </select>
        <input style={{ ...styles.input, width: '80px' }} placeholder="Year" aria-label="Year" inputMode="numeric" value={search.year} onChange={e => set({ year: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
        <label style={{ fontSize: '13px' }}>
          <input type="checkbox" checked={search.includeGone} onChange={e => set({ includeGone: e.target.checked })} /> {h.tip('include_gone', 'Include gone', 'gone')}
        </label>
        <button type="submit" style={styles.button} disabled={busy}>{busy ? 'Searching...' : 'Search'}</button>
      </form>
      {error && <div style={styles.error}>{error}</div>}

      {result && (
        <div>
          <div style={styles.toolbar}>
            <span style={{ fontSize: '13px' }}>
              {result.capped ? `More than ${formatCount(result.count)}` : formatCount(result.count)} files found
              {result.count > result.pageSize && `, ${formatCount(result.pageSize)} per page (sorting applies to this page)`}.
            </span>
            {result.pages > 1 && (
              <span>
                <button type="button" style={styles.buttonPlain} disabled={result.page <= 0} onClick={() => set({ page: result.page - 1 })}>← Previous</button>
                <span style={{ fontSize: '13px', margin: '0 8px' }}>Page {result.page + 1} of {formatCount(result.pages)}</span>
                <button type="button" style={styles.buttonPlain} disabled={result.page + 1 >= result.pages} onClick={() => set({ page: result.page + 1 })}>Next →</button>
              </span>
            )}
          </div>
          {table.rows.length > 0 && (
            <div style={styles.wrapper}>
              <table style={styles.table}>
                <thead style={styles.thead}>
                  <tr>
                    <SortHeader table={table} column="name" label="File" style={styles.th}>File</SortHeader>
                    <SortHeader table={table} column="visit" label="Dataset" style={styles.th}>{h.tip('dataset', 'Dataset', 'search-files')}</SortHeader>
                    <SortHeader table={table} column="folder" label="Folder" style={styles.th}>{h.tip('folder', 'Folder', 'search-files')}</SortHeader>
                    <SortHeader table={table} column="kind" label="Kind" style={styles.th}>{h.tip('kind', 'Kind', 'search-files')}</SortHeader>
                    <SortHeader table={table} column="size" label="Size" style={styles.th}>{h.tip('size', 'Size', 'search-files')}</SortHeader>
                    <SortHeader table={table} column="mtime" label="Last change" style={styles.th}>{h.tip('last_change', 'Last change', 'search-files')}</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map(f => (
                    <tr key={f.id} style={f.gone_at ? styles.goneRow : undefined}>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}>{f.name}</td>
                      <td style={styles.td}>
                        {f.dataset_id ? <button type="button" style={styles.link} onClick={() => onOpenDataset(f.dataset_id)}>{f.visit}</button> : ''}
                      </td>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}>{displayPath(f.path, f.member_path)}</td>
                      <td style={styles.td}>{f.kind}</td>
                      <td style={styles.tdNum}>{formatBytes(f.size)}</td>
                      <td style={styles.td}>{formatDateTime(f.mtime, '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default SearchView;
