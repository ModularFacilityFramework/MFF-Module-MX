// The folders the scanner works on: scanned folders and excluded places.
// Managers add, remove and exclude here, and start or stop scans: Add folder
// and Rescan ask Nucleo (through MX's backend and core) to run guida-MX's scan.
import React, { useCallback, useEffect, useState } from 'react';
import { SCAN_STATE_LABELS, errorText, styles } from './shared';
import { helpFor } from '../help';

const POLL_MS = 5000;
const JOB_LABELS = { queued: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Stopped' };

function jobLabel(job) {
  if (!job) return '';
  const label = JOB_LABELS[job.state] || job.state;
  const fraction = job.progress && Number.isFinite(Number(job.progress.fraction)) ? Number(job.progress.fraction) : null;
  return !job.finished && fraction !== null && fraction > 0 ? `${label} ${Math.round(fraction * 100)}%` : label;
}

function JobCell({ coreApi, job, unknown }) {
  const { formatDateTime } = coreApi.dates;
  if (!job) return <span style={styles.muted}>{unknown ? 'Not known just now' : 'No scan asked yet'}</span>;
  const when = job.finished ? job.finishedAt : job.startedAt || job.createdAt;
  return (
    <div>
      <strong style={{ color: job.state === 'failed' ? 'var(--danger)' : job.finished ? 'var(--ink)' : 'var(--status-ok)' }}>{jobLabel(job)}</strong>
      {when && <span style={styles.muted}> {formatDateTime(when, '')}</span>}
      {job.requestedById !== null && <div style={{ fontSize: '12px', ...styles.muted }}>asked by {job.requestedBy || `user ${job.requestedById}`}</div>}
      {!job.finished && job.progress && job.progress.message && <div style={{ fontSize: '12px', ...styles.muted, wordBreak: 'break-all' }}>{job.progress.message}</div>}
      {job.error && <div style={{ fontSize: '12px', ...styles.danger }}>{job.error}</div>}
      {job.stale && <div style={{ fontSize: '12px', ...styles.muted, fontStyle: 'italic' }}>last known state</div>}
    </div>
  );
}

function scanMessage(scan) {
  if (!scan) return '';
  if (scan.ok) return scan.alreadyRunning ? ' A scan of it is already running.' : ' A scan was asked for.';
  return ` No scan could be started: ${scan.error}`;
}

const EMPTY_DRAFT = { path: '', role: 'scan', note: '' };
const isDraft = v => v && typeof v === 'object' && typeof v.path === 'string' && (v.role === 'scan' || v.role === 'exclude');

function FoldersView({ coreApi, canManage, folderPicker }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader, ServerFolderPicker } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'rawdata');
  // Core's server-folder browser (core 0.1.244+): Add folder picks a folder
  // inside /home instead of typing it. Without it, the path is typed.
  const pickerReady = Boolean(folderPicker && ServerFolderPicker);
  const [adding, setAdding] = usePageState('mx.rawdata.folders.adding', false, v => typeof v === 'boolean');
  const [folders, setFolders] = useState(null);
  const [scanning, setScanning] = useState({ available: true });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft, resetDraft] = usePageState('mx.rawdata.folders.draft', EMPTY_DRAFT, isDraft);
  const [showRemoved, setShowRemoved] = usePageState('mx.rawdata.folders.showRemoved', false, v => typeof v === 'boolean');

  const load = useCallback(() => {
    api.get('/mx/rawdata/folders')
      .then(res => {
        // When the server could tell nothing about a folder's scan, keep the
        // job shown before, marked as its last known state.
        setFolders(prev => res.data.folders.map(f => {
          if (!f.jobUnknown || f.job) return f;
          const before = prev && prev.find(p => p.id === f.id && p.job);
          return before ? { ...f, job: { ...before.job, stale: !before.job.finished }, jobUnknown: false } : f;
        }));
        setScanning(res.data.scanning || { available: false });
        setError('');
      })
      .catch(err => setError(errorText(err)));
  }, [api]);
  useEffect(load, [load]);

  // While a scan is unfinished, look again every few seconds.
  const anyUnfinished = (folders || []).some(f => f.job && !f.job.finished);
  useEffect(() => {
    if (!anyUnfinished) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [anyUnfinished, load]);

  const all = folders || [];
  const columns = {
    path: r => r.path,
    role: r => (r.role === 'exclude' ? 'Excluded' : 'Scanned'),
    state: r => (r.role === 'exclude' ? '' : SCAN_STATE_LABELS[r.scan_state] || r.scan_state),
    lastScan: { value: r => r.scan_finished_at, type: 'date' },
    job: r => jobLabel(r.job),
    added: { value: r => r.added_at, type: 'date' },
    addedBy: r => r.added_by_name,
    note: r => r.note
  };
  const active = useSortedRows(all.filter(r => r.enabled), columns, { rememberAs: 'mx.rawdata.folders.table' });
  const removed = useSortedRows(all.filter(r => !r.enabled), {
    path: r => r.path,
    role: r => (r.role === 'exclude' ? 'Excluded' : 'Scanned'),
    removed: { value: r => r.removed_at, type: 'date' },
    removedBy: r => r.removed_by_name
  }, { rememberAs: 'mx.rawdata.folders.removedTable' });

  const addedMessage = data => `${data.path} ${data.role === 'exclude' ? 'is now excluded' : 'was added'}${data.readded ? ' again; its earlier records are back' : ''}.${scanMessage(data.scan)}`;

  // From the folder browser. A rejection is shown in the browser, which stays open.
  async function chooseFolder(path) {
    let res;
    try {
      res = await api.post('/mx/rawdata/folders', { path, role: 'scan' });
    } catch (err) {
      throw new Error(errorText(err));
    }
    setAdding(false);
    setError('');
    setMessage(addedMessage(res.data));
    load();
  }

  function add(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    api.post('/mx/rawdata/folders', pickerReady ? { ...draft, role: 'exclude' } : draft)
      .then(res => {
        setMessage(addedMessage(res.data));
        resetDraft();
        load();
      })
      .catch(err => setError(errorText(err)))
      .finally(() => setBusy(false));
  }

  // No "are you sure" (user's rule, 08/12/2026): the records are kept, so this is not a permanent delete.
  function remove(folder) {
    setError('');
    setMessage('');
    api.delete(`/mx/rawdata/folders/${folder.id}`)
      .then(res => {
        const stop = res.data.scanStopped ? ' Its running scan was stopped.' : res.data.scanStopError ? ` Its running scan could not be stopped: ${res.data.scanStopError}` : '';
        setMessage(folder.role === 'exclude'
          ? `${folder.path} is no longer excluded.`
          : `${folder.path} was taken off the list. Its records are kept and come back if it is added again.${stop}`);
        load();
      })
      .catch(err => setError(errorText(err)));
  }

  function rescan(folder) {
    setError('');
    setMessage('');
    api.post(`/mx/rawdata/folders/${folder.id}/scan`)
      .then(res => { setMessage(`${folder.path}:${scanMessage(res.data)}`); load(); })
      .catch(err => { setError(`${folder.path}: ${errorText(err)}`); load(); });
  }

  function stopScan(folder) {
    setError('');
    setMessage('');
    api.post(`/mx/rawdata/folders/${folder.id}/scan/cancel`)
      .then(() => { setMessage(`The scan of ${folder.path} is being stopped. What it recorded so far is kept.`); load(); })
      .catch(err => { setError(`${folder.path}: ${errorText(err)}`); load(); });
  }

  if (folders === null && !error) return <div style={styles.loading}>Loading...</div>;

  return (
    <div>
      <p style={styles.hint}>
        The scanner (guida-MX, run by Nucleo) looks at the scanned folders and never at excluded places. It only reads; nothing is
        written in the data folders. Adding a folder asks for a scan of it; Rescan asks again (one scan per folder at a time). The scan must be able
        to read the folder on the machine where it runs; if it may not, the reason is shown. Expected layout: year (a folder or an archive), trip (such as dls), then the visit folder (such as lbNNNNN-NN).
      </p>
      {error && <div style={styles.error}>{error}</div>}
      {message && <div style={styles.warn}>{message}</div>}
      {!scanning.available && <div style={styles.warn}>Scans cannot be started from here: {scanning.error}</div>}
      {scanning.available && scanning.error && (
        <div style={styles.warn}>Scan states could not be read: {scanning.error}{scanning.stale ? ' Unfinished scans show their last known state.' : ''}</div>
      )}

      {canManage && pickerReady && (
        <div>
          <div style={styles.toolbar}>
            <button type="button" style={styles.button} onClick={() => setAdding(true)}>Add folder…</button>
            <span style={styles.hint}>Choose a folder inside /home on the MFF server.</span>
            {h.icon('folders', 'Folders')}
          </div>
          <form onSubmit={add} style={styles.toolbar} aria-label="Exclude a place">
            <input
              style={{ ...styles.input, minWidth: '320px', flex: '1 1 320px' }}
              placeholder="A place inside /home never to scan (may be inside an archive)"
              aria-label="Place to exclude"
              value={draft.path}
              onChange={e => setDraft({ ...draft, path: e.target.value })}
            />
            <input style={styles.input} placeholder="Note (optional)" aria-label="Note" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />
            <button type="submit" style={styles.buttonPlain} disabled={busy || !draft.path.trim()}>{busy ? 'Excluding...' : 'Exclude'}</button>
          </form>
          {adding && (
            <ServerFolderPicker
              endpoint="/mx/rawdata/server-folders"
              rememberAs="mx.rawdata.addFolder"
              title="Add a raw data folder"
              onChoose={chooseFolder}
              onCancel={() => setAdding(false)}
            />
          )}
        </div>
      )}

      {canManage && !pickerReady && (
        <form onSubmit={add} style={styles.toolbar} aria-label="Add a folder">
          <input
            style={{ ...styles.input, minWidth: '320px', flex: '1 1 320px' }}
            placeholder="/home/... (a folder inside /home)"
            aria-label="Folder path"
            value={draft.path}
            onChange={e => setDraft({ ...draft, path: e.target.value })}
          />
          <select style={styles.input} aria-label="Scan or exclude" value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value })}>
            <option value="scan">Scan this folder</option>
            <option value="exclude">Exclude this place</option>
          </select>
          <input style={styles.input} placeholder="Note (optional)" aria-label="Note" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />
          <button type="submit" style={styles.button} disabled={busy || !draft.path.trim()}>{busy ? 'Adding...' : draft.role === 'exclude' ? 'Exclude' : 'Add folder'}</button>
        </form>
      )}

      {active.rows.length === 0 ? (
        <p style={styles.hint}>No folders yet.{canManage ? ' Add the folder that holds the MX data above.' : ''}</p>
      ) : (
        <div style={styles.wrapper}>
          <table style={styles.table}>
            <thead style={styles.thead}>
              <tr>
                <SortHeader table={active} column="path" label="Path" style={styles.th}>{h.tip('path', 'Path', 'folders')}</SortHeader>
                <SortHeader table={active} column="role" label="Kind" style={styles.th}>{h.tip('folder_kind', 'Kind', 'folders')}</SortHeader>
                <SortHeader table={active} column="state" label="Scan state" style={styles.th}>{h.tip('scan_state', 'Scan state', 'folders')}</SortHeader>
                <SortHeader table={active} column="lastScan" label="Last scan" style={styles.th}>{h.tip('last_scan', 'Last scan', 'folders')}</SortHeader>
                <SortHeader table={active} column="job" label="Scan job" style={styles.th}>{h.tip('scan_job', 'Scan job', 'folders')}</SortHeader>
                <SortHeader table={active} column="added" label="Added" style={styles.th}>{h.tip('added', 'Added', 'folders')}</SortHeader>
                <SortHeader table={active} column="addedBy" label="Added by" style={styles.th}>{h.tip('added_by', 'Added by', 'folders')}</SortHeader>
                <SortHeader table={active} column="note" label="Note" style={styles.th}>{h.tip('note', 'Note', 'folders')}</SortHeader>
                {canManage && <th style={styles.th}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {active.rows.map(f => (
                <tr key={f.id}>
                  <td style={{ ...styles.td, wordBreak: 'break-all' }}>{f.path}</td>
                  <td style={styles.td}>{f.role === 'exclude' ? 'Excluded' : 'Scanned'}</td>
                  <td style={styles.td}>
                    {f.role === 'exclude' ? '' : SCAN_STATE_LABELS[f.scan_state] || f.scan_state}
                    {f.scan_error && <div style={{ ...styles.danger, fontSize: '12px' }}>{f.scan_error}</div>}
                  </td>
                  <td style={styles.td}>{f.role === 'exclude' ? '' : formatDateTime(f.scan_finished_at, '')}</td>
                  <td style={styles.td}>{f.role === 'exclude' ? '' : <JobCell coreApi={coreApi} job={f.job} unknown={f.jobUnknown} />}</td>
                  <td style={styles.td}>{formatDateTime(f.added_at, '')}</td>
                  <td style={styles.td}>{f.added_by_name || ''}</td>
                  <td style={styles.td}>{f.note || ''}</td>
                  {canManage && (
                    <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                      {f.role === 'scan' && (f.job && !f.job.finished
                        ? <button type="button" style={{ ...styles.buttonPlain, marginRight: '6px' }} onClick={() => stopScan(f)}>Stop scan</button>
                        : <button type="button" style={{ ...styles.button, marginRight: '6px' }} disabled={!scanning.available} onClick={() => rescan(f)}>Rescan</button>)}
                      <button type="button" style={styles.buttonDanger} onClick={() => remove(f)}>{f.role === 'exclude' ? 'Stop excluding' : 'Remove'}</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {removed.rows.length > 0 && (
        <div>
          <button type="button" style={styles.link} onClick={() => setShowRemoved(!showRemoved)} aria-expanded={showRemoved}>
            {showRemoved ? '▾' : '▸'} Removed from the list ({removed.rows.length})
          </button>
          {showRemoved && (
            <div style={{ ...styles.wrapper, marginTop: '8px' }}>
              <table style={styles.table}>
                <thead style={styles.thead}>
                  <tr>
                    <SortHeader table={removed} column="path" label="Path" style={styles.th}>{h.tip('path', 'Path', 'folders')}</SortHeader>
                    <SortHeader table={removed} column="role" label="Kind" style={styles.th}>{h.tip('folder_kind', 'Kind', 'folders')}</SortHeader>
                    <SortHeader table={removed} column="removed" label="Removed" style={styles.th}>Removed</SortHeader>
                    <SortHeader table={removed} column="removedBy" label="Removed by" style={styles.th}>Removed by</SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {removed.rows.map(f => (
                    <tr key={f.id}>
                      <td style={{ ...styles.td, wordBreak: 'break-all' }}>{f.path}</td>
                      <td style={styles.td}>{f.role === 'exclude' ? 'Excluded' : 'Scanned'}</td>
                      <td style={styles.td}>{formatDateTime(f.removed_at, '')}</td>
                      <td style={styles.td}>{f.removed_by_name || ''}</td>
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

export default FoldersView;
