// Every call MX makes to the CrystalEye module, in one place. CrystalEye owns
// the plate-project link table; MX only asks it, through coreApi.callModule
// in the name of the person in the request (a delegated call: MX lists
// "crystaleye" in its manifest "optionalCalls", core 0.1.316+).
//
// Link routes (crystaleye 0.1.14, a195716; delegated calls from mx only):
//   POST   /external/plate-links  { requestId, projectId, requesterUserId, plates: [{ barcode }] }
//          -> 200 { linked: [barcode], skipped: [{ barcode, reason, projectId }], itemsNotUpdated }
//          403 requester cannot write the project, 404 cannot see it, 409 template or archived
//   GET    /external/plate-links?requestId=  -> { links: [...] }
//   DELETE /external/plate-links/<barcode>?requestId=
// Lists (crystaleye 0.1.15, 2edf41b): GET /external/containers
//   -> { containers: [{ id, name, rows, columns, drops }], listedAt } (plate formats)
// and GET /external/screens -> { screens: [{ id, name, folder }], listedAt }
// (crystaleye 0.1.21: read live from RockMaker through Nucleo; screen names
// repeat, so the folder is shown with the name). A failed read answers
// 503/502 { error, reason }, never an empty list; while a list is empty or
// cannot be read, the form lets people type the value. Each read starts a
// program on the RockMaker side, so MX waits up to LIST_TIMEOUT_MS.
// Barcode check (crystaleye 0.1.21): GET /external/barcode-check?barcode=
//   -> { exists, plates: [{ barcode, rockmakerPlateId, format }], checkedAt }.
// RockMaker ignores case but CrystalEye's link table does not, so MX links the
// barcode as RockMaker spells it.
// CrystalEye is a child of MX ("parent": "mx"), so MX must not require it:
// MX lists it in "optionalCalls" instead (core 0.1.316+), and works without it
// (plates are saved, not linked; formats and screens are typed). /external
// routes accept only delegated calls from mx. A missing CrystalEye answers
// notInstalled: true (core 0.1.316+) or ok: false, status 0 (older core);
// every !ok counts as "not linked".
// Never throws.

const MODULE = 'crystaleye';
const LIST_TIMEOUT_MS = 35000;
const SKIP_REASONS = {
  in_another_request: 'this plate is already linked by another request in CrystalEye'
};

function failure(result, fallback) {
  if (!result) return fallback;
  const data = result.data && typeof result.data === 'object' ? result.data : null;
  const said = data && (data.error || data.message);
  if (said) return typeof said === 'string' ? said : (said.message || fallback);
  if (result.notInstalled) return 'CrystalEye is not installed here.';
  if (result.status === 404) return 'CrystalEye is not installed here, or you may not use it.';
  return result.error || fallback;
}

module.exports = function crystaleye(coreApi) {
  const available = () => typeof coreApi.callModule === 'function';

  async function call(req, method, path, opts) {
    if (!available()) return { ok: false, error: 'This MFF cannot call other modules.' };
    try {
      return await coreApi.callModule(req.headers.authorization, MODULE, method, path, opts || {});
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  return {
    // { available, formats: [{ id, name }], screens: [{ id, name }], error }
    // available: CrystalEye has a list of plate formats to choose from.
    async options(req) {
      const opts = { timeoutMs: LIST_TIMEOUT_MS };
      const [c, sc] = await Promise.all([call(req, 'GET', '/external/containers', opts), call(req, 'GET', '/external/screens', opts)]);
      const cmp = (a, b) => (a || '').localeCompare(b || '', undefined, { numeric: true, sensitivity: 'base' });
      const pick = (list, withFolder) => (Array.isArray(list) ? list : [])
        .filter(x => x && x.id !== undefined && x.id !== null && typeof x.name === 'string' && x.name.trim())
        .map(x => {
          const item = { id: String(x.id), name: x.name.trim() };
          if (withFolder) item.folder = typeof x.folder === 'string' && x.folder.trim() ? x.folder.trim() : null;
          return item;
        })
        .sort((a, b) => cmp(a.name, b.name) || cmp(a.folder, b.folder));
      const formats = c.ok ? pick(c.data && c.data.containers, false) : [];
      const screens = sc.ok ? pick(sc.data && sc.data.screens, true) : [];
      let error = null;
      if (!c.ok) error = `CrystalEye's list of plate formats could not be read: ${failure(c, 'no answer')}.`;
      else if (!formats.length) error = 'CrystalEye has no list of plate formats yet.';
      return { available: formats.length > 0, formats, screens, error };
    },

    // Ask RockMaker (through CrystalEye) how it spells a barcode.
    // -> { ok, exists, barcodes: [distinct barcodes as RockMaker has them], error }
    async barcodeCheck(req, barcode) {
      const r = await call(req, 'GET', '/external/barcode-check', { params: { barcode }, timeoutMs: LIST_TIMEOUT_MS });
      if (!r.ok) return { ok: false, exists: false, barcodes: [], error: failure(r, 'CrystalEye did not answer.') };
      const data = r.data || {};
      const plates = Array.isArray(data.plates) ? data.plates : [];
      const barcodes = [...new Set(plates.map(p => p && p.barcode).filter(b => typeof b === 'string' && b))];
      return { ok: true, exists: Boolean(data.exists) && barcodes.length > 0, barcodes, error: null };
    },

    // Link one barcode to the request's project. -> { ok, error }
    async link(req, { requestId, projectId, requesterUserId, barcode }) {
      const r = await call(req, 'POST', '/external/plate-links', {
        body: { requestId: String(requestId), projectId, requesterUserId, plates: [{ barcode }] }
      });
      if (!r.ok) return { ok: false, error: failure(r, 'CrystalEye did not answer.') };
      const data = r.data || {};
      if (Array.isArray(data.linked) && data.linked.includes(barcode)) return { ok: true };
      const skip = Array.isArray(data.skipped) ? data.skipped.find(s => s && s.barcode === barcode) : null;
      if (skip) {
        const where = skip.projectId !== undefined && skip.projectId !== null ? ` (project ${skip.projectId})` : '';
        return { ok: false, error: `${SKIP_REASONS[skip.reason] || skip.reason || 'CrystalEye did not link it'}${where}` };
      }
      return { ok: false, error: 'CrystalEye did not link it.' };
    },

    // Remove the link this request made for a barcode. -> { ok, error }
    async unlink(req, { requestId, barcode }) {
      // The barcode goes into the URL path: never a "." or ".." segment.
      if (typeof barcode !== 'string' || !/^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,64}$/.test(barcode)) return { ok: false, error: 'Not a valid barcode.' };
      const r = await call(req, 'DELETE', `/external/plate-links/${encodeURIComponent(barcode)}`, { params: { requestId: String(requestId) } });
      if (r.ok || r.status === 404) return { ok: true };
      return { ok: false, error: failure(r, 'CrystalEye did not answer.') };
    },

    // The links CrystalEye holds for a request. -> { ok, links, error }
    async links(req, requestId) {
      const r = await call(req, 'GET', '/external/plate-links', { params: { requestId: String(requestId) } });
      if (!r.ok) return { ok: false, links: [], error: failure(r, 'CrystalEye did not answer.') };
      return { ok: true, links: (r.data && Array.isArray(r.data.links)) ? r.data.links : [] };
    }
  };
};
