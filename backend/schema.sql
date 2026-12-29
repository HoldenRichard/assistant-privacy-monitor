-- Base tables for a new local SQLite database. app.py runs this at startup.
-- Postgres uses migrate.py instead.

CREATE TABLE IF NOT EXISTS USER (
	"user_id"	INTEGER,
	"username"	TEXT NOT NULL UNIQUE,
	"email"	TEXT NOT NULL UNIQUE,
	"creation_date"	INTEGER NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY("user_id")
);

CREATE TABLE IF NOT EXISTS APP (
	"app_id"	INTEGER,
	"name"	TEXT NOT NULL,
	"category"	TEXT,
	"base_risk_level"	INTEGER,
	PRIMARY KEY("app_id")
);

CREATE TABLE IF NOT EXISTS INTERACTION_LOG (
    log_id         INTEGER PRIMARY KEY,
    event_type     TEXT NOT NULL,
    timestamp      TEXT,
    details        TEXT,
    user_id        INTEGER NOT NULL,
    app_id         INTEGER,

    FOREIGN KEY ( app_id ) REFERENCES APP ( app_id ),
    FOREIGN KEY ( user_id ) REFERENCES USER ( user_id )
);

CREATE TABLE IF NOT EXISTS PRIVACY_FLAGS (
	flag_id			INTEGER PRIMARY KEY,
	severity		INTEGER NOT NULL,
	description		TEXT NOT NULL,
	log_id 			INTEGER NOT NULL, type TEXT DEFAULT 'generic', app_id INTEGER,
	FOREIGN KEY (log_id) REFERENCES INTERACTION_LOG(log_id)
);

CREATE TABLE IF NOT EXISTS RISK_SCORE_SNAPSHOT (
	snapshot_id 	INTEGER PRIMARY KEY,
	user_id 		INTEGER NOT NULL,
	score 			INTEGER NOT NULL,
	timestamp		TEXT NOT NULL,
	FOREIGN KEY (user_id) REFERENCES USER(user_id)
 );

CREATE TABLE IF NOT EXISTS SETTINGS_PROFILE (
	"profile_id"	INTEGER,
	"mode"	TEXT NOT NULL,
	"data"	TEXT,
	"creation_date"	TEXT NOT NULL,
	"user_id"	INTEGER NOT NULL,
	"profile_name"	TEXT NOT NULL DEFAULT 'New Profile',
	"is_active"	INTEGER DEFAULT 0,
	PRIMARY KEY("profile_id"),
	FOREIGN KEY("user_id") REFERENCES "USER"("user_id")
);

CREATE TABLE IF NOT EXISTS APP_METADATA (
    metadata_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    slug               TEXT NOT NULL UNIQUE,
    display_name       TEXT NOT NULL,
    canonical_url      TEXT,
    category           TEXT,

    default_risk_score INTEGER,
    default_risk_level TEXT,

    trackers_json      TEXT,
    practices_json     TEXT,

    source             TEXT,
    last_reviewed_at   TEXT,
    created_at         TEXT DEFAULT (datetime('now')),
    updated_at         TEXT DEFAULT (datetime('now'))
, icon_data_url TEXT);

CREATE TABLE IF NOT EXISTS USER_APPS (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id           INTEGER NOT NULL,
    metadata_id       INTEGER NOT NULL,

    display_name      TEXT NOT NULL,
    url               TEXT,
    category          TEXT,

    last_risk_score   INTEGER,
    last_risk_level   TEXT,
    last_analyzed_at  TEXT,

    UNIQUE(user_id, metadata_id),

    FOREIGN KEY(user_id) REFERENCES USER(user_id),
    FOREIGN KEY(metadata_id) REFERENCES APP_METADATA(metadata_id)
);

CREATE TABLE IF NOT EXISTS DISMISSED_RECOMMENDATIONS (
  dismiss_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  rec_id      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'dismissed',
  dismissed_at TEXT NOT NULL,
  UNIQUE(user_id, rec_id),
  FOREIGN KEY (user_id) REFERENCES USER(user_id)
);

CREATE TABLE IF NOT EXISTS CHAT_HISTORY (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  session_key TEXT NOT NULL,
  role        TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES USER(user_id)
);
