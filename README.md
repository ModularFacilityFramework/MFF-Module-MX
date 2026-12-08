# MFF-Module-MX

MFF-core feature module `mx` (display name `MX`): macromolecular crystallography. Created from MFF-Module-template. Its tabs are Raw data and Register plate for imaging.

Who sees which tab is decided by core's Access page only: the manifest's `pages`, checked with `coreApi.requirePage` / `coreApi.hasPage`. Administrators and developers always have every page. MX keeps no access setting, role list or table of its own. Each page is granted as none, read or write (`accessLevels`, core 0.1.328 or later): read lets a user look, write lets them change; `requirePage` asks write for anything but GET, in-route checks use `hasPage(user, key, { level: 'write' })`, and the screens hide edit controls when `coreApi.useModuleAccess('mx').canWrite(key)` is false. `rawdata_manage` and `registerplate_staff` are `admin` pages (none by default). On an older core every page held counts as write.

- Module id `mx`, table prefix `mx_`, mounted at `/mx`.
- Everything the module needs from core comes through `coreApi` (`docs/MFF-Core_module-core-api.md`); it never imports from an mff-core checkout.
- Installing means `git clone`-ing this repo to `App_frontend/src/core/mx/` inside a real mff-core checkout (`docs/MFF-Core_module-database-provisioning.md`).

## Quick start

```bash
nvm exec 20 npm install
nvm exec 20 npm run lint
```

There is no local dev harness and no `npm run dev`: the module runs only inside a real mff-core checkout.

## Structure

```
module.manifest.json    # id, label, version, tablePrefix, mountPath - single source of truth
backend/                 # Express router + this module's own DB tables (backend/db/schema.sql)
frontend/                # React components
docs/                    # link to ../MFF-Module-Help-Documentation/docs, the shared documentation repo
```

## Page state persistence

Every page, tab and sub-tab keeps its state when the user leaves and comes back, or reloads, through `coreApi.usePageState` with keys starting with `mx.` (see "`usePageState`" in `docs/MFF-Core_module-core-api.md`).

## Raw data tab

Display only. guida-MX scans the folders on the tab's Folders list (through Nucleo, which writes the records into this module's database) and records directories, files, datasets (one per visit folder, such as `lbNNNNN-NN`) and image series. Year folders kept as archives (`2019.tar.gz`) are listed inside. The tab shows datasets, one folder at a time, and a file search. Managers add, remove and exclude folders in the tab; folders never come from configuration. Only folders inside `/home` are accepted (not `/home` itself). Add folder opens core's server-folder browser (`coreApi.ui.ServerFolderPicker`, core 0.1.244 or later), which shows only `/home` and below, with no links, hidden folders or excluded places; the backend checks the chosen folder again with `coreApi.serverFolders.check`. Excluded places are typed, since they may lie inside an archive. On an older core the folder path is typed.

- Scans: Add folder and Rescan ask Nucleo to run guida-MX's `rawscan` task for that folder, through core's `coreApi.nucleo` (core 0.1.242 or later; declared in the manifest's `nucleoTasks`). One scan per folder at a time; the tab shows each folder's job and can stop it; removing a folder stops its scan. This module never scans itself.
- Pages: `rawdata` (see the tab) and `rawdata_manage` (also change the folder list and start or stop scans), set in core's Access settings.
- Tables: `mx_added_folders`, `mx_rd_dirs`, `mx_rd_files`, `mx_rd_datasets`, `mx_rd_series`, `mx_rd_state`. `backend/db/schema.sql` is the contract with the scanner: which columns each side writes, archives, and how gone records are kept.

## Register plate for imaging tab

A person asks for one or more crystallization plates for one of their MFF projects (core's project tabs at the top; write access needed): plate format, screen (or "other / optimisation" typed), number of plates and notes. Staff accept or decline (with a reason), then give each plate its barcode once it is set up; the request is "Set up" when every plate has one. For each barcode MX asks the CrystalEye module to link the plate to the project (`backend/services/crystaleye.js`, CrystalEye's `/external/plate-links`); a link CrystalEye refuses is shown with its reason and can be retried. Staff are e-mailed about new requests, the requester about each decision.

- Pages: `registerplate` (ask, see the requests of projects one can read, cancel one's own while "Requested") and `registerplate_staff` (all requests, accept, decline, barcodes, staff note).
- Tables: `mx_plate_requests`, `mx_plate_request_plates`, `mx_plate_request_events` (history).
- Plate formats and screens come from CrystalEye's lists (`/external/containers`, `/external/screens`), which CrystalEye reads live from RockMaker through Nucleo; MX waits up to 35 s for them. Screen names repeat, so each screen is shown with its folder. While a list is empty or cannot be read, the value is typed and the reason shown.
- Before saving a barcode, MX asks CrystalEye how RockMaker spells it (`/external/barcode-check`): RockMaker ignores upper and lower case but CrystalEye's links do not, so the barcode is saved and linked as RockMaker has it. A barcode RockMaker does not have yet, or a check that cannot be made, is saved as typed with a note; several RockMaker plates differing only by case must be typed exactly.
- MX lists `crystaleye` in its manifest `optionalCalls` (core 0.1.316 or later), not in `requires`: CrystalEye installs into MX (`"parent": "mx"`), so requiring it would make neither installable. Its plate-link routes accept only delegated calls from MX. Without CrystalEye, MX still works: barcodes are saved but not linked ("CrystalEye is not installed here."), and plate formats and screens are typed. On a core older than 0.1.316 the calls are made as the user only.
