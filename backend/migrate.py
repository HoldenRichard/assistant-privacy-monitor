"""
migrate.py — one-time base schema migration for Postgres.

Run this once against a fresh Railway Postgres instance:
    DATABASE_URL=<connection-string> python3 migrate.py

Safe to re-run — all statements use IF NOT EXISTS.
"""
import os
import sys

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    print("ERROR: DATABASE_URL not set.")
    sys.exit(1)

import psycopg2
import psycopg2.extras

conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
conn.autocommit = True
cur = conn.cursor()

STATEMENTS = [
    # ── Core user table ──────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS "USER" (
        user_id       SERIAL PRIMARY KEY,
        username      TEXT NOT NULL UNIQUE,
        email         TEXT NOT NULL UNIQUE,
        creation_date TEXT NOT NULL,
        is_admin      INTEGER NOT NULL DEFAULT 0,
        session_token TEXT
    )
    """,
    'ALTER TABLE "USER" ADD COLUMN IF NOT EXISTS session_token TEXT',

    # ── Legacy app table (original schema) ──────────────────────
    """
    CREATE TABLE IF NOT EXISTS APP (
        app_id         SERIAL PRIMARY KEY,
        name           TEXT NOT NULL,
        category       TEXT,
        base_risk_level INTEGER
    )
    """,

    # ── App catalog ─────────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS APP_METADATA (
        metadata_id        SERIAL PRIMARY KEY,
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
        created_at         TEXT DEFAULT now()::text,
        updated_at         TEXT DEFAULT now()::text,
        icon_data_url      TEXT
    )
    """,

    # ── Interaction / extension logs ─────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS INTERACTION_LOG (
        log_id     SERIAL PRIMARY KEY,
        event_type TEXT NOT NULL,
        timestamp  TEXT,
        details    TEXT,
        user_id    INTEGER NOT NULL REFERENCES "USER"(user_id),
        app_id     INTEGER REFERENCES APP(app_id)
    )
    """,

    # ── Privacy flags ────────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS PRIVACY_FLAGS (
        flag_id     SERIAL PRIMARY KEY,
        severity    INTEGER NOT NULL,
        description TEXT NOT NULL,
        log_id      INTEGER NOT NULL REFERENCES INTERACTION_LOG(log_id),
        type        TEXT DEFAULT 'generic',
        app_id      INTEGER
    )
    """,

    # ── Risk score snapshots ─────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS RISK_SCORE_SNAPSHOT (
        snapshot_id SERIAL PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES "USER"(user_id),
        score       INTEGER NOT NULL,
        timestamp   TEXT NOT NULL
    )
    """,

    # ── Settings profiles ────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS SETTINGS_PROFILE (
        profile_id    SERIAL PRIMARY KEY,
        mode          TEXT NOT NULL,
        data          TEXT,
        creation_date TEXT NOT NULL,
        user_id       INTEGER NOT NULL REFERENCES "USER"(user_id),
        profile_name  TEXT NOT NULL DEFAULT 'New Profile',
        is_active     INTEGER DEFAULT 0
    )
    """,

    # ── User → app associations ──────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS USER_APPS (
        id               SERIAL PRIMARY KEY,
        user_id          INTEGER NOT NULL REFERENCES "USER"(user_id),
        metadata_id      INTEGER NOT NULL REFERENCES APP_METADATA(metadata_id),
        display_name     TEXT NOT NULL,
        url              TEXT,
        category         TEXT,
        last_risk_score  INTEGER,
        last_risk_level  TEXT,
        last_analyzed_at TEXT,
        UNIQUE(user_id, metadata_id)
    )
    """,

    # ── Chat history ─────────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS CHAT_HISTORY (
        id          SERIAL PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES "USER"(user_id),
        session_key TEXT NOT NULL,
        role        TEXT NOT NULL CHECK(role IN ('user','assistant')),
        content     TEXT NOT NULL,
        created_at  TEXT NOT NULL
    )
    """,

    # ── Dismissed recommendations ────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS DISMISSED_RECOMMENDATIONS (
        dismiss_id   SERIAL PRIMARY KEY,
        user_id      INTEGER NOT NULL REFERENCES "USER"(user_id),
        rec_id       TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'dismissed',
        dismissed_at TEXT NOT NULL,
        UNIQUE(user_id, rec_id)
    )
    """,

    # ── Indexes ──────────────────────────────────────────────────
    "CREATE INDEX IF NOT EXISTS idx_interaction_log_user_ts   ON INTERACTION_LOG(user_id, timestamp DESC)",
    "CREATE INDEX IF NOT EXISTS idx_interaction_log_event_type ON INTERACTION_LOG(event_type)",
    "CREATE INDEX IF NOT EXISTS idx_interaction_log_app_id    ON INTERACTION_LOG(app_id)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_flags_log_id      ON PRIVACY_FLAGS(log_id)",
    "CREATE INDEX IF NOT EXISTS idx_risk_snapshot_user_ts     ON RISK_SCORE_SNAPSHOT(user_id, timestamp DESC)",
    "CREATE INDEX IF NOT EXISTS idx_user_apps_user            ON USER_APPS(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_app_metadata_display_name ON APP_METADATA(display_name)",
    "CREATE INDEX IF NOT EXISTS idx_chat_history_user_created ON CHAT_HISTORY(user_id, created_at DESC)",
]

print(f"Connecting to Postgres...")
ok = 0
for stmt in STATEMENTS:
    label = stmt.strip().split('\n')[0].strip()[:60]
    try:
        cur.execute(stmt)
        print(f"  ✓  {label}")
        ok += 1
    except Exception as e:
        print(f"  ✗  {label}")
        print(f"     {e}")

conn.close()
print(f"\nDone — {ok}/{len(STATEMENTS)} statements succeeded.")
