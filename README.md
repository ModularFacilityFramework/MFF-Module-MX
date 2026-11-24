# MFF-Module-MX

MFF-core feature module `mx` (display name `MX`): macromolecular crystallography. Created from MFF-Module-template; it has no features of its own yet, only the template's placeholder Overview tab and the Page Access tab.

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
docs/                    # link to ../MFF-docs/docs, the shared documentation repo
```

## Page state persistence

Every page, tab and sub-tab keeps its state when the user leaves and comes back, or reloads, through `coreApi.usePageState` with keys starting with `mx.` (see "`usePageState`" in `docs/MFF-Core_module-core-api.md`).
