// The Raw data tab: display only. guida-MX (through Nucleo) scans the folders
// listed here and writes the records; this tab shows them, and lets managers
// (page rawdata_manage) add, remove and exclude folders.
import React, { useCallback, useEffect, useState } from 'react';
import DatasetsView from './DatasetsView';
import DatasetView from './DatasetView';
import FoldersView from './FoldersView';
import SearchView from './SearchView';
import { asUtc, styles } from './shared';
import { helpFor } from '../help';

const VIEWS = [
  { key: 'datasets', label: 'Datasets' },
  { key: 'search', label: 'Search files' },
  { key: 'folders', label: 'Folders' }
];
const VIEW_ANCHORS = { datasets: 'datasets', search: 'search-files', folders: 'folders' };
const HEARTBEAT_STALE_MS = 15 * 60 * 1000;
const isDatasetId = v => v === null || (Number.isInteger(v) && v > 0);

function ScannerStatus({ coreApi }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    coreApi.api.get('/mx/rawdata/state').then(res => setState(res.data)).catch(() => setState(null));
  }, [coreApi.api]);
  if (!state) return null;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'rawdata');
  const byKey = Object.fromEntries(state.state.map(r => [r.k, r]));
  const beat = byKey['scanner.heartbeat'];
  if (!beat) return <p style={styles.hint}>The scanner has not reported yet.</p>;
  const beatText = asUtc(beat.v) || beat.updated_at;
  const beatAt = Date.parse(beatText);
  const stale = !Number.isFinite(beatAt) || Date.parse(state.now) - beatAt > HEARTBEAT_STALE_MS;
  const running = byKey['scan.running'] && byKey['scan.running'].v;
  const current = byKey['scan.current_path'] && byKey['scan.current_path'].v;
  const lastError = byKey['scan.last_error'] && byKey['scan.last_error'].v;
  return (
    <p style={styles.hint}>
      {h.tip('scanner', 'Scanner')} {stale ? `last seen ${formatDateTime(beatText, '')}` : 'running'}
      {running && !stale ? `, scanning ${current || 'a folder'}` : ''}
      {byKey['scanner.version'] && byKey['scanner.version'].v ? ` (version ${byKey['scanner.version'].v})` : ''}.
      {lastError && <span style={styles.danger}> Last error: {lastError}</span>}
    </p>
  );
}

function RawDataTab({ coreApi, canManage, folderPicker }) {
  const { usePageState } = coreApi;
  const h = helpFor(coreApi, 'rawdata');
  const [view, setView] = usePageState('mx.rawdata.view', 'datasets', VIEWS.map(v => v.key));
  const [datasetId, setDatasetId] = usePageState('mx.rawdata.dataset', null, isDatasetId);

  const open = useCallback(id => { setDatasetId(id); setView('datasets'); }, [setDatasetId, setView]);
  // A remembered dataset that no longer exists falls back to the list.
  const missing = useCallback(() => setDatasetId(null), [setDatasetId]);

  return (
    <div>
      <ScannerStatus coreApi={coreApi} />
      <div style={styles.subTabs} role="tablist">
        {VIEWS.map(v => (
          <button key={v.key} type="button" role="tab" aria-selected={view === v.key} style={styles.subTab(view === v.key)} onClick={() => setView(v.key)}>
            {v.label}
          </button>
        ))}
        {h.icon(VIEW_ANCHORS[view], VIEWS.find(v => v.key === view).label)}
      </div>
      {view === 'datasets' && (datasetId
        ? <DatasetView key={datasetId} coreApi={coreApi} datasetId={datasetId} onBack={() => setDatasetId(null)} onMissing={missing} />
        : <DatasetsView coreApi={coreApi} onOpen={open} />)}
      {view === 'search' && <SearchView coreApi={coreApi} onOpenDataset={open} />}
      {view === 'folders' && <FoldersView coreApi={coreApi} canManage={canManage} folderPicker={folderPicker} />}
    </div>
  );
}

export default RawDataTab;
