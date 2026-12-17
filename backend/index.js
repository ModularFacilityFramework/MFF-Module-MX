// Module entry point. mff-core's auto-loader (App_backend/src/core/services/moduleLoader.js)
// requires this file and calls register(coreApi) once at startup - see docs/MFF-Core_module-core-api.md
// for the full coreApi contract. This file is the ONLY place this module talks to core.
const express = require('express');
const manifest = require('../module.manifest.json');
const createModulePool = require('./config/database');
const buildRawdataRouter = require('./routes/rawdataRoutes');
const buildPlateRouter = require('./routes/plateRoutes');
const registerDailyReport = require('./dailyReport');

module.exports = function register(coreApi) {
  const moduleApi = { ...coreApi, pool: createModulePool(coreApi) };
  const router = express.Router();
  router.use(buildRawdataRouter(moduleApi));
  router.use(buildPlateRouter(moduleApi));
  // MX's part of core's daily report; a fault here never stops the module.
  try {
    registerDailyReport(coreApi, moduleApi.pool);
  } catch (err) {
    console.error(`mx: daily report not registered: ${err.message}`);
  }
  return {
    router,
    moduleId: manifest.id,
    label: manifest.label,
    version: manifest.version
  };
};
