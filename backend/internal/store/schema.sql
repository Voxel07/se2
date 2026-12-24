CREATE TABLE IF NOT EXISTS entries (
  slug        VARCHAR(190) NOT NULL PRIMARY KEY,
  kind        ENUM('block','item') NOT NULL,
  name        VARCHAR(190) NOT NULL,
  category    VARCHAR(190) NOT NULL,
  source_url  VARCHAR(500) NOT NULL,
  icon_url    VARCHAR(500) NOT NULL DEFAULT '',
  data        JSON NOT NULL,
  hash        CHAR(64) NOT NULL,
  updated_at  DATETIME(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS wiki_pages (
  url         VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  slug        VARCHAR(190) NULL,
  lastmod     VARCHAR(40) NOT NULL,
  parser      INT NOT NULL,
  INDEX (slug)
);

CREATE TABLE IF NOT EXISTS icons (
  slug         VARCHAR(190) NOT NULL PRIMARY KEY,
  icon_url     VARCHAR(500) NOT NULL,
  content_type VARCHAR(80) NOT NULL,
  body         MEDIUMBLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  started_at  DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  ok          BOOLEAN NOT NULL DEFAULT FALSE,
  summary     JSON NOT NULL
);

-- What administrators changed or added, under an owner of 32 zero bytes. The same goes
-- for first_parts. Rows of other owners are from when every session had its own.
CREATE TABLE IF NOT EXISTS overrides (
  owner       BINARY(32) NOT NULL,
  slug        VARCHAR(190) NOT NULL,
  kind        ENUM('block','item') NOT NULL,
  name        VARCHAR(190) NOT NULL,
  category    VARCHAR(190) NOT NULL,
  data        JSON NOT NULL,
  base_hash   CHAR(64) NOT NULL DEFAULT '',
  updated_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (owner, slug)
);

CREATE TABLE IF NOT EXISTS first_parts (
  owner       BINARY(32) NOT NULL,
  slug        VARCHAR(190) NOT NULL,
  item        VARCHAR(190) NOT NULL,
  count       INT NOT NULL,
  PRIMARY KEY (owner, slug)
);

CREATE TABLE IF NOT EXISTS plans (
  id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner       BINARY(32) NOT NULL,
  name        VARCHAR(190) NOT NULL,
  data        JSON NOT NULL,
  created_at  DATETIME(3) NOT NULL,
  updated_at  DATETIME(3) NOT NULL,
  INDEX (owner, updated_at)
);

-- Builds had shorter IDs and separate share links at first.
ALTER TABLE plans MODIFY id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL;
ALTER TABLE plans DROP COLUMN IF EXISTS share_token;

-- For the storage limit. Builds from before opened_at count as opened when it is added.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS opened_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
ALTER TABLE plans ADD COLUMN IF NOT EXISTS bytes INT UNSIGNED AS (OCTET_LENGTH(data)) PERSISTENT;

-- The ship of a build as a file for the 3D view, if somebody saved it there. Mostly a
-- zip archive as the game takes it. The index tells how much room everything takes.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS blueprint MEDIUMBLOB NULL;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS blueprint_bytes INT UNSIGNED AS (COALESCE(OCTET_LENGTH(blueprint), 0)) PERSISTENT;
ALTER TABLE plans DROP INDEX IF EXISTS opened;
ALTER TABLE plans ADD INDEX IF NOT EXISTS room (opened_at, bytes, blueprint_bytes);

-- Its owner had it open while signed in. Then everyone who is signed in can change it.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS together BOOLEAN NOT NULL DEFAULT FALSE;

-- What visitors would like to change in the catalog. An empty slug asks for a new entry.
CREATE TABLE IF NOT EXISTS change_requests (
  id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  owner       BINARY(32) NOT NULL,
  slug        VARCHAR(190) NOT NULL,
  kind        ENUM('block','item') NOT NULL,
  name        VARCHAR(190) NOT NULL,
  changes     JSON NOT NULL,
  note        VARCHAR(500) NOT NULL,
  state       ENUM('open','accepted','declined') NOT NULL DEFAULT 'open',
  created_at  DATETIME(3) NOT NULL,
  decided_at  DATETIME(3) NULL,
  bytes       INT UNSIGNED AS (OCTET_LENGTH(changes) + OCTET_LENGTH(note)) PERSISTENT,
  INDEX (owner, created_at),
  INDEX (state, created_at)
);

-- Requests for the admin page. A minute is the Unix time divided by 60.
CREATE TABLE IF NOT EXISTS traffic (
  minute        INT UNSIGNED NOT NULL,
  route         VARCHAR(190) NOT NULL,
  requests      INT UNSIGNED NOT NULL,
  client_errors INT UNSIGNED NOT NULL,
  server_errors INT UNSIGNED NOT NULL,
  millis        BIGINT UNSIGNED NOT NULL,
  slowest       INT UNSIGNED NOT NULL,
  bytes         BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (minute, route)
);

-- Which sessions were active in a minute, to count each one once over any time.
CREATE TABLE IF NOT EXISTS visits (
  minute      INT UNSIGNED NOT NULL,
  visitor     BINARY(32) NOT NULL,
  PRIMARY KEY (minute, visitor)
);
