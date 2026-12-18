// This module's top-level content - the component actually passed to
// registerDashboardTab/registerMenuPage in frontend/index.js. Renders inside
// core's own Dashboard content wrapper (registerDashboardTab case) or inside
// the persistent shell (registerMenuPage case) - either way core already
// applies the outer page padding/background, so this component starts
// directly with its own tab bar (core's mff-tabs), no full-page wrapper of its own.
//
// Who sees which tab is decided by core's Access page only (the manifest's
// "pages"; administrators and developers always have every page). MX keeps no
// access setting of its own: each tab asks its backend, whose routes check the
// page with coreApi.requirePage and answer 403 when the user lacks it.
import React, { useEffect, useState } from 'react';
import manifest from '../../module.manifest.json';
import RawDataTab from './rawdata/RawDataTab';
import RegisterPlateTab from './plates/RegisterPlateTab';
import { useCanWrite } from './access';

// Every tab key a user could have saved as their selected tab. Passed to
// usePageState as its `validate` list, so a saved value that is no longer a
// real tab (such as the removed Overview and Page Access tabs) silently becomes
// the default instead of an error.
const ALL_TAB_KEYS = ['rawdata', 'registerplate'];

function Dashboard({ coreApi }) {
  const { api, usePageState } = coreApi;
  // Folder changes need write on rawdata_manage.
  const canWrite = useCanWrite(coreApi);

  // The selected tab is remembered per user (survives leaving the page, a
  // reload and a logout) - see "usePageState" in docs/MFF-Core_module-core-api.md.
  // Key shape: <moduleId>.<page>.<what>. If the saved tab is no longer visible
  // to this user (access revoked), currentTab below falls back to the first
  // visible one without an error.
  const [activeTab, setActiveTab] = usePageState(`${manifest.id}.dashboard.tab`, 'rawdata', ALL_TAB_KEYS);

  // The Raw data tab: shown when core's page access allows it (pages rawdata /
  // rawdata_manage); the backend answers 403 otherwise. false = hidden, else
  // { canManage }.
  const [rawdata, setRawdata] = useState(null);
  // Register plate for imaging: shown when core's page access allows it
  // (pages registerplate / registerplate_staff); the backend answers 403 otherwise.
  const [plates, setPlates] = useState(null);

  useEffect(() => {
    api.get('/mx/rawdata/me')
      .then(res => setRawdata({ canManage: Boolean(res.data.canManage) }))
      .catch(() => setRawdata(false));
    api.get('/mx/plates/me')
      .then(() => setPlates(true))
      .catch(() => setPlates(false));
  }, [api]);

  if (rawdata === null || plates === null) return <div className="mff-loading">Loading...</div>;

  const visibleTabs = [];
  if (rawdata) visibleTabs.push({ key: 'rawdata', label: 'Raw data', component: RawDataTab });
  if (plates) visibleTabs.push({ key: 'registerplate', label: 'Register plate for imaging', component: RegisterPlateTab });

  const currentTab = visibleTabs.find(t => t.key === activeTab) || visibleTabs[0];
  if (!currentTab) return <div className="mff-loading">You don't have access to any tab in this module.</div>;
  const ActiveComponent = currentTab.component;

  return (
    <div>
      <div className="mff-tabs" role="tablist">
        {visibleTabs.map(tab => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={tab.key === currentTab.key}
            className="mff-tab"
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div>
        <ActiveComponent coreApi={coreApi} canManage={Boolean(rawdata && rawdata.canManage && canWrite('rawdata_manage'))} />
      </div>
    </div>
  );
}

export default Dashboard;
