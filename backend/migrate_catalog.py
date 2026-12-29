"""
migrate_catalog.py — copy APP_METADATA from local SQLite into production Postgres.
Safe to re-run — skips slugs that already exist.

Usage:
    DATABASE_URL=<pg-connection-string> python3 migrate_catalog.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    print("ERROR: DATABASE_URL not set.")
    sys.exit(1)

# Read from local SQLite
os.environ.pop("DATABASE_URL")  # force SQLite mode for reads
from db import query_all

rows = query_all(
    """SELECT slug, display_name, canonical_url,
              category, default_risk_score, default_risk_level,
              trackers_json, practices_json, source,
              last_reviewed_at, created_at, updated_at, icon_data_url
       FROM APP_METADATA ORDER BY metadata_id"""
)
print(f"Found {len(rows)} apps in local SQLite.")

# Write to Postgres
import psycopg2, psycopg2.extras
conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
conn.autocommit = True
cur = conn.cursor()

ok = skipped = 0
for r in rows:
    cur.execute("SELECT 1 FROM APP_METADATA WHERE slug = %s", (r["slug"],))
    if cur.fetchone():
        print(f"  skip  {r['display_name']} ({r['slug']})")
        skipped += 1
        continue
    cur.execute(
        """INSERT INTO APP_METADATA
           (slug, display_name, canonical_url, category,
            default_risk_score, default_risk_level,
            trackers_json, practices_json, source,
            last_reviewed_at, created_at, updated_at, icon_data_url)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            r["slug"], r["display_name"], r["canonical_url"], r["category"],
            r["default_risk_score"], r["default_risk_level"],
            r["trackers_json"], r["practices_json"], r["source"],
            r["last_reviewed_at"], r["created_at"] or "", r["updated_at"] or "", r["icon_data_url"],
        ),
    )
    print(f"  ✓  {r['display_name']}")
    ok += 1

conn.close()
print(f"\nDone — {ok} inserted, {skipped} skipped.")
