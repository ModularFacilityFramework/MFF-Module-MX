// One plate request: its details, its plates (staff give each one a barcode,
// which MX links to the project in CrystalEye), the actions this person may
// use, the staff note, and its history.
import React, { useCallback, useEffect, useState } from 'react';
import { errorText } from '../rawdata/shared';
import { STATE_LABELS, platesText, screenLabel } from './RequestsTable';
import { helpFor } from '../help';
import { useCanWrite } from '../access';

const ACTION_LABELS = {
  requested: 'Asked for', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', barcode: 'Barcode given',
  barcode_changed: 'Barcode corrected', link_retry: 'CrystalEye link tried again', note: 'Staff note', set_up: 'All plates set up'
};
const isText = v => typeof v === 'string';

function PlateRow({ coreApi, request, plateNo, plate, isStaff, onChanged, setError }) {
  const { api, usePageState } = coreApi;
  const { Dialog } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const [value, setValue, resetValue] = usePageState(`mx.registerplate.barcode:${request.id}:${plateNo}`, '', isText);
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);
  const editable = isStaff && (request.state === 'accepted' || request.state === 'set_up');

  function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    api.put(`/mx/plates/requests/${request.id}/plates/${plateNo}`, { barcode: value })
      .then(res => {
        resetValue();
        setEntering(false);
        const d = res.data || {};
        const notes = [];
        if (d.barcode && d.barcode !== value.trim()) notes.push(`saved as ${d.barcode}, as RockMaker spells it`);
        if (d.checkNote) notes.push(d.checkNote);
        if (!d.linked) notes.push(`not linked in CrystalEye: ${d.linkError}`);
        onChanged(notes.length ? `Plate ${plateNo}: ${notes.join('; ')}` : '');
      })
      .catch(err => setError(`Plate ${plateNo}: ${errorText(err)}`))
      .finally(() => setBusy(false));
  }
  function retry() {
    setBusy(true);
    setError('');
    api.post(`/mx/plates/requests/${request.id}/plates/${plateNo}/link`)
      .then(res => onChanged(res.data.linked ? '' : `Plate ${plateNo}: still not linked: ${res.data.linkError}`))
      .catch(err => setError(`Plate ${plateNo}: ${errorText(err)}`))
      .finally(() => setBusy(false));
  }

  const link = !plate ? '' : plate.link_state === 'linked' ? 'Linked in CrystalEye' : plate.link_state === 'failed' ? `Not linked: ${plate.link_error || ''}` : 'Not linked yet';
  return (
    <tr>
      <td>{plateNo}</td>
      <td>{plate ? <strong>{plate.barcode}</strong> : <span className="mff-muted">no barcode yet</span>}</td>
      <td style={{ color: plate && plate.link_state === 'failed' ? 'var(--danger)' : undefined }}>{link}</td>
      <td>{plate ? `${plate.set_up_by_name || ''} ${formatDateTime(plate.set_up_at, '')}` : ''}</td>
      {isStaff && (
        <td>
          {editable && <button type="button" className="mff-btn mff-btn-primary" disabled={busy} onClick={() => setEntering(true)}>{plate ? 'Correct barcode…' : 'Give barcode…'}</button>}
          {entering && (
            <Dialog title={`Plate ${plateNo}: ${plate ? 'correct the barcode' : 'give the barcode'}`} onClose={() => setEntering(false)} width={420}
              actions={[
                <button key="cancel" type="button" className="mff-btn" onClick={() => setEntering(false)}>Cancel</button>,
                <button key="save" type="submit" form={`mx-barcode-${request.id}-${plateNo}`} className="mff-btn mff-btn-primary" disabled={busy || !value.trim()}>{plate ? 'Correct' : 'Save'}</button>
              ]}>
              <form id={`mx-barcode-${request.id}-${plateNo}`} onSubmit={save} aria-label={`Barcode of plate ${plateNo}`}>
                <input className="mff-input mff-input-block" aria-label={`Barcode for plate ${plateNo}`} placeholder={plate ? 'Correct barcode' : 'Barcode'} value={value} onChange={e => setValue(e.target.value)} />
              </form>
            </Dialog>
          )}
          {plate && plate.link_state !== 'linked' && <button type="button" className="mff-btn" style={{ marginLeft: '6px' }} disabled={busy} onClick={retry}>Retry link</button>}
        </td>
      )}
    </tr>
  );
}

function RequestView({ coreApi, requestId, onBack, onMissing }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader, Dialog } = coreApi.ui;
  const { formatDateTime } = coreApi.dates;
  const h = helpFor(coreApi, 'registerplate');
  const [declining, setDeclining] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const { userData: me } = coreApi.useAuth();
  const canWrite = useCanWrite(coreApi);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reason, setReason, resetReason] = usePageState(`mx.registerplate.decline:${requestId}`, '', isText);
  const [note, setNote, resetNote] = usePageState(`mx.registerplate.note:${requestId}`, null, v => v === null || isText(v));
  const [showHistory, setShowHistory] = usePageState('mx.registerplate.showHistory', false, v => typeof v === 'boolean');

  const load = useCallback(() => {
    api.get(`/mx/plates/requests/${requestId}`)
      .then(res => setData(res.data))
      .catch(err => {
        if (err && err.response && err.response.status === 404) onMissing();
        else setError(errorText(err));
      });
  }, [api, requestId, onMissing]);
  useEffect(load, [load]);

  const history = useSortedRows(data ? data.events : [], {
    at: { value: e => e.at, type: 'date' },
    by: e => e.by_name,
    action: e => ACTION_LABELS[e.action] || e.action,
    detail: e => e.detail
  }, { rememberAs: 'mx.registerplate.history', defaultSort: { column: 'at', direction: 'asc' } });

  const plateRows = data ? Array.from({ length: data.request.plates_requested }, (_, i) => ({ n: i + 1, plate: data.request.plates.find(p => p.plate_no === i + 1) || null })) : [];
  const plates = useSortedRows(plateRows, {
    n: { value: x => x.n, type: 'number' },
    barcode: x => (x.plate ? x.plate.barcode : ''),
    link: x => (x.plate ? x.plate.link_state : ''),
    setUp: { value: x => (x.plate ? x.plate.set_up_at : null), type: 'date' }
  }, { rememberAs: 'mx.registerplate.plates' });

  function act(path, body, done) {
    setError('');
    setMessage('');
    api.post(`/mx/plates/requests/${requestId}/${path}`, body || {})
      .then(() => { setMessage(done); load(); })
      .catch(err => setError(errorText(err)));
  }
  function saveNote() {
    setError('');
    api.put(`/mx/plates/requests/${requestId}/note`, { note: note || '' })
      .then(() => { resetNote(); setEditingNote(false); setMessage('Staff note saved.'); load(); })
      .catch(err => setError(errorText(err)));
  }
  const changed = msg => { setMessage(msg); load(); };

  if (!data) return error ? <div><button type="button" className="mff-btn" onClick={onBack}>← Back</button><div className="mff-error">{error}</div></div> : <div className="mff-loading">Loading...</div>;
  const r = data.request;
  const isStaff = data.isStaff;
  // Staff with read only see the request; acting on it needs write on
  // registerplate_staff, and cancelling one's own needs write.
  const staffAct = Boolean(isStaff && data.staffCanAct !== false && canWrite('registerplate_staff'));
  const own = me && me.user && Number(me.user.id) === Number(r.requested_by);
  const ownAct = own && (canWrite('registerplate') || canWrite('registerplate_staff'));
  const canCancel = (staffAct && (r.state === 'requested' || r.state === 'accepted')) || (ownAct && r.state === 'requested');

  return (
    <div>
      <div className="mff-toolbar">
        <button type="button" className="mff-btn" onClick={onBack}>← Back</button>
        <strong style={{ fontSize: '15px' }}>Plate request #{r.id}</strong>
        {h.icon(isStaff ? 'plates-staff' : 'plate-request-page', 'Plate request')}
        <span style={{ fontSize: '13px' }}>{STATE_LABELS[r.state] || r.state}</span>
      </div>
      {error && <div className="mff-error">{error}</div>}
      {message && <div className="mff-warning">{message}</div>}
      <dl className="mff-facts">
        <dt>Project</dt><dd>{`${r.project_number || ''} ${r.project_title || ''}`.trim() || r.project_id}</dd>
        <dt>Asked by</dt><dd>{r.requested_by_name || ''}, {formatDateTime(r.requested_at, '')}</dd>
        <dt>Plate format</dt><dd>{r.format_name}</dd>
        <dt>Screen</dt><dd>{screenLabel(r)}{r.screen_other ? ' (other / optimisation)' : ''}</dd>
        <dt>Plates</dt><dd>{platesText(r)}</dd>
        {r.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</dd></>}
        {r.decided_by_name && <><dt>{STATE_LABELS[r.state]} by</dt><dd>{r.decided_by_name}, {formatDateTime(r.decided_at, '')}</dd></>}
        {r.decline_reason && <><dt>Reason</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.decline_reason}</dd></>}
        {r.staff_note && <><dt>Staff note</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{r.staff_note}</dd></>}
      </dl>

      <div className="mff-toolbar">
        {staffAct && r.state === 'requested' && <button type="button" className="mff-btn mff-btn-primary" onClick={() => act('accept', null, 'Accepted.')}>Accept</button>}
        {canCancel && (
          <button type="button" className="mff-btn" onClick={() => act('cancel', null, 'Cancelled.')}>Cancel request</button>
        )}
      </div>
      {staffAct && (r.state === 'requested' || r.state === 'accepted') && r.plates_set_up === 0 && (
        <div className="mff-toolbar">
          <button type="button" className="mff-btn mff-btn-danger mff-btn-small" onClick={() => setDeclining(true)}>Decline…</button>
        </div>
      )}
      {declining && (
        <Dialog title={`Decline plate request #${r.id}`} onClose={() => setDeclining(false)} width={480}
          actions={[
            <button key="cancel" type="button" className="mff-btn" onClick={() => setDeclining(false)}>Cancel</button>,
            <button key="decline" type="button" className="mff-btn mff-btn-danger" disabled={!reason.trim()} onClick={() => { act('decline', { reason }, 'Declined.'); resetReason(); setDeclining(false); }}>Decline</button>
          ]}>
          <textarea className="mff-input mff-input-block" style={{ minHeight: '80px' }} aria-label="Reason for declining" placeholder="Reason for declining" value={reason} onChange={e => setReason(e.target.value)} />
        </Dialog>
      )}

      {(r.state === 'accepted' || r.state === 'set_up' || r.plates.length > 0) && (
        <div>
          <h4 className="mff-box-title">Plates</h4>
          <div className="mff-table-wrap">
            <table className="mff-table">
              <thead>
                <tr>
                  <SortHeader table={plates} column="n" label="Plate">{h.tip('plate', 'Plate', 'plate-request-page')}</SortHeader>
                  <SortHeader table={plates} column="barcode" label="Barcode">{h.tip('barcodes', 'Barcode', 'plate-request-page')}</SortHeader>
                  <SortHeader table={plates} column="link" label="CrystalEye">{h.tip('crystaleye', 'CrystalEye', 'plate-request-page')}</SortHeader>
                  <SortHeader table={plates} column="setUp" label="Set up">{h.tip('set_up_by', 'Set up by', 'plate-request-page')}</SortHeader>
                  {staffAct && <th>Barcode entry</th>}
                </tr>
              </thead>
              <tbody>
                {plates.rows.map(x => (
                  <PlateRow key={x.n} coreApi={coreApi} request={r} plateNo={x.n} plate={x.plate} isStaff={staffAct} onChanged={changed} setError={setError} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {staffAct && (
        <div className="mff-toolbar">
          <button type="button" className="mff-btn" onClick={() => setEditingNote(true)}>{r.staff_note ? 'Edit staff note…' : 'Add staff note…'}</button>
        </div>
      )}
      {staffAct && editingNote && (
        <Dialog title={`Staff note, plate request #${r.id}`} onClose={() => setEditingNote(false)} width={560}
          actions={[
            <button key="cancel" type="button" className="mff-btn" onClick={() => setEditingNote(false)}>Cancel</button>,
            <button key="save" type="button" className="mff-btn mff-btn-primary" disabled={note === null} onClick={saveNote}>Save note</button>
          ]}>
          <textarea className="mff-input mff-input-block" style={{ minHeight: '120px' }} aria-label="Staff note" placeholder="Staff note" value={note === null ? (r.staff_note || '') : note} onChange={e => setNote(e.target.value)} />
        </Dialog>
      )}

      <button type="button" className="mff-btn mff-btn-link" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? '▾' : '▸'} History ({data.events.length})</button>
      {showHistory && (
        <div className="mff-table-wrap" style={{ marginTop: '8px' }}>
          <table className="mff-table">
            <thead>
              <tr>
                <SortHeader table={history} column="at" label="When">When</SortHeader>
                <SortHeader table={history} column="by" label="Who">Who</SortHeader>
                <SortHeader table={history} column="action" label="What">What</SortHeader>
                <SortHeader table={history} column="detail" label="Detail">Detail</SortHeader>
              </tr>
            </thead>
            <tbody>
              {history.rows.map(e => (
                <tr key={e.id}>
                  <td>{formatDateTime(e.at, '')}</td>
                  <td>{e.by_name || ''}</td>
                  <td>{ACTION_LABELS[e.action] || e.action}</td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{e.detail || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default RequestView;
