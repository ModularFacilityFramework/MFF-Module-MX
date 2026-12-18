// Inside one dataset: its facts, its image series, and its folders one at a time.
import React, { useEffect, useState } from 'react';
import { displayPath, errorText, formatBytes, formatCount, relativePath } from './shared';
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
  const [seriesText, setSeriesText] = usePageState('mx.rawdata.series.q', '', v => typeof v === 'string');
  const [nameText, setNameText] = usePageState('mx.rawdata.names.q', '', v => typeof v === 'string');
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

  const sq = seriesText.trim().toLowerCase();
  const nq = nameText.trim().toLowerCase();
  const series = useSortedRows(data ? data.series.filter(s => (showGone || !(s.gone_at || data.dataset.gone_at)) &&
    (!sq || [relativePath(s, data.dataset), s.prefix, s.format].some(v => v && String(v).toLowerCase().includes(sq)))) : [], {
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

  const subdirs = useSortedRows(listing ? listing.subdirs.filter(d => (showGone || !isGone(d)) && (!nq || String(d.name).toLowerCase().includes(nq))) : [], {
    name: r => r.name,
    files: { value: r => r.total_files, type: 'number' },
    size: { value: r => r.total_bytes, type: 'number' },
    lastChange: { value: r => r.mtime, type: 'date' },
    state: r => (isGone(r) ? 'Gone' : r.read_error ? 'Not readable' : '')
  }, { rememberAs: 'mx.rawdata.subdirs.table' });

  const files = useSortedRows(listing ? listing.files.filter(f => (showGone || !isGone(f)) && (listing.serverPaged || !nq || [f.name, f.kind, f.format].some(v => v && String(v).toLowerCase().includes(nq)))) : [], {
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

  if (error) return <div><button type="button" className="mff-btn" onClick={onBack}>← All datasets</button><div className="mff-error">{error}</div></div>;
  if (!data) return <div className="mff-loading">Loading...</div>;

  const ds = data.dataset;
  const openDir = id => { setBig({ q: '', page: 0 }); setDirId(id === rootId ? null : id); };
  const rootIndex = listing ? listing.crumbs.findIndex(c => c.id === rootId) : -1;
  const crumbs = listing ? (listing.dir.id === rootId ? [] : listing.crumbs.slice(rootIndex >= 0 ? rootIndex : 0)) : [];

  return (
    <div>
      <div className="mff-toolbar">
        <button type="button" className="mff-btn" onClick={onBack}>← All datasets</button>
        <strong style={{ fontSize: '15px' }}>{ds.visit}</strong>
        {h.icon('dataset-page', 'Inside a dataset')}
        {ds.gone_at && <span className="mff-warning">Gone since {formatDateTime(ds.gone_at, '')}</span>}
      </div>
      <dl className="mff-facts">
        <dt>Folder</dt><dd style={{ wordBreak: 'break-all' }}>{displayPath(ds.dir_path, ds.dir_member_path)}</dd>
        <dt>Year / trip</dt><dd>{ds.year || '?'} / {ds.trip || '?'}</dd>
        <dt>BAG / experiment</dt><dd>{ds.bag || '?'} / {ds.experiment === null || ds.experiment === undefined ? '?' : ds.experiment}</dd>
        <dt>Files</dt><dd>{formatCount(ds.n_files)} ({formatBytes(ds.total_bytes)})</dd>
        <dt>Series / images</dt><dd>{formatCount(ds.n_series)} / {formatCount(ds.n_images)} {ds.formats ? `(${ds.formats})` : ''}</dd>
        <dt>Data written</dt><dd>{formatDateTime(ds.first_mtime, '')} – {formatDateTime(ds.last_mtime, '')}</dd>
        <dt>Last scan</dt><dd>{formatDateTime(ds.last_scan_at, '')} {ds.scan_state !== 'ok' && <span className={ds.scan_state === 'error' ? 'mff-danger-text' : undefined}>({ds.scan_state}{ds.scan_error ? `: ${ds.scan_error}` : ''})</span>}</dd>
      </dl>
      <label className="mff-check">
        <input type="checkbox" checked={showGone} onChange={e => setShowGone(e.target.checked)} /> {h.tip('show_gone', 'Show gone files and folders', 'gone')}
      </label>

      <h4 className="mff-box-title">
        <button type="button" className="mff-btn mff-btn-link" style={{ fontSize: '14px', fontWeight: 'bold', color: 'var(--ink)' }} onClick={() => setShowSeries(!showSeries)} aria-expanded={showSeries}>
          {showSeries ? '▾' : '▸'} Image series ({formatCount(series.rows.length)})
        </button>
      </h4>
      {showSeries && data.series.length > 0 && (
        <div className="mff-toolbar">
          <input className="mff-input" type="search" aria-label="Search image series" placeholder="Search series: folder, prefix, format..." value={seriesText} onChange={e => setSeriesText(e.target.value)} />
        </div>
      )}
      {showSeries && (series.rows.length === 0 ? <p className="mff-hint">{data.series.length ? 'No image series match.' : 'No image series recorded.'}</p> : (
        <div className="mff-table-wrap">
          <table className="mff-table">
            <thead>
              <tr>
                <SortHeader table={series} column="folder" label="Folder">{h.tip('folder', 'Folder', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="prefix" label="Prefix">{h.tip('prefix', 'Prefix', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="run" label="Run">{h.tip('run', 'Run', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="format" label="Format">{h.tip('formats', 'Format', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="first" label="First image">{h.tip('first_last', 'First', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="last" label="Last image">{h.tip('first_last', 'Last', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="images" label="Images">{h.tip('images', 'Images', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="size" label="Size">{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                <SortHeader table={series} column="lastChange" label="Last change">{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
              </tr>
            </thead>
            <tbody>
              {series.rows.map(s => (
                <tr key={s.id} className={s.gone_at || ds.gone_at ? 'mff-row-off' : undefined}>
                  <td><button type="button" className="mff-btn mff-btn-link" onClick={() => openDir(s.dir_id)}>{relativePath(s, ds)}</button></td>
                  <td>{s.prefix}</td>
                  <td className="mff-num">{s.run === null ? '' : s.run}</td>
                  <td>{s.format}</td>
                  <td className="mff-num">{s.first_image === null ? '' : s.first_image}</td>
                  <td className="mff-num">{s.last_image === null ? '' : s.last_image}</td>
                  <td className="mff-num">{formatCount(s.image_count)}</td>
                  <td className="mff-num">{formatBytes(s.total_bytes)}</td>
                  <td>{formatDateTime(s.last_mtime, '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <h4 className="mff-box-title">Folders and files</h4>
      {listError && <div className="mff-error">{listError}</div>}
      {!listing ? <div className="mff-loading">Loading...</div> : (
        <div>
          <div style={{ margin: '0 0 10px', wordBreak: 'break-all' }}>
            <button type="button" className="mff-btn mff-btn-link" onClick={() => openDir(rootId)}>{ds.visit}</button>
            {crumbs.filter(c => c.id !== rootId).map(c => (
              <span key={c.id}> / <button type="button" className="mff-btn mff-btn-link" onClick={() => openDir(c.id)}>{c.member_path === '/' ? `${c.name} ▸` : c.name}</button></span>
            ))}
            {listing.dir.id !== rootId && <span> / <strong>{listing.dir.member_path === '/' ? `${listing.dir.name} ▸` : listing.dir.name}</strong></span>}
          </div>
          {listing.dir.read_error && <div className="mff-warning">This folder could not be read at the last scan: {listing.dir.read_error}</div>}
          {goneAbove && !ds.gone_at && <div className="mff-warning">This folder, or one above it, has gone: everything in it is shown as gone.</div>}

          {!listing.serverPaged && (listing.subdirs.length + listing.files.length > 0) && (
            <div className="mff-toolbar">
              <input className="mff-input" type="search" aria-label="Search this folder" placeholder="Search this folder: names..." value={nameText} onChange={e => setNameText(e.target.value)} />
            </div>
          )}
          {subdirs.rows.length > 0 && (
            <div className="mff-table-wrap">
              <table className="mff-table">
                <thead>
                  <tr>
                    <SortHeader table={subdirs} column="name" label="Folder">Folder</SortHeader>
                    <SortHeader table={subdirs} column="files" label="Files">{h.tip('files', 'Files', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="size" label="Size">{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="lastChange" label="Last change">{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
                    <SortHeader table={subdirs} column="state" label="State">{h.tip('state', 'State', 'dataset-page')}</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {subdirs.rows.map(d => (
                    <tr key={d.id} className={isGone(d) ? 'mff-row-off' : undefined}>
                      <td><button type="button" className="mff-btn mff-btn-link" onClick={() => openDir(d.id)}>📁 {d.member_path === '/' ? `${d.name} ▸` : d.name}</button></td>
                      <td className="mff-num">{formatCount(d.total_files)}</td>
                      <td className="mff-num">{formatBytes(d.total_bytes)}</td>
                      <td>{formatDateTime(d.mtime, '')}</td>
                      <td>{isGone(d) ? 'Gone' : d.read_error ? 'Not readable' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {listing.serverPaged && (
            <div className="mff-toolbar">
              <span className="mff-hint">
                {formatCount(listing.fileTotal)} files: sorted, filtered and paged by the server, {formatCount(listing.pageSize)} at a time.
              </span>
              <input className="mff-input" placeholder="Part of a file name" aria-label="Filter files" value={big.q} onChange={e => setBig({ q: e.target.value, page: 0 })} />
              <button type="button" className="mff-btn" disabled={listing.page <= 0} onClick={() => setBig({ ...big, page: listing.page - 1 })}>← Previous</button>
              <span style={{ fontSize: '13px' }}>Page {listing.page + 1} of {Math.max(1, Math.ceil(listing.matched / listing.pageSize))}</span>
              <button type="button" className="mff-btn" disabled={(listing.page + 1) * listing.pageSize >= listing.matched} onClick={() => setBig({ ...big, page: listing.page + 1 })}>Next →</button>
            </div>
          )}

          {files.rows.length === 0 ? (subdirs.rows.length === 0 && <p className="mff-hint">{nq && !listing.serverPaged ? 'Nothing here matches.' : 'This folder is empty.'}</p>) : (
            <div className="mff-table-wrap">
              <table className="mff-table">
                <thead>
                  <tr>
                    <SortHeader table={files} column="name" label="File">File</SortHeader>
                    <SortHeader table={files} column="kind" label="Kind">{h.tip('kind', 'Kind', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="format" label="Format">{h.tip('formats', 'Format', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="size" label="Size">{h.tip('size', 'Size', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="mtime" label="Last change">{h.tip('last_change', 'Last change', 'dataset-page')}</SortHeader>
                    <SortHeader table={files} column="state" label="State">{h.tip('state', 'State', 'dataset-page')}</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {files.rows.map(f => (
                    <tr key={f.id} className={isGone(f) ? 'mff-row-off' : undefined}>
                      <td style={{ wordBreak: 'break-all' }}>{f.name}</td>
                      <td>{f.kind}</td>
                      <td>{f.format || ''}</td>
                      <td className="mff-num">{formatBytes(f.size)}</td>
                      <td>{formatDateTime(f.mtime, '')}</td>
                      <td>{isGone(f) ? 'Gone' : ''}</td>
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
