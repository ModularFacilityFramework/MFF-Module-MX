// MX's part of core's daily report (docs/MFF-Core_module-core-api.md, "A module's
// part of the daily report"). Read only, from MX's own tables: what happened on
// the day that ended (plate requests, plates given a barcode, raw datasets
// recorded for the first time) and what still waits for somebody (requests to
// answer, CrystalEye links that failed, folders that could not be scanned).
// Counts only, no names. Nothing new and nothing waiting: null.
const PAGE = { label: 'MX', path: '/mx' };

// The stored times are UTC.
const utc = date => date.toISOString().slice(0, 19).replace('T', ' ');
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const list = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]);

module.exports = function registerDailyReport(coreApi, pool) {
  if (!coreApi.registerDailyReport) return;

  async function count(sql, params) {
    const [row] = await pool.query(sql, params);
    return Number(row.n);
  }

  async function build({ from, to }) {
    const day = [utc(from), utc(to)];
    const asked = await count('SELECT COUNT(*) AS n FROM mx_plate_requests WHERE requested_at >= ? AND requested_at < ?', day);
    // The 'barcode' event, not set_up_at: correcting a barcode moves set_up_at.
    const barcoded = await count("SELECT COUNT(*) AS n FROM mx_plate_request_events WHERE action = 'barcode' AND at >= ? AND at < ?", day);
    const datasets = await count('SELECT COUNT(*) AS n FROM mx_rd_datasets WHERE first_seen_at >= ? AND first_seen_at < ?', day);

    const waiting = await count("SELECT COUNT(*) AS n FROM mx_plate_requests WHERE state = 'requested' AND requested_at < ?", [utc(to)]);
    const unlinked = await count(`SELECT COUNT(*) AS n FROM mx_plate_request_plates p JOIN mx_plate_requests r ON r.id = p.request_id
      WHERE p.link_state = 'failed' AND r.state IN ('accepted', 'set_up')`);
    const unscanned = await count("SELECT COUNT(*) AS n FROM mx_added_folders WHERE enabled = 1 AND role = 'scan' AND scan_state IN ('error', 'unreachable')");

    const done = [];
    if (asked) done.push(many(asked, 'plate request made', 'plate requests made'));
    if (barcoded) done.push(many(barcoded, 'plate given a barcode', 'plates given a barcode'));
    if (datasets) done.push(many(datasets, 'raw dataset recorded for the first time', 'raw datasets recorded for the first time'));

    const open = [];
    const needs = [];
    const need = (summary, text) => { open.push(summary); needs.push({ text, link: PAGE }); };
    if (waiting) {
      const what = many(waiting, 'plate request waits for an answer', 'plate requests wait for an answer');
      need(what, `${what}: accept or decline in Register plate for imaging, All requests.`);
    }
    if (unlinked) {
      const what = many(unlinked, 'plate is not linked in CrystalEye', 'plates are not linked in CrystalEye');
      need(what, `${what}: open the request and use Retry link.`);
    }
    if (unscanned) {
      const what = many(unscanned, 'raw data folder could not be scanned', 'raw data folders could not be scanned');
      need(what, `${what}: see the reason in Raw data, Folders.`);
    }

    if (!done.length && !needs.length) return null;
    return {
      light: unlinked || unscanned ? 'problem' : waiting ? 'watch' : 'ok',
      sentence: done.length ? `${list(done)}.` : `Nothing new, but ${list(open)}.`,
      needs,
      links: [PAGE]
    };
  }

  coreApi.registerDailyReport(build, { area: 'data' });
};
