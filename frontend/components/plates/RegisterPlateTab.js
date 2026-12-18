// "Register plate for imaging": ask for crystallization plates for an MFF
// project (core's ProjectTabs at the top, the form inside ProjectTask), see
// the project's requests; staff also get "All requests" and handle them.
import React, { useCallback, useEffect, useState } from 'react';
import { errorText } from '../rawdata/shared';
import RequestForm from './RequestForm';
import RequestView from './RequestView';
import RequestsTable from './RequestsTable';
import { helpFor } from '../help';
import { useCanWrite } from '../access';

const isId = v => v === null || (Number.isInteger(v) && v > 0);
const STAFF_FILTERS = { state: 'open' };
// Help page anchors for the two lists (docs/help/mx/registerplate.md).
const LIST_HELP = { project: 'plate-requests', staff: 'plates-staff' };
const isFilters = v => v && typeof v === 'object' && (v.state === 'open' || v.state === 'all');

function ProjectRequests({ coreApi, projectId, onOpen }) {
  const { api } = coreApi;
  const { SearchBox } = coreApi.ui;
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState('');
  const search = coreApi.useSearchedRows(requests || [], { rememberAs: 'mx.registerplate.project' });
  const load = useCallback(() => {
    api.get('/mx/plates/requests', { params: { projectId } })
      .then(res => { setRequests(res.data.requests); setError(''); })
      .catch(err => setError(errorText(err)));
  }, [api, projectId]);
  useEffect(load, [load]);
  if (error) return <div className="mff-error">{error}</div>;
  if (!requests) return <div className="mff-loading">Loading...</div>;
  return (
    <div>
      <SearchBox search={search} placeholder="Search requests: person, barcode, screen..." />
      <RequestsTable coreApi={coreApi} requests={search.rows} rememberAs="mx.registerplate.projectTable" onOpen={onOpen} />
    </div>
  );
}

// The "Ask for plates" button above the list; the form opens in a dialog over the page.
function AskForPlates({ coreApi, projectId, onCreated }) {
  const [open, setOpen] = coreApi.usePageState(`mx.registerplate.askOpen:${projectId}`, false, v => typeof v === 'boolean');
  return (
    <div className="mff-toolbar">
      <button type="button" className="mff-btn mff-btn-primary" onClick={() => setOpen(true)}>Ask for plates…</button>
      {open && <RequestForm coreApi={coreApi} projectId={projectId} onCreated={onCreated} onClose={() => setOpen(false)} />}
    </div>
  );
}

function StaffRequests({ coreApi, onOpen }) {
  const { api, usePageState } = coreApi;
  const { SearchBox } = coreApi.ui;
  const [filters, setFilters] = usePageState('mx.registerplate.staff.filters', STAFF_FILTERS, isFilters);
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState('');
  const search = coreApi.useSearchedRows(requests || [], { rememberAs: 'mx.registerplate.staff' });
  useEffect(() => {
    setRequests(null);
    api.get('/mx/plates/requests/all', { params: { state: filters.state } })
      .then(res => { setRequests(res.data.requests); setError(''); })
      .catch(err => setError(errorText(err)));
  }, [api, filters.state]);
  return (
    <div>
      <div className="mff-toolbar">
        <select className="mff-input" aria-label="Which requests" value={filters.state} onChange={e => setFilters({ ...filters, state: e.target.value })}>
          <option value="open">Open requests (requested, accepted)</option>
          <option value="all">All requests</option>
        </select>
      </div>
      <SearchBox search={search} placeholder="Search requests: project, person, barcode..." />
      {error && <div className="mff-error">{error}</div>}
      {!requests && !error ? <div className="mff-loading">Loading...</div>
        : <RequestsTable coreApi={coreApi} requests={search.rows} rememberAs="mx.registerplate.staffTable" showProject onOpen={onOpen} />}
    </div>
  );
}

function RegisterPlateTab({ coreApi }) {
  const { api, usePageState } = coreApi;
  const { ProjectTabs, ProjectTask } = coreApi.ui;
  const h = helpFor(coreApi, 'registerplate');
  const [me, setMe] = useState(null);
  const [view, setView] = usePageState('mx.registerplate.view', 'project', ['project', 'staff']);
  const [openId, setOpenId] = usePageState('mx.registerplate.open', null, isId);
  const [reloadKey, setReloadKey] = useState(0);
  // Asking needs write on registerplate or registerplate_staff.
  const canWrite = useCanWrite(coreApi);

  useEffect(() => {
    api.get('/mx/plates/me').then(res => setMe(res.data)).catch(() => setMe({ canAsk: false, isStaff: false }));
  }, [api]);
  // A remembered request that is gone or no longer visible falls back to the list.
  const missing = useCallback(() => setOpenId(null), [setOpenId]);

  if (!me) return <div className="mff-loading">Loading...</div>;
  const currentView = view === 'staff' && me.isStaff ? 'staff' : 'project';

  if (openId) {
    return <RequestView key={openId} coreApi={coreApi} requestId={openId} onBack={() => { setOpenId(null); setReloadKey(k => k + 1); }} onMissing={missing} />;
  }

  return (
    <div>
      <p className="mff-hint">
        Ask for crystallization plates for one of your projects. Staff set them up and give each plate its barcode, which ties the
        plate to the project for imaging (in CrystalEye).
        {' '}{h.icon('ask-for-plates', 'Register plate for imaging')}
      </p>
      {me.isStaff && (
        <div className="mff-tabs mff-subtabs" role="tablist">
          <button type="button" role="tab" aria-selected={currentView === 'project'} className="mff-tab" onClick={() => setView('project')}>By project</button>
          <button type="button" role="tab" aria-selected={currentView === 'staff'} className="mff-tab" onClick={() => setView('staff')}>All requests (staff)</button>
          {h.icon(LIST_HELP[currentView], currentView === 'staff' ? 'All requests' : 'Your requests')}
        </div>
      )}
      {currentView === 'staff' ? (
        <StaffRequests key={reloadKey} coreApi={coreApi} onOpen={setOpenId} />
      ) : (
        <ProjectTabs rememberAs="mx.registerplate" moduleId="mx">
          {selection => (!selection.ready || !selection.projectId ? null : (
            <div>
              {me.canAsk && (canWrite('registerplate') || canWrite('registerplate_staff')) && (
                <ProjectTask selection={selection} need="selected">
                  <AskForPlates key={selection.projectId} coreApi={coreApi} projectId={selection.projectId} onCreated={id => setOpenId(id)} />
                </ProjectTask>
              )}
              <ProjectRequests key={`${selection.projectId}:${reloadKey}`} coreApi={coreApi} projectId={selection.projectId} onOpen={setOpenId} />
            </div>
          ))}
        </ProjectTabs>
      )}
    </div>
  );
}

export default RegisterPlateTab;
