// This module's top-level content - the component actually passed to
// registerDashboardTab/registerMenuPage in frontend/index.js. Renders inside
// core's own Dashboard content wrapper (registerDashboardTab case) or inside
// the persistent shell (registerMenuPage case) - either way core already
// applies the outer page padding/background, so this component starts
// directly with its own sub-tab bar, no full-page wrapper of its own. See
// docs/MFF-Core_module-ui-guide.md (sub-tab bar pattern) for where these style values
// come from - they're not invented, they match core's own Setup tab
// (Preferences/File Upload) exactly, so this stays visually native.
//
// Add a new tab here for every real page/section this module grows -
// OverviewTab is the one placeholder tab from the module template, PageAccessTab is a
// genuinely reusable pattern (gate this module's own tabs by role), not
// template filler - keep it as new tabs get added.
import React, { useEffect, useState } from 'react';
import manifest from '../../module.manifest.json';
import OverviewTab from './OverviewTab';
import PageAccessTab from './PageAccessTab';
import RawDataTab from './rawdata/RawDataTab';
import RegisterPlateTab from './plates/RegisterPlateTab';

// 'page-access' is deliberately not in here - it's staff-only by the same
// canManageUsers check that gates editing it in PageAccessTab.js, not
// something the access list itself can grant/revoke.
const TABS = [
  { key: 'overview', label: 'Overview', component: OverviewTab }
];

// Every tab key a user could have saved as their selected tab. Passed to
// usePageState as its `validate` list, so a saved value that is no longer a
// real tab (a tab removed from this module later) silently becomes the
// default instead of an error.
const ALL_TAB_KEYS = [...TABS.map(t => t.key), 'rawdata', 'registerplate', 'page-access'];

// Sub-tabs follow core's tab rules (docs/MFF-Core_module-ui-guide.md, "Theme and
// layout (core v0.1.275)"): theme variables, no hex colours, and no outer panel
// or padding of our own (core gives the page 8 px).
const tabBarStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  borderBottom: '1px solid var(--line)',
  marginBottom: '8px',
  backgroundColor: 'var(--surface-alt)'
};

function tabStyle(isActive) {
  return {
    padding: '6px 14px',
    cursor: 'pointer',
    color: isActive ? 'var(--brand)' : 'var(--ink)',
    backgroundColor: isActive ? 'var(--surface)' : 'transparent',
    borderBottom: isActive ? '2px solid var(--brand)' : '2px solid transparent',
    fontWeight: isActive ? 600 : 'normal',
    fontSize: '13px'
  };
}

const loadingStyle = { textAlign: 'center', padding: '20px' };

function Dashboard({ coreApi }) {
  const { api, useAuth, useRoles, usePageState } = coreApi;
  const { userData } = useAuth();
  const { canManageUsers, roles: userRoles } = useRoles(userData);

  // PageAccessTab.js writes this same config - staff always see every tab
  // (same as elsewhere in this module), everyone else only sees a tab once
  // one of their roles has been explicitly granted it there.
  const [access, setAccess] = useState(null);
  // The selected tab is remembered per user (survives leaving the page, a
  // reload and a logout) - see "usePageState" in docs/MFF-Core_module-core-api.md.
  // Key shape: <moduleId>.<page>.<what>. If the saved tab is no longer visible
  // to this user (access revoked), currentTab below falls back to the first
  // visible one without an error.
  const [activeTab, setActiveTab] = usePageState(`${manifest.id}.dashboard.tab`, 'overview', ALL_TAB_KEYS);

  // The Raw data tab is gated by core's page access (manifest pages rawdata /
  // rawdata_manage), not by the role table above: the backend answers 403
  // when this user may not see it. false = hidden, else { canManage }.
  const [rawdata, setRawdata] = useState(null);
  // Register plate for imaging: shown when core's page access allows it
  // (pages registerplate / registerplate_staff); the backend answers 403 otherwise.
  const [plates, setPlates] = useState(null);

  useEffect(() => {
    api.get('/mx/page-access')
      .then(res => setAccess(res.data.access))
      .catch(() => setAccess({}));
    api.get('/mx/rawdata/me')
      .then(res => setRawdata({ canManage: Boolean(res.data.canManage), folderPicker: Boolean(res.data.folderPicker) }))
      .catch(() => setRawdata(false));
    api.get('/mx/plates/me')
      .then(() => setPlates(true))
      .catch(() => setPlates(false));
  }, [api]);

  if (access === null || rawdata === null || plates === null) return <div style={loadingStyle}>Loading...</div>;

  const visibleTabs = TABS.filter(
    tab => canManageUsers || (access[tab.key] || []).some(role => userRoles.includes(role))
  );
  if (rawdata) visibleTabs.push({ key: 'rawdata', label: 'Raw data', component: RawDataTab });
  if (plates) visibleTabs.push({ key: 'registerplate', label: 'Register plate for imaging', component: RegisterPlateTab });
  if (canManageUsers) visibleTabs.push({ key: 'page-access', label: 'Page Access', component: PageAccessTab });

  const currentTab = visibleTabs.find(t => t.key === activeTab) || visibleTabs[0];
  if (!currentTab) return <div style={loadingStyle}>You don't have access to any tab in this module.</div>;
  const ActiveComponent = currentTab.component;

  return (
    <div>
      <div style={tabBarStyle}>
        {visibleTabs.map(tab => (
          <div
            key={tab.key}
            style={tabStyle(tab.key === currentTab.key)}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </div>
        ))}
      </div>
      <div>
        <ActiveComponent coreApi={coreApi} canManage={Boolean(rawdata && rawdata.canManage)} folderPicker={Boolean(rawdata && rawdata.folderPicker)} />
      </div>
    </div>
  );
}

export default Dashboard;
