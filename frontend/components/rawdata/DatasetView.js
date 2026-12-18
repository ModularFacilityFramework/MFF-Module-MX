// Inside one dataset: its facts, its image series, and its folders one at a time.
import React, { useEffect, useState } from 'react';
import { displayPath, errorText, formatBytes, formatCount, relativePath, styles } from './shared';
import { helpFor } from '../help';

const isId = v => v === null || (Number.isInteger(v) && v > 0);
const isBigState = v => v && typeof v === 'object' && typeof v.q === 'string' && Number.isInteger(v.page) && v.page >= 0;

function DatasetView({ coreApi, datasetId, onBack, onMissing }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'rawdata');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [dirId, setDirId] = usePageState(`mx.rawdata.dir:${datasetId}`, null, isId);
  const [showGone, setShowGone] = usePageState('mx.rawdata.browse.showGone', false, v => typeof v === 'boolean');
  const [showSeries, setShowSeries] = usePageState('mx.rawdata.dataset.showSeries', true, v => typeof v === 'boolean');
  const [listing, setListing] = useState(null);
  const [listError, setListError] = useState('');
  // Paging and name filter for a folder with more files than the browser is sent at once.
  const [big, setBig] = usePageState(`mx.rawdata.bigdir:${datasetId}`, { q: '', page: 0 }, isBigState);

  useEffect(() => {
    setData(null);
    api.get(`/mx/rawdata/datasets/${datasetId}`)
      .then(res => setData(res.data))
      .catch(err => {
        if (err && err.response && err.response.status === 404) onMissing();
        else setError(errorText(err));
      });
  }, [api, datasetId, onMissing]);

  const series = useSortedRows(data ? data.series.filter(s => showGone || !(s.gone_at || data.dataset.gone_at)) : [], {
    folder: r => (data ? relativePath(r, data.dataset) : ''),
    prefix: { value: r => r.prefix, type: 'text' },
    run: { value: r => r.run, type: 'number' },
    format: r => r.format,
    first: { value: r => r.first_image, type: 'number' },
    last: { value: r => r.last_image, type: 'number' },
    images: { value: r => r.image_count, type: 'number' },
    size: { value: r => r.total_bytes, type: 'number' },
    lastChange: { value: r => r.last_mtime, type: 'date' }
  }, { rememberAs: 'mx.rawdata.series.table' });

  // The scanner marks a gone folder, not everything below it: inside a gone
  // folder (or a gone dataset) every row counts as gone.
  const goneAbove = Boolean(listing && data && (data.dataset.gone_at || listing.dir.gone_at || listing.crumbs.some(c => c.gone_at)));
  const isGone = r => Boolean(goneAbove || r.gone_at);

  const subdirs = useSortedRows(listing ? listing.subdirs.filter(d => showGone || !isGone(d)) : [], {
    name: r => r.name,
    files: { value: r => r.total_files, type: 'number' },
    size: { value: r => r.total_bytes, type: 'number' },
    lastChange: { value: r => r.mtime, type: 'date' },
    state: r => (isGone(r) ? 'Gone' : r.read_error ? 'Not readable' : '')
  }, { rememberAs: 'mx.rawdata.subdirs.table' });

  const files = useSortedRows(listing ? listing.files.filter(f => showGone || !isGone(f)) : [], {
    name: r => r.name,
    kind: r => r.kind,
    format: r => r.format,
    size: { value: r => r.size, type: 'number' },
    mtime: { value: r => r.mtime, type: 'date' },
    state: r => (isGone(r) ? 'Gone' : '')
  }, { rememberAs: 'mx.rawdata.files.table' });

  const rootId = data ? data.dataset.dir_id : null;
  const currentId = dirId || rootId;
  const serverSort = listing && listing.serverPaged && files.sort ? files.sort : null;
  const sortKey = serverSort ? `${serverSort.column}:${serverSort.direction}` : '';

  useEffect(() => {
    // Wait for the dataset: without its folder id a remembered folder cannot be checked.
    if (!rootId || !currentId) return;
    const params = {};
    if (listing && listing.dir && listing.dir.id === currentId && listing.serverPaged) {
      params.page = big.page;
      if (big.q) params.q = big.q;
      if (serverSort && ['name', 'kind', 'size', 'mtime'].includes(serverSort.column)) {
        params.sort = serverSort.column;
        params.direction = serverSort.direction;
      }
    }
    setListError('');
    // Only the answer to the latest request counts: an older, slower one
    // (another sort or page) must not overwrite it.
    let stale = false;
    api.get(`/mx/rawdata/dirs/${currentId}`, { params })
      .then(res => {
        if (stale) return;
        const d = res.data;
        // A remembered folder that is no longer part of this dataset falls back to the dataset folder.
        const inDataset = d.dir.id === rootId || d.crumbs.some(c => c.id === rootId);
        if (!inDataset) { setDirId(null); return; }
        setListing(d);
      })
      .catch(err => {
        if (stale) return;
        if (err && err.response && err.response.status === 404 && currentId !== rootId) setDirId(null);
        else setListError(errorText(err));
      });
    return () => { stale = true; };
    // listing is read only to know whether this folder is paged by the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, currentId, rootId, big.page, big.q, sortKey]);

  if (error) return <div><button type="button" style={styles.buttonPlain} onClick={onBack}>← All datasets</button><div style={styles.error}>{error}</div></div>;
  if (!data) return <div style={styles.loading}>Loading...</div>;

  const ds = data.dataset;
  const openDir = id => { setBig({ q: '', page: 0 }); setDirId(id === rootId ? null : id); };
  const rootIndex = listing ? listing.crumbs.findIndex(c => c.id === rootId) : -1;
  const crumbs = listing ? (listing.dir.id === rootId ? [] : listing.crumbs.slice(rootIndex >= 0 ? rootIndex : 0)) : [];

  return (
    <div>
      <div style={styles.toolbar}>
        <button type="button" style={styles.buttonPlain} onClick={onBack}>← All datasets</button>
        <strong style={{ fontSize: '15px' }}>{ds.visit}</strong>
        {h.icon('dataset-page', 'Inside a dataset')}
        {ds.gone_at && <span style={styles.warn}>Gone since {formatDateTime(ds.gone_at, '')}</span>}
      </div>
      <div style={styles.facts}>
        <span>Folder</span><span style={{ wordBreak: 'break-all' }}>{displayPath(ds.dir_path, ds.dir_member_path)}</span>
        <span>Year / trip</span><span>{ds.year || '?'} / {ds.trip || '?'}</span>
        <span>BAG / experiment</span><span>{ds.bag || '?'} / {ds.experiment === null || ds.experiment === undefined ? '?' : ds.experiment}</span>
        <span>Files</span><span>{formatCount(ds.n_files)} ({formatBytes(ds.total_bytes)})</span>
        <span>Series / images</span><span>{formatCount(ds.n_series)} / {formatCount(ds.n_images)} {ds.formats ? `(${ds.formats})` : ''}</span>
        <span>Data written</span><span>{formatDateTime(ds.first_mtime, '')} – {formatDateTime(ds.last_mtime, '')}</span>
        <span>Last scan</span><span>{formatDateTime(ds.last_scan_at, '')} {ds.scan_state !== 'ok' && <span style={ds.scan_state === 'error' ? styles.danger : undefined}>({ds.scan_state}{ds.scan_error ? `: ${ds.scan_error}` : ''})</span>}</span>
      </div>
      <label style={{ fontSize: '13px' }}>
        <input type="checkbox" checked={showGone} onChange={e => setShowGone(e.target.checked)} /> {h.tip('show_gone', 'Show gone files and folders', 'gone')}
      </label>

      <h4 style={styles.section}>
        <button type="button" style={{ ...styles.link, fontSize: '14px', fontWeight: 'bold', color: 'var(--ink)' }} onClick={() => setShowSeries(!showSeries)} aria-expanded={showSeries}>
          {showSeries ? '▾' : '▸'} Image series ({formatCount(series.rows.length)})
        </button>
      </h4>
      {showSeries && (series.rows.length === 0 ? <p style={styles.hint}>No image series recorded.</p> : (
        <div style={styles.wrapper}>
          <table style={styles.table}>
            <thead style={styles.thead}>
              <tr>
                <SortHeader table={series} column="folder" label="Folder" style={styles.th}>{h.tip('folder', 'Folder', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="prefix" label="Prefix" style={styles.th}>{h.tip('prefix', 'Prefix', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="run" label="Run" style={styles.th}>{h.tip('run', 'Run', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="format" label="Format" style={styles.th}>{h.tip('formats', 'Format', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="first" label="First image" style={styles.th}>{h.tip('first_last', 'First', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="last" label="Last image" style={styles.th}>{h.tip('first_last', 'Last', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="images" label="Images" style={styles.th}>{h.tip('images', 'Images', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="size" label="Size" style={styles.th}>{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="lastChange" label="Last change" style={styles.th}>{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
              </tr>
            </thead>
            <tbody>
              {series.rows.map(s => (
                <tr key={s.id} style={s.gone_at || ds.gone_at ? styles.goneRow : undefined}>
                  <td style={styles.td}><button type="button" style={styles.link} onClick={() => openDir(s.dir_id)}>{relativePath(s, ds)}</button></td>
                  <td style={styles.td}>{s.prefix}</td>
                  <td style={styles.tdNum}>{s.run === null ? '' : s.run}</td>
                  <td style={styles.td}>{s.format}</td>
                  <td style={styles.tdNum}>{s.first_image === null ? '' : s.first_image}</td>
                  <td style={styles.tdNum}>{s.last_image === null ? '' : s.last_image}</td>
                  <td style={styles.tdNum}>{formatCount(s.image_count)}</td>
                  <td style={styles.tdNum}>{formatBytes(s.total_bytes)}</td>
                  <td style={styles.td}>{formatDateTime(s.last_mtime, '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <h4 style={styles.section}>Folders and files</h4>
      {listError && <div style={styles.error}>{listError}</div>}
      {!listing ? <div style={styles.loading}>Loading...</div> : (
        <div>
          <div style={styles.crumbs}>
            <button type="button" style={styles.link} onClick={() => openDir(rootId)}>{ds.visit}</button>
            {crumbs.filter(c => c.id !== rootId).map(c => (
              <span key={c.id}> / <button type="button" style={styles.link} onClick={() => openDir(c.id)}>{c.member_path === '/' ? `${c.name} ▸` : c.name}</button></span>
            ))}
            {listing.dir.id !== rootId && <span> / <strong>{listing.dir.member_path === '/' ? `${listing.dir.name} ▸` : listing.dir.name}</strong></span>}
          </div>
          {listing.dir.read_error && <div style={styles.warn}>This folder could not be read at the last scan: {listing.dir.read_error}</div>}
          {goneAbove && !ds.gone_at && <div style={styles.warn}>This folder, or one above it, has gone: everything in it is shown as gone.</div>}

          {subdirs.rows.length > 0 && (
            <div style={styles.wrapper}>
              <table style={styles.table}>
                <thead style={styles.thead}>
                  <tr>
                    <SortHeader table={subdirs} column="name" label="Folder" style={styles.th}>Folder</SortHeader>
                    <SortHeader table={subdirs} column="files" label="Files" style={styles.th}>{h.tip('files', 'Files', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="size" label="Size" style={styles.th}>{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="lastChange" label="Last change" style={styles.th}>{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="state" label="State" style={styles.th}>{h.tip('state', 'State', 'dataset-page')}</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {subdirs.rows.map(d => (
                    <tr key={d.id} style={isGone(d) ? styles.goneRow : undefined}>
                      <td style={styles.td}><button type="button" style={styles.link} onClick={() => openDir(d.id)}>📁 {d.member_path === '/' ? `${d.name} ▸` : d.name}</button></td>
                      <td style={styles.tdNum}>{formatCount(d.total_files)}</td>
                      <td style={styles.tdNum}>{formatBytes(d.total_bytes)}</td>
                      <td style={styles.td}>{formatDateTime(d.mtime, '')}</td>
                      <td style={styles.td}>{isGone(d) ? 'Gone' : d.read_error ? 'Not readable' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {listing.serverPaged && (
            <div style={styles.toolbar}>
              <span style={styles.hint}>
                {formatCount(listing.fileTotal)} files: sorted, filtered and paged by the server, {formatCount(listing.pageSize)} at a time.
              </span>
              <input style={styles.input} placeholder="Part of a file name" aria-label="Filter files" value={big.q} onChange={e => setBig({ q: e.target.value, page: 0 })} />
              <button type="button" style={styles.buttonPlain} disabled={listing.page <= 0} onClick={() => setBig({ ...big, page: listing.page - 1 })}>← Previous</button>
              <span style={{ fontSize: '13px' }}>Page {listing.page + 1} of {Math.max(1, Math.ceil(listing.matched / listing.pageSize))}</span>
              <button type="button" style={styles.buttonPlain} disabled={(listing.page + 1) * listing.pageSize >= listing.matched} onClick={() => setBig({ ...big, page: listing.page + 1 })}>Next →</button>
            </div>
          )}

          {files.rows.length === 0 ? (subdirs.rows.length === 0 && <p style={styles.hint}>This folder is empty.</p>) : (
            <div style={styles.wrapper}>
              <table style={styles.table}>
                <thead style={styles.thead}>
                  <tr>
                    <SortHeader table={files} column="name" label="File" style={styles.th}>File</SortHeader>
                    <SortHeader table={files} column="kind" label="Kind" style={styles.th}>{h.tip('kind', 'Kind', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="format" label="Format" style={styles.th}>{h.tip('formats', 'Format', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="size" label="Size" style={styles.th}>{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="mtime" label="Last change" style={styles.th}>{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="state" label="State" style={styles.th}>{h.tip('state', 'State', 'dataset-page')}</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {files.rows.map(f => (
                    <tr key={f.id} style={isGone(f) ? styles.goneRow : undefined}>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}>{f.name}</td>
                      <td style={styles.td}>{f.kind}</td>
                      <td style={styles.td}>{f.format || ''}</td>
                      <td style={styles.tdNum}>{formatBytes(f.size)}</td>
                      <td style={styles.td}>{formatDateTime(f.mtime, '')}</td>
                      <td style={styles.td}>{isGone(f) ? 'Gone' : ''}</td>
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

export default DatasetView;
