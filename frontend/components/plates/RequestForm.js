// "Ask for plates" in the chosen project, in core's Dialog over the page. Plate
// formats and screens come from CrystalEye's lists; a screen can also be typed
// ("other / optimisation"). The unsent form is kept per user and project.
import React, { useEffect, useState } from 'react';
import { errorText } from '../rawdata/shared';
import { helpFor } from '../help';

const MAX_PLATES = 24;
const OTHER = '__other__';
const EMPTY = { formatId: '', formatText: '', screenId: '', screenText: '', plates: 1, notes: '' };
const isDraft = v => v && typeof v === 'object' && typeof v.formatId === 'string' && typeof v.formatText === 'string' &&
  typeof v.screenId === 'string' && typeof v.screenText === 'string' && Number.isInteger(v.plates) && typeof v.notes === 'string';

function RequestForm({ coreApi, projectId, onCreated, onClose }) {
  const { api, usePageState } = coreApi;
  const { Dialog } = coreApi.ui;
  const h = helpFor(coreApi, 'registerplate');
  const [draft, setDraft, resetDraft] = usePageState(`mx.registerplate.draft:${projectId}`, EMPTY, isDraft);
  const [options, setOptions] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/mx/plates/options')
      .then(res => setOptions(res.data))
      .catch(() => setOptions({ available: false, formats: [], screens: [], error: 'CrystalEye\'s lists could not be read.' }));
  }, [api]);

  const formats = (options && options.formats) || [];
  const screens = (options && options.screens) || [];
  const listed = Boolean(options && options.available && formats.length);
  // A remembered choice that is no longer in CrystalEye's list counts as not chosen.
  const formatId = formats.some(f => String(f.id) === draft.formatId) ? draft.formatId : '';
  const screenId = draft.screenId === OTHER || screens.some(s => String(s.id) === draft.screenId) ? draft.screenId : (screens.length ? '' : OTHER);
  const set = patch => setDraft({ ...draft, ...patch });

  function submit(e) {
    e.preventDefault();
    setError('');
    const format = listed ? formats.find(f => String(f.id) === formatId) : { name: draft.formatText.trim() };
    const screen = screenId === OTHER ? { other: true, name: draft.screenText.trim() } : screens.find(s => String(s.id) === screenId);
    setBusy(true);
    api.post('/mx/plates/requests', {
      projectId,
      format: format ? { id: format.id === undefined ? null : format.id, name: format.name } : null,
      screen: screen ? { id: screen.id === undefined ? null : screen.id, name: screen.name, folder: screen.folder || null, other: Boolean(screen.other) } : null,
      plates: draft.plates,
      notes: draft.notes
    })
      .then(res => { resetDraft(); onClose(); onCreated(res.data.id); })
      .catch(err => setError(errorText(err)))
      .finally(() => setBusy(false));
  }

  const formatChosen = listed ? Boolean(formatId) : Boolean(draft.formatText.trim());
  const screenChosen = screenId === OTHER ? Boolean(draft.screenText.trim()) : Boolean(screenId);
  const actions = [
    <button key="cancel" type="button" className="mff-btn" onClick={onClose}>Cancel</button>,
    <button key="send" type="submit" form="mx-ask-plates" className="mff-btn mff-btn-primary" disabled={!options || busy || !formatChosen || !screenChosen}>{busy ? 'Sending...' : 'Send request'}</button>
  ];

  return (
    <Dialog title="Ask for plates" onClose={onClose} actions={actions} width={640}>
      {!options ? <div className="mff-loading">Loading...</div> : (
        <form id="mx-ask-plates" onSubmit={submit} aria-label="Ask for plates">
          <p className="mff-hint">{h.icon('ask-for-plates', 'Ask for plates')}</p>
          {!listed && <div className="mff-warning">{options.error || 'CrystalEye\'s list of plate formats is not available.'} Type the plate format instead.</div>}
          {error && <div className="mff-error">{error}</div>}
          <div className="mff-toolbar" style={{ alignItems: 'flex-start' }}>
            <label style={{ fontSize: '13px' }}>{h.tip('format', 'Plate format', 'ask-for-plates')}<br />
              {listed ? (
                <select className="mff-input" aria-label="Plate format" value={formatId} onChange={e => set({ formatId: e.target.value })}>
                  <option value="">Choose...</option>
                  {formats.map(f => <option key={f.id} value={String(f.id)}>{f.name}</option>)}
                </select>
              ) : (
                <input className="mff-input" aria-label="Plate format" placeholder="e.g. 2 Drop MRC" value={draft.formatText} onChange={e => set({ formatText: e.target.value })} />
              )}
            </label>
            <label style={{ fontSize: '13px' }}>{h.tip('screen', 'Screen', 'ask-for-plates')}<br />
              <select className="mff-input" aria-label="Screen" value={screenId} onChange={e => set({ screenId: e.target.value })}>
                {screens.length > 0 && <option value="">Choose...</option>}
                {screens.map(s => <option key={s.id} value={String(s.id)}>{s.folder ? `${s.name} (${s.folder})` : s.name}</option>)}
                <option value={OTHER}>Other / optimisation (type it)</option>
              </select>
              {screenId === OTHER && (
                <input className="mff-input" style={{ display: 'block', marginTop: '4px', minWidth: '260px' }} aria-label="Screen (other / optimisation)" placeholder="Describe the screen" value={draft.screenText} onChange={e => set({ screenText: e.target.value })} />
              )}
            </label>
            <label style={{ fontSize: '13px' }}>{h.tip('plates', 'Plates', 'ask-for-plates')}<br />
              <input className="mff-input" style={{ width: '70px' }} aria-label="Number of plates" type="number" min="1" max={MAX_PLATES} value={draft.plates}
                onChange={e => set({ plates: Math.max(1, Math.min(MAX_PLATES, Number.parseInt(e.target.value, 10) || 1)) })} />
            </label>
          </div>
          <label style={{ fontSize: '13px', display: 'block' }}>{h.tip('notes', 'Notes (protein, concentration, drop ratio, wishes)', 'ask-for-plates')}<br />
            <textarea className="mff-input mff-input-block" style={{ minHeight: '80px' }} aria-label="Notes" value={draft.notes} onChange={e => set({ notes: e.target.value })} />
          </label>
        </form>
      )}
    </Dialog>
  );
}

export default RequestForm;
