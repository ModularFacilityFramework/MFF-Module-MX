// Register plate for imaging. A person asks for one or more crystallization
// plates for an MFF project; staff accept or decline the request and give
// each plate its barcode once it is set up; for each barcode MX asks
// CrystalEye to link the plate to the project (backend/services/crystaleye.js).
//
// Pages (module.manifest.json):
//   registerplate        ask for plates in a project with write access, see the
//                        requests of projects one can read, cancel one's own
//                        request while it is still "requested";
//   registerplate_staff  see and handle every request.
// Calls made by another module or in the background change nothing; core
// already refuses changes under "view as".
const express = require('express');
const buildCrystaleye = require('../services/crystaleye');

const MAX_PLATES = 24;
const MAX_TEXT = 4000;
// Letters, digits, dots, dashes, underscores, with at least one letter or
// digit: a barcode goes into CrystalEye's URL path when a link is removed, so
// "." or ".." must never be one.
const BARCODE_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,64}$/;
const STATES = ['requested', 'accepted', 'set_up', 'declined', 'cancelled'];
const OPEN_STATES = ['requested', 'accepted'];

const utc = col => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%sZ')`;

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function text(value, max) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

const REQUEST_COLUMNS = `r.id, r.project_id, r.project_number, r.project_title, r.requested_by, ${utc('r.requested_at')} AS requested_at,
  r.format_id, r.format_name, r.screen_id, r.screen_name, r.screen_folder, r.screen_other, r.plates_requested, r.notes, r.state, r.staff_note,
  r.decided_by, ${utc('r.decided_at')} AS decided_at, r.decline_reason, ${utc('r.updated_at')} AS updated_at`;

module.exports = function buildRouter(coreApi) {
  const router = express.Router();
  const crystaleye = buildCrystaleye(coreApi);

  function refuseIndirect(req, res, next) {
    if (req.delegatedFrom || (req.user && req.user.backgroundBy)) {
      return res.status(403).json({ error: 'Plate requests can only be changed by a person in the MX tab.' });
    }
    return next();
  }
  const read = [coreApi.authenticateToken, coreApi.requirePage(['registerplate', 'registerplate_staff'])];
  const ask = [coreApi.authenticateToken, coreApi.requirePage(['registerplate', 'registerplate_staff']), refuseIndirect];
  const staff = [coreApi.authenticateToken, coreApi.requirePage('registerplate_staff'), refuseIndirect];

  // Page levels (core v0.1.328): read lets staff see every request, write lets
  // them act. requirePage asks write for anything but GET, so the staff routes
  // need write; isStaff (read) only widens what can be seen. An older core
  // ignores the level and answers whether the page is held.
  async function isStaff(user) {
    if (!user || user.backgroundBy) return false;
    if (typeof coreApi.hasPage !== 'function') return false;
    return Boolean(await coreApi.hasPage(user, 'registerplate_staff'));
  }
  async function hasWrite(user, pageKey) {
    if (!user || user.backgroundBy) return false;
    if (typeof coreApi.hasPage !== 'function') return pageKey === 'registerplate';
    return Boolean(await coreApi.hasPage(user, pageKey, { level: 'write' }));
  }

  async function projectAccess(user, projectId) {
    if (!coreApi.projects || typeof coreApi.projects.access !== 'function') return { ok: false, can_read: false, can_write: false, project: null };
    try {
      return (await coreApi.projects.access(user, projectId)) || { ok: false };
    } catch (err) {
      return { ok: false, can_read: false, can_write: false, project: null };
    }
  }

  async function names(ids) {
    const wanted = [...new Set(ids.filter(id => id !== null && id !== undefined).map(Number))];
    if (!wanted.length || typeof coreApi.listUsers !== 'function') return {};
    const users = await coreApi.listUsers();
    return Object.fromEntries(users.filter(u => wanted.includes(u.id))
      .map(u => [u.id, [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username]));
  }

  async function notify(userIds, message) {
    if (typeof coreApi.notify !== 'function' || !userIds.length) return;
    try {
      await coreApi.notify(userIds, message);
    } catch (err) {
      // never blocks the request itself
    }
  }

  async function staffIds() {
    if (typeof coreApi.listPageUsers !== 'function') return [];
    try {
      // Only staff who can act (write, core v0.1.329; an older core ignores the level).
      return (await coreApi.listPageUsers('registerplate_staff', { level: 'write' })).map(u => u.id);
    } catch (err) {
      return [];
    }
  }

  async function withConn(res, what, fn) {
    let conn;
    try {
      conn = await coreApi.pool.getConnection();
      return await fn(conn);
    } catch (err) {
      if (err && err.errno === 1062) return res.status(409).json({ error: 'That barcode is already given to another plate.' });
      return res.status(500).json({ error: `Failed to ${what}`, message: err.message });
    } finally {
      if (conn) conn.release();
    }
  }

  async function event(conn, requestId, userId, action, detail) {
    await conn.query('INSERT INTO mx_plate_request_events (request_id, at, by_user, action, detail) VALUES (?, UTC_TIMESTAMP(), ?, ?, ?)',
      [requestId, userId || null, action, detail || null]);
  }

  // Requests with their plates and display names.
  async function decorate(conn, rows) {
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    const plates = await conn.query(
      `SELECT id, request_id, plate_no, barcode, set_up_by, ${utc('set_up_at')} AS set_up_at, link_state, link_error
         FROM mx_plate_request_plates WHERE request_id IN (?) ORDER BY plate_no`, [ids]);
    const who = await names([...rows.flatMap(r => [r.requested_by, r.decided_by]), ...plates.map(p => p.set_up_by)]);
    return rows.map(r => {
      const own = plates.filter(p => p.request_id === r.id).map(p => ({ ...p, set_up_by_name: who[p.set_up_by] || null }));
      return {
        ...r,
        screen_other: Boolean(r.screen_other),
        requested_by_name: who[r.requested_by] || null,
        decided_by_name: who[r.decided_by] || null,
        plates: own,
        plates_set_up: own.length
      };
    });
  }

  // The request, if this user may see it: staff, or read access to its project.
  async function loadVisible(conn, req, id) {
    const [row] = await conn.query(`SELECT ${REQUEST_COLUMNS} FROM mx_plate_requests r WHERE r.id = ?`, [id]);
    if (!row) return { status: 404 };
    const staffUser = await isStaff(req.user);
    if (!staffUser) {
      const access = await projectAccess(req.user, row.project_id);
      if (!access.can_read) return { status: 404 };
    }
    return { row, staffUser };
  }

  // ---- What this user may do -------------------------------------------------

  router.get('/plates/me', read, async (req, res) => {
    try {
      const staffUser = await isStaff(req.user);
      const staffAct = await hasWrite(req.user, 'registerplate_staff');
      const canAsk = staffAct || await hasWrite(req.user, 'registerplate');
      res.json({ canAsk, isStaff: staffUser, staffCanAct: staffAct, projects: Boolean(coreApi.projects && coreApi.projects.access) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to check access', message: err.message });
    }
  });

  // Plate formats and screens for the form (CrystalEye's lists).
  router.get('/plates/options', read, async (req, res) => {
    res.json(await crystaleye.options(req));
  });

  // ---- Lists ------------------------------------------------------------------

  // The requests of one project (read access to it, or staff).
  router.get('/plates/requests', read, (req, res) => withConn(res, 'list requests', async conn => {
    const projectId = text(req.query.projectId, 64);
    if (!projectId) return res.status(400).json({ error: 'Choose a project.' });
    if (!(await isStaff(req.user))) {
      const access = await projectAccess(req.user, projectId);
      if (!access.can_read) return res.status(403).json({ error: 'You cannot see this project.' });
    }
    const rows = await conn.query(`SELECT ${REQUEST_COLUMNS} FROM mx_plate_requests r WHERE r.project_id = ? ORDER BY r.id DESC`, [projectId]);
    return res.json({ requests: await decorate(conn, rows) });
  }));

  // Staff: every request (open ones, or all).
  router.get('/plates/requests/all', staff, (req, res) => withConn(res, 'list requests', async conn => {
    const all = req.query.state === 'all';
    const rows = await conn.query(
      `SELECT ${REQUEST_COLUMNS} FROM mx_plate_requests r ${all ? '' : "WHERE r.state IN ('requested','accepted')"} ORDER BY r.id DESC LIMIT 5000`);
    return res.json({ requests: await decorate(conn, rows) });
  }));

  router.get('/plates/requests/:id', read, (req, res) => withConn(res, 'read the request', async conn => {
    const found = await loadVisible(conn, req, toInt(req.params.id, 0));
    if (!found.row) return res.status(404).json({ error: 'No such request.' });
    const [request] = await decorate(conn, [found.row]);
    const events = await conn.query(
      `SELECT id, ${utc('at')} AS at, by_user, action, detail FROM mx_plate_request_events WHERE request_id = ? ORDER BY id`, [request.id]);
    const who = await names(events.map(e => e.by_user));
    return res.json({
      request,
      events: events.map(e => ({ ...e, by_name: who[e.by_user] || null })),
      isStaff: found.staffUser,
      staffCanAct: found.staffUser && await hasWrite(req.user, 'registerplate_staff')
    });
  }));

  // ---- Asking -------------------------------------------------------------------

  router.post('/plates/requests', ask, (req, res) => withConn(res, 'save the request', async conn => {
    const body = req.body || {};
    const projectId = text(body.projectId, 64);
    const formatName = text(body.format && body.format.name, 255);
    const formatId = text(body.format && body.format.id !== undefined && body.format.id !== null ? String(body.format.id) : null, 64);
    const screenOther = Boolean(body.screen && body.screen.other);
    const screenName = text(body.screen && body.screen.name, 255);
    const screenId = screenOther ? null : text(body.screen && body.screen.id !== undefined && body.screen.id !== null ? String(body.screen.id) : null, 64);
    const screenFolder = screenOther ? null : text(body.screen && body.screen.folder, 255);
    const screenLabel = screenFolder ? `${screenName} (${screenFolder})` : screenName;
    const plates = toInt(body.plates, 0);
    const notes = text(body.notes, MAX_TEXT);
    if (!projectId) return res.status(400).json({ error: 'Choose a project.' });
    if (!formatName) return res.status(400).json({ error: 'Choose a plate format.' });
    if (!screenName) return res.status(400).json({ error: screenOther ? 'Describe the screen (other / optimisation).' : 'Choose a screen.' });
    if (plates < 1 || plates > MAX_PLATES) return res.status(400).json({ error: `Ask for 1 to ${MAX_PLATES} plates.` });

    const access = await projectAccess(req.user, projectId);
    const project = access.project || {};
    if (!access.can_write) return res.status(403).json({ error: 'You need write access to this project to ask for plates.' });
    if (project.archived || project.is_template) return res.status(403).json({ error: 'Plates cannot be asked for in an archived project or the Project template.' });

    const result = await conn.query(
      `INSERT INTO mx_plate_requests (project_id, project_number, project_title, requested_by, requested_at, format_id, format_name,
         screen_id, screen_name, screen_folder, screen_other, plates_requested, notes, state, updated_at)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?, ?, ?, ?, ?, ?, ?, ?, 'requested', UTC_TIMESTAMP())`,
      [projectId, project.number !== undefined && project.number !== null ? String(project.number) : null, project.title || null,
        req.user.id, formatId, formatName, screenId, screenName, screenFolder, screenOther ? 1 : 0, plates, notes]
    );
    const id = Number(result.insertId);
    await event(conn, id, req.user.id, 'requested', `${plates} × ${formatName}, ${screenLabel}`);
    await notify(await staffIds(), {
      title: 'New plate request',
      message: `${plates} plate(s) (${formatName}, ${screenLabel}) asked for in project ${project.number || projectId} ${project.title || ''}.`.trim(),
      link: '/mx'
    });
    return res.status(201).json({ id });
  }));

  // The requester (while requested) or staff (while open) may cancel.
  router.post('/plates/requests/:id/cancel', ask, (req, res) => withConn(res, 'cancel the request', async conn => {
    const found = await loadVisible(conn, req, toInt(req.params.id, 0));
    if (!found.row) return res.status(404).json({ error: 'No such request.' });
    const r = found.row;
    const own = Number(r.requested_by) === Number(req.user.id);
    const staffAct = found.staffUser && await hasWrite(req.user, 'registerplate_staff');
    if (!(staffAct && OPEN_STATES.includes(r.state)) && !(own && r.state === 'requested')) {
      return res.status(409).json({ error: r.state === 'requested' ? 'Only the person who asked, or staff, can cancel it.' : 'It can no longer be cancelled.' });
    }
    await conn.query("UPDATE mx_plate_requests SET state = 'cancelled', decided_by = ?, decided_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.user.id, r.id]);
    await event(conn, r.id, req.user.id, 'cancelled', null);
    if (!own) await notify([r.requested_by], { title: 'Plate request cancelled', message: `Your plate request #${r.id} was cancelled by staff.`, link: '/mx' });
    return res.json({ ok: true });
  }));

  // ---- Staff --------------------------------------------------------------------

  async function loadForStaff(conn, id) {
    const [row] = await conn.query(`SELECT ${REQUEST_COLUMNS} FROM mx_plate_requests r WHERE r.id = ?`, [id]);
    return row || null;
  }

  router.post('/plates/requests/:id/accept', staff, (req, res) => withConn(res, 'accept the request', async conn => {
    const r = await loadForStaff(conn, toInt(req.params.id, 0));
    if (!r) return res.status(404).json({ error: 'No such request.' });
    if (r.state !== 'requested') return res.status(409).json({ error: 'Only a request still "Requested" can be accepted.' });
    await conn.query("UPDATE mx_plate_requests SET state = 'accepted', decided_by = ?, decided_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.user.id, r.id]);
    await event(conn, r.id, req.user.id, 'accepted', null);
    await notify([r.requested_by], { title: 'Plate request accepted', message: `Your request #${r.id} for ${r.plates_requested} plate(s) was accepted.`, link: '/mx' });
    return res.json({ ok: true });
  }));

  router.post('/plates/requests/:id/decline', staff, (req, res) => withConn(res, 'decline the request', async conn => {
    const r = await loadForStaff(conn, toInt(req.params.id, 0));
    if (!r) return res.status(404).json({ error: 'No such request.' });
    const reason = text(req.body && req.body.reason, MAX_TEXT);
    if (!reason) return res.status(400).json({ error: 'Give the reason for declining.' });
    if (!OPEN_STATES.includes(r.state)) return res.status(409).json({ error: 'Only an open request can be declined.' });
    const [{ n }] = await conn.query('SELECT COUNT(*) AS n FROM mx_plate_request_plates WHERE request_id = ?', [r.id]);
    if (Number(n) > 0) return res.status(409).json({ error: 'Some plates already have a barcode: remove them first.' });
    await conn.query("UPDATE mx_plate_requests SET state = 'declined', decline_reason = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?", [reason, req.user.id, r.id]);
    await event(conn, r.id, req.user.id, 'declined', reason);
    await notify([r.requested_by], { title: 'Plate request declined', message: `Your request #${r.id} was declined: ${reason}`, link: '/mx' });
    return res.json({ ok: true });
  }));

  router.put('/plates/requests/:id/note', staff, (req, res) => withConn(res, 'save the note', async conn => {
    const r = await loadForStaff(conn, toInt(req.params.id, 0));
    if (!r) return res.status(404).json({ error: 'No such request.' });
    const note = text(req.body && req.body.note, MAX_TEXT);
    await conn.query('UPDATE mx_plate_requests SET staff_note = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [note, r.id]);
    await event(conn, r.id, req.user.id, 'note', note);
    return res.json({ ok: true });
  }));

  // Link one plate's barcode in CrystalEye and record the outcome on the plate.
  async function linkPlate(conn, req, r, plateNo, barcode) {
    const result = await crystaleye.link(req, { requestId: r.id, projectId: r.project_id, requesterUserId: Number(r.requested_by), barcode });
    await conn.query('UPDATE mx_plate_request_plates SET link_state = ?, link_error = ? WHERE request_id = ? AND plate_no = ?',
      [result.ok ? 'linked' : 'failed', result.ok ? null : result.error, r.id, plateNo]);
    return result;
  }

  // Set (or correct) the barcode of plate n. The request is "Set up" once
  // every plate has one.
  router.put('/plates/requests/:id/plates/:no', staff, (req, res) => withConn(res, 'save the barcode', async conn => {
    const r = await loadForStaff(conn, toInt(req.params.id, 0));
    if (!r) return res.status(404).json({ error: 'No such request.' });
    if (!['accepted', 'set_up'].includes(r.state)) return res.status(409).json({ error: 'Accept the request before giving plates their barcodes.' });
    const plateNo = toInt(req.params.no, 0);
    if (plateNo < 1 || plateNo > r.plates_requested) return res.status(400).json({ error: `Plate numbers go from 1 to ${r.plates_requested}.` });
    const typed = typeof (req.body && req.body.barcode) === 'string' ? req.body.barcode.trim() : '';
    if (!BARCODE_RE.test(typed)) return res.status(400).json({ error: 'A barcode is 1 to 64 letters, digits, dots, dashes or underscores, with at least one letter or digit.' });

    // RockMaker ignores case but CrystalEye's links do not: use the barcode as
    // RockMaker spells it. A plate not (yet) in RockMaker, or a check that
    // cannot be made, keeps the typed barcode, with a note.
    const check = await crystaleye.barcodeCheck(req, typed);
    let barcode = typed;
    let checkNote = null;
    if (!check.ok) checkNote = `RockMaker could not be asked about this barcode (${check.error}), so it is saved as typed.`;
    else if (!check.exists) checkNote = 'RockMaker has no plate with this barcode yet.';
    else if (!check.barcodes.includes(typed)) {
      const same = check.barcodes.filter(b => b.toLowerCase() === typed.toLowerCase());
      if (same.length > 1) return res.status(409).json({ error: `RockMaker has plates ${same.join(', ')}, which differ only by upper or lower case: type the exact one.` });
      if (same.length === 1) barcode = same[0];
    }

    const [taken] = await conn.query('SELECT request_id, plate_no FROM mx_plate_request_plates WHERE barcode = ?', [barcode]);
    if (taken && !(Number(taken.request_id) === r.id && Number(taken.plate_no) === plateNo)) {
      return res.status(409).json({ error: `Barcode ${barcode} is already given to plate ${taken.plate_no} of request #${taken.request_id}.` });
    }
    const [current] = await conn.query('SELECT barcode, link_state FROM mx_plate_request_plates WHERE request_id = ? AND plate_no = ?', [r.id, plateNo]);
    if (current && current.barcode === barcode) return res.status(409).json({ error: 'That is already its barcode.' });

    if (current) {
      // Correction: remove the old link first (only the one this request made).
      if (current.link_state === 'linked') {
        const un = await crystaleye.unlink(req, { requestId: r.id, barcode: current.barcode });
        if (!un.ok) return res.status(502).json({ error: `The old barcode's link could not be removed in CrystalEye: ${un.error}` });
      }
      await conn.query("UPDATE mx_plate_request_plates SET barcode = ?, set_up_by = ?, set_up_at = UTC_TIMESTAMP(), link_state = 'none', link_error = NULL WHERE request_id = ? AND plate_no = ?",
        [barcode, req.user.id, r.id, plateNo]);
      await event(conn, r.id, req.user.id, 'barcode_changed', `plate ${plateNo}: ${current.barcode} → ${barcode}`);
    } else {
      await conn.query('INSERT INTO mx_plate_request_plates (request_id, plate_no, barcode, set_up_by, set_up_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())',
        [r.id, plateNo, barcode, req.user.id]);
      await event(conn, r.id, req.user.id, 'barcode', `plate ${plateNo}: ${barcode}`);
    }
    const link = await linkPlate(conn, req, r, plateNo, barcode);

    const [{ n }] = await conn.query('SELECT COUNT(*) AS n FROM mx_plate_request_plates WHERE request_id = ?', [r.id]);
    let setUp = false;
    if (r.state === 'accepted' && Number(n) >= r.plates_requested) {
      await conn.query("UPDATE mx_plate_requests SET state = 'set_up', updated_at = UTC_TIMESTAMP() WHERE id = ?", [r.id]);
      await event(conn, r.id, req.user.id, 'set_up', null);
      const codes = (await conn.query('SELECT barcode FROM mx_plate_request_plates WHERE request_id = ? ORDER BY plate_no', [r.id])).map(p => p.barcode);
      await notify([r.requested_by], { title: 'Plates set up', message: `Your request #${r.id}: plates set up with barcodes ${codes.join(', ')}.`, link: '/mx' });
      setUp = true;
    } else {
      await conn.query('UPDATE mx_plate_requests SET updated_at = UTC_TIMESTAMP() WHERE id = ?', [r.id]);
    }
    return res.json({ ok: true, barcode, linked: link.ok, linkError: link.ok ? null : link.error, setUp, checkNote });
  }));

  // Try the CrystalEye link again for a plate whose link failed.
  router.post('/plates/requests/:id/plates/:no/link', staff, (req, res) => withConn(res, 'link the plate', async conn => {
    const r = await loadForStaff(conn, toInt(req.params.id, 0));
    if (!r) return res.status(404).json({ error: 'No such request.' });
    const plateNo = toInt(req.params.no, 0);
    const [plate] = await conn.query('SELECT barcode, link_state FROM mx_plate_request_plates WHERE request_id = ? AND plate_no = ?', [r.id, plateNo]);
    if (!plate) return res.status(404).json({ error: 'This plate has no barcode yet.' });
    const link = await linkPlate(conn, req, r, plateNo, plate.barcode);
    await event(conn, r.id, req.user.id, 'link_retry', `plate ${plateNo}: ${link.ok ? 'linked' : link.error}`);
    return res.json({ ok: true, linked: link.ok, linkError: link.ok ? null : link.error });
  }));

  return router;
};

module.exports.STATES = STATES;
