-- This module's own tables. No migrations, ever - this file is the single
-- source of truth for this module's schema, edited directly (same rule as
-- mff-core's own App_backend/install/schema.sql). Every table MUST be
-- prefixed with module.manifest.json's tablePrefix ("mx_" -
-- rename both together if the module is ever renamed).
--
-- Imported by mff-core's own moduleDatabaseProvisioner.js, against this
-- module's own dedicated database (mff_module_<id>) created for it at
-- Install/Update time - see docs/coreApi.md's database section.

CREATE TABLE IF NOT EXISTS mx_things (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  owner_id BIGINT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_owner_id (owner_id)
  -- No FK to setup_users(id) here on purpose: this file is imported into this
  -- module's own dedicated database (see above), which has no setup_users
  -- table at all - that table lives in core's own database.
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Backs PageAccessTab.js / pageAccessRoutes.js: which roles can see which of
-- this module's own tabs. A row's presence means that role has access to
-- that page_key - no row for a page means nobody but staff (who bypass this
-- check entirely via checkRole in pageAccessRoutes.js) can see it.
CREATE TABLE IF NOT EXISTS mx_page_access (
  page_key VARCHAR(100) NOT NULL,
  role VARCHAR(50) NOT NULL,
  PRIMARY KEY (page_key, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------------------
-- Raw data (Raw data tab). Contract agreed with guida-mx: the scanner
-- (guida-MX through Nucleo) reads mx_added_folders and writes the scan_*
-- columns there plus every mx_rd_* table; this module writes only
-- mx_added_folders (not its scan_* columns) and displays the rest.
-- All DATETIME values are UTC. Rows are never deleted: a file or folder that
-- has gone gets gone_at, cleared if it is seen again. The *_key columns are
-- generated (SHA-256 of the row's identity) because long paths do not fit an
-- index; nobody writes them.
-- Archives: the archive is an mx_rd_files row (is_archive = 1); folders inside
-- it are mx_rd_dirs rows with path = the archive's path, member_path = '/...'
-- and archive_file_id = the archive's file row. The archive's root row
-- (member_path '/') is named after the archive file and its parent_id is the
-- folder holding the archive. Plain folders: member_path ''.
-- mx_added_folders.role: 'scan' = scan it; 'exclude' = never look at it or
-- below it. Only enabled = 1 rows count; Remove sets enabled = 0 and keeps
-- every record.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mx_added_folders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  path VARCHAR(2048) NOT NULL,
  path_key BINARY(32) AS (UNHEX(SHA2(path, 256))) STORED,
  role ENUM('scan','exclude') NOT NULL DEFAULT 'scan',
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  note VARCHAR(255) NULL,
  added_by BIGINT NULL,
  added_at DATETIME NOT NULL,                 -- written by MX (UTC)
  removed_by BIGINT NULL,
  removed_at DATETIME NULL,
  -- written by the scanner only:
  scan_state ENUM('never','running','ok','incomplete','error','unreachable') NOT NULL DEFAULT 'never',
  scan_started_at DATETIME NULL,
  scan_finished_at DATETIME NULL,
  scan_error TEXT NULL,
  UNIQUE KEY uq_path (path_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS mx_rd_dirs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  folder_id BIGINT UNSIGNED NOT NULL,          -- mx_added_folders.id
  parent_id BIGINT UNSIGNED NULL,              -- NULL for the added folder itself
  dataset_id BIGINT UNSIGNED NULL,             -- set for the dataset folder and everything below it
  archive_file_id BIGINT UNSIGNED NULL,        -- mx_rd_files.id of the archive, when inside one
  path VARCHAR(2048) NOT NULL,                 -- real path; for archive contents the archive file's path
  member_path VARCHAR(2048) NOT NULL DEFAULT '',  -- '' plain; '/...' inside the archive
  path_key BINARY(32) AS (UNHEX(SHA2(CONCAT(path, CHAR(0), member_path), 256))) STORED,
  name VARCHAR(1024) NOT NULL,                 -- last part, for display
  depth SMALLINT UNSIGNED NOT NULL DEFAULT 0,  -- 0 = the added folder
  mtime DATETIME NULL,
  n_files INT UNSIGNED NOT NULL DEFAULT 0,     -- files directly in this dir
  n_dirs INT UNSIGNED NOT NULL DEFAULT 0,      -- dirs directly in this dir
  bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,    -- sizes of the files directly in this dir
  total_files BIGINT UNSIGNED NOT NULL DEFAULT 0,  -- everything below
  total_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  read_error TEXT NULL,                        -- this dir could not be listed
  first_seen_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  gone_at DATETIME NULL,
  UNIQUE KEY uq_path (path_key),
  KEY idx_parent (parent_id),
  KEY idx_folder (folder_id),
  KEY idx_dataset (dataset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS mx_rd_files (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dir_id BIGINT UNSIGNED NOT NULL,             -- mx_rd_dirs.id
  dataset_id BIGINT UNSIGNED NULL,
  name VARCHAR(1024) NOT NULL,
  name_key BINARY(32) AS (UNHEX(SHA2(name, 256))) STORED,
  size BIGINT UNSIGNED NOT NULL DEFAULT 0,
  mtime DATETIME NULL,
  kind VARCHAR(32) NOT NULL DEFAULT 'other',   -- scanner's list, e.g. image, master, metadata, log, archive, processing, other
  format VARCHAR(16) NULL,                     -- cbf, h5, img ... for images
  is_archive TINYINT(1) NOT NULL DEFAULT 0,
  series_id BIGINT UNSIGNED NULL,              -- mx_rd_series.id for image files
  first_seen_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  gone_at DATETIME NULL,
  UNIQUE KEY uq_name (dir_id, name_key),
  KEY idx_dataset (dataset_id),
  KEY idx_kind (kind),
  KEY idx_name (name(100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS mx_rd_datasets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  folder_id BIGINT UNSIGNED NOT NULL,
  dir_id BIGINT UNSIGNED NOT NULL,             -- the BAG-experiment folder
  year SMALLINT UNSIGNED NULL,
  trip VARCHAR(255) NULL,                      -- dls ...
  visit VARCHAR(64) NOT NULL,                  -- lbNNNNN-NN
  bag VARCHAR(32) NULL,                        -- lbNNNNN
  experiment INT UNSIGNED NULL,                -- 17
  in_archive TINYINT(1) NOT NULL DEFAULT 0,
  n_files BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  n_series INT UNSIGNED NOT NULL DEFAULT 0,
  n_images BIGINT UNSIGNED NULL,              -- sum of the known image counts; NULL when none is known
  formats VARCHAR(255) NULL,                   -- 'cbf,h5'
  first_mtime DATETIME NULL,
  last_mtime DATETIME NULL,
  scan_state ENUM('ok','incomplete','error') NOT NULL DEFAULT 'ok',
  scan_error TEXT NULL,
  last_scan_at DATETIME NULL,
  first_seen_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  gone_at DATETIME NULL,
  UNIQUE KEY uq_dir (dir_id),
  KEY idx_folder (folder_id),
  KEY idx_year (year),
  KEY idx_visit (visit)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS mx_rd_series (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT UNSIGNED NULL,
  dir_id BIGINT UNSIGNED NOT NULL,
  prefix VARCHAR(512) NOT NULL,                -- name prefix, e.g. 'thau_1'
  run INT UNSIGNED NULL,
  format VARCHAR(16) NOT NULL,                 -- cbf, h5, img, mccd, osc, sfrm; compressed: cbf.gz, img.bz2 ...
  series_key BINARY(32) AS (UNHEX(SHA2(CONCAT(prefix, CHAR(0), IFNULL(run, ''), CHAR(0), format), 256))) STORED,
  first_image INT UNSIGNED NULL,
  last_image INT UNSIGNED NULL,
  image_count INT UNSIGNED NULL,               -- NULL = not known (h5: files are not opened)
  total_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  first_mtime DATETIME NULL,
  last_mtime DATETIME NULL,
  first_seen_at DATETIME NOT NULL,
  last_seen_at DATETIME NOT NULL,
  gone_at DATETIME NULL,
  UNIQUE KEY uq_series (dir_id, series_key),
  KEY idx_dataset (dataset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS mx_rd_state (
  k VARCHAR(100) NOT NULL PRIMARY KEY,
  v TEXT NULL,
  updated_at DATETIME NULL                     -- written by the scanner (UTC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- ---------------------------------------------------------------------------
-- Register plate for imaging. A person asks for one or more crystallization
-- plates for an MFF project; staff accept or decline it and give each plate
-- its barcode once it is set up. The plate-project link itself lives in
-- CrystalEye (its table), made through coreApi.callModule per barcode.
-- All DATETIME values are UTC. Project number and title are kept as they
-- were when the request was made.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mx_plate_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id VARCHAR(64) NOT NULL,
  project_number VARCHAR(64) NULL,
  project_title VARCHAR(255) NULL,
  requested_by BIGINT NOT NULL,
  requested_at DATETIME NOT NULL,
  format_id VARCHAR(64) NULL,                  -- CrystalEye's id of the RockMaker container type, when chosen from its list
  format_name VARCHAR(255) NOT NULL,
  screen_id VARCHAR(64) NULL,                  -- CrystalEye's screen id, when chosen from its list
  screen_name VARCHAR(255) NOT NULL,           -- the screen's name, or the typed "other / optimisation" text
  screen_folder VARCHAR(255) NULL,             -- the screen's folder in CrystalEye's list (screen names repeat)
  screen_other TINYINT(1) NOT NULL DEFAULT 0,
  plates_requested SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  notes TEXT NULL,
  state ENUM('requested','accepted','set_up','declined','cancelled') NOT NULL DEFAULT 'requested',
  staff_note TEXT NULL,
  decided_by BIGINT NULL,                      -- who accepted, declined or cancelled it
  decided_at DATETIME NULL,
  decline_reason TEXT NULL,
  updated_at DATETIME NOT NULL,
  KEY idx_project (project_id),
  KEY idx_state (state),
  KEY idx_requested_by (requested_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per plate that has its barcode.
CREATE TABLE IF NOT EXISTS mx_plate_request_plates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id BIGINT UNSIGNED NOT NULL,
  plate_no SMALLINT UNSIGNED NOT NULL,         -- 1 .. plates_requested
  barcode VARCHAR(64) NOT NULL,
  set_up_by BIGINT NOT NULL,
  set_up_at DATETIME NOT NULL,
  link_state ENUM('none','linked','failed') NOT NULL DEFAULT 'none',
  link_error TEXT NULL,
  UNIQUE KEY uq_barcode (barcode),
  UNIQUE KEY uq_plate (request_id, plate_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Who did what to a request, and when.
CREATE TABLE IF NOT EXISTS mx_plate_request_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id BIGINT UNSIGNED NOT NULL,
  at DATETIME NOT NULL,
  by_user BIGINT NULL,
  action VARCHAR(32) NOT NULL,                 -- requested, accepted, declined, cancelled, barcode, barcode_changed, link_retry, note, set_up
  detail TEXT NULL,
  KEY idx_request (request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
