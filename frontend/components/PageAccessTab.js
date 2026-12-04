import React, { useEffect, useMemo, useState } from 'react';
import manifest from '../../module.manifest.json';
import { helpFor } from './help';

// Key shape: <moduleId>.<page>.<what>. Holds this tab's unsaved edits (the
// "draft") per user, so leaving the tab or reloading doesn't lose them.
const DRAFT_KEY = `${manifest.id}.page-access.draft`;
// The table's sort is saved by core under `${SORT_KEY}.sort`.
const SORT_KEY = `${manifest.id}.page-access.table`;

const roleColumn = role => `role:${role}`;

// A saved draft is accepted only if it is a plain { pageKey: [role, ...] }
// object; anything else silently falls back to "no draft".
function isValidDraft(value) {
  return value === null || (
    typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(roles => Array.isArray(roles) && roles.every(r => typeof r === 'string'))
  );
}

// Drops pages and roles from a saved draft that no longer exist, so a stale
// draft can never send a deleted role back to the server on Save.
function sanitizeDraft(draft, pages, roles) {
  const out = {};
  pages.forEach(page => {
    out[page.key] = (draft[page.key] || []).filter(role => roles.includes(role));
  });
  return out;
}

const wrapperStyle = { border: '1px solid var(--line)', borderRadius: '4px', overflow: 'auto' };
const tableStyle = { width: '100%', borderCollapse: 'collapse', color: 'var(--ink)' };
const theadStyle = { backgroundColor: 'var(--surface-alt)' };
const thStyle = { padding: '12px', textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: '13px' };
const tdStyle = { padding: '12px', textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: '13px' };
const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { textAlign: 'center', padding: '20px', color: 'var(--danger)', border: '1px solid var(--danger)', borderRadius: '4px', margin: '10px 0' };
const hintStyle = { fontSize: '12px', color: 'var(--ink-muted)', backgroundColor: 'var(--surface-alt)', border: '1px solid var(--line)', borderRadius: '4px', padding: '8px 12px', display: 'inline-block', marginBottom: '12px' };
const saveButtonStyle = { padding: '5px 10px', color: 'var(--on-chrome)', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: 'var(--brand)', marginTop: '12px' };
const savedChipStyle = { display: 'inline-block', padding: '2px 6px', margin: '0 0 0 10px', borderRadius: '3px', fontSize: '11px', color: 'var(--on-chrome)', backgroundColor: 'var(--status-ok)' };

function PageAccessTab({ coreApi }) {
  const { api, usePageState, useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const h = helpFor(coreApi, 'page-access');
  // Save is offered only to the people the server lets save (it answers 403
  // to everyone else), so facility staff see this tab read-only.
  const [canSave, setCanSave] = useState(null);
  const [pages, setPages] = useState([]);
  const [roles, setRoles] = useState([]);
  const [savedAccess, setSavedAccess] = useState({});
  // The unsaved draft lives in page state (per user, survives leaving the tab,
  // a reload and a logout); null means "no draft, show what the server has".
  // Call resetDraft() once the draft is saved, so it isn't restored again.
  const [draft, setDraft, resetDraft] = usePageState(DRAFT_KEY, null, isValidDraft);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get('/mx/page-access')
      .then(res => { setPages(res.data.pages); setRoles(res.data.roles); setSavedAccess(res.data.access); })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
    api.get('/mx/page-access/can-save').then(() => setCanSave(true)).catch(() => setCanSave(false));
  }, [api]);

  // What the grid shows and what Save sends: the draft when there is one
  // (cleaned of pages/roles that no longer exist), else the saved config.
  // A read-only user always sees the saved config, never an old unsaved edit.
  const access = useMemo(
    () => (canSave && draft ? sanitizeDraft(draft, pages, roles) : savedAccess),
    [canSave, draft, pages, roles, savedAccess]
  );

  // Core's shared natural sorting (two buttons per column, saved per user).
  // Page sorts by its label; each role column sorts by whether that role is
  // granted the page. Role keys are prefixed so a role can never clash with
  // the "page" column.
  const sortColumns = useMemo(() => {
    const columns = { page: { value: page => page.label, type: 'text' } };
    roles.forEach(role => {
      columns[roleColumn(role)] = page => (access[page.key] || []).includes(role);
    });
    return columns;
  }, [roles, access]);
  const table = useSortedRows(pages, sortColumns, { rememberAs: SORT_KEY });

  function toggleRole(pageKey, role) {
    if (!canSave) return;
    setSaved(false);
    const current = access[pageKey] || [];
    const next = current.includes(role) ? current.filter(r => r !== role) : [...current, role];
    setDraft({ ...access, [pageKey]: next });
  }

  function handleSave() {
    setSaving(true);
    setError('');
    api.put('/mx/page-access', { access })
      .then(() => { setSavedAccess(access); resetDraft(); setSaved(true); })
      .catch(err => setError(err.message))
      .finally(() => setSaving(false));
  }

  if (loading || canSave === null) return <div style={loadingStyle}>Loading...</div>;
  if (error) return <div style={errorStyle}>{error}</div>;

  return (
    <div>
      <div>{h.icon('changing-access', 'Page Access')}</div>
      {!canSave && <p style={hintStyle}>Read-only - you cannot change page access.</p>}
      <div style={wrapperStyle}>
        <table style={tableStyle}>
          <thead style={theadStyle}>
            <tr>
              <SortHeader table={table} column="page" label="Page" style={thStyle}>{h.tip('roles', 'Page', 'changing-access')}</SortHeader>
              {roles.map(role => (
                <SortHeader key={role} table={table} column={roleColumn(role)} label={role} style={thStyle}>{role}</SortHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map(page => (
              <tr key={page.key}>
                <td style={tdStyle}>{page.label}</td>
                {roles.map(role => (
                  <td key={role} style={tdStyle}>
                    <input type="checkbox" checked={(access[page.key] || []).includes(role)} disabled={!canSave} onChange={() => toggleRole(page.key, role)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canSave && (
        <div>
          <button style={saveButtonStyle} onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
          {saved && <span style={savedChipStyle}>Saved</span>}
        </div>
      )}
    </div>
  );
}
export default PageAccessTab;
