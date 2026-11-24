const mariadb = require('mariadb');

// This module's own database, own credentials. core provisions both at
// Install and keeps them in its one .env (App_backend/.env) as MODULE_MX_DB_*;
// coreApi.getModuleConfig() hands them back with that prefix stripped. This
// module never reads a file for config - see docs/MFF-Core_env-policy.md.
const REQUIRED_KEYS = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];

module.exports = function createModulePool(coreApi) {
  const config = coreApi.getModuleConfig();

  // Only missing if Install/Update did not provision the database. Throwing
  // makes core skip just this module and log the reason.
  const missing = REQUIRED_KEYS.filter(key => !config[key]);
  if (missing.length > 0) {
    throw new Error(`mx: database not provisioned, missing config: ${missing.join(', ')}. Run Install or Update for this module.`);
  }

  return mariadb.createPool({
    host: config.DB_HOST,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    connectionLimit: 5,
    bigIntAsNumber: true,
    insertIdAsNumber: true
  });
};
