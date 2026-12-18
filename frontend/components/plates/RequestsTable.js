// A sortable table of plate requests (one project's, or all of them for staff).
import React from 'react';
import { helpFor } from '../help';

export const STATE_LABELS = {
  requested: 'Requested',
  accepted: 'Accepted',
  set_up: 'Set up',
  declined: 'Declined',
  cancelled: 'Cancelled'
};

export function platesText(r) {
  return r.state === 'accepted' || r.state === 'set_up' ? `${r.plates_set_up} of ${r.plates_requested} set up` : String(r.plates_requested);
}

// A screen's name with its CrystalEye folder (screen names repeat).
export function screenLabel(r) {
  return r.screen_folder ? `${r.screen_name} (${r.screen_folder})` : r.screen_name;
}

function RequestsTable({ coreApi, requests, rememberAs, showProject, onOpen }) {
  const { useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'registerplate');
  const columns = {
    id: { value: r => r.id, type: 'number' },
    asked: { value: r => r.requested_at, type: 'date' },
    by: r => r.requested_by_name,
    format: r => r.format_name,
    screen: r => screenLabel(r),
    plates: { value: r => r.plates_requested, type: 'number' },
    barcodes: r => r.plates.map(p => p.barcode).join(', '),
    state: r => STATE_LABELS[r.state] || r.state,
    changed: { value: r => r.updated_at, type: 'date' }
  };
  if (showProject) columns.project = r => `${r.project_number || ''} ${r.project_title || ''}`.trim();
  const table = useSortedRows(requests, columns, { rememberAs, defaultSort: { column: 'id', direction: 'desc' } });

  if (!requests.length) return <p className="mff-hint">No plate requests here yet.</p>;
  return (
    <div className="mff-table-wrap">
      <table className="mff-table">
        <thead>
          <tr>
            <SortHeader table={table} column="id" label="Request">{h.tip('request', '#', 'plate-requests')}</SortHeader>
            {showProject && <SortHeader table={table} column="project" label="Project">Project</SortHeader>}
            <SortHeader table={table} column="asked" label="Asked on">{h.tip('asked_on', 'Asked on', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="by" label="Asked by">{h.tip('asked_by', 'Asked by', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="format" label="Plate format">{h.tip('format', 'Plate format', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="screen" label="Screen">{h.tip('screen', 'Screen', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="plates" label="Plates">{h.tip('plates', 'Plates', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="barcodes" label="Barcodes">{h.tip('barcodes', 'Barcodes', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="state" label="State">{h.tip('state', 'State', 'plate-requests')}</SortHeader>
            <SortHeader table={table} column="changed" label="Last change">{h.tip('last_change', 'Last change', 'plate-requests')}</SortHeader>
          </tr>
        </thead>
        <tbody>
          {table.rows.map(r => (
            <tr key={r.id}>
              <td><button type="button" className="mff-btn mff-btn-link" onClick={() => onOpen(r.id)}>#{r.id}</button></td>
              {showProject && <td>{`${r.project_number || ''} ${r.project_title || ''}`.trim()}</td>}
              <td>{formatDateTime(r.requested_at, '')}</td>
              <td>{r.requested_by_name || ''}</td>
              <td>{r.format_name}</td>
              <td>{screenLabel(r)}{r.screen_other ? ' (other)' : ''}</td>
              <td>{platesText(r)}</td>
              <td style={{ wordBreak: 'break-all' }}>{r.plates.map(p => p.barcode).join(', ')}</td>
              <td>{STATE_LABELS[r.state] || r.state}</td>
              <td>{formatDateTime(r.updated_at, '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default RequestsTable;
