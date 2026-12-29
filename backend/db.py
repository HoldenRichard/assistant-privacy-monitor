"""
db.py — database abstraction layer.

Uses SQLite locally (no DATABASE_URL) and Postgres in production (DATABASE_URL set).
All callers use ? placeholders and SQLite-style column access — this module
translates transparently.
"""
import os
import re
import sqlite3
from contextlib import contextmanager
from pathlib import Path

DATABASE_URL = os.environ.get("DATABASE_URL")
_IS_POSTGRES = bool(DATABASE_URL)

if _IS_POSTGRES:
    from psycopg2 import IntegrityError
else:
    IntegrityError = sqlite3.IntegrityError

DB_PATH = Path(os.environ.get("DB_PATH") or Path(__file__).parent / "assistant_final_project.db")


# ── Helpers ────────────────────────────────────────────────────

def _pg_sql(sql: str) -> str:
    """Translate SQLite SQL to Postgres-compatible SQL."""
    # ? placeholders -> %s
    sql = sql.replace("?", "%s")
    # USER is a reserved word in Postgres — quote it wherever it appears as a table ref
    sql = re.sub(r'\bFROM\s+USER\b',   'FROM "USER"',   sql, flags=re.IGNORECASE)
    sql = re.sub(r'\bJOIN\s+USER\b',   'JOIN "USER"',   sql, flags=re.IGNORECASE)
    sql = re.sub(r'\bINTO\s+USER\b',   'INTO "USER"',   sql, flags=re.IGNORECASE)
    sql = re.sub(r'\bUPDATE\s+USER\b', 'UPDATE "USER"', sql, flags=re.IGNORECASE)
    return sql


def _pg_ddl(sql: str) -> str:
    """Adapt SQLite DDL to Postgres-compatible DDL."""
    # AUTOINCREMENT primary key -> SERIAL
    sql = re.sub(
        r"INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT",
        "SERIAL PRIMARY KEY",
        sql,
        flags=re.IGNORECASE,
    )
    # Leftover bare AUTOINCREMENT (shouldn't exist but safety)
    sql = re.sub(r"\bAUTOINCREMENT\b", "", sql, flags=re.IGNORECASE)
    return sql


def _pg_connect():
    import psycopg2
    import psycopg2.extras
    return psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)


# ── Connection ──────────────────────────────────────────────────

def get_connection():
    if _IS_POSTGRES:
        return _pg_connect()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


# ── Query helpers ───────────────────────────────────────────────

def query_all(sql, params=()):
    """Run a SELECT that returns multiple rows."""
    conn = get_connection()
    try:
        cur = conn.cursor()
        if _IS_POSTGRES:
            cur.execute(_pg_sql(sql), params)
            return [dict(row) for row in cur.fetchall()]
        cur.execute(sql, params)
        return [dict(row) for row in cur.fetchall()]
    finally:
        conn.close()


def query_one(sql, params=()):
    """Run a SELECT that returns a single row (or None)."""
    conn = get_connection()
    try:
        cur = conn.cursor()
        if _IS_POSTGRES:
            cur.execute(_pg_sql(sql), params)
            row = cur.fetchone()
            return dict(row) if row else None
        cur.execute(sql, params)
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


@contextmanager
def transaction():
    """
    Several writes, all or nothing. Yields run(sql, params=(), pk=None).

    run returns the new row's primary key on INSERT when pk is specified,
    otherwise returns None (Postgres) or lastrowid (SQLite).

    pk: column name to RETURNING on Postgres (e.g. 'metadata_id', 'rule_id').
        On SQLite, lastrowid is returned regardless.
    """
    conn = get_connection()
    try:
        cur = conn.cursor()

        def run(sql, params=(), pk=None):
            if not _IS_POSTGRES:
                cur.execute(sql, params)
                return cur.lastrowid
            pg_sql = _pg_sql(sql)
            if pk and re.match(r"\s*INSERT\s", sql, re.IGNORECASE):
                cur.execute(pg_sql.rstrip().rstrip(";") + f" RETURNING {pk}", params)
                row = cur.fetchone()
                return row[pk] if row else None
            cur.execute(pg_sql, params)
            return None

        yield run
        conn.commit()
    finally:
        conn.close()  # without a commit, this undoes everything


def execute(sql, params=(), pk=None):
    """Run one INSERT / UPDATE / DELETE. Same arguments and result as transaction()'s run."""
    with transaction() as run:
        return run(sql, params, pk)


# ── DDL helper ──────────────────────────────────────────────────

def run_ddl(sql: str):
    """
    Run one or more DDL statements idempotently.

    SQLite  -> conn.executescript (handles multiple statements natively)
    Postgres -> individual executes with autocommit=True;
                "already exists" errors are silently ignored.
    """
    if _IS_POSTGRES:
        import psycopg2
        conn = _pg_connect()
        conn.autocommit = True
        adapted = _pg_ddl(sql)
        stmts = [s.strip() for s in adapted.split(";") if s.strip()]
        for stmt in stmts:
            cur = conn.cursor()
            try:
                cur.execute(stmt)
            except psycopg2.errors.DuplicateTable:
                pass
            except psycopg2.errors.DuplicateObject:
                pass
            except psycopg2.errors.UndefinedTable:
                pass  # index references a table not yet created — skip
            except psycopg2.errors.UndefinedColumn:
                pass  # ALTER TABLE column already gone or not there
            except Exception as e:
                msg = str(e).lower()
                if "already exists" in msg or "does not exist" in msg:
                    pass
                else:
                    conn.close()
                    raise
        conn.close()
        return

    conn = get_connection()
    try:
        conn.executescript(sql)
    finally:
        conn.close()


# ── Schema introspection ────────────────────────────────────────

def table_exists(name: str) -> bool:
    """Return True if a table with the given name exists in the DB."""
    if _IS_POSTGRES:
        row = query_one(
            "SELECT 1 FROM information_schema.tables "
            "WHERE table_schema='public' AND table_name=?",
            (name.lower(),),
        )
        return row is not None
    row = query_one(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
        (name,),
    )
    return row is not None
