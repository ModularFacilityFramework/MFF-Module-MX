// Raw data tab: display only. The scanner (guida-MX, run through Nucleo)
// reads mx_added_folders and writes every mx_rd_* table; this module only
// lists what it wrote, and lets managers add, remove and exclude folders.
// Table contract: backend/db/schema.sql (agreed with guida-mx).
//
// Pages (module.manifest.json): rawdata = see the tab; rawdata_manage = also
// add, remove and exclude folders. Writes are refused for calls made by
// another module or in the background; core already refuses them under
// "view as".
const express = require('express');

const MAX_PATH = 2048;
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

  async function canManage(user) {
    if (user && user.backgroundBy) return false;
    if (typeof coreApi.hasPage !== 'function') return true;
    return Boolean(await coreApi.hasPage(user, 'rawdata_manage'));
  }

  // What this user may do in the tab.
  router.get('/rawdata/me', read, async (req, res) => {
    try {
      res.json({ canManage: await canManage(req.user) });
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
    const ids = [...new Set(rows.flatMap(r => [r.added_by, r.removed_by]).filter(Boolean))];
    let names = {};
    if (ids.length && typeof coreApi.listUsers === 'function') {
      const users = await coreApi.listUsers();
      names = Object.fromEntries(users.filter(u => ids.includes(u.id)).map(u => [u.id, [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username]));
    }
    const folders = rows.map(r => ({
      ...r,
      enabled: Boolean(r.enabled),
      added_by_name: names[r.added_by] || null,
      removed_by_name: names[r.removed_by] || null
    }));
    res.json({ folders });
  }));

  router.post('/rawdata/folders', manage, (req, res) => withConn(res, 'add the folder', async conn => {
    const path = normalizePath(req.body && req.body.path);
    const role = req.body && req.body.role === 'exclude' ? 'exclude' : 'scan';
    const note = typeof (req.body && req.body.note) === 'string' ? req.body.note.trim().slice(0, 255) || null : null;
    if (!path) {
      return res.status(400).json({ error: 'Give an absolute folder path, such as /data/mx (not /, no "." or ".." parts).' });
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
      return res.status(same ? 200 : 201).json({ id, path, role, readded: Boolean(same) });
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  }));

  // Takes a folder (or an exclusion) off the list. Its records are kept and
  // come back if the folder is added again.
  router.delete('/rawdata/folders/:id', manage, (req, res) => withConn(res, 'remove the folder', async conn => {
    const id = toInt(req.params.id, 0);
    const result = await conn.query(
      'UPDATE mx_added_folders SET enabled = 0, removed_by = ?, removed_at = UTC_TIMESTAMP() WHERE id = ? AND enabled = 1',
      [req.user.id, id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'No such folder on the list.' });
    return res.json({ success: true });
  }));

  // ---- Datasets ------------------------------------------------------------

  const DATASET_COLUMNS = `ds.id, ds.folder_id, ds.dir_id, ds.year, ds.trip, ds.visit, ds.bag, ds.experiment, ds.in_archive,
    ds.n_files, ds.total_bytes, ds.n_series, ds.n_images, ds.formats,
    ${utc('ds.first_mtime')} AS first_mtime, ${utc('ds.last_mtime')} AS last_mtime,
    ds.scan_state, ds.scan_error, ${utc('ds.last_scan_at')} AS last_scan_at, ${utc('ds.gone_at')} AS gone_at,
    f.path AS folder_path, f.enabled AS folder_enabled, dd.path AS dir_path, dd.member_path AS dir_member_path`;

  router.get('/rawdata/datasets', read, (req, res) => withConn(res, 'list datasets', async conn => {
    const rows = await conn.query(
      `SET STATEMENT max_statement_time = ${QUERY_SECONDS} FOR
       SELECT ${DATASET_COLUMNS}
         FROM mx_rd_datasets ds JOIN mx_added_folders f ON f.id = ds.folder_id JOIN mx_rd_dirs dd ON dd.id = ds.dir_id
        ORDER BY ds.year DESC, ds.visit
        LIMIT ${DATASETS_LIMIT + 1}`
    );
    const truncated = rows.length > DATASETS_LIMIT;
    const datasets = rows.slice(0, DATASETS_LIMIT).map(r => ({ ...r, in_archive: Boolean(r.in_archive), folder_enabled: Boolean(r.folder_enabled) }));
    res.json({ datasets, truncated, limit: DATASETS_LIMIT });
  }));

  router.get('/rawdata/datasets/:id', read, (req, res) => withConn(res, 'read the dataset', async conn => {
    const id = toInt(req.params.id, 0);
    const [dataset] = await conn.query(
      `SELECT ${DATASET_COLUMNS} FROM mx_rd_datasets ds JOIN mx_added_folders f ON f.id = ds.folder_id JOIN mx_rd_dirs dd ON dd.id = ds.dir_id WHERE ds.id = ?`,
      [id]
    );
    if (!dataset) return res.status(404).json({ error: 'No such dataset.' });
    const series = await conn.query(
      `SELECT s.id, s.dir_id, s.prefix, s.run, s.format, s.first_image, s.last_image, s.image_count, s.total_bytes,
              ${utc('s.first_mtime')} AS first_mtime, ${utc('s.last_mtime')} AS last_mtime,
              ${utc('COALESCE(s.gone_at, d.gone_at)')} AS gone_at, d.path, d.member_path
         FROM mx_rd_series s JOIN mx_rd_dirs d ON d.id = s.dir_id
        WHERE s.dataset_id = ?`,
      [id]
    );
    return res.json({ dataset: { ...dataset, in_archive: Boolean(dataset.in_archive), folder_enabled: Boolean(dataset.folder_enabled) }, series });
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
    return res.json({
      dir,
      crumbs,
      subdirs,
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
    // its folder or its dataset has gone.
    if (req.query.includeGone !== '1') where.push('f.gone_at IS NULL AND d.gone_at IS NULL AND ds.gone_at IS NULL');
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
      files: rows.map(({ any_gone_at: goneAt, ...f }) => ({ ...f, gone_at: goneAt, is_archive: Boolean(f.is_archive) })),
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
