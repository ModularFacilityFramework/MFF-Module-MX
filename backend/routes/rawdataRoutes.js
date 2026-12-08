// Raw data tab: display only. The scanner (guida-MX, run through Nucleo)
// reads mx_added_folders and writes every mx_rd_* table; this module only
// lists what it wrote, and lets managers add, remove and exclude folders.
// Table contract: backend/db/schema.sql (agreed with guida-mx).
//
// Scans: Add folder and Rescan send guida-MX's "rawscan" task to Nucleo
// through core's coreApi.nucleo (core 0.1.242+, manifest nucleoTasks); this
// module never scans itself. One job per folder: the job key is
// mx:folder:<id>, and core returns the folder's unfinished job instead of
// starting a second one. Core keeps the jobs; the tab polls their state.
//
// Pages (module.manifest.json): rawdata = see the tab; rawdata_manage = also
// add, remove and exclude folders, and start or stop scans. Writes are refused for calls made by
// another module or in the background; core already refuses them under
// "view as".
const express = require('express');

const MAX_PATH = 2048;
// Folders may only be chosen at or below this place (user's rule, 30/11/2026):
// nothing above it is shown or accepted.
const FOLDER_ROOT = '/home';
const FILES_ALL_LIMIT = 20000;   // up to this many files a folder is sent whole and sorted in the browser
const FILES_PAGE_SIZE = 500;     // above it, the server sorts, filters and pages
const SEARCH_PAGE_SIZE = 200;
const SEARCH_COUNT_CAP = 100000;
const DATASETS_LIMIT = 50000;
const QUERY_SECONDS = 10;
const ER_STATEMENT_TIMEOUT = 1969;

// Every DATETIME is stored in UTC; send it as ISO text so the browser shows local time.
const utc = col => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%sZ')`;

// '/data//mx/' -> '/data/mx'. Returns null for anything that is not a plain absolute path.
function normalizePath(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  // eslint-disable-next-line no-control-regex
  if (!raw.startsWith('/') || /[\x00-\x1f\x7f]/.test(raw)) return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.some(p => p === '.' || p === '..')) return null;
  const path = '/' + parts.join('/');
  if (path === '/' || path.length > MAX_PATH) return null;
  return path;
}

// true when a is b or lies below it
const within = (a, b) => a === b || a.startsWith(b + '/');

function escapeLike(text) {
  return text.replace(/[\\%_]/g, ch => '\\' + ch);
}

// Gone folders the scanner has not finished marking. When a folder is removed
// from disk the scanner marks that folder at once, but what lies below it only
// after a complete scan of its added folder (it cannot read mx_rd_* rows).
// Until then a row counts as gone when such a folder is at or above it. These
// are the gone folders that still have a folder below them not marked gone;
// only added folders whose last scan was not complete can have any.
// g = { path, member_path }. Plain folder: member_path ''. Inside an archive:
// path is the archive's path, member_path '/' (its root) or '/...'.
function isAtOrBelow(g, path, memberPath) {
  const mp = memberPath || '';
  if (g.member_path === '') return path === g.path || path.startsWith(g.path + '/');
  if (path !== g.path) return false;
  if (g.member_path === '/') return mp !== '';
  return mp === g.member_path || mp.startsWith(g.member_path + '/');
}

// When the open gone folder above (path, memberPath) went, or null.
function goneAbove(open, path, memberPath) {
  const g = open.find(o => isAtOrBelow(o, path, memberPath));
  return g ? g.gone_at : null;
}

// SQL true when the folder row `alias` is at or below one of the open gone folders.
function atOrBelowSql(open, alias) {
  const parts = [];
  const params = [];
  for (const g of open) {
    if (g.member_path === '') {
      parts.push(`(${alias}.path = ? OR ${alias}.path LIKE ?)`);
      params.push(g.path, `${escapeLike(g.path)}/%`);
    } else if (g.member_path === '/') {
      parts.push(`(${alias}.path = ? AND ${alias}.member_path <> '')`);
      params.push(g.path);
    } else {
      parts.push(`(${alias}.path = ? AND (${alias}.member_path = ? OR ${alias}.member_path LIKE ?))`);
      params.push(g.path, g.member_path, `${escapeLike(g.member_path)}/%`);
    }
  }
  return { sql: parts.length ? `(${parts.join(' OR ')})` : 'FALSE', params };
}
const OPEN_GONE_LIMIT = 500;

const SCAN_APP = 'guidamx';
const SCAN_TASK = 'rawscan';
const scanKey = id => `mx:folder:${id}`;

const SCAN_REASONS = {
  not_available: 'This MFF has no connection to Nucleo (core 0.1.242 or later is needed).',
  not_configured: 'Scanning through Nucleo is not set up on this server.',
  unreachable: 'Nucleo cannot be reached just now.',
  refused: 'Nucleo refused the request.',
  not_found: 'Nucleo does not know this job.',
  invalid_params: 'Nucleo did not accept the request.',
  error: 'The request to Nucleo failed.'
};
// Answers of core's coreApi.serverFolders.check (core 0.1.244+).
const FOLDER_CHECK = {
  invalid: 'This is not a folder that can be added.',
  not_found: 'This folder does not exist on the server.',
  denied: 'This folder cannot be used (not readable, a link, hidden or excluded).',
  timeout: 'The server took too long to look at this folder. Try again.',
  busy: 'The server is busy. Try again.',
  error: 'The folder could not be checked.'
};

function scanErrorText(result) {
  const base = SCAN_REASONS[result && result.reason] || SCAN_REASONS.error;
  return result && result.error ? `${base} (${result.error})` : base;
}

// A real job from core (an unreachable Nucleo may give null or {}).
const isJob = job => Boolean(job && typeof job === 'object' && job.jobId);

// The parts of core's job object the tab shows. requestedBy is an MFF user id;
// names maps ids to display names (a deleted user's id may match nobody).
// stale is set by core on an unfinished job whose state is the last known one.
function publicJob(job, names) {
  if (!isJob(job)) return null;
  const byId = job.requestedBy === null || job.requestedBy === undefined ? null : Number(job.requestedBy);
  return {
    jobId: job.jobId,
    state: job.state,
    finished: Boolean(job.finished),
    createdAt: job.createdAt || null,
    startedAt: job.startedAt || null,
    finishedAt: job.finishedAt || null,
    error: job.error || null,
    progress: job.progress || null,
    requestedById: byId,
    requestedBy: byId !== null && names ? names[byId] || null : null,
    stale: Boolean(job.stale)
  };
}

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

module.exports = function buildRouter(coreApi) {
  const router = express.Router();
  const read = [coreApi.authenticateToken, coreApi.requirePage(['rawdata', 'rawdata_manage'])];
  const manage = [coreApi.authenticateToken, coreApi.requirePage('rawdata_manage'), refuseIndirect];

  function refuseIndirect(req, res, next) {
    if (req.delegatedFrom || (req.user && req.user.backgroundBy)) {
      return res.status(403).json({ error: 'Folders can only be changed by a person in the MX Raw data tab.' });
    }
    return next();
  }

  // See isAtOrBelow above. Uses the folder_id and parent_id indexes.
  function openGoneDirs(conn) {
    return conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
       SELECT g.path, g.member_path, ${utc('g.gone_at')} AS gone_at
         FROM mx_added_folders a JOIN mx_rd_dirs g ON g.folder_id = a.id
        WHERE a.scan_state <> 'ok' AND g.gone_at IS NOT NULL
          AND EXISTS (SELECT 1 FROM mx_rd_dirs c WHERE c.parent_id = g.id AND c.gone_at IS NULL)
        ORDER BY g.gone_at, g.id
        LIMIT ${OPEN_GONE_LIMIT}`
    );
  }

  async function withConn(res, what, fn) {
    let conn;
    try {
      conn = await coreApi.pool.getConnection();
      return await fn(conn);
    } catch (err) {
      if (err && err.errno === ER_STATEMENT_TIMEOUT) {
        return res.status(422).json({ error: 'This took the database too long. Please narrow it down.' });
      }
      return res.status(500).json({ error: `Failed to ${what}`, message: err.message });
    } finally {
      if (conn) conn.release();
    }
  }

  const nucleoReady = () => Boolean(coreApi.nucleo && typeof coreApi.nucleo.submit === 'function');
  // Core's shared server-folder browser (core 0.1.244+): lists /home as the
  // MFF server sees it, never links or hidden folders.
  const foldersReady = () => Boolean(coreApi.serverFolders && typeof coreApi.serverFolders.route === 'function' && typeof coreApi.serverFolders.check === 'function');

  // Excluded places are never shown in the folder browser.
  async function excludedPaths() {
    let conn;
    try {
      conn = await coreApi.pool.getConnection();
      const rows = await conn.query("SELECT path FROM mx_added_folders WHERE role = 'exclude' AND enabled = 1");
      return rows.map(r => r.path);
    } finally {
      if (conn) conn.release();
    }
  }

  if (foldersReady()) {
    router.get('/rawdata/server-folders', coreApi.authenticateToken, refuseIndirect,
      coreApi.serverFolders.route('rawdata_manage', { exclude: () => excludedPaths() }));
  }

  // Never throws (core's helper does not either).
  async function requestScan(folder, user) {
    if (!nucleoReady()) return { ok: false, reason: 'not_available' };
    try {
      return await coreApi.nucleo.submit({
        app: SCAN_APP, task: SCAN_TASK, params: { folder_id: folder.id },
        key: scanKey(folder.id), title: folder.path, requestedBy: user
      });
    } catch (err) {
      return { ok: false, reason: 'error', error: err.message };
    }
  }

  function scanAnswer(result) {
    if (result.ok) return { ok: true, alreadyRunning: Boolean(result.alreadyRunning), job: publicJob(result.job) };
    // A failed submit that has a job may still have started: the tab follows it.
    return { ok: false, reason: result.reason || 'error', error: scanErrorText(result), job: publicJob(result.job) };
  }

  // When core's reply has `jobs` (also when Nucleo could not be asked), it
  // comes from core's own table: null = core has no job for that folder, and
  // unfinished jobs Nucleo could not confirm are marked stale. A reply without
  // `jobs` (call refused, core failure) tells nothing: known is false.
  async function latestJobs(ids) {
    if (!nucleoReady() || !ids.length) return { available: nucleoReady(), ok: nucleoReady(), known: true, jobs: {} };
    let r;
    try {
      r = await coreApi.nucleo.latest(ids.map(scanKey));
    } catch (err) {
      r = { ok: false, reason: 'error', error: err.message };
    }
    const known = Boolean(r && r.jobs && typeof r.jobs === 'object');
    const jobs = known ? Object.fromEntries(Object.entries(r.jobs).filter(([, job]) => isJob(job))) : {};
    const ok = Boolean(r && r.ok);
    return { available: true, ok, known, jobs, reason: ok ? null : (r && r.reason) || 'error', error: ok ? null : scanErrorText(r) };
  }

  async function cancelActive(folderId, user) {
    const latest = await latestJobs([folderId]);
    const job = latest.jobs[scanKey(folderId)];
    if (!job && !latest.known) return { ok: false, reason: latest.reason, error: latest.error };
    if (!job || job.finished) return null;
    try {
      return await coreApi.nucleo.cancel(job.jobId, { requestedBy: user });
    } catch (err) {
      return { ok: false, reason: 'error', error: err.message };
    }
  }

  // Write on rawdata_manage (core v0.1.328 levels; an older core ignores the
  // level and answers whether the page is held). The manage routes enforce the
  // same through requirePage, which asks write for anything but GET.
  async function canManage(user) {
    if (user && user.backgroundBy) return false;
    if (typeof coreApi.hasPage !== 'function') return true;
    return Boolean(await coreApi.hasPage(user, 'rawdata_manage', { level: 'write' }));
  }

  // What this user may do in the tab.
  router.get('/rawdata/me', read, async (req, res) => {
    try {
      res.json({ canManage: await canManage(req.user), folderPicker: foldersReady() });
    } catch (err) {
      res.status(500).json({ error: 'Failed to check access', message: err.message });
    }
  });

  // Scanner state written by the scanner (key/value).
  router.get('/rawdata/state', read, (req, res) => withConn(res, 'read the scanner state', async conn => {
    const rows = await conn.query(`SELECT k, v, ${utc('updated_at')} AS updated_at FROM mx_rd_state ORDER BY k`);
    res.json({ state: rows, now: new Date().toISOString() });
  }));

  // ---- Folders -------------------------------------------------------------

  router.get('/rawdata/folders', read, (req, res) => withConn(res, 'list folders', async conn => {
    const rows = await conn.query(
      `SELECT id, path, role, enabled, note, added_by, ${utc('added_at')} AS added_at,
              removed_by, ${utc('removed_at')} AS removed_at, scan_state,
              ${utc('scan_started_at')} AS scan_started_at, ${utc('scan_finished_at')} AS scan_finished_at, scan_error
         FROM mx_added_folders ORDER BY path`
    );
    const latest = await latestJobs(rows.filter(r => r.enabled && r.role === 'scan').map(r => r.id));
    const jobUserIds = Object.values(latest.jobs).map(j => j.requestedBy).filter(id => id !== null && id !== undefined).map(Number);
    const ids = [...new Set([...rows.flatMap(r => [r.added_by, r.removed_by]), ...jobUserIds].filter(Boolean))];
    let names = {};
    if (ids.length && typeof coreApi.listUsers === 'function') {
      const users = await coreApi.listUsers();
      names = Object.fromEntries(users.filter(u => ids.includes(u.id)).map(u => [u.id, [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username]));
    }
    const folders = rows.map(r => {
      const scanned = r.enabled && r.role === 'scan';
      const job = scanned ? publicJob(latest.jobs[scanKey(r.id)], names) : null;
      return {
        ...r,
        enabled: Boolean(r.enabled),
        added_by_name: names[r.added_by] || null,
        removed_by_name: names[r.removed_by] || null,
        job,
        // Core's reply told nothing about this folder's scan (the tab keeps what it showed).
        jobUnknown: Boolean(scanned && !latest.known)
      };
    });
    res.json({
      folders,
      scanning: {
        available: latest.available,
        stale: folders.some(f => f.job && f.job.stale),
        error: latest.available ? latest.error : SCAN_REASONS.not_available
      }
    });
  }));

  router.post('/rawdata/folders', manage, (req, res) => withConn(res, 'add the folder', async conn => {
    let path = normalizePath(req.body && req.body.path);
    const role = req.body && req.body.role === 'exclude' ? 'exclude' : 'scan';
    const note = typeof (req.body && req.body.note) === 'string' ? req.body.note.trim().slice(0, 255) || null : null;
    if (!path) {
      return res.status(400).json({ error: `Give an absolute folder path inside ${FOLDER_ROOT}, such as ${FOLDER_ROOT}/mx (no "." or ".." parts).` });
    }
    if (!within(path, FOLDER_ROOT)) {
      return res.status(400).json({ error: `Only folders inside ${FOLDER_ROOT} can be added.` });
    }
    if (path === FOLDER_ROOT) {
      return res.status(400).json({ error: `Choose a folder inside ${FOLDER_ROOT}, not all of ${FOLDER_ROOT}.` });
    }
    // A folder to scan must be a real folder on the server: core checks it
    // (no links, nothing hidden or excluded) and gives the path to store.
    // Exclusions stay typed paths, since they may point inside an archive.
    if (role === 'scan' && foldersReady()) {
      const checked = await coreApi.serverFolders.check(path, { exclude: await excludedPaths() });
      if (!checked || !checked.ok) {
        const reason = (checked && checked.reason) || 'error';
        const status = reason === 'timeout' || reason === 'busy' ? 503 : 400;
        return res.status(status).json({ error: `${path}: ${FOLDER_CHECK[reason] || FOLDER_CHECK.error}`, reason });
      }
      path = checked.path;
      if (!within(path, FOLDER_ROOT) || path === FOLDER_ROOT) {
        return res.status(400).json({ error: `Only folders inside ${FOLDER_ROOT} can be added.` });
      }
    }

    await conn.beginTransaction();
    try {
      const rows = await conn.query('SELECT id, path, role, enabled FROM mx_added_folders FOR UPDATE');
      const active = rows.filter(r => r.enabled);
      const same = rows.find(r => r.path === path);
      if (same && same.enabled) {
        await conn.rollback();
        return res.status(409).json({ error: `${path} is already listed (${same.role === 'exclude' ? 'excluded' : 'scanned'}).` });
      }
      if (role === 'scan') {
        const excluded = active.find(r => r.role === 'exclude' && within(path, r.path));
        if (excluded) {
          await conn.rollback();
          return res.status(409).json({ error: `${path} is excluded (by ${excluded.path}).` });
        }
        const overlap = active.find(r => r.role === 'scan' && (within(path, r.path) || within(r.path, path)));
        if (overlap) {
          await conn.rollback();
          return res.status(409).json({ error: `${path} overlaps the scanned folder ${overlap.path}. Folders may not lie inside each other.` });
        }
      }

      let id;
      if (same) {
        await conn.query(
          `UPDATE mx_added_folders SET enabled = 1, role = ?, note = ?, added_by = ?, added_at = UTC_TIMESTAMP(),
                  removed_by = NULL, removed_at = NULL WHERE id = ?`,
          [role, note, req.user.id, same.id]
        );
        id = same.id;
      } else {
        const result = await conn.query(
          'INSERT INTO mx_added_folders (path, role, note, added_by, added_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())',
          [path, role, note, req.user.id]
        );
        id = Number(result.insertId);
      }
      await conn.commit();
      const scan = role === 'scan' ? scanAnswer(await requestScan({ id, path }, req.user)) : null;
      return res.status(same ? 200 : 201).json({ id, path, role, readded: Boolean(same), scan });
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  }));

  // Takes a folder (or an exclusion) off the list. Its records are kept and
  // come back if the folder is added again.
  // A scan still running for it is stopped first.
  router.delete('/rawdata/folders/:id', manage, (req, res) => withConn(res, 'remove the folder', async conn => {
    const id = toInt(req.params.id, 0);
    const [folder] = await conn.query('SELECT id, role FROM mx_added_folders WHERE id = ? AND enabled = 1', [id]);
    if (!folder) return res.status(404).json({ error: 'No such folder on the list.' });
    const cancel = folder.role === 'scan' ? await cancelActive(id, req.user) : null;
    await conn.query(
      'UPDATE mx_added_folders SET enabled = 0, removed_by = ?, removed_at = UTC_TIMESTAMP() WHERE id = ? AND enabled = 1',
      [req.user.id, id]
    );
    return res.json({
      success: true,
      scanStopped: Boolean(cancel && cancel.ok),
      scanStopError: cancel && !cancel.ok ? scanErrorText(cancel) : null
    });
  }));

  // Rescan: ask Nucleo for a new scan of one folder. While the folder's last
  // job is unfinished, that job is returned instead (alreadyRunning).
  router.post('/rawdata/folders/:id/scan', manage, (req, res) => withConn(res, 'request a scan', async conn => {
    const id = toInt(req.params.id, 0);
    const [folder] = await conn.query("SELECT id, path FROM mx_added_folders WHERE id = ? AND enabled = 1 AND role = 'scan'", [id]);
    if (!folder) return res.status(404).json({ error: 'No such scanned folder on the list.' });
    const answer = scanAnswer(await requestScan(folder, req.user));
    if (answer.ok) return res.json(answer);
    const status = answer.reason === 'not_available' || answer.reason === 'not_configured' || answer.reason === 'unreachable' ? 503 : 502;
    return res.status(status).json(answer);
  }));

  // Stop the folder's unfinished scan.
  router.post('/rawdata/folders/:id/scan/cancel', manage, (req, res) => withConn(res, 'stop the scan', async conn => {
    const id = toInt(req.params.id, 0);
    const [folder] = await conn.query("SELECT id FROM mx_added_folders WHERE id = ? AND role = 'scan'", [id]);
    if (!folder) return res.status(404).json({ error: 'No such scanned folder on the list.' });
    if (!nucleoReady()) return res.status(503).json({ error: SCAN_REASONS.not_available });
    const result = await cancelActive(id, req.user);
    if (!result) return res.status(409).json({ error: 'No scan is running for this folder.' });
    if (!result.ok) return res.status(502).json({ error: scanErrorText(result) });
    return res.json({ ok: true, job: publicJob(result.job) });
  }));

  // ---- Datasets ------------------------------------------------------------

  const DATASET_COLUMNS = `ds.id, ds.folder_id, ds.dir_id, ds.year, ds.trip, ds.visit, ds.bag, ds.experiment, ds.in_archive,
    ds.n_files, ds.total_bytes, ds.n_series, ds.n_images, ds.formats,
    ${utc('ds.first_mtime')} AS first_mtime, ${utc('ds.last_mtime')} AS last_mtime,
    ds.scan_state, ds.scan_error, ${utc('ds.last_scan_at')} AS last_scan_at, ${utc('COALESCE(ds.gone_at, dd.gone_at)')} AS gone_at,
    f.path AS folder_path, f.enabled AS folder_enabled, dd.path AS dir_path, dd.member_path AS dir_member_path`;

  // A dataset has gone when it, its folder or an open gone folder above it has.
  const datasetOut = (r, open) => ({
    ...r,
    gone_at: r.gone_at || goneAbove(open, r.dir_path, r.dir_member_path),
    in_archive: Boolean(r.in_archive),
    folder_enabled: Boolean(r.folder_enabled)
  });

  router.get('/rawdata/datasets', read, (req, res) => withConn(res, 'list datasets', async conn => {
    const open = await openGoneDirs(conn);
    const rows = await conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
       SELECT ${DATASET_COLUMNS}
         FROM mx_rd_datasets ds JOIN mx_added_folders f ON f.id = ds.folder_id JOIN mx_rd_dirs dd ON dd.id = ds.dir_id
        ORDER BY ds.year DESC, ds.visit
        LIMIT ${DATASETS_LIMIT + 1}`
    );
    const truncated = rows.length > DATASETS_LIMIT;
    const datasets = rows.slice(0, DATASETS_LIMIT).map(r => datasetOut(r, open));
    res.json({ datasets, truncated, limit: DATASETS_LIMIT });
  }));

  router.get('/rawdata/datasets/:id', read, (req, res) => withConn(res, 'read the dataset', async conn => {
    const id = toInt(req.params.id, 0);
    const [dataset] = await conn.query(
      `SELECT ${DATASET_COLUMNS} FROM mx_rd_datasets ds JOIN mx_added_folders f ON f.id = ds.folder_id JOIN mx_rd_dirs dd ON dd.id = ds.dir_id WHERE ds.id = ?`,
      [id]
    );
    if (!dataset) return res.status(404).json({ error: 'No such dataset.' });
    const open = await openGoneDirs(conn);
    const series = await conn.query(
      `SELECT s.id, s.dir_id, s.prefix, s.run, s.format, s.first_image, s.last_image, s.image_count, s.total_bytes,
              ${utc('s.first_mtime')} AS first_mtime, ${utc('s.last_mtime')} AS last_mtime,
              ${utc('COALESCE(s.gone_at, d.gone_at)')} AS gone_at, d.path, d.member_path
         FROM mx_rd_series s JOIN mx_rd_dirs d ON d.id = s.dir_id
        WHERE s.dataset_id = ?`,
      [id]
    );
    return res.json({
      dataset: datasetOut(dataset, open),
      series: series.map(s => ({ ...s, gone_at: s.gone_at || goneAbove(open, s.path, s.member_path) }))
    });
  }));

  // ---- One folder at a time --------------------------------------------------

  const DIR_COLUMNS = `d.id, d.folder_id, d.parent_id, d.dataset_id, d.archive_file_id, d.path, d.member_path, d.name, d.depth,
    ${utc('d.mtime')} AS mtime, d.n_files, d.n_dirs, d.bytes, d.total_files, d.total_bytes, d.read_error,
    ${utc('d.last_seen_at')} AS last_seen_at, ${utc('d.gone_at')} AS gone_at`;
  const FILE_COLUMNS = `f.id, f.dir_id, f.name, f.size, ${utc('f.mtime')} AS mtime, f.kind, f.format, f.is_archive, f.series_id,
    ${utc('f.gone_at')} AS gone_at`;
  const FILE_SORTS = { name: 'f.name', size: 'f.size', mtime: 'f.mtime', kind: 'f.kind' };

  router.get('/rawdata/dirs/:id', read, (req, res) => withConn(res, 'list the folder', async conn => {
    const id = toInt(req.params.id, 0);
    const [dir] = await conn.query(`SELECT ${DIR_COLUMNS} FROM mx_rd_dirs d WHERE d.id = ?`, [id]);
    if (!dir) return res.status(404).json({ error: 'No such folder.' });
    const open = await openGoneDirs(conn);
    const withGone = d => ({ ...d, gone_at: d.gone_at || goneAbove(open, d.path, d.member_path) });

    // Path back to the added folder (depth is small; stop on a loop or after 64 steps).
    const crumbs = [];
    const seen = new Set([dir.id]);
    let parentId = dir.parent_id;
    while (parentId && crumbs.length < 64 && !seen.has(parentId)) {
      seen.add(parentId);
      const [p] = await conn.query(`SELECT id, parent_id, name, path, member_path, ${utc('gone_at')} AS gone_at FROM mx_rd_dirs WHERE id = ?`, [parentId]);
      if (!p) break;
      crumbs.unshift({ id: p.id, name: p.name, path: p.path, member_path: p.member_path, gone_at: p.gone_at });
      parentId = p.parent_id;
    }

    const subdirs = await conn.query(`SELECT ${DIR_COLUMNS} FROM mx_rd_dirs d WHERE d.parent_id = ?`, [id]);
    const [{ total }] = await conn.query('SELECT COUNT(*) AS total FROM mx_rd_files WHERE dir_id = ?', [id]);
    const fileTotal = Number(total);

    const serverPaged = fileTotal > FILES_ALL_LIMIT;
    let files;
    let matched = fileTotal;
    let page = 0;
    if (!serverPaged) {
      files = await conn.query(`SELECT ${FILE_COLUMNS} FROM mx_rd_files f WHERE f.dir_id = ?`, [id]);
    } else {
      const sortCol = FILE_SORTS[req.query.sort] || 'f.name';
      const direction = req.query.direction === 'desc' ? 'DESC' : 'ASC';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const where = q ? 'f.dir_id = ? AND f.name LIKE ?' : 'f.dir_id = ?';
      const params = q ? [id, `%${escapeLike(q)}%`] : [id];
      if (q) {
        const [{ n }] = await conn.query(`SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR SELECT COUNT(*) AS n FROM mx_rd_files f WHERE ${where}`, params);
        matched = Number(n);
      }
      const pages = Math.max(1, Math.ceil(matched / FILES_PAGE_SIZE));
      page = Math.min(toInt(req.query.page, 0), pages - 1);
      files = await conn.query(
        `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
         SELECT ${FILE_COLUMNS} FROM mx_rd_files f WHERE ${where}
          ORDER BY ${sortCol} IS NULL, ${sortCol} ${direction}, f.id
          LIMIT ${FILES_PAGE_SIZE} OFFSET ${page * FILES_PAGE_SIZE}`,
        params
      );
    }
    // Files inside a gone folder: the tab shows them gone from dir and crumbs.
    return res.json({
      dir: withGone(dir),
      crumbs: crumbs.map(withGone),
      subdirs: subdirs.map(withGone),
      files: files.map(f => ({ ...f, is_archive: Boolean(f.is_archive) })),
      fileTotal,
      matched,
      serverPaged,
      page,
      pageSize: serverPaged ? FILES_PAGE_SIZE : fileTotal
    });
  }));

  // ---- Search files ----------------------------------------------------------

  router.get('/rawdata/search', read, (req, res) => withConn(res, 'search files', async conn => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const year = toInt(req.query.year, 0);
    if (q.length < 2 && !kind) return res.status(400).json({ error: 'Type at least 2 characters of a name, or choose a kind.' });

    const where = [];
    const params = [];
    if (q) { where.push('(f.name LIKE ? OR ds.visit LIKE ?)'); params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`); }
    if (kind) { where.push('f.kind = ?'); params.push(kind); }
    if (year) { where.push('ds.year = ?'); params.push(year); }
    // The scanner marks a gone folder, not every file below it: a file counts as gone when it,
    // its folder, its dataset or an open gone folder above it has gone.
    const open = await openGoneDirs(conn);
    if (req.query.includeGone !== '1') {
      where.push('f.gone_at IS NULL AND d.gone_at IS NULL AND ds.gone_at IS NULL');
      if (open.length) {
        const below = atOrBelowSql(open, 'd');
        where.push(`NOT ${below.sql}`);
        params.push(...below.params);
      }
    }
    const from = `FROM mx_rd_files f JOIN mx_rd_dirs d ON d.id = f.dir_id LEFT JOIN mx_rd_datasets ds ON ds.id = f.dataset_id
                  WHERE ${where.join(' AND ')}`;

    const [{ n }] = await conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
       SELECT COUNT(*) AS n FROM (SELECT 1 ${from} LIMIT ${SEARCH_COUNT_CAP + 1}) t`,
      params
    );
    const count = Number(n);
    const pages = Math.max(1, Math.ceil(Math.min(count, SEARCH_COUNT_CAP) / SEARCH_PAGE_SIZE));
    const page = Math.min(toInt(req.query.page, 0), pages - 1);
    const rows = await conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
       SELECT ${FILE_COLUMNS}, ${utc('COALESCE(f.gone_at, d.gone_at, ds.gone_at)')} AS any_gone_at,
              d.path, d.member_path, ds.id AS dataset_id, ds.visit, ds.year
       ${from}
       ORDER BY f.name, f.id
       LIMIT ${SEARCH_PAGE_SIZE} OFFSET ${page * SEARCH_PAGE_SIZE}`,
      params
    );
    return res.json({
      files: rows.map(({ any_gone_at: goneAt, ...f }) => ({
        ...f, gone_at: goneAt || goneAbove(open, f.path, f.member_path), is_archive: Boolean(f.is_archive)
      })),
      count: Math.min(count, SEARCH_COUNT_CAP),
      capped: count > SEARCH_COUNT_CAP,
      page,
      pages,
      pageSize: SEARCH_PAGE_SIZE
    });
  }));

  router.get('/rawdata/kinds', read, (req, res) => withConn(res, 'list file kinds', async conn => {
    const rows = await conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR SELECT DISTINCT kind FROM mx_rd_files ORDER BY kind`
    );
    res.json({ kinds: rows.map(r => r.kind) });
  }));

  return router;
};

module.exports.normalizePath = normalizePath;
module.exports.FOLDER_ROOT = FOLDER_ROOT;
module.exports.isAtOrBelow = isAtOrBelow;
module.exports.atOrBelowSql = atOrBelowSql;
