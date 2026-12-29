import os
import re
import json
import logging
from functools import wraps
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
load_dotenv()  # Load .env before anything reads os.environ

# ── Structured logging setup ─────────────────────────────────────────────────
_LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO").upper()
_IS_PROD = os.environ.get("IS_PRODUCTION", "false").lower() == "true"

if _IS_PROD:
    _fmt = logging.Formatter('{"time":"%(asctime)s","level":"%(levelname)s","name":"%(name)s","msg":%(message)s}')
else:
    _fmt = logging.Formatter("[%(asctime)s] %(levelname)s %(name)s: %(message)s", "%H:%M:%S")

_handler = logging.StreamHandler()
_handler.setFormatter(_fmt)
logging.root.setLevel(getattr(logging, _LOG_LEVEL, logging.INFO))
logging.root.addHandler(_handler)
logger = logging.getLogger("assistant")

from flask import Flask, request, session, jsonify, g, Response, stream_with_context
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
import anthropic
import sentry_sdk
from sentry_sdk.integrations.flask import FlaskIntegration

import base64
import hashlib
import hmac
import secrets
import threading
import time
import webauthn as webauthn_lib
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    UserVerificationRequirement,
    ResidentKeyRequirement,
    PublicKeyCredentialDescriptor,
)

from db import query_one, query_all, execute, transaction, IntegrityError
from risk_engine import generate_privacy_summary
from assistant_engine import run_assistant_engine
from app_analyzer import app_analyzer_bp

# ============================================================
# SENTRY ERROR MONITORING
# ============================================================

SENTRY_DSN = os.environ.get("SENTRY_DSN", "")
if SENTRY_DSN:
    sentry_sdk.init(
        dsn=SENTRY_DSN,
        integrations=[FlaskIntegration()],
        traces_sample_rate=0.2,        # 20% of requests traced
        profiles_sample_rate=0.1,      # 10% profiled
        send_default_pii=False,        # never send user emails/IPs to Sentry
    )

# ============================================================
# FLASK APP + CORS
# ============================================================

IS_PRODUCTION = (
    os.environ.get("IS_PRODUCTION", "").lower() == "true"
    or os.environ.get("FLASK_ENV", "").lower() == "production"
)

app = Flask(__name__)

_secret_key = os.environ.get("FLASK_SECRET_KEY", "")
if _secret_key in ("", "dev-secret-change-me", "change-me-in-production"):  # these are public in the repo
    if IS_PRODUCTION:
        raise RuntimeError(
            "FLASK_SECRET_KEY must be set to a strong random value in production. "
            "Generate one with: python -c \"import secrets; print(secrets.token_hex(64))\""
        )
    _secret_key = secrets.token_hex(32)  # local only: everyone is signed out when the server restarts
app.secret_key = _secret_key

# Limit request body to 512 KB to prevent request smuggling / DoS
app.config["MAX_CONTENT_LENGTH"] = 512 * 1024

app.config.update(
    # SameSite=None requires Secure=True (HTTPS). In dev we use Lax so plain
    # HTTP works; in production with HTTPS we switch to None so cross-origin
    # cookies are accepted (e.g. separate API + frontend domains).
    SESSION_COOKIE_SAMESITE="None" if IS_PRODUCTION else "Lax",
    SESSION_COOKIE_SECURE=IS_PRODUCTION,
    SESSION_COOKIE_HTTPONLY=True,
    PERMANENT_SESSION_LIFETIME=43200,  # 12 hours
)

# Support a comma-separated list of allowed origins in ALLOWED_ORIGIN env var
_raw_origins = os.environ.get("ALLOWED_ORIGIN", "http://localhost:5173")
ALLOWED_ORIGINS = [o.strip() for o in _raw_origins.split(",") if o.strip()]

CORS(
    app,
    supports_credentials=True,
    resources={r"/api/*": {"origins": ALLOWED_ORIGINS}},
)

# ============================================================
# RATE LIMITING
# ============================================================

def get_user_key():
    """Use session user_id as rate limit key (falls back to IP)."""
    uid = session.get("user_id")
    if uid:
        return f"user:{uid}"
    return get_remote_address()


limiter = Limiter(
    key_func=get_remote_address,  # default: per-IP
    app=app,
    default_limits=[],            # no global limit; apply per-route
    storage_uri="memory://",
)

@app.errorhandler(429)
def ratelimit_handler(e):
    """Return Retry-After header on rate-limit so clients can back off."""
    retry_after = getattr(e, "retry_after", None) or 60
    resp = jsonify({"error": "Too many requests", "retry_after": retry_after})
    resp.status_code = 429
    resp.headers["Retry-After"] = str(int(retry_after))
    return resp

# Register analyzer blueprint
app.register_blueprint(app_analyzer_bp)


# ============================================================
# DB EXTENSIONS  (idempotent – run at startup)
# ============================================================

def init_db_extensions():
    """Create any new tables / indexes added after the initial schema. Idempotent."""
    from db import run_ddl, get_connection, _IS_POSTGRES

    if not _IS_POSTGRES:
        run_ddl((Path(__file__).parent / "schema.sql").read_text(encoding="utf-8"))

    run_ddl("""
        CREATE TABLE IF NOT EXISTS APP_SCORE_HISTORY (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER NOT NULL,
            metadata_id INTEGER NOT NULL,
            score       REAL,
            level       TEXT,
            analyzed_at TEXT
        );

        CREATE TABLE IF NOT EXISTS WEBAUTHN_CREDENTIAL (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id       INTEGER NOT NULL,
            credential_id TEXT    NOT NULL UNIQUE,
            public_key    BLOB    NOT NULL,
            sign_count    INTEGER DEFAULT 0,
            transports    TEXT,
            created_at    TEXT
        );

        CREATE TABLE IF NOT EXISTS TOKEN_USAGE (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id       INTEGER NOT NULL,
            date          TEXT    NOT NULL,
            model         TEXT    NOT NULL DEFAULT 'claude-haiku-4-5-20251001',
            input_tokens  INTEGER DEFAULT 0,
            output_tokens INTEGER DEFAULT 0
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_token_usage_user_date_model
            ON TOKEN_USAGE(user_id, date, model);

        CREATE TABLE IF NOT EXISTS CUSTOM_FLAG_RULES (
            rule_id    INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id    INTEGER NOT NULL,
            name       TEXT    NOT NULL,
            keyword    TEXT    NOT NULL,
            field      TEXT    NOT NULL DEFAULT 'event_type',
            severity   INTEGER NOT NULL DEFAULT 2,
            created_at TEXT
        );

        CREATE TABLE IF NOT EXISTS EXTENSION_API_KEYS (
            key_id      INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER NOT NULL,
            key_hash    TEXT    NOT NULL UNIQUE,
            key_prefix  TEXT    NOT NULL,
            label       TEXT,
            scope       TEXT    NOT NULL DEFAULT 'rw',
            created_at  TEXT    NOT NULL,
            last_used   TEXT
        );

        CREATE TABLE IF NOT EXISTS CUSTOM_TRACKERS (
            tracker_id  INTEGER PRIMARY KEY AUTOINCREMENT,
            added_by    INTEGER NOT NULL,
            name        TEXT    NOT NULL,
            domain      TEXT    NOT NULL UNIQUE,
            category    TEXT    NOT NULL DEFAULT 'analytics',
            created_at  TEXT    NOT NULL
        );

        CREATE TABLE IF NOT EXISTS NOTIFICATION_LOG (
            notif_id    INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER NOT NULL,
            type        TEXT    NOT NULL,
            message     TEXT    NOT NULL,
            read        INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT    NOT NULL
        );

        CREATE TABLE IF NOT EXISTS EXTENSION_BLOCKLIST (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER NOT NULL,
            domain      TEXT    NOT NULL,
            created_at  TEXT    NOT NULL,
            UNIQUE(user_id, domain)
        );

        CREATE TABLE IF NOT EXISTS USER_EXTENSION_SETTINGS (
            user_id    INTEGER PRIMARY KEY,
            settings   TEXT    NOT NULL DEFAULT '{}',
            updated_at TEXT    NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_interaction_log_user_ts
            ON INTERACTION_LOG(user_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_interaction_log_event_type
            ON INTERACTION_LOG(event_type);
        CREATE INDEX IF NOT EXISTS idx_privacy_flags_log_id
            ON PRIVACY_FLAGS(log_id);
        CREATE INDEX IF NOT EXISTS idx_risk_snapshot_user_ts
            ON RISK_SCORE_SNAPSHOT(user_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_user_apps_user
            ON USER_APPS(user_id);
        CREATE INDEX IF NOT EXISTS idx_app_score_history_meta
            ON APP_SCORE_HISTORY(user_id, metadata_id, analyzed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_notification_log_user_read
            ON NOTIFICATION_LOG(user_id, read, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_extension_blocklist_user
            ON EXTENSION_BLOCKLIST(user_id);
        CREATE INDEX IF NOT EXISTS idx_extension_api_keys_hash
            ON EXTENSION_API_KEYS(key_hash);
        CREATE INDEX IF NOT EXISTS idx_app_metadata_display_name
            ON APP_METADATA(display_name);
        CREATE INDEX IF NOT EXISTS idx_custom_trackers_domain
            ON CUSTOM_TRACKERS(domain);
        CREATE INDEX IF NOT EXISTS idx_chat_history_user_created
            ON CHAT_HISTORY(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_interaction_log_app_id
            ON INTERACTION_LOG(app_id);
    """)

    # Idempotent column additions for existing DBs
    conn = get_connection()
    try:
        for stmt in [
            "ALTER TABLE EXTENSION_API_KEYS ADD COLUMN scope TEXT NOT NULL DEFAULT 'rw'",
            "ALTER TABLE CUSTOM_TRACKERS ADD COLUMN description TEXT",
            "ALTER TABLE CUSTOM_TRACKERS ADD COLUMN privacy_policy_url TEXT",
            "ALTER TABLE APP_METADATA ADD COLUMN icon_data_url TEXT",
            "ALTER TABLE USER ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE USER ADD COLUMN session_token TEXT",
        ]:
            try:
                conn.execute(stmt)
                conn.commit()
            except Exception:
                pass  # Column already exists
    finally:
        conn.close()

init_db_extensions()


# ============================================================
# BACKGROUND SCHEDULER  (re-analyze stale apps every 7 days)
# ============================================================

def _run_scheduled_reanalysis():
    """Re-analyze all user apps that haven't been analyzed in 7 days."""
    from datetime import timedelta
    from app_analyzer import analyze_app_for_user
    from risk_engine import update_user_risk_snapshot

    cutoff = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    stale = query_all(
        """
        SELECT ua.user_id, ua.metadata_id, ua.display_name,
               am.privacy_policy_url
        FROM USER_APPS ua
        JOIN APP_METADATA am ON ua.metadata_id = am.metadata_id
        WHERE ua.last_analyzed_at IS NULL OR ua.last_analyzed_at < ?
        """,
        (cutoff,),
    )
    for row in stale:
        try:
            analysis = analyze_app_for_user(
                row["user_id"],
                row["metadata_id"],
                row["display_name"],
                row.get("privacy_policy_url", ""),
                background=True,
            )
            score = analysis.get("risk_score", 0)
            level = analysis.get("risk_level", "low")
            execute(
                """UPDATE USER_APPS SET last_risk_score=?, last_risk_level=?,
                   last_analyzed_at=datetime('now') WHERE user_id=? AND metadata_id=?""",
                (score, level, row["user_id"], row["metadata_id"]),
            )
            execute(
                "INSERT INTO APP_SCORE_HISTORY (metadata_id, user_id, score, analyzed_at) VALUES (?,?,?,datetime('now'))",
                (row["metadata_id"], row["user_id"], score),
            )
            update_user_risk_snapshot(row["user_id"], score)
        except Exception as exc:
            logger.error("[scheduler] reanalysis failed for user=%s app=%s: %s", row['user_id'], row['metadata_id'], exc)


def _run_risk_spike_check():
    """
    Daily job: check each user's latest risk snapshot vs 7 days ago.
    If score increased by >10 points, insert a NOTIFICATION_LOG entry.
    """
    from datetime import timedelta
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    users = query_all("SELECT user_id FROM USER", ())
    for row in users:
        uid = row["user_id"]
        try:
            latest = query_one(
                "SELECT score FROM RISK_SCORE_SNAPSHOT WHERE user_id=? ORDER BY timestamp DESC LIMIT 1",
                (uid,),
            )
            previous = query_one(
                "SELECT score FROM RISK_SCORE_SNAPSHOT WHERE user_id=? AND timestamp <= ? ORDER BY timestamp DESC LIMIT 1",
                (uid, week_ago),
            )
            if not latest or not previous:
                continue
            delta = latest["score"] - previous["score"]
            if delta >= 10:
                # Check we haven't already sent an alert today
                today = datetime.now(timezone.utc).date().isoformat()
                existing = query_one(
                    "SELECT notif_id FROM NOTIFICATION_LOG WHERE user_id=? AND type='risk_spike' AND date(created_at)=?",
                    (uid, today),
                )
                if not existing:
                    msg = (
                        f"Your privacy risk score rose {delta:.0f} points this week "
                        f"(now {latest['score']:.0f}/100). Review your recent activity."
                    )
                    execute(
                        "INSERT INTO NOTIFICATION_LOG (user_id, type, message, read, created_at) VALUES (?,?,?,0,?)",
                        (uid, "risk_spike", msg, datetime.now(timezone.utc).isoformat()),
                    )
        except Exception as exc:
            logger.error("[scheduler] risk spike check failed for user %s: %s", uid, exc)


def _run_weekly_digest():
    """Generate weekly privacy digest entries for all users with extension activity."""
    from datetime import timedelta
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()

    active_users = query_all(
        """SELECT DISTINCT user_id FROM INTERACTION_LOG
           WHERE event_type = 'page_visit' AND timestamp >= ?""",
        (week_ago,),
    )
    for row in active_users:
        uid = row["user_id"]
        try:
            visits = query_one(
                "SELECT COUNT(*) as cnt FROM INTERACTION_LOG WHERE user_id=? AND event_type='page_visit' AND timestamp>=?",
                (uid, week_ago),
            )
            flags = query_one(
                """SELECT COUNT(*) as cnt FROM PRIVACY_FLAGS pf
                   JOIN INTERACTION_LOG il ON il.log_id=pf.log_id
                   WHERE il.user_id=? AND il.timestamp>=?""",
                (uid, week_ago),
            )
            high_risk = query_one(
                """SELECT COUNT(*) as cnt FROM PRIVACY_FLAGS pf
                   JOIN INTERACTION_LOG il ON il.log_id=pf.log_id
                   WHERE il.user_id=? AND pf.type='high_risk_page' AND il.timestamp>=?""",
                (uid, week_ago),
            )
            v = visits["cnt"] if visits else 0
            f = flags["cnt"] if flags else 0
            h = high_risk["cnt"] if high_risk else 0

            details = (
                f"Weekly digest: {v} page visits, {f} privacy flags raised, "
                f"{h} high-risk pages detected in the last 7 days."
            )
            execute(
                "INSERT INTO INTERACTION_LOG (user_id, event_type, details, timestamp) VALUES (?,?,?,?)",
                (uid, "weekly_digest", details, datetime.now(timezone.utc).isoformat()),
            )
            # T3: Also push as a notification
            execute(
                "INSERT INTO NOTIFICATION_LOG (user_id, type, message, read, created_at) VALUES (?,?,?,0,?)",
                (uid, "weekly_digest", details, datetime.now(timezone.utc).isoformat()),
            )
        except Exception as exc:
            logger.error("[scheduler] weekly digest failed for user %s: %s", uid, exc)


try:
    from apscheduler.schedulers.background import BackgroundScheduler
    from apscheduler.triggers.interval import IntervalTrigger
    from apscheduler.triggers.cron import CronTrigger

    _scheduler = BackgroundScheduler(daemon=True)
    _scheduler.add_job(
        _run_scheduled_reanalysis,
        trigger=IntervalTrigger(days=7),
        id="reanalysis",
        replace_existing=True,
    )
    _scheduler.add_job(
        _run_weekly_digest,
        trigger=CronTrigger(day_of_week="mon", hour=8, minute=0),
        id="weekly_digest",
        replace_existing=True,
    )
    _scheduler.add_job(
        _run_risk_spike_check,
        trigger=CronTrigger(hour=9, minute=0),  # daily at 9am UTC
        id="risk_spike_check",
        replace_existing=True,
    )
    def _run_db_vacuum():
        from db import get_connection
        try:
            with get_connection() as conn:
                conn.execute("PRAGMA optimize")
                conn.execute("VACUUM")
            logger.info("[scheduler] DB vacuum complete")
        except Exception as exc:
            logger.error("[scheduler] vacuum failed: %s", exc)

    _scheduler.add_job(
        _run_db_vacuum,
        trigger=CronTrigger(day_of_week="sun", hour=3, minute=0),
        id="db_vacuum",
        replace_existing=True,
    )

    def _run_data_retention():
        """Prune old interaction logs (>90 days) and read notifications (>30 days)."""
        from datetime import timedelta
        log_cutoff = (datetime.now(timezone.utc) - timedelta(days=90)).isoformat()
        notif_cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        try:
            execute(
                "DELETE FROM PRIVACY_FLAGS WHERE log_id IN (SELECT log_id FROM INTERACTION_LOG WHERE timestamp < ?)",
                (log_cutoff,),
            )
            result_logs = execute("DELETE FROM INTERACTION_LOG WHERE timestamp < ?", (log_cutoff,))
            result_notifs = execute("DELETE FROM NOTIFICATION_LOG WHERE read=1 AND created_at < ?", (notif_cutoff,))
            logger.info("[scheduler] retention: pruned logs older than 90d and read notifications older than 30d")
        except Exception as exc:
            logger.error("[scheduler] retention cleanup failed: %s", exc)

    _scheduler.add_job(
        _run_data_retention,
        trigger=CronTrigger(hour=2, minute=0),  # daily at 2am UTC
        id="data_retention",
        replace_existing=True,
    )

    _scheduler.start()
    logger.info("[scheduler] APScheduler started — reanalysis 7d, digest Mon 8am, spike check daily 9am, retention daily 2am, vacuum Sun 3am")
except Exception as _sched_err:
    logger.warning("[scheduler] APScheduler not available: %s", _sched_err)


# ============================================================
# SECURITY HEADERS  (applied to every response)
# ============================================================

# ── Per-user rate-limit counter (in-memory, resets each minute) ──────────────
_rl_lock = threading.Lock()
_rl_counts = {}  # {(user_id, minute_bucket): count}
_rl_limit = 120  # requests per minute per user

def _rl_track(user_id):
    bucket = (user_id, int(time.time() // 60))
    with _rl_lock:
        _rl_counts[bucket] = _rl_counts.get(bucket, 0) + 1
        count = _rl_counts[bucket]
        # prune stale buckets
        current_min = int(time.time() // 60)
        stale = [k for k in _rl_counts if k[1] < current_min - 2]
        for k in stale:
            del _rl_counts[k]
    return count


@app.before_request
def https_redirect():
    """In production, redirect plain HTTP requests to HTTPS."""
    if _IS_PROD and request.headers.get("X-Forwarded-Proto", "https") == "http":
        url = request.url.replace("http://", "https://", 1)
        return jsonify({"redirect": url}), 301 if request.method == "GET" else 308


@app.before_request
def assign_request_id():
    """Assign a unique request ID for tracing (stored in g and echoed back)."""
    g.request_id = request.headers.get("X-Request-ID") or secrets.token_hex(8)


@app.after_request
def add_security_headers(response):
    # Echo request ID for client-side correlation
    response.headers["X-Request-ID"] = getattr(g, "request_id", "")
    # Rate-limit tracking headers
    uid = getattr(g, "current_user_id", None)
    if uid and request.path.startswith("/api/"):
        used = _rl_track(uid)
        remaining = max(0, _rl_limit - used)
        reset_ts = (int(time.time() // 60) + 1) * 60
        response.headers["X-RateLimit-Limit"] = str(_rl_limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        response.headers["X-RateLimit-Reset"] = str(reset_ts)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Permissions-Policy"] = (
        "geolocation=(), camera=(), microphone=(), payment=()"
    )
    if IS_PRODUCTION:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    # CSP — 'unsafe-inline' removed from script-src (Vite bundles have no inline scripts)
    # style 'unsafe-inline' kept for React inline styles; fonts.googleapis.com for landing page
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "connect-src 'self'; "
        "img-src 'self' data: https:; "
        "frame-ancestors 'none';"
    )
    return response


# ============================================================
# INPUT SANITIZATION HELPERS
# ============================================================

_SAFE_TEXT_RE = re.compile(r"[^\w\s\-_.,!?@#()'\"/\\:;+&=%$\u00C0-\u024F]", re.UNICODE)

def sanitize_text(value, max_len=200):
    """Strip control chars, limit length, collapse whitespace."""
    if not isinstance(value, str):
        return ""
    value = value.strip()[:max_len]
    value = _SAFE_TEXT_RE.sub("", value)
    return value


def sanitize_url(value, max_len=512):
    """Basic URL sanitisation — allow only http(s) schemes."""
    if not isinstance(value, str):
        return ""
    value = value.strip()[:max_len]
    if value and not re.match(r"^https?://", value, re.IGNORECASE):
        return ""
    return value


# ============================================================
# AUTH DECORATOR
#  - In dev we always make sure some user is "logged in"
# ============================================================

# Lets you sign in to a local demo by typing a username. Never available in production.
DEMO_LOGIN = os.environ.get("DEMO_LOGIN", "").lower() == "true" and not IS_PRODUCTION

def require_auth(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        user_id = session.get("user_id")

        if not user_id:
            return jsonify({"error": "Authentication required"}), 401

        g.current_user_id = user_id
        return f(*args, **kwargs)

    return wrapper


def require_admin(f):
    """Decorator: requires authenticated user with is_admin=1."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        user_id = session.get("user_id")
        if not user_id:
            return jsonify({"error": "Authentication required"}), 401
        row = query_one("SELECT is_admin FROM USER WHERE user_id = ?", (user_id,))
        if not row or not row["is_admin"]:
            return jsonify({"error": "Admin access required"}), 403
        g.current_user_id = user_id
        return f(*args, **kwargs)
    return wrapper


def _current_user_is_admin():
    """Check if the session user has admin privileges (cached in g)."""
    if hasattr(g, "_is_admin"):
        return g._is_admin
    uid = getattr(g, "current_user_id", None)
    if not uid:
        g._is_admin = False
        return False
    row = query_one("SELECT is_admin FROM USER WHERE user_id = ?", (uid,))
    g._is_admin = bool(row and row["is_admin"])
    return g._is_admin


def _safe_int_arg(name, default, min_val=None, max_val=None):
    """Parse a query-string integer, clamping to min/max. Returns default on error."""
    try:
        val = int(request.args.get(name, default))
    except (ValueError, TypeError):
        val = default
    if min_val is not None:
        val = max(min_val, val)
    if max_val is not None:
        val = min(max_val, val)
    return val


# ============================================================
# HELPERS
# ============================================================

def now_iso():
    """
    Return a UTC, timezone-aware ISO8601 string with Z suffix.
    This keeps timestamps consistent with what assistant_summary parses.
    """
    return (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


# USER.email is required and unique, but sign-up does not ask for one.
_NO_EMAIL = "@no-email.invalid"


def row_to_dict(row):
    """sqlite3.Row -> plain dict. A placeholder email comes back empty."""
    if row is None:
        return None
    return {k: "" if k == "email" and str(row[k]).endswith(_NO_EMAIL) else row[k] for k in row.keys()}


# ============================================================
# LOGIN / SESSION
# ============================================================

_USERNAME_RE = re.compile(r"[\w.\-]{1,64}")


def _set_session_user(user_id):
    """
    Point the session at a user. Each account has a random session_token, and a cookie
    works only while it holds the current one (see drop_ended_session). Logging out clears it.
    """
    execute(
        "UPDATE USER SET session_token = ? WHERE user_id = ? AND session_token IS NULL",
        (secrets.token_hex(16), user_id),
    )
    user = query_one("SELECT user_id, username, session_token FROM USER WHERE user_id = ?", (user_id,))
    session["user_id"] = user["user_id"]
    session["username"] = user["username"]
    session["token"] = user["session_token"]


def _start_session(user_id):
    """Sign this browser in. Starting from an empty session prevents session fixation."""
    session.clear()
    _set_session_user(user_id)


@app.before_request
def drop_ended_session():
    """Sign out a cookie whose account was logged out or deleted."""
    # The second pair is set while an admin views someone's account: the admin must be signed in too.
    for id_key, token_key in (("user_id", "token"), ("original_user_id", "original_token")):
        if id_key in session:
            user = query_one("SELECT session_token FROM USER WHERE user_id = ?", (session[id_key],))
            if not user or not user["session_token"] or user["session_token"] != session.get(token_key):
                session.clear()


@app.route("/api/login", methods=["POST", "OPTIONS"])
@limiter.limit("8 per minute; 30 per hour", methods=["POST"])
def login():
    # CORS preflight
    if request.method == "OPTIONS":
        return ("", 204)
    if not DEMO_LOGIN:
        return jsonify({"error": "Sign in with your passkey."}), 403

    data = request.get_json(silent=True) or {}
    username = sanitize_text(data.get("username") or "", max_len=64)

    if not username:
        return jsonify({"error": "Username required"}), 400

    # Reject obviously non-alphanum usernames early
    if not re.match(r"^[\w.\-]{1,64}$", username):
        return jsonify({"error": "Invalid username format"}), 400

    row = query_one(
        "SELECT user_id, username, email, creation_date FROM USER WHERE username = ?",
        (username,),
    )

    if not row:
        return jsonify({"error": "User not found"}), 404

    _start_session(row["user_id"])

    return jsonify({"status": "logged_in", "user": row_to_dict(row)})


@app.errorhandler(429)
def ratelimit_handler(e):
    return jsonify({"error": "Too many requests. Slow down and try again."}), 429


@app.errorhandler(413)
def payload_too_large(e):
    return jsonify({"error": "Request payload too large."}), 413


@app.route("/api/logout", methods=["POST"])
def logout():
    """Signs you out on every device."""
    # An admin viewing someone's account signs out themselves, not that person.
    uid = session.get("original_user_id") or session.get("user_id")
    if uid:
        execute("UPDATE USER SET session_token = NULL WHERE user_id = ?", (uid,))
    session.clear()
    return jsonify({"status": "logged_out"})


@app.route("/api/threat-library", methods=["GET"])
@limiter.limit("60 per minute")
def threat_library():
    """
    Public read-only tracker threat library.
    Returns the top trackers by category with anonymised usage counts.
    No auth required — intended as a research / portfolio showcase endpoint.
    """
    category = request.args.get("category", "").strip().lower()
    limit = _safe_int_arg("limit", 20, min_val=1, max_val=100)

    if category:
        rows = query_all(
            "SELECT name, domain, category, description FROM CUSTOM_TRACKERS WHERE category=? ORDER BY name LIMIT ?",
            (category, limit),
        )
    else:
        rows = query_all(
            "SELECT name, domain, category, description FROM CUSTOM_TRACKERS ORDER BY category, name LIMIT ?",
            (limit,),
        )

    # Attach seen_in_apps count without N+1: all domain matching done in Python
    # after a single APP_METADATA.trackers_json fetch (avoids one query per tracker)
    all_trackers_json = [
        (row_to_dict(r).get("trackers_json") or "")
        for r in query_all("SELECT trackers_json FROM APP_METADATA WHERE trackers_json IS NOT NULL")
    ]
    result = []
    for r in rows:
        d = row_to_dict(r)
        domain = d.get("domain") or ""
        d["seen_in_apps"] = sum(1 for tj in all_trackers_json if domain and domain in tj) if domain else 0
        result.append(d)

    categories = [row_to_dict(r) for r in query_all(
        "SELECT DISTINCT category FROM CUSTOM_TRACKERS ORDER BY category", ()
    )]

    return jsonify({
        "trackers": result,
        "total": len(result),
        "categories": [c["category"] for c in categories],
    })


@app.route("/api/health", methods=["GET"])
def health_check():
    db_ok = False
    try:
        query_one("SELECT 1")
        db_ok = True
    except Exception:
        pass
    payload = {
        "status": "ok" if db_ok else "degraded",
        "db": "ok" if db_ok else "error",
        "version": os.environ.get("APP_VERSION", "dev"),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    return jsonify(payload), (200 if db_ok else 503)


@app.route("/api/session", methods=["GET"])
def get_session():
    uid = session.get("user_id")
    if not uid:
        return jsonify({"authenticated": False, "demo_login": DEMO_LOGIN})

    row = query_one(
        "SELECT user_id, username, email, creation_date, is_admin FROM USER WHERE user_id = ?",
        (uid,),
    )
    user_dict = row_to_dict(row) if row else {}
    resp = {"authenticated": True, "user": user_dict, "demo_login": DEMO_LOGIN}
    if session.get("is_impersonating"):
        resp["is_impersonating"] = True
        resp["original_username"] = session.get("original_username", "")
    return jsonify(resp)


# ============================================================
# USER DASHBOARD
# ============================================================

@app.route("/api/dashboard/user/<int:uid>", methods=["GET"])
@require_auth
def get_user_dashboard(uid):
    # Row-level authorization: users can only access their own dashboard
    if uid != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403

    # Basic user record
    user_row = query_one(
        "SELECT user_id, username, email, creation_date, is_admin FROM USER WHERE user_id = ?", (uid,)
    )

    # Logs (capped — prevents OOM for users with thousands of entries)
    logs = query_all(
        "SELECT * FROM INTERACTION_LOG WHERE user_id = ? ORDER BY timestamp DESC LIMIT 200",
        (uid,),
    )

    # Flags
    flags = query_all(
        """
        SELECT f.*, l.app_id
        FROM PRIVACY_FLAGS f
        JOIN INTERACTION_LOG l ON l.log_id = f.log_id
        WHERE l.user_id = ?
        ORDER BY f.flag_id DESC
        LIMIT 100
        """,
        (uid,),
    )

    # Profiles
    profiles = query_all(
        "SELECT * FROM SETTINGS_PROFILE WHERE user_id = ? ORDER BY profile_id ASC",
        (uid,),
    )

    # Risk snapshots (last 90 data points)
    snapshots = query_all(
        """
        SELECT *
        FROM RISK_SCORE_SNAPSHOT
        WHERE user_id = ?
        ORDER BY timestamp ASC
        LIMIT 90
        """,
        (uid,),
    )

    return jsonify(
        {
            "user": row_to_dict(user_row),
            "logs": [row_to_dict(r) for r in logs],
            "flags": [row_to_dict(r) for r in flags],
            "settings": [row_to_dict(r) for r in profiles],
            "snapshots": [row_to_dict(r) for r in snapshots],
        }
    )


@app.route("/api/user-apps/<int:metadata_id>", methods=["DELETE"])
@require_auth
def delete_user_app(metadata_id):
    uid = g.current_user_id

    execute(
        """
        DELETE FROM USER_APPS
        WHERE user_id = ? AND metadata_id = ?
        """,
        (uid, metadata_id),
    )

    return ("", 204)


@app.route("/api/app-metadata-search", methods=["GET"])
@require_auth
def search_app_metadata():
    q = request.args.get("q", "").strip()
    if not q:
        return jsonify([])
    rows = query_all(
        """SELECT metadata_id, display_name, category, default_risk_level, default_risk_score
           FROM APP_METADATA WHERE display_name LIKE ? ORDER BY display_name LIMIT 8""",
        (f"%{q}%",),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/user-apps/bulk-delete", methods=["DELETE"])
@require_auth
def bulk_delete_user_apps():
    data = request.get_json(silent=True) or {}
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        return jsonify({"error": "ids required"}), 400
    if len(ids) > 500:
        return jsonify({"error": "Too many ids; max 500 per request"}), 400
    placeholders = ",".join("?" * len(ids))
    execute(
        f"DELETE FROM USER_APPS WHERE user_id = ? AND metadata_id IN ({placeholders})",
        [g.current_user_id] + ids,
    )
    return jsonify({"ok": True, "deleted": len(ids)})


@app.route("/api/user-apps/add-from-catalog", methods=["POST"])
@require_auth
def add_user_app_from_catalog():
    """Quick-add: link an existing APP_METADATA row to the user without re-analyzing."""
    data = request.get_json(silent=True) or {}
    metadata_id = data.get("metadata_id")
    if not metadata_id:
        return jsonify({"error": "metadata_id required"}), 400
    row = query_one("SELECT metadata_id, display_name FROM APP_METADATA WHERE metadata_id = ?", (metadata_id,))
    if not row:
        return jsonify({"error": "App not found in catalog"}), 404
    try:
        execute(
            "INSERT OR IGNORE INTO USER_APPS (user_id, metadata_id) VALUES (?, ?)",
            (g.current_user_id, metadata_id),
        )
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    return jsonify({"ok": True, "metadata_id": metadata_id, "display_name": row["display_name"]}), 201


@app.route("/api/app-detail/<int:metadata_id>", methods=["GET"])
@require_auth
def get_app_detail(metadata_id):
    """
    Returns full app detail for the App Detail modal:
    APP_METADATA fields + fresh heuristic profile (dimensions, trackers, practices).
    Only accessible if the requesting user has this app in USER_APPS.
    """
    from risk_engine import heuristic_profile_for_app

    uid = g.current_user_id

    ua = query_one(
        """
        SELECT ua.*, am.slug, am.trackers_json, am.practices_json,
               am.default_risk_score, am.default_risk_level, am.canonical_url,
               am.icon_data_url
        FROM USER_APPS ua
        JOIN APP_METADATA am ON am.metadata_id = ua.metadata_id
        WHERE ua.user_id = ? AND ua.metadata_id = ?
        """,
        (uid, metadata_id),
    )

    if not ua:
        return jsonify({"error": "App not found"}), 404

    ua_dict = row_to_dict(ua)

    # Re-run heuristic for fresh dimensions/trackers/practices
    profile = heuristic_profile_for_app(
        ua_dict.get("display_name") or "",
        ua_dict.get("canonical_url") or ua_dict.get("url"),
        ua_dict.get("category"),
    )

    # Parse stored JSON arrays, fall back to fresh profile
    try:
        stored_trackers = json.loads(ua_dict.get("trackers_json") or "[]")
    except (json.JSONDecodeError, TypeError):
        stored_trackers = []

    try:
        stored_practices = json.loads(ua_dict.get("practices_json") or "[]")
    except (json.JSONDecodeError, TypeError):
        stored_practices = []

    return jsonify({
        "metadata_id": metadata_id,
        "display_name": ua_dict.get("display_name"),
        "slug": ua_dict.get("slug"),
        "url": ua_dict.get("canonical_url") or ua_dict.get("url"),
        "category": ua_dict.get("category"),
        "last_risk_score": ua_dict.get("last_risk_score"),
        "last_risk_level": ua_dict.get("last_risk_level"),
        "last_analyzed_at": ua_dict.get("last_analyzed_at"),
        "icon_data_url": ua_dict.get("icon_data_url"),
        "dimensions": profile.get("dimensions", []),
        "trackers": stored_trackers or profile.get("trackers", []),
        "practices": stored_practices or profile.get("practices", []),
        "summary": profile.get("summary_short") or profile.get("summary"),
    })


# ============================================================
# APP SCORE HISTORY  (per-app sparkline data)
# ============================================================

@app.route("/api/app-score-history/<int:metadata_id>", methods=["GET"])
@require_auth
def get_app_score_history(metadata_id):
    uid = g.current_user_id
    rows = query_all(
        """
        SELECT score, level, analyzed_at
        FROM APP_SCORE_HISTORY
        WHERE user_id = ? AND metadata_id = ?
        ORDER BY analyzed_at ASC
        LIMIT 50
        """,
        (uid, metadata_id),
    )
    return jsonify([row_to_dict(r) for r in rows])


# ============================================================
# APP PERCENTILE  (A4 — compare a user's app score against all users)
# ============================================================

@app.route("/api/app-percentile/<int:metadata_id>", methods=["GET"])
@require_auth
def get_app_percentile(metadata_id):
    """Return the user's latest risk score for an app plus its percentile rank
    among all users who have analyzed the same app."""
    uid = g.current_user_id

    # User's own latest score
    my_row = query_one(
        """SELECT last_risk_score FROM USER_APPS
           WHERE user_id = ? AND metadata_id = ?""",
        (uid, metadata_id),
    )
    if not my_row or my_row["last_risk_score"] is None:
        return jsonify({"error": "No score available for this app"}), 404

    my_score = my_row["last_risk_score"]

    # All users' latest scores for the same app
    all_rows = query_all(
        "SELECT last_risk_score FROM USER_APPS WHERE metadata_id = ? AND last_risk_score IS NOT NULL",
        (metadata_id,),
    )
    all_scores = [r["last_risk_score"] for r in all_rows]

    # In a small group, an average gives away what the others scored.
    if len(all_scores) < 5:
        return jsonify({"my_score": my_score, "percentile": None})

    below = sum(1 for s in all_scores if s < my_score)
    percentile = round((below / len(all_scores)) * 100)
    mean = round(sum(all_scores) / len(all_scores), 1)

    return jsonify({
        "my_score": my_score,
        "percentile": percentile,
        "sample_size": len(all_scores),
        "mean": mean,
    })


# ============================================================
# ADMIN STATS
# ============================================================

# Simple in-memory cache for admin stats (30-second TTL)
_admin_stats_cache = {"data": None, "expires": 0}
_admin_stats_lock = threading.Lock()

def _invalidate_stats_cache():
    """Force admin stats cache to expire on next request."""
    with _admin_stats_lock:
        _admin_stats_cache["expires"] = 0

@app.route("/api/admin/stats", methods=["GET"])
@require_admin
@limiter.limit("30 per minute")
def get_admin_stats():
    now = time.time()
    with _admin_stats_lock:
        if _admin_stats_cache["data"] and now < _admin_stats_cache["expires"]:
            return jsonify(_admin_stats_cache["data"])

    total_users = query_one("SELECT COUNT(*) AS c FROM USER")["c"]
    total_logs = query_one("SELECT COUNT(*) AS c FROM INTERACTION_LOG")["c"]
    total_flags = query_one("SELECT COUNT(*) AS c FROM PRIVACY_FLAGS")["c"]
    total_apps = query_one("SELECT COUNT(*) AS c FROM APP_METADATA")["c"]
    from db import table_exists as _table_exists
    total_chats = query_one("SELECT COUNT(*) AS c FROM CHAT_HISTORY")["c"] if _table_exists("CHAT_HISTORY") else 0
    total_user_apps = query_one("SELECT COUNT(*) AS c FROM USER_APPS")["c"]

    # New users in past 7 days, grouped by day
    new_users_7d = query_all(
        """SELECT date(creation_date) as day, COUNT(*) as count FROM USER
           WHERE creation_date >= date('now', '-6 days')
           GROUP BY day ORDER BY day""",
    )

    result = {
        "user_count": total_users,
        "total_users": total_users,
        "total_logs": total_logs,
        "log_count": total_logs,
        "total_flags": total_flags,
        "flag_count": total_flags,
        "app_count": total_apps,
        "total_apps": total_apps,
        "total_chats": total_chats,
        "total_user_apps": total_user_apps,
        "new_users_7d": [row_to_dict(r) for r in new_users_7d],
    }
    with _admin_stats_lock:
        _admin_stats_cache["data"] = result
        _admin_stats_cache["expires"] = now + 30  # 30-second TTL
    return jsonify(result)


@app.route("/api/admin/recent-activity", methods=["GET"])
@require_admin
@limiter.limit("30 per minute")
def admin_recent_activity():
    """Return the last 10 INTERACTION_LOG entries across all users for admin feed."""
    rows = query_all(
        """SELECT il.log_id, il.user_id, u.username, il.event_type,
                  il.details, il.timestamp
           FROM INTERACTION_LOG il
           LEFT JOIN USER u ON u.user_id = il.user_id
           ORDER BY il.log_id DESC LIMIT 10"""
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/catalog", methods=["GET"])
@require_auth
def get_catalog():
    """Return all apps in APP_METADATA for catalog browser, optionally filtered by ?q=."""
    q = request.args.get("q", "").strip()
    if q:
        rows = query_all(
            "SELECT metadata_id, display_name, category, canonical_url, "
            "default_risk_score AS last_risk_score, default_risk_level AS last_risk_level "
            "FROM APP_METADATA WHERE display_name LIKE ? ORDER BY display_name LIMIT 100",
            (f"%{q}%",),
        )
    else:
        rows = query_all(
            "SELECT metadata_id, display_name, category, canonical_url, "
            "default_risk_score AS last_risk_score, default_risk_level AS last_risk_level "
            "FROM APP_METADATA ORDER BY display_name LIMIT 200"
        )
    return jsonify([row_to_dict(r) for r in rows])


# ============================================================
# ADMIN: USERS
# ============================================================

@app.route("/api/users", methods=["GET", "POST", "OPTIONS"])
@require_admin
@limiter.limit("10 per minute", methods=["POST"], key_func=get_user_key)
def admin_users():
    # Preflight
    if request.method == "OPTIONS":
        return ("", 204)

    if request.method == "GET":
        limit = _safe_int_arg("limit", 500, min_val=1, max_val=2000)
        offset = _safe_int_arg("offset", 0, min_val=0)
        rows = query_all(
            "SELECT user_id, username, email, creation_date "
            "FROM USER ORDER BY user_id LIMIT ? OFFSET ?",
            (limit, offset),
        )
        return jsonify([row_to_dict(r) for r in rows])

    # POST -> create a new user (simple dev helper)
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    email = (data.get("email") or "").strip()

    if not username:
        return jsonify({"error": "Username is required"}), 400

    # Use timezone-aware UTC for creation_date epoch
    creation_date = int(datetime.now(timezone.utc).timestamp())
    execute(
        "INSERT INTO USER (username, email, creation_date) VALUES (?, ?, ?)",
        (username, email, creation_date),
    )
    new_row = query_one(
        "SELECT user_id, username, email, creation_date FROM USER WHERE username = ?",
        (username,),
    )
    return jsonify(row_to_dict(new_row)), 201


@app.route("/api/users/<int:uid>", methods=["GET"])
@require_admin
def get_single_user(uid):
    row = query_one(
        "SELECT user_id, username, email, creation_date FROM USER WHERE user_id = ?",
        (uid,),
    )
    if not row:
        return jsonify({"error": "User not found"}), 404
    return jsonify(row_to_dict(row))


# ============================================================
# ADMIN: LOGS / APPS / SETTINGS
# ============================================================

@app.route("/api/logs", methods=["GET"])
@require_admin
@limiter.limit("30 per minute")
def admin_get_logs():
    limit = _safe_int_arg("limit", 100, min_val=1, max_val=500)
    offset = _safe_int_arg("offset", 0, min_val=0, max_val=1_000_000)
    rows = query_all(
        """
        SELECT l.*, a.name AS app_name
        FROM INTERACTION_LOG l
        LEFT JOIN APP a ON a.app_id = l.app_id
        ORDER BY l.timestamp DESC
        LIMIT ? OFFSET ?
        """,
        (limit, offset),
    )
    total = query_one("SELECT COUNT(*) AS c FROM INTERACTION_LOG")["c"]
    return jsonify({"rows": [row_to_dict(r) for r in rows], "total": total, "limit": limit, "offset": offset})


@app.route("/api/apps", methods=["GET"])
@require_admin
@limiter.limit("30 per minute")
def admin_get_apps():
    q = request.args.get("q", "").strip()
    limit = _safe_int_arg("limit", 100, min_val=1, max_val=500)
    offset = _safe_int_arg("offset", 0, min_val=0, max_val=1_000_000)
    if q:
        rows = query_all(
            "SELECT app_id, name, category, base_risk_level FROM APP WHERE name LIKE ? ORDER BY name LIMIT 20",
            (f"%{q}%",),
        )
        return jsonify([row_to_dict(r) for r in rows])
    rows = query_all(
        "SELECT app_id, name, category, base_risk_level FROM APP ORDER BY name ASC LIMIT ? OFFSET ?",
        (limit, offset),
    )
    total = query_one("SELECT COUNT(*) AS c FROM APP")["c"]
    return jsonify({"rows": [row_to_dict(r) for r in rows], "total": total, "limit": limit, "offset": offset})


@app.route("/api/apps/flag-count", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def admin_app_flag_count():
    rows = query_all(
        """
        SELECT a.app_id,
               a.name,
               COUNT(f.flag_id) AS flag_count
        FROM APP a
        LEFT JOIN INTERACTION_LOG l ON l.app_id = a.app_id
        LEFT JOIN PRIVACY_FLAGS f ON f.log_id = l.log_id
        GROUP BY a.app_id
        ORDER BY flag_count DESC, a.name ASC
        LIMIT 200
        """
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/admin/submit-app", methods=["POST"])
@require_admin
def admin_submit_app():
    """Admin: add a new app to APP_METADATA for analysis."""
    data = request.get_json(force=True) or {}
    display_name = sanitize_text(data.get("display_name", "").strip())
    canonical_url = sanitize_url(data.get("canonical_url", "").strip())
    privacy_policy_url = sanitize_url(data.get("privacy_policy_url", "").strip())
    category = sanitize_text(data.get("category", "").strip())
    trackers = data.get("trackers", [])
    practices = data.get("practices", [])

    if not display_name:
        return jsonify({"error": "display_name is required"}), 400

    slug = re.sub(r"[^a-z0-9]+", "-", display_name.lower()).strip("-")
    existing = query_one("SELECT metadata_id FROM APP_METADATA WHERE slug = ?", (slug,))
    if existing:
        return jsonify({"error": f"App with slug '{slug}' already exists"}), 409

    import json as _json
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    new_id = execute(
        """INSERT INTO APP_METADATA
           (slug, display_name, canonical_url, privacy_policy_url, category,
            default_risk_level, default_risk_score,
            trackers_json, practices_json,
            source, last_reviewed_at, created_at, updated_at)
           VALUES (?,?,?,?,?, NULL, NULL, ?,?, 'admin', ?,?,?)""",
        (slug, display_name, canonical_url, privacy_policy_url, category,
         _json.dumps(trackers), _json.dumps(practices),
         now, now, now),
        pk="metadata_id",
    )
    return jsonify({"metadata_id": new_id, "slug": slug}), 201


@app.route("/api/admin/reanalyze-catalog", methods=["POST"])
@require_admin
@limiter.limit("2 per minute", key_func=get_user_key)
def admin_reanalyze_catalog():
    """Admin: re-run risk analysis for every app in APP_METADATA."""
    rows = query_all("SELECT metadata_id, display_name, canonical_url, category FROM APP_METADATA ORDER BY metadata_id")
    if not rows:
        return jsonify({"message": "No apps in catalog", "reanalyzed": 0}), 200

    success = 0
    failed = 0
    for row in rows:
        try:
            from app_analyzer import analyze_app  # type: ignore
            result = analyze_app(
                app_name=row["display_name"],
                url=row["canonical_url"] or None,
                category=row["category"] or None,
            )
            if result and "risk_score" in result:
                now_ts = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
                execute(
                    """UPDATE APP_METADATA
                       SET default_risk_score = ?, default_risk_level = ?, last_reviewed_at = ?, updated_at = ?
                       WHERE metadata_id = ?""",
                    (result["risk_score"], result.get("risk_level"), now_ts, now_ts, row["metadata_id"]),
                )
                success += 1
            else:
                failed += 1
        except Exception:
            failed += 1

    msg = f"Re-analyzed {success} apps" + (f"; {failed} failed" if failed else "")
    return jsonify({"message": msg, "reanalyzed": success, "failed": failed}), 200


@app.route("/api/admin/settings", methods=["GET"])
@require_admin
@limiter.limit("20 per minute")
def admin_get_all_settings():
    users = query_all(
        "SELECT user_id, username, email FROM USER ORDER BY user_id ASC"
    )
    profiles = query_all(
        """
        SELECT profile_id, user_id, profile_name, mode, is_active, creation_date
        FROM SETTINGS_PROFILE
        ORDER BY user_id, profile_id
        """
    )

    grouped = {}
    for u in users:
        grouped[u["user_id"]] = {
            "user_id": u["user_id"],
            "username": u["username"],
            "email": u.get("email", "No email on file"),
            "profiles": [],
        }

    for p in profiles:
        uid = p["user_id"]
        if uid not in grouped:
            grouped[uid] = {
                "user_id": uid,
                "username": f"User {uid}",
                "email": "Unknown",
                "profiles": [],
            }
        grouped[uid]["profiles"].append(row_to_dict(p))

    return jsonify(list(grouped.values()))


# ============================================================
# USER-FACING FLAGS / SNAPSHOTS / LOGS
# ============================================================

@app.route("/api/flags", methods=["GET"])
@require_auth
def get_my_flags():
    uid = g.current_user_id
    limit = _safe_int_arg("limit", 500, min_val=1, max_val=2000)
    offset = _safe_int_arg("offset", 0, min_val=0, max_val=1_000_000)
    rows = query_all(
        """
        SELECT f.*, l.app_id
        FROM PRIVACY_FLAGS f
        JOIN INTERACTION_LOG l ON l.log_id = f.log_id
        WHERE l.user_id = ?
        ORDER BY f.flag_id DESC
        LIMIT ? OFFSET ?
        """,
        (uid, limit, offset),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/flags/user/<int:user_id>", methods=["GET"])
@require_auth
def get_user_flags(user_id):
    if user_id != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403
    limit = _safe_int_arg("limit", 500, min_val=1, max_val=2000)
    offset = _safe_int_arg("offset", 0, min_val=0, max_val=1_000_000)
    rows = query_all(
        """
        SELECT f.flag_id, f.severity, f.description, f.log_id, f.type AS flag_type,
               l.app_id, l.timestamp
        FROM PRIVACY_FLAGS f
        JOIN INTERACTION_LOG l ON l.log_id = f.log_id
        WHERE l.user_id = ?
        ORDER BY f.flag_id DESC
        LIMIT ? OFFSET ?
        """,
        (user_id, limit, offset),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/snapshots", methods=["GET"])
@require_auth
def get_my_snapshots():
    uid = g.current_user_id
    rows = query_all(
        """
        SELECT *
        FROM RISK_SCORE_SNAPSHOT
        WHERE user_id = ?
        ORDER BY timestamp ASC
        LIMIT 1000
        """,
        (uid,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/snapshots/user/<int:user_id>", methods=["GET"])
@require_auth
def get_user_snapshots(user_id):
    if user_id != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403
    rows = query_all(
        """
        SELECT *
        FROM RISK_SCORE_SNAPSHOT
        WHERE user_id = ?
        ORDER BY timestamp ASC
        LIMIT 1000
        """,
        (user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/logs/user/<int:user_id>", methods=["GET"])
@require_auth
def get_user_logs(user_id):
    if user_id != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403
    limit = _safe_int_arg("limit", 500, min_val=1, max_val=2000)
    offset = _safe_int_arg("offset", 0, min_val=0, max_val=1_000_000)
    rows = query_all(
        """
        SELECT *
        FROM INTERACTION_LOG
        WHERE user_id = ?
        ORDER BY timestamp DESC
        LIMIT ? OFFSET ?
        """,
        (user_id, limit, offset),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/logs/<int:log_id>", methods=["DELETE", "OPTIONS"])
@require_auth
def delete_log(log_id):
    if request.method == "OPTIONS":
        return ("", 204)

    if not query_one("SELECT 1 AS mine FROM INTERACTION_LOG WHERE log_id = ? AND user_id = ?", (log_id, g.current_user_id)):
        return jsonify({"error": "Log not found"}), 404
    with transaction() as run:
        run("DELETE FROM PRIVACY_FLAGS WHERE log_id = ?", (log_id,))
        run("DELETE FROM INTERACTION_LOG WHERE log_id = ?", (log_id,))
    return ("", 204)


@app.route("/api/logs/bulk-delete", methods=["POST", "OPTIONS"])
@require_auth
def bulk_delete_logs():
    if request.method == "OPTIONS":
        return ("", 204)
    data = request.get_json(silent=True) or {}
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        return jsonify({"error": "No ids provided"}), 400
    if len(ids) > 500:
        return jsonify({"error": "Too many ids; max 500 per request"}), 400
    placeholders = ",".join("?" * len(ids))
    # Restrict to logs owned by the current user
    mine = f"FROM INTERACTION_LOG WHERE user_id = ? AND log_id IN ({placeholders})"
    params = [g.current_user_id] + ids
    deleted = query_one(f"SELECT COUNT(*) AS n {mine}", params)["n"]
    with transaction() as run:
        run(f"DELETE FROM PRIVACY_FLAGS WHERE log_id IN (SELECT log_id {mine})", params)
        run(f"DELETE {mine}", params)
    return jsonify({"deleted": deleted})


@app.route("/api/flags/<int:flag_id>", methods=["DELETE", "OPTIONS"])
@require_auth
def delete_flag(flag_id):
    if request.method == "OPTIONS":
        return ("", 204)
    # Only delete flags linked to this user's logs
    execute(
        "DELETE FROM PRIVACY_FLAGS WHERE flag_id = ? AND log_id IN (SELECT log_id FROM INTERACTION_LOG WHERE user_id = ?)",
        (flag_id, g.current_user_id),
    )
    return ("", 204)


@app.route("/api/flags/bulk-delete", methods=["POST", "OPTIONS"])
@require_auth
def bulk_delete_flags():
    if request.method == "OPTIONS":
        return ("", 204)
    data = request.get_json(silent=True) or {}
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        return jsonify({"error": "No ids provided"}), 400
    if len(ids) > 500:
        return jsonify({"error": "Too many ids; max 500 per request"}), 400
    placeholders = ",".join("?" * len(ids))
    execute(
        f"DELETE FROM PRIVACY_FLAGS WHERE flag_id IN ({placeholders}) AND log_id IN (SELECT log_id FROM INTERACTION_LOG WHERE user_id = ?)",
        ids + [g.current_user_id],
    )
    return jsonify({"deleted": len(ids)})


# ============================================================
# SETTINGS: LIST / CRUD / ACTIVE PROFILE
# ============================================================

@app.route("/api/settings", methods=["GET", "POST", "OPTIONS"])
@require_auth
@limiter.limit("20 per minute", methods=["POST"], key_func=get_user_key)
def settings_collection():
    if request.method == "OPTIONS":
        return ("", 204)

    uid = g.current_user_id

    if request.method == "GET":
        rows = query_all(
            "SELECT * FROM SETTINGS_PROFILE "
            "WHERE user_id = ? ORDER BY profile_id ASC",
            (uid,),
        )
        return jsonify([row_to_dict(r) for r in rows])

    # POST create a new profile
    data = request.get_json(silent=True) or {}
    profile_name = (data.get("profile_name") or "New profile").strip()
    mode = (data.get("mode") or "balanced").lower()
    description = (data.get("description") or "").strip()
    user_id = uid  # always the authenticated user; never trust client-supplied user_id

    payload = {}
    if description:
        payload["description"] = description

    execute(
        """
        INSERT INTO SETTINGS_PROFILE (mode, data, creation_date, user_id, profile_name, is_active)
        VALUES (?, ?, ?, ?, ?, 0)
        """,
        (mode, json.dumps(payload), now_iso(), user_id, profile_name),
    )

    # Return updated list for this user
    rows = query_all(
        "SELECT * FROM SETTINGS_PROFILE "
        "WHERE user_id = ? ORDER BY profile_id ASC",
        (user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows]), 201


@app.route("/api/settings/user/<int:user_id>", methods=["GET"])
@require_auth
def get_settings_for_user(user_id):
    if user_id != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403
    rows = query_all(
        "SELECT * FROM SETTINGS_PROFILE "
        "WHERE user_id = ? ORDER BY profile_id ASC",
        (user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/settings/profile/<int:profile_id>", methods=["GET"])
@require_auth
def get_single_profile(profile_id):
    row = query_one(
        "SELECT * FROM SETTINGS_PROFILE WHERE profile_id = ?", (profile_id,)
    )
    if not row:
        return jsonify({"error": "Profile not found"}), 404
    if row["user_id"] != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403
    return jsonify(row_to_dict(row))


@app.route("/api/settings/<int:profile_id>", methods=["PUT", "DELETE", "OPTIONS"])
@require_auth
def profile_detail(profile_id):
    if request.method == "OPTIONS":
        return ("", 204)

    # Ownership check for both DELETE and PUT
    existing = query_one("SELECT user_id FROM SETTINGS_PROFILE WHERE profile_id = ?", (profile_id,))
    if not existing:
        return jsonify({"error": "Profile not found"}), 404
    if existing["user_id"] != g.current_user_id and not _current_user_is_admin():
        return jsonify({"error": "Access denied"}), 403

    if request.method == "DELETE":
        execute("DELETE FROM SETTINGS_PROFILE WHERE profile_id = ?", (profile_id,))
        return ("", 204)

    # PUT -> update
    data = request.get_json(silent=True) or {}
    profile_name = (data.get("profile_name") or "New profile").strip()
    mode = (data.get("mode") or "balanced").lower()
    config = data.get("data") or {}
    description = (data.get("description") or "").strip()

    if isinstance(config, dict) and description:
        config = {**config, "description": description}

    execute(
        """
        UPDATE SETTINGS_PROFILE
        SET profile_name = ?, mode = ?, data = ?
        WHERE profile_id = ?
        """,
        (profile_name, mode, json.dumps(config), profile_id),
    )
    row = query_one(
        "SELECT * FROM SETTINGS_PROFILE WHERE profile_id = ?", (profile_id,)
    )
    return jsonify(row_to_dict(row))


@app.route("/api/settings/set-active/<int:profile_id>", methods=["PUT", "OPTIONS"])
@require_auth
def set_active_profile(profile_id):
    # Handle CORS preflight
    if request.method == "OPTIONS":
        return ("", 204)

    uid = g.current_user_id

    # Make sure this profile belongs to the current user
    row = query_one(
        "SELECT user_id FROM SETTINGS_PROFILE WHERE profile_id = ?", (profile_id,)
    )
    if not row:
        return jsonify({"error": "Profile not found"}), 404
    if row["user_id"] != uid:
        return jsonify({"error": "Cannot activate another user's profile"}), 403

    # Clear current active
    execute(
        "UPDATE SETTINGS_PROFILE SET is_active = 0 WHERE user_id = ?",
        (uid,),
    )
    # Activate selected
    execute(
        "UPDATE SETTINGS_PROFILE SET is_active = 1 WHERE profile_id = ?",
        (profile_id,),
    )

    rows = query_all(
        "SELECT * FROM SETTINGS_PROFILE "
        "WHERE user_id = ? ORDER BY profile_id ASC",
        (uid,),
    )
    return jsonify([row_to_dict(r) for r in rows])


# ============================================================
# USER-FACING: USER_APPS (Analyzed Apps)
# ============================================================

@app.route("/api/user-apps", methods=["GET"])
@require_auth
def get_user_apps():
    uid = g.current_user_id

    rows = query_all(
        """
        SELECT 
            ua.metadata_id,
            ua.display_name,
            ua.url,
            ua.category,
            ua.last_risk_score,
            ua.last_risk_level,
            ua.last_analyzed_at,
            am.slug,
            am.canonical_url,
            am.icon_data_url
        FROM USER_APPS ua
        JOIN APP_METADATA am ON am.metadata_id = ua.metadata_id
        WHERE ua.user_id = ?
        ORDER BY ua.last_analyzed_at DESC
        """,
        (uid,),
    )

    return jsonify([row_to_dict(r) for r in rows])


# ============================================================
# ASSISTANT SUMMARY
# ============================================================

@app.route("/api/assistant/summary", methods=["GET"])
@require_auth
@limiter.limit("6 per minute", key_func=get_user_key)
def assistant_summary():
    from datetime import datetime as dt_type, timedelta, timezone as tzmod

    uid = g.current_user_id

    try:
        # ------------------------------------
        # FETCH REQUIRED DATA (bounded queries to prevent OOM)
        # ------------------------------------
        logs = query_all(
            """
            SELECT *
            FROM INTERACTION_LOG
            WHERE user_id = ?
            ORDER BY timestamp DESC
            LIMIT 200
            """,
            (uid,),
        )

        profiles = query_all(
            """
            SELECT *
            FROM SETTINGS_PROFILE
            WHERE user_id = ?
            ORDER BY profile_id ASC
            """,
            (uid,),
        )

        snapshots = query_all(
            """
            SELECT *
            FROM RISK_SCORE_SNAPSHOT
            WHERE user_id = ?
            ORDER BY timestamp ASC
            LIMIT 90
            """,
            (uid,),
        )

        flags = query_all(
            """
            SELECT f.*, l.timestamp AS created_at
            FROM PRIVACY_FLAGS f
            JOIN INTERACTION_LOG l ON l.log_id = f.log_id
            WHERE l.user_id = ?
            ORDER BY f.flag_id DESC
            LIMIT 100
            """,
            (uid,),
        )

        apps = query_all(
            """
            SELECT app_id AS id, name, category
            FROM APP
            ORDER BY name ASC
            LIMIT 500
            """
        )

        my_apps = query_all(
            """
            SELECT ua.display_name, ua.url, ua.category, ua.last_risk_score,
                   m.trackers_json, m.practices_json
            FROM USER_APPS ua
            JOIN APP_METADATA m ON m.metadata_id = ua.metadata_id
            WHERE ua.user_id = ?
            """,
            (uid,),
        )

        # Convert sqlite rows → dicts
        logs = [row_to_dict(r) for r in logs]
        profiles = [row_to_dict(r) for r in profiles]
        snapshots = [row_to_dict(r) for r in snapshots]
        flags = [row_to_dict(r) for r in flags]
        apps = [row_to_dict(r) for r in apps]

        # ------------------------------------
        # DATETIME PARSING (REQUIRED)
        # ------------------------------------
        def parse_ts(value):
            if isinstance(value, str):
                try:
                    cleaned = value
                    if cleaned.endswith("Z"):
                        cleaned = cleaned[:-1] + "+00:00"

                    dt = dt_type.fromisoformat(cleaned)

                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=tzmod.utc)

                    return dt
                except Exception:
                    return None

            if isinstance(value, dt_type):
                if value.tzinfo is None:
                    return value.replace(tzinfo=tzmod.utc)
                return value

            return None

        for log in logs:
            log["timestamp"] = parse_ts(log.get("timestamp"))

        for f in flags:
            f["created_at"] = parse_ts(f.get("created_at"))

        for snap in snapshots:
            snap["timestamp"] = parse_ts(snap.get("timestamp"))

        # ------------------------------------
        # FULL DATASOURCE IMPLEMENTATION
        # ------------------------------------
        class DataSource:
            def __init__(self, logs, profiles, flags, apps, snapshots):
                self.logs = logs
                self.profiles = profiles
                self.flags = flags
                self.apps = apps
                self.snapshots = snapshots

            # ---------- LOGS ----------
            def get_logs(self, user_id, start, end):
                return [
                    log
                    for log in self.logs
                    if isinstance(log.get("timestamp"), dt_type)
                    and start <= log["timestamp"] <= end
                ]

            def get_logs_last_7d(self, user_id, now):
                cutoff = now - timedelta(days=7)
                return [
                    log
                    for log in self.logs
                    if isinstance(log.get("timestamp"), dt_type)
                    and log["timestamp"] >= cutoff
                ]

            # ---------- FLAGS ----------
            def get_flags(self, user_id, start, end):
                return [
                    f
                    for f in self.flags
                    if isinstance(f.get("created_at"), dt_type)
                    and start <= f["created_at"] <= end
                ]

            def get_flags_last_7d(self, user_id, now):
                cutoff = now - timedelta(days=7)
                return [
                    f
                    for f in self.flags
                    if isinstance(f.get("created_at"), dt_type)
                    and f["created_at"] >= cutoff
                ]

            # ---------- APPS ----------
            def get_apps_for_user(self, user_id):
                return self.apps

            # ---------- PROFILES ----------
            def get_active_profile_for_user(self, user_id):
                for p in self.profiles:
                    if p.get("is_active"):
                        return {
                            "id": p["profile_id"],
                            "name": p.get("profile_name"),
                            "mode": p.get("mode"),
                            "overall_hardness": 0.0,
                            "settings": {},
                        }
                return None

            def get_other_profiles_for_user(self, user_id):
                return [
                    {
                        "id": p["profile_id"],
                        "name": p.get("profile_name"),
                        "mode": p.get("mode"),
                        "overall_hardness": 0.0,
                    }
                    for p in self.profiles
                    if not p.get("is_active")
                ]

            # ---------- SNAPSHOTS ----------
            def get_snapshots(self, user_id):
                return self.snapshots

            # ---------- SAFETY ----------
            def __getattr__(self, name):
                def _missing(*args, **kwargs):
                    return []
                return _missing

        # Dismissed recommendations — used to filter the engine output
        dismissed_rows = query_all(
            "SELECT rec_id, status FROM DISMISSED_RECOMMENDATIONS WHERE user_id = ?",
            (uid,),
        )
        dismissed_ids = {r["rec_id"] for r in dismissed_rows if r["status"] == "dismissed"}

        data_source = DataSource(logs, profiles, flags, apps, snapshots)

        # Make risk_engine timestamps timezone-aware (UTC)
        import risk_engine

        # Safe override AFTER imports are valid
        def _safe_now():
            try:
                return dt_type.now(tzmod.utc)
            except Exception:
                return datetime.utcnow().replace(tzinfo=tzmod.utc)

        risk_engine.NOW_FN = _safe_now

        summary = generate_privacy_summary(uid, data_source)
        summary = run_assistant_engine(summary)

        if not isinstance(summary, dict):
            raise ValueError("assistant_engine produced non-dict output")

        # Filter out dismissed recommendations so they don't reappear
        if dismissed_ids and "recommendations" in summary:
            summary["recommendations"] = [
                r for r in summary["recommendations"]
                if r.get("id") not in dismissed_ids
            ]

        # Derive 6-dimension risk breakdown for radar chart
        def _clamp(v, lo=0, hi=100):
            return max(lo, min(hi, int(v)))

        def _average(values):
            return _clamp(sum(values) / len(values)) if values else 0

        # 1. App Risk: average score of your apps
        app_risk_dim = _average([a["last_risk_score"] for a in my_apps if a["last_risk_score"] is not None])

        # 2. Flag Activity — flags in last 7d (capped at 20 → 100)
        flag_count = summary.get("flag_summary", {}).get("total_flags", 0)
        flag_dim = _clamp(min(flag_count, 20) * 5)

        # 3. Data Sharing: average of the sharing score shown on each app's page
        profiles_by_app = [risk_engine.heuristic_profile_for_app(a["display_name"], a["url"], a["category"]) for a in my_apps]
        sharing_dim = _average([d["score"] for p in profiles_by_app for d in p["dimensions"] if d["id"] == "sharing"])

        # 4. Location Exposure: share of your apps with a tracker or practice that mentions location
        location_dim = _average([
            100 if "location" in f'{a["trackers_json"]}{a["practices_json"]}'.lower() else 0 for a in my_apps
        ])

        # 5. Profile Security Risk — each unresolved issue adds 20 pts (capped at 100)
        issues = summary.get("profile_analysis", {}).get("issues", [])
        profile_dim = _clamp(min(len(issues) * 20, 100))

        # 6. Activity Footprint — events in last 24h (capped at 50 → 100)
        events_24h = summary.get("activity", {}).get("logs_last_24h", 0)
        activity_dim = _clamp(min(events_24h, 50) * 2)

        summary["risk_dimensions"] = [
            {"dimension": "App Risk",          "score": app_risk_dim},
            {"dimension": "Flag Activity",     "score": flag_dim},
            {"dimension": "Data Sharing",      "score": sharing_dim},
            {"dimension": "Location Exposure", "score": location_dim},
            {"dimension": "Profile Security",  "score": profile_dim},
            {"dimension": "Activity Footprint","score": activity_dim},
        ]

        return jsonify(summary), 200

    except Exception as e:
        logger.error("[assistant_summary] crashed: %s", e, exc_info=True)
        resp = {
            "risk": { "score": None, "level": "unknown", "trend": {} },
            "flag_summary": { "total_flags": 0, "total_flags_24h": 0 },
            "activity": { "logs_last_24h": 0 },
            "narrative": { "short": "", "long": "" },
            "error": "assistant_engine_failed",
        }
        # Only expose internal error details to admins
        if _current_user_is_admin():
            resp["details"] = str(e)
        return jsonify(resp), 500


# ============================================================
# RECOMMENDATION PERSISTENCE
# ============================================================

@app.route("/api/recommendations/dismiss", methods=["POST"])
@require_auth
def dismiss_recommendation():
    uid = g.current_user_id
    data = request.get_json(silent=True) or {}
    rec_id = (data.get("rec_id") or "").strip()
    status = data.get("status", "dismissed")

    if not rec_id:
        return jsonify({"error": "rec_id is required"}), 400

    if status not in ("dismissed", "accepted"):
        status = "dismissed"

    ts = now_iso()

    execute(
        """
        INSERT INTO DISMISSED_RECOMMENDATIONS (user_id, rec_id, status, dismissed_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, rec_id) DO UPDATE SET status = excluded.status, dismissed_at = excluded.dismissed_at
        """,
        (uid, rec_id, status, ts),
    )

    return jsonify({"rec_id": rec_id, "status": status, "dismissed_at": ts})


@app.route("/api/recommendations/dismissed", methods=["GET"])
@require_auth
def get_dismissed_recommendations():
    uid = g.current_user_id
    rows = query_all(
        "SELECT rec_id, status, dismissed_at FROM DISMISSED_RECOMMENDATIONS WHERE user_id = ?",
        (uid,),
    )
    return jsonify(rows)


@app.route("/api/recommendations/undismiss/<path:rec_id>", methods=["DELETE"])
@require_auth
def undismiss_recommendation(rec_id):
    uid = g.current_user_id
    execute(
        "DELETE FROM DISMISSED_RECOMMENDATIONS WHERE user_id = ? AND rec_id = ?",
        (uid, rec_id),
    )
    return ("", 204)


# ============================================================
# CUSTOM FLAG RULES  (B1)
# ============================================================

@app.route("/api/flag-rules", methods=["GET"])
@require_auth
def get_flag_rules():
    uid = g.current_user_id
    rows = query_all("SELECT * FROM CUSTOM_FLAG_RULES WHERE user_id = ? ORDER BY rule_id ASC", (uid,))
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/flag-rules", methods=["POST"])
@require_auth
def create_flag_rule():
    uid = g.current_user_id
    data = request.get_json(force=True) or {}
    name = sanitize_text((data.get("name") or "").strip())
    keyword = sanitize_text((data.get("keyword") or "").strip())
    field = (data.get("field") or "event_type").strip()
    severity = int(data.get("severity", 2))

    if not name or not keyword:
        return jsonify({"error": "name and keyword are required"}), 400
    if field not in ("event_type", "event_details"):
        field = "event_type"
    severity = max(1, min(3, severity))

    new_id = execute(
        "INSERT INTO CUSTOM_FLAG_RULES (user_id, name, keyword, field, severity, created_at) VALUES (?,?,?,?,?,?)",
        (uid, name, keyword, field, severity, now_iso()),
        pk="rule_id",
    )
    return jsonify({"rule_id": new_id}), 201


@app.route("/api/flag-rules/<int:rule_id>", methods=["DELETE"])
@require_auth
def delete_flag_rule(rule_id):
    uid = g.current_user_id
    execute("DELETE FROM CUSTOM_FLAG_RULES WHERE rule_id = ? AND user_id = ?", (rule_id, uid))
    return ("", 204)


# Admin: view/create/delete all users' flag rules
@app.route("/api/admin/flag-rules", methods=["GET"])
@require_admin
def admin_list_flag_rules():
    rows = query_all(
        """SELECT cfr.*, u.username FROM CUSTOM_FLAG_RULES cfr
           LEFT JOIN USER u ON u.user_id = cfr.user_id
           ORDER BY cfr.rule_id DESC""",
        (),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/admin/flag-rules", methods=["POST"])
@require_admin
def admin_create_flag_rule():
    data = request.get_json(silent=True) or {}
    name = sanitize_text(data.get("name", ""), 100)
    keyword = sanitize_text(data.get("keyword", ""), 200)
    field = data.get("field", "event_type")
    severity = int(data.get("severity", 2))
    user_id = data.get("user_id") or g.current_user_id
    if field not in ("event_type", "event_details"):
        field = "event_type"
    severity = max(1, min(3, severity))
    if not name or not keyword:
        return jsonify({"error": "name and keyword required"}), 400
    execute(
        "INSERT INTO CUSTOM_FLAG_RULES (user_id, name, keyword, field, severity, created_at) VALUES (?,?,?,?,?,?)",
        (user_id, name, keyword, field, severity, now_iso()),
    )
    return jsonify({"ok": True}), 201


@app.route("/api/admin/flag-rules/<int:rule_id>", methods=["DELETE"])
@require_admin
def admin_delete_flag_rule(rule_id):
    execute("DELETE FROM CUSTOM_FLAG_RULES WHERE rule_id = ?", (rule_id,))
    return ("", 204)


@app.route("/api/flag-rules/run", methods=["POST"])
@require_auth
@limiter.limit("10 per hour", key_func=get_user_key)
def run_flag_rules():
    """Apply the user's custom flag rules to their recent logs and create PRIVACY_FLAGS."""
    uid = g.current_user_id
    rules = query_all("SELECT * FROM CUSTOM_FLAG_RULES WHERE user_id = ?", (uid,))
    if not rules:
        return jsonify({"triggered": 0})

    # Check last 24h of logs
    from datetime import timedelta
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    # INTERACTION_LOG columns: log_id, event_type, timestamp, details, user_id, app_id
    # field options: event_type or details (mapped from "event_details" to "details")
    logs = query_all(
        "SELECT log_id, event_type, details FROM INTERACTION_LOG WHERE user_id = ? AND timestamp >= ? LIMIT 1000",
        (uid, cutoff),
    )

    # Batch-fetch all existing custom flags for these logs upfront (avoids N+1)
    if logs:
        log_ids = [log["log_id"] for log in logs]
        placeholders = ",".join("?" * len(log_ids))
        existing_flags = query_all(
            f"SELECT log_id, type FROM PRIVACY_FLAGS WHERE log_id IN ({placeholders}) AND type LIKE 'custom:%'",
            log_ids,
        )
        existing_set = {(row["log_id"], row["type"]) for row in existing_flags}
    else:
        existing_set = set()

    triggered = 0
    inserts = []
    for log in logs:
        for rule in rules:
            col = "details" if rule["field"] == "event_details" else rule["field"]
            field_val = (log.get(col) or "").lower()
            if rule["keyword"].lower() in field_val:
                flag_type = f"custom:{rule['name']}"
                if (log["log_id"], flag_type) not in existing_set:
                    inserts.append((
                        log["log_id"], flag_type,
                        f"Custom rule '{rule['name']}' matched keyword '{rule['keyword']}' in {col}",
                        rule["severity"],
                    ))
                    existing_set.add((log["log_id"], flag_type))
                    triggered += 1

    for ins in inserts:
        execute(
            "INSERT INTO PRIVACY_FLAGS (log_id, type, description, severity) VALUES (?,?,?,?)",
            ins,
        )

    return jsonify({"triggered": triggered})


# ============================================================
# PRIVACY REPORT CARD  (B4)
# ============================================================

@app.route("/api/report-card", methods=["GET"])
@require_auth
def get_report_card():
    """Generate a weekly privacy report card for the authenticated user."""
    from datetime import timedelta
    uid = g.current_user_id

    now = datetime.now(timezone.utc)
    week_ago = (now - timedelta(days=7)).isoformat()

    user_row = query_one("SELECT username, email FROM USER WHERE user_id = ?", (uid,))

    # Risk: latest snapshot
    latest_snap = query_one(
        "SELECT score, timestamp FROM RISK_SCORE_SNAPSHOT WHERE user_id = ? ORDER BY timestamp DESC LIMIT 1",
        (uid,),
    )
    week_snaps = query_all(
        "SELECT score FROM RISK_SCORE_SNAPSHOT WHERE user_id = ? AND timestamp >= ? ORDER BY timestamp ASC",
        (uid, week_ago),
    )
    first_snap = week_snaps[0]["score"] if week_snaps else None
    last_snap  = week_snaps[-1]["score"] if week_snaps else None
    risk_delta = (last_snap - first_snap) if (first_snap is not None and last_snap is not None) else None

    # Flags this week (PRIVACY_FLAGS has no created_at — use il.timestamp via join)
    flag_rows = query_all(
        "SELECT pf.severity, pf.type FROM PRIVACY_FLAGS pf "
        "JOIN INTERACTION_LOG il ON il.log_id = pf.log_id "
        "WHERE il.user_id = ? AND il.timestamp >= ?",
        (uid, week_ago),
    )
    flag_count = len(flag_rows)
    high_flags = sum(1 for f in flag_rows if f["severity"] == 3)

    # Events this week
    event_count = (query_one(
        "SELECT COUNT(*) AS c FROM INTERACTION_LOG WHERE user_id = ? AND timestamp >= ?",
        (uid, week_ago),
    ) or {}).get("c", 0)

    # Apps analyzed this week
    apps_analyzed = query_all(
        "SELECT display_name, last_risk_score, last_risk_level FROM USER_APPS "
        "WHERE user_id = ? AND last_analyzed_at >= ?",
        (uid, week_ago),
    )

    # Accepted recommendations
    accepted_recs = query_all(
        "SELECT rec_id, dismissed_at FROM DISMISSED_RECOMMENDATIONS "
        "WHERE user_id = ? AND status = 'accepted' AND dismissed_at >= ?",
        (uid, week_ago),
    )

    # Grade: A-F based on risk + flags
    score = latest_snap["score"] if latest_snap else None
    if score is None:
        grade = "N/A"
    elif score <= 20 and flag_count == 0:
        grade = "A"
    elif score <= 35:
        grade = "B"
    elif score <= 55:
        grade = "C"
    elif score <= 75:
        grade = "D"
    else:
        grade = "F"

    return jsonify({
        "generated_at": now.isoformat(),
        "user": row_to_dict(user_row),
        "period": {"start": week_ago, "end": now.isoformat(), "days": 7},
        "grade": grade,
        "risk": {
            "current_score": score,
            "delta": risk_delta,
            "snapshots_this_week": len(week_snaps),
        },
        "flags": {
            "total": flag_count,
            "high_severity": high_flags,
        },
        "activity": {
            "events": event_count,
            "apps_analyzed": len(apps_analyzed),
            "apps": [{"name": a["display_name"], "score": a["last_risk_score"], "level": a["last_risk_level"]} for a in apps_analyzed],
        },
        "completed_recommendations": len(accepted_recs),
    })


# ============================================================
# PRIVACY CHAT
# ============================================================

CHAT_SYSTEM_PROMPT = """You are AssIstant's Privacy Advisor — a knowledgeable, friendly expert on digital privacy, data protection, and online security. You help everyday users understand:

- How apps collect and use their personal data
- Privacy risks associated with specific apps, services, or platforms
- Best practices for protecting their digital privacy
- How to read and understand privacy policies
- GDPR, CCPA, and other privacy regulations (explained simply)
- Practical steps to reduce their digital footprint
- Tracker blocking, VPNs, encrypted messaging, and other privacy tools

Keep your answers concise but thorough. Use plain language — avoid excessive jargon. If the user asks about a specific app, provide honest, balanced information about its data practices. If you don't know something for certain, say so.

Do not answer questions unrelated to privacy, security, or digital rights. Politely redirect off-topic questions."""


@app.route("/api/chat", methods=["POST"])
@require_auth
@limiter.limit("20 per minute; 150 per day", key_func=get_user_key)
def privacy_chat():
    data = request.get_json(silent=True) or {}
    messages = data.get("messages", [])
    stream = data.get("stream", False)

    if not messages:
        return jsonify({"error": "No messages provided"}), 400

    # Clamp to last 20 messages to prevent token stuffing
    messages = messages[-20:]

    # Validate + sanitize
    claude_messages = []
    for msg in messages:
        role = msg.get("role", "")
        content = msg.get("content", "")
        if role not in ("user", "assistant") or not content:
            continue
        # Cap each message at 2000 chars to prevent prompt injection via huge payloads
        claude_messages.append({"role": role, "content": str(content)[:2000]})

    if not claude_messages:
        return jsonify({"error": "No valid messages"}), 400

    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        return jsonify({"error": "Chat service not configured."}), 503

    client = anthropic.Anthropic(api_key=api_key)

    # ── Streaming mode (SSE) ──────────────────────────────────
    if stream:
        def generate():
            try:
                with client.messages.stream(
                    model="claude-haiku-4-5-20251001",
                    max_tokens=1024,
                    system=CHAT_SYSTEM_PROMPT,
                    messages=claude_messages,
                ) as s:
                    for text in s.text_stream:
                        # SSE format: "data: <payload>\n\n"
                        chunk = json.dumps({"delta": text})
                        yield f"data: {chunk}\n\n"
                yield "data: [DONE]\n\n"
            except anthropic.APIStatusError as e:
                err = json.dumps({"error": f"API error: {e.status_code}"})
                yield f"data: {err}\n\n"
            except Exception:
                yield f"data: {json.dumps({'error': 'Chat unavailable.'})}\n\n"

        return Response(
            stream_with_context(generate()),
            mimetype="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",  # disable nginx buffering
            },
        )

    # ── Non-streaming fallback ────────────────────────────────
    try:
        response = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=1024,
            system=CHAT_SYSTEM_PROMPT,
            messages=claude_messages,
        )
        reply = response.content[0].text

        # Track token usage
        uid = session.get("user_id") or getattr(g, "current_user_id", None)
        if uid and hasattr(response, "usage"):
            _log_token_usage(
                uid,
                "claude-haiku-4-5-20251001",
                response.usage.input_tokens,
                response.usage.output_tokens,
            )

        return jsonify({"reply": reply})

    except anthropic.APIStatusError as e:
        return jsonify({"error": f"API error: {e.status_code}"}), 502
    except Exception:
        return jsonify({"error": "Chat unavailable. Please try again."}), 500


# ============================================================
# CHAT HISTORY
# ============================================================

def _chat_session_key():
    """Per-browser-session key (resets on logout / new tab)."""
    if "chat_session" not in session:
        import uuid
        session["chat_session"] = str(uuid.uuid4())
    return session["chat_session"]


@app.route("/api/chat/history", methods=["GET"])
@require_auth
@limiter.limit("30 per minute", key_func=get_user_key)
def get_chat_history():
    uid = g.current_user_id
    key = _chat_session_key()
    rows = query_all(
        "SELECT role, content, created_at FROM CHAT_HISTORY "
        "WHERE user_id = ? AND session_key = ? ORDER BY id ASC LIMIT 200",
        (uid, key),
    )
    return jsonify(rows)


@app.route("/api/chat/history", methods=["POST"])
@require_auth
@limiter.limit("60 per minute", key_func=get_user_key)
def save_chat_message():
    """Save a single {role, content} message to the current session."""
    uid = g.current_user_id
    key = _chat_session_key()
    data = request.get_json(silent=True) or {}
    role = data.get("role", "")
    content = str(data.get("content", ""))[:4000]

    if role not in ("user", "assistant") or not content:
        return jsonify({"error": "Invalid message"}), 400

    execute(
        "INSERT INTO CHAT_HISTORY (user_id, session_key, role, content, created_at) VALUES (?,?,?,?,?)",
        (uid, key, role, content, now_iso()),
    )
    return ("", 204)


@app.route("/api/chat/history/clear", methods=["DELETE"])
@require_auth
def clear_chat_history():
    uid = g.current_user_id
    key = session.get("chat_session")
    if key:
        execute(
            "DELETE FROM CHAT_HISTORY WHERE user_id = ? AND session_key = ?",
            (uid, key),
        )
        session.pop("chat_session", None)
    return ("", 204)


# ============================================================
# TOKEN USAGE TRACKING
# ============================================================

_DAILY_TOKEN_BUDGET = int(os.environ.get("DAILY_TOKEN_BUDGET", "100000"))
_ALERT_THRESHOLD = 0.80  # fire notification at 80% of budget


def _log_token_usage(user_id: int, model: str, input_tokens: int, output_tokens: int):
    """Upsert daily token usage for a user; notify when 80% of budget used."""
    date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        execute(
            """
            INSERT INTO TOKEN_USAGE (user_id, date, model, input_tokens, output_tokens)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(user_id, date, model)
            DO UPDATE SET
                input_tokens  = input_tokens  + excluded.input_tokens,
                output_tokens = output_tokens + excluded.output_tokens
            """,
            (user_id, date, model, input_tokens, output_tokens),
        )
        # Check 80% budget alert (only create notification once per day)
        row = query_one(
            "SELECT SUM(input_tokens + output_tokens) AS total FROM TOKEN_USAGE WHERE user_id=? AND date=?",
            (user_id, date),
        )
        total = (row["total"] or 0) if row else 0
        if total >= _DAILY_TOKEN_BUDGET * _ALERT_THRESHOLD:
            pct = int(total / _DAILY_TOKEN_BUDGET * 100)
            existing = query_one(
                "SELECT notif_id FROM NOTIFICATION_LOG WHERE user_id=? AND type='token_budget' AND created_at LIKE ?",
                (user_id, f"{date}%"),
            )
            if not existing:
                execute(
                    "INSERT INTO NOTIFICATION_LOG (user_id, type, message, created_at) VALUES (?,?,?,?)",
                    (user_id, "token_budget",
                     f"You've used {pct}% of your daily token budget ({total:,} / {_DAILY_TOKEN_BUDGET:,} tokens).",
                     datetime.now(timezone.utc).isoformat()),
                )
    except Exception as e:
        logger.warning("[token_usage] log failed: %s", e)


@app.route("/api/admin/token-usage", methods=["GET"])
@require_admin
@limiter.limit("20 per minute")
def get_token_usage():
    """Returns per-user daily token usage for the last 30 days."""
    rows = query_all(
        """
        SELECT tu.user_id, u.username, tu.date, tu.model,
               tu.input_tokens, tu.output_tokens,
               (tu.input_tokens + tu.output_tokens) AS total_tokens
        FROM TOKEN_USAGE tu
        JOIN USER u ON u.user_id = tu.user_id
        WHERE tu.date >= date('now', '-30 days')
        ORDER BY tu.date DESC, tu.user_id
        """
    )
    return jsonify([row_to_dict(r) for r in rows])


# ============================================================
# WEBAUTHN  (Passkey registration + authentication)
# ============================================================

_WEBAUTHN_RP_ID   = os.environ.get("WEBAUTHN_RP_ID", "localhost")
_WEBAUTHN_RP_NAME = os.environ.get("WEBAUTHN_RP_NAME", "AssIstant")
_WEBAUTHN_ORIGIN  = os.environ.get("WEBAUTHN_ORIGIN", "http://localhost:5173")


def _registration_options(user_handle, username, existing=()):
    """Options for navigator.credentials.create(). Remembers the challenge in the session."""
    options = webauthn_lib.generate_registration_options(
        rp_id=_WEBAUTHN_RP_ID,
        rp_name=_WEBAUTHN_RP_NAME,
        user_id=user_handle,
        user_name=username,
        user_display_name=username,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,  # so sign-in needs no username
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=base64.urlsafe_b64decode(r["credential_id"] + "=="))
            for r in existing
        ],
    )
    session["webauthn_reg_challenge"] = base64.urlsafe_b64encode(options.challenge).decode()
    return jsonify(json.loads(webauthn_lib.options_to_json(options)))


def _verify_new_passkey():
    """Check the browser's answer. Returns the WEBAUTHN_CREDENTIAL values after user_id."""
    challenge_b64 = session.pop("webauthn_reg_challenge", None)
    if not challenge_b64:
        raise ValueError("No pending registration challenge")
    data = request.get_json(silent=True) or {}
    verification = webauthn_lib.verify_registration_response(
        credential=data,
        expected_challenge=base64.urlsafe_b64decode(challenge_b64 + "=="),
        expected_rp_id=_WEBAUTHN_RP_ID,
        expected_origin=_WEBAUTHN_ORIGIN,
        require_user_verification=True,
    )
    return (
        base64.urlsafe_b64encode(verification.credential_id).rstrip(b"=").decode(),
        bytes(verification.credential_public_key),
        verification.sign_count,
        json.dumps(data.get("response", {}).get("transports", [])),
        now_iso(),
    )


_INSERT_PASSKEY = """
    INSERT INTO WEBAUTHN_CREDENTIAL
        (user_id, credential_id, public_key, sign_count, transports, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
"""


@app.route("/api/webauthn/signup-options", methods=["POST", "OPTIONS"])
@limiter.limit("10 per minute; 30 per hour", methods=["POST"])
def webauthn_signup_options():
    """Step 1 of creating an account: pick a username, get a passkey prompt."""
    if request.method == "OPTIONS":
        return ("", 204)

    username = str((request.get_json(silent=True) or {}).get("username") or "").strip()
    if not _USERNAME_RE.fullmatch(username):
        return jsonify({"error": "Use 1 to 64 letters, numbers, dots, dashes or underscores."}), 400
    if query_one("SELECT 1 AS taken FROM USER WHERE LOWER(username) = LOWER(?)", (username,)):
        return jsonify({"error": "That username is taken."}), 409

    session["signup_username"] = username
    return _registration_options(secrets.token_bytes(16), username)


@app.route("/api/webauthn/signup", methods=["POST", "OPTIONS"])
@limiter.limit("10 per minute; 30 per hour", methods=["POST"])
def webauthn_signup():
    """Step 2: the account and its passkey are saved together, or not at all."""
    if request.method == "OPTIONS":
        return ("", 204)

    username = session.pop("signup_username", None)
    if not username:
        return jsonify({"error": "Start sign-up again."}), 400
    try:
        passkey = _verify_new_passkey()
    except Exception as e:
        return jsonify({"error": f"Passkey could not be verified: {e}"}), 400

    try:
        with transaction() as run:
            uid = run(
                "INSERT INTO USER (username, email, creation_date) VALUES (?, ?, ?)",
                (username, username + _NO_EMAIL, int(time.time())),
                pk="user_id",
            )
            run(_INSERT_PASSKEY, (uid, *passkey))
    except IntegrityError:
        return jsonify({"error": "That username or passkey is already in use."}), 409

    _start_session(uid)
    return jsonify({"status": "signed_up", "username": username}), 201


@app.route("/api/webauthn/register-options", methods=["POST", "OPTIONS"])
@require_auth
@limiter.limit("10 per minute; 30 per hour")
def webauthn_register_options():
    """Add another passkey to the account you are signed in to."""
    if request.method == "OPTIONS":
        return ("", 204)

    uid = g.current_user_id
    user_row = query_one("SELECT username FROM USER WHERE user_id = ?", (uid,))
    if not user_row:
        return jsonify({"error": "User not found"}), 404
    existing = query_all("SELECT credential_id FROM WEBAUTHN_CREDENTIAL WHERE user_id = ?", (uid,))
    return _registration_options(str(uid).encode(), user_row["username"], existing)


@app.route("/api/webauthn/register", methods=["POST", "OPTIONS"])
@require_auth
@limiter.limit("10 per minute; 30 per hour")
def webauthn_register_verify():
    if request.method == "OPTIONS":
        return ("", 204)

    try:
        passkey = _verify_new_passkey()
    except Exception as e:
        return jsonify({"error": f"Registration verification failed: {e}"}), 400
    try:
        execute(_INSERT_PASSKEY, (g.current_user_id, *passkey))
    except IntegrityError:
        return jsonify({"error": "That passkey is already in use."}), 409

    return jsonify({"status": "registered"})


@app.route("/api/webauthn/auth-options", methods=["POST", "OPTIONS"])
@limiter.limit("10 per minute; 50 per hour")
def webauthn_auth_options():
    if request.method == "OPTIONS":
        return ("", 204)

    # The browser offers its own passkeys for this site. Looking them up by username
    # would tell anyone which accounts exist and what passkeys they have.
    options = webauthn_lib.generate_authentication_options(
        rp_id=_WEBAUTHN_RP_ID,
        user_verification=UserVerificationRequirement.REQUIRED,
    )

    session["webauthn_auth_challenge"] = base64.urlsafe_b64encode(options.challenge).decode()

    return jsonify(json.loads(webauthn_lib.options_to_json(options)))


@app.route("/api/webauthn/auth", methods=["POST", "OPTIONS"])
@limiter.limit("10 per minute; 50 per hour")
def webauthn_auth_verify():
    if request.method == "OPTIONS":
        return ("", 204)

    challenge_b64 = session.pop("webauthn_auth_challenge", None)
    if not challenge_b64:
        return jsonify({"error": "No pending authentication challenge"}), 400

    expected_challenge = base64.urlsafe_b64decode(challenge_b64 + "==")

    data = request.get_json(silent=True) or {}
    raw_id = data.get("rawId") or data.get("id", "")

    # Normalize rawId to base64url without padding
    try:
        # rawId may arrive as base64url or as plain base64
        normalized_id = raw_id.rstrip("=")
        cred_row = query_one(
            "SELECT * FROM WEBAUTHN_CREDENTIAL WHERE credential_id = ?",
            (normalized_id,),
        )
    except Exception:
        cred_row = None

    if not cred_row:
        return jsonify({"error": "That passkey was removed or belongs to no account here. Try another one."}), 404

    try:
        verification = webauthn_lib.verify_authentication_response(
            credential=data,
            expected_challenge=expected_challenge,
            expected_rp_id=_WEBAUTHN_RP_ID,
            expected_origin=_WEBAUTHN_ORIGIN,
            credential_public_key=bytes(cred_row["public_key"]),
            credential_current_sign_count=cred_row["sign_count"],
            require_user_verification=True,
        )
    except Exception as e:
        return jsonify({"error": f"Authentication failed: {e}"}), 401

    # Update sign count
    execute(
        "UPDATE WEBAUTHN_CREDENTIAL SET sign_count = ? WHERE id = ?",
        (verification.new_sign_count, cred_row["id"]),
    )

    # Log the user in
    uid = cred_row["user_id"]
    user_row = query_one(
        "SELECT user_id, username FROM USER WHERE user_id = ?", (uid,)
    )
    if not user_row:
        return jsonify({"error": "User not found"}), 404

    _start_session(uid)
    return jsonify({"status": "authenticated", "user": row_to_dict(user_row)})


@app.route("/api/webauthn/credentials", methods=["GET"])
@require_auth
def list_webauthn_credentials():
    uid = g.current_user_id
    rows = query_all(
        "SELECT id, credential_id, transports, created_at FROM WEBAUTHN_CREDENTIAL WHERE user_id = ?",
        (uid,),
    )
    return jsonify([{**r, "transports": json.loads(r["transports"] or "[]")} for r in rows])


@app.route("/api/webauthn/credentials/<int:cred_id>", methods=["DELETE"])
@require_auth
def delete_webauthn_credential(cred_id):
    uid = g.current_user_id
    others = query_one(
        "SELECT COUNT(*) AS n FROM WEBAUTHN_CREDENTIAL WHERE user_id = ? AND id <> ?", (uid, cred_id)
    )
    if not others["n"]:
        return jsonify({"error": "Add another passkey before removing your only one. There is no other way to sign in."}), 400
    execute(
        "DELETE FROM WEBAUTHN_CREDENTIAL WHERE id = ? AND user_id = ?",
        (cred_id, uid),
    )
    return ("", 204)


# ============================================================
# OPENAPI SPEC  (C3 — auto-generated from Flask routes)
# ============================================================

@app.route("/api/openapi.json", methods=["GET"])
@require_auth
def get_openapi_spec():
    """Return a minimal OpenAPI 3.0 spec generated from registered routes."""
    paths = {}
    for rule in app.url_map.iter_rules():
        if not rule.rule.startswith("/api/"):
            continue
        methods = [m for m in sorted(rule.methods or []) if m not in ("HEAD", "OPTIONS")]
        if not methods:
            continue
        path_str = rule.rule.replace("<int:", "{").replace("<string:", "{").replace("<path:", "{").replace(">", "}")
        if path_str not in paths:
            paths[path_str] = {}
        for method in methods:
            paths[path_str][method.lower()] = {
                "operationId": f"{method.lower()}_{rule.endpoint}",
                "summary": f"{method} {path_str}",
                "tags": ["admin" if "admin" in path_str else "user"],
                "responses": {"200": {"description": "OK"}, "400": {"description": "Bad Request"}, "401": {"description": "Unauthorized"}},
            }

    spec = {
        "openapi": "3.0.0",
        "info": {
            "title": "AssIstant Privacy API",
            "version": "1.0.0",
            "description": "Privacy risk analysis and monitoring platform API",
        },
        "servers": [{"url": "/"}],
        "paths": paths,
        "components": {
            "securitySchemes": {
                "sessionCookie": {"type": "apiKey", "in": "cookie", "name": "session"}
            }
        },
        "security": [{"sessionCookie": []}],
    }
    return jsonify(spec)


@app.route("/api/docs", methods=["GET"])
@require_auth
def openapi_docs():
    """Serve a minimal Swagger UI HTML page pointing at /api/openapi.json."""
    if IS_PRODUCTION and not _current_user_is_admin():
        return jsonify({"error": "API docs not available in production"}), 404
    html = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>AssIstant API Docs</title>
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  <style>
    body { margin: 0; background: #0f172a; }
    .swagger-ui .topbar { display: none; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: '/api/openapi.json',
      dom_id: '#swagger-ui',
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
      layout: 'BaseLayout',
      deepLinking: true,
    });
  </script>
</body>
</html>"""
    return html, 200, {"Content-Type": "text/html"}


# ============================================================
# BROWSER EXTENSION API
# These endpoints use X-Api-Key header auth (not session cookies)
# because browser extensions can't share session cookies cross-origin.
# ============================================================

def _hash_key(raw_key):
    """
    Hash an API key. Uses HMAC-SHA256 with EXTENSION_KEY_SECRET env var if set,
    falling back to plain SHA-256 for backward compatibility.
    """
    secret = os.environ.get("EXTENSION_KEY_SECRET", "")
    if secret:
        return hmac.new(secret.encode(), raw_key.encode(), hashlib.sha256).hexdigest()
    return hashlib.sha256(raw_key.encode()).hexdigest()


def _get_api_key_row(request_obj):
    """
    Validate X-Api-Key header. Returns DB row (key_id, user_id, scope) on success, None on failure.
    Also updates last_used timestamp.
    """
    raw_key = request_obj.headers.get("X-Api-Key", "").strip()
    if not raw_key:
        return None
    key_hash = _hash_key(raw_key)
    row = query_one(
        "SELECT key_id, user_id, scope FROM EXTENSION_API_KEYS WHERE key_hash = ?",
        (key_hash,),
    )
    if not row:
        # Backward compat: try plain SHA-256 if HMAC secret is now set but key was hashed without it
        fallback_hash = hashlib.sha256(raw_key.encode()).hexdigest()
        if fallback_hash != key_hash:
            row = query_one(
                "SELECT key_id, user_id, scope FROM EXTENSION_API_KEYS WHERE key_hash = ?",
                (fallback_hash,),
            )
    if not row:
        return None
    execute(
        "UPDATE EXTENSION_API_KEYS SET last_used = ? WHERE key_id = ?",
        (now_iso(), row["key_id"]),
    )
    return row


def _get_api_key_user(request_obj):
    """Returns user_id or None. Kept for backward compat."""
    row = _get_api_key_row(request_obj)
    return row["user_id"] if row else None


def require_api_key(f):
    """Decorator for extension endpoints that require API key auth (any scope)."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        row = _get_api_key_row(request)
        if not row:
            return _add_extension_cors(jsonify({"error": "Invalid or missing API key"})), 401
        g.current_user_id = row["user_id"]
        g.api_key_scope = row["scope"] or "rw"
        return f(*args, **kwargs)
    return wrapper


def require_api_key_rw(f):
    """Decorator for extension endpoints that require read-write scope."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        row = _get_api_key_row(request)
        if not row:
            return _add_extension_cors(jsonify({"error": "Invalid or missing API key"})), 401
        scope = row["scope"] or "rw"
        if scope == "r":
            return _add_extension_cors(jsonify({"error": "This key is read-only"})), 403
        g.current_user_id = row["user_id"]
        g.api_key_scope = scope
        return f(*args, **kwargs)
    return wrapper


# ── Ping ──────────────────────────────────────────────────────────────────────
@app.route("/api/extension/ping", methods=["GET", "OPTIONS"])
def extension_ping():
    """Health check for the extension to verify connection + key validity."""
    if request.method == "OPTIONS":
        return _extension_cors_preflight()
    user_id = _get_api_key_user(request)
    if not user_id:
        resp = jsonify({"error": "Invalid API key"}), 401
        return _add_extension_cors(resp if isinstance(resp, tuple) else resp)
    resp = jsonify({"ok": True, "user_id": user_id})
    return _add_extension_cors(resp)


# ── Extension event (main data ingestion) ────────────────────────────────────
@app.route("/api/extension/event", methods=["POST", "OPTIONS"])
@limiter.limit("60/minute", methods=["POST"], key_func=lambda: hashlib.sha256(request.headers.get("X-Api-Key", get_remote_address()).encode()).hexdigest()[:16])
def extension_event():
    """
    Receive a page visit event from the browser extension.
    Creates an INTERACTION_LOG entry and optionally PRIVACY_FLAGS for
    high-risk trackers. Returns a risk score.
    """
    if request.method == "OPTIONS":
        return _extension_cors_preflight()

    key_row = _get_api_key_row(request)
    if not key_row:
        return _add_extension_cors(jsonify({"error": "Invalid API key"})), 401
    if (key_row["scope"] or "rw") == "r":
        return _add_extension_cors(jsonify({"error": "Read-only key cannot write events"})), 403
    user_id = key_row["user_id"]

    data = request.get_json(silent=True) or {}
    domain      = sanitize_text(data.get("domain", ""), 200)
    page_title  = sanitize_text(data.get("page_title", domain), 200)
    url         = sanitize_url(data.get("url", ""), 512)
    trackers    = data.get("trackers", [])[:50]   # cap to prevent oversized payloads
    local_score = float(data.get("local_score", 0))
    timestamp   = data.get("timestamp", now_iso())

    if not domain:
        return _add_extension_cors(jsonify({"error": "domain required"})), 400

    # Compute server-side risk score
    from risk_engine import compute_extension_risk
    risk_result = compute_extension_risk(trackers, local_score)
    risk_score  = risk_result["score"]
    risk_level  = risk_result["level"]
    flagged     = risk_level == "high"

    # Build event details summary
    tracker_names = ", ".join(t.get("name", t.get("domain", "")) for t in trackers[:10])
    details = f"Page: {page_title} | Domain: {domain}"
    if tracker_names:
        details += f" | Trackers: {tracker_names}"
    if len(trackers) > 10:
        details += f" (+{len(trackers) - 10} more)"

    # Append compact category breakdown for the stats endpoint to parse
    if trackers:
        cat_counts = {}
        for t in trackers:
            cat = t.get("category", "other")
            cat_counts[cat] = cat_counts.get(cat, 0) + 1
        cat_str = ",".join(f"{k}:{v}" for k, v in cat_counts.items())
        details += f" | cats:{cat_str}"

    # Insert interaction log — use pk= to get lastrowid atomically (avoids race condition)
    log_id = execute(
        """INSERT INTO INTERACTION_LOG (user_id, event_type, details, timestamp)
           VALUES (?, ?, ?, ?)""",
        (user_id, "page_visit", details[:500], timestamp),
        pk="log_id",
    )

    # Create a privacy flag for high-risk pages
    if flagged and log_id:
        flag_desc = (
            f"High-risk page detected: {domain} (score {risk_score:.0f}/100). "
            f"Trackers: {tracker_names or 'none detected'}."
        )
        execute(
            """INSERT INTO PRIVACY_FLAGS (log_id, severity, type, description)
               VALUES (?, ?, ?, ?)""",
            (log_id, 3, "high_risk_page", flag_desc[:500]),
        )

    # Update user risk snapshot
    try:
        from risk_engine import update_user_risk_snapshot
        update_user_risk_snapshot(user_id, risk_score)
    except Exception:
        pass

    message = risk_result.get("message", "")
    resp = jsonify({
        "ok": True,
        "risk_score": round(risk_score, 1),
        "risk_level": risk_level,
        "flagged": flagged,
        "message": message,
        "log_id": log_id,
        "breakdown": risk_result.get("breakdown", []),
    })
    return _add_extension_cors(resp)


# ── Domain risk lookup ────────────────────────────────────────────────────────
@app.route("/api/extension/risk", methods=["GET", "OPTIONS"])
def extension_risk():
    """Get cached risk score for a domain from recent history."""
    if request.method == "OPTIONS":
        return _extension_cors_preflight()

    user_id = _get_api_key_user(request)
    if not user_id:
        return _add_extension_cors(jsonify({"error": "Invalid API key"})), 401

    domain = request.args.get("domain", "").strip()
    if not domain:
        return _add_extension_cors(jsonify({"error": "domain param required"})), 400

    # Look up the most recent page_visit log for this domain
    row = query_one(
        """SELECT il.details, pf.severity, pf.type
           FROM INTERACTION_LOG il
           LEFT JOIN PRIVACY_FLAGS pf ON pf.log_id = il.log_id
           WHERE il.user_id = ? AND il.event_type = 'page_visit'
             AND il.details LIKE ?
           ORDER BY il.log_id DESC LIMIT 1""",
        (user_id, f"%Domain: {domain}%"),
    )
    if not row:
        return _add_extension_cors(jsonify({"domain": domain, "cached": False}))

    resp = jsonify({
        "domain": domain,
        "cached": True,
        "flagged": row["severity"] == 3 if row["severity"] else False,
    })
    return _add_extension_cors(resp)


# ── Extension stats (dashboard widget) ───────────────────────────────────────
@app.route("/api/extension/stats", methods=["GET"])
@require_auth
def extension_stats():
    """
    Return today's extension activity stats for the current user.
    Used by the dashboard Extension widget.
    """
    uid = g.current_user_id
    today = datetime.now(timezone.utc).date().isoformat()

    # Page visits today
    visits_today = query_one(
        """SELECT COUNT(*) as cnt FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
             AND timestamp >= ?""",
        (uid, today),
    )
    visits = visits_today["cnt"] if visits_today else 0

    # High-risk flags from extension today
    flags_today = query_one(
        """SELECT COUNT(*) as cnt FROM PRIVACY_FLAGS pf
           JOIN INTERACTION_LOG il ON il.log_id = pf.log_id
           WHERE il.user_id = ? AND pf.type = 'high_risk_page'
             AND il.timestamp >= ?""",
        (uid, today),
    )
    high_risk_flags = flags_today["cnt"] if flags_today else 0

    # Total trackers today (parse from log details)
    # Each page_visit detail line includes "Trackers: name1, name2"
    tracker_logs = query_all(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
             AND timestamp >= ? AND details LIKE '%Trackers:%'""",
        (uid, today),
    )

    tracker_set = set()
    for row in tracker_logs:
        details = row["details"] or ""
        if "Trackers:" in details:
            part = details.split("Trackers:")[-1].strip()
            for name in part.split(","):
                name = name.strip().rstrip(".")
                if name and not name.startswith("+"):
                    tracker_set.add(name)

    # Most recent page visit domain
    last_visit = query_one(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
           ORDER BY log_id DESC LIMIT 1""",
        (uid,),
    )
    last_domain = None
    if last_visit and last_visit["details"]:
        details = last_visit["details"]
        if "Domain:" in details:
            parts = details.split("Domain:")
            if len(parts) > 1:
                last_domain = parts[1].split("|")[0].strip()

    # Total page visits all time
    total_visits = query_one(
        "SELECT COUNT(*) as cnt FROM INTERACTION_LOG WHERE user_id = ? AND event_type = 'page_visit'",
        (uid,),
    )

    # Parse category breakdown from today's logs
    cat_logs = query_all(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
             AND timestamp >= ? AND details LIKE '%cats:%'""",
        (uid, today),
    )
    category_totals = {}
    for row in cat_logs:
        details = row["details"] or ""
        if "cats:" in details:
            cat_part = details.split("cats:")[-1].strip()
            for entry in cat_part.split(","):
                entry = entry.strip()
                if ":" in entry:
                    cat, _, count_str = entry.partition(":")
                    try:
                        category_totals[cat.strip()] = category_totals.get(cat.strip(), 0) + int(count_str.strip())
                    except ValueError:
                        pass

    return jsonify({
        "visits_today": visits,
        "high_risk_flags_today": high_risk_flags,
        "unique_trackers_today": len(tracker_set),
        "last_domain": last_domain,
        "total_page_visits": total_visits["cnt"] if total_visits else 0,
        "connected": visits > 0,
        "category_counts": category_totals,
    })


# ── Score history (popup sparkline) ──────────────────────────────────────────
@app.route("/api/extension/score-history", methods=["GET", "OPTIONS"])
def extension_score_history():
    """Last 7 daily risk snapshot scores — used by popup sparkline.
    Accepts both session cookie auth and API key auth."""
    if request.method == "OPTIONS":
        return _extension_cors_preflight()

    user_id = _get_api_key_user(request)
    if not user_id:
        # Fall back to session auth
        user_id = session.get("user_id")
        if not user_id:
            return _add_extension_cors(jsonify({"error": "Unauthorized"})), 401

    rows = query_all(
        """SELECT score, timestamp FROM RISK_SCORE_SNAPSHOT
           WHERE user_id = ?
           ORDER BY snapshot_id DESC LIMIT 14""",
        (user_id,),
    )
    # Dedupe to one per day (latest per day), last 7 days
    by_day = {}
    for r in rows:
        ts = (r["timestamp"] or "")[:10]
        if ts and ts not in by_day:
            by_day[ts] = {"score": r["score"], "date": ts}

    history = sorted(by_day.values(), key=lambda x: x["date"])[-7:]
    resp = jsonify(history)
    return _add_extension_cors(resp)


# ── Top domains (dashboard widget) ───────────────────────────────────────────
@app.route("/api/extension/top-domains", methods=["GET"])
@require_auth
def extension_top_domains():
    """Return the top N domains visited (by page_visit count) for the user."""
    uid = g.current_user_id
    days = _safe_int_arg("days", 7, min_val=1, max_val=90)
    limit = _safe_int_arg("limit", 5, min_val=1, max_val=20)

    from datetime import timedelta
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()

    rows = query_all(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit' AND timestamp >= ?""",
        (uid, cutoff),
    )

    domain_data = {}
    for row in rows:
        d = row["details"] or ""
        if "Domain:" not in d:
            continue
        domain = d.split("Domain:")[1].split("|")[0].strip()
        if not domain:
            continue
        if domain not in domain_data:
            domain_data[domain] = {"domain": domain, "visits": 0, "high_risk": 0}
        domain_data[domain]["visits"] += 1
        if "high_risk_page" in d.lower() or ("cats:" in d and "fingerprinting" in d):
            domain_data[domain]["high_risk"] += 1

    # Enrich with flag data
    flag_rows = query_all(
        """SELECT il.details FROM PRIVACY_FLAGS pf
           JOIN INTERACTION_LOG il ON il.log_id = pf.log_id
           WHERE il.user_id = ? AND pf.type = 'high_risk_page' AND il.timestamp >= ?""",
        (uid, cutoff),
    )
    for row in flag_rows:
        d = row["details"] or ""
        if "Domain:" in d:
            domain = d.split("Domain:")[1].split("|")[0].strip()
            if domain in domain_data:
                domain_data[domain]["high_risk"] = domain_data[domain].get("high_risk", 0) + 1

    top = sorted(domain_data.values(), key=lambda x: x["visits"], reverse=True)[:limit]
    return jsonify(top)


# ── Domain stats (per-domain profile page) ───────────────────────────────────
@app.route("/api/extension/domain-stats/<path:domain>", methods=["GET"])
@require_auth
def extension_domain_stats(domain):
    """Full stats breakdown for a specific domain."""
    uid = g.current_user_id
    domain = domain.strip().lower()

    logs = query_all(
        """SELECT log_id, details, timestamp FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
             AND details LIKE ?
           ORDER BY log_id DESC LIMIT 50""",
        (uid, f"%Domain: {domain}%"),
    )

    visit_count = len(logs)

    # Build timeline of visits with score extraction
    timeline = []
    for row in logs:
        d = row["details"] or ""
        entry = {"timestamp": row["timestamp"], "log_id": row["log_id"]}
        # Parse trackers
        if "Trackers:" in d:
            tracker_part = d.split("Trackers:")[1].split("|")[0].strip()
            entry["trackers"] = [t.strip() for t in tracker_part.split(",") if t.strip() and not t.strip().startswith("+")]
        else:
            entry["trackers"] = []
        # Parse categories
        if "cats:" in d:
            cat_part = d.split("cats:")[-1].strip()
            cats = {}
            for e2 in cat_part.split(","):
                if ":" in e2:
                    k, _, v = e2.partition(":")
                    try:
                        cats[k.strip()] = int(v.strip())
                    except ValueError:
                        pass
            entry["categories"] = cats
        else:
            entry["categories"] = {}
        timeline.append(entry)

    # Flags for this domain
    flags = query_all(
        """SELECT pf.severity, pf.type, pf.description, il.timestamp
           FROM PRIVACY_FLAGS pf
           JOIN INTERACTION_LOG il ON il.log_id = pf.log_id
           WHERE il.user_id = ? AND il.event_type = 'page_visit'
             AND il.details LIKE ?
           ORDER BY il.log_id DESC LIMIT 20""",
        (uid, f"%Domain: {domain}%"),
    )

    # Aggregate all-time categories
    all_cats = {}
    all_trackers = set()
    for entry in timeline:
        for cat, cnt in entry.get("categories", {}).items():
            all_cats[cat] = all_cats.get(cat, 0) + cnt
        all_trackers.update(entry.get("trackers", []))

    return jsonify({
        "domain": domain,
        "visit_count": visit_count,
        "flag_count": len(flags),
        "all_categories": all_cats,
        "all_trackers": sorted(all_trackers),
        "flags": [row_to_dict(f) for f in flags],
        "timeline": timeline,
    })


# ── T5: Domain daily visit count (sparkline for DomainPage) ─────────────────
@app.route("/api/extension/domain-daily-stats/<path:domain>", methods=["GET"])
@require_auth
def extension_domain_daily_stats(domain):
    """Return last 30 days of daily visit counts for a domain."""
    from datetime import timedelta
    uid = g.current_user_id
    domain = domain.strip().lower()
    today = datetime.now(timezone.utc).date()

    rows = query_all(
        """SELECT date(timestamp) as day, COUNT(*) as visits
           FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit'
             AND details LIKE ? AND timestamp >= ?
           GROUP BY date(timestamp)
           ORDER BY day""",
        (uid, f"%Domain: {domain}%", (today - timedelta(days=30)).isoformat()),
    )
    # Fill in zeros for missing days
    day_map = {r["day"]: r["visits"] for r in rows}
    result = []
    for i in range(30, -1, -1):
        day = (today - timedelta(days=i)).isoformat()
        result.append({"date": day, "visits": day_map.get(day, 0)})

    return jsonify(result)


# ── Tracker library (knowledge base page) ────────────────────────────────────
@app.route("/api/extension/tracker-library", methods=["GET"])
@require_auth
def extension_tracker_library():
    """
    Return the full tracker list enriched with how many times the user has
    encountered each tracker domain in their page_visit logs.
    """
    import json as _json
    import os as _os

    # Load trackers.json from the extension directory (relative to this file)
    tracker_path = _os.path.join(_os.path.dirname(__file__), "..", "extension", "data", "trackers.json")
    try:
        with open(tracker_path) as f:
            trackers = _json.load(f)
    except Exception:
        trackers = []

    uid = g.current_user_id

    # Count encounters per tracker name from log details
    encounter_rows = query_all(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id = ? AND event_type = 'page_visit' AND details LIKE '%Trackers:%'""",
        (uid,),
    )

    name_counts = {}
    for row in encounter_rows:
        d = row["details"] or ""
        if "Trackers:" in d:
            part = d.split("Trackers:")[1].split("|")[0]
            for name in part.split(","):
                name = name.strip().rstrip(".")
                if name and not name.startswith("+"):
                    name_counts[name] = name_counts.get(name, 0) + 1

    # Enrich tracker list
    for t in trackers:
        t["times_seen"] = name_counts.get(t.get("name", ""), 0)
        t["is_custom"] = False

    # Append custom trackers with enrichment
    custom_rows = query_all(
        "SELECT name, domain, category, description, privacy_policy_url FROM CUSTOM_TRACKERS ORDER BY domain",
        (),
    )
    for ct in custom_rows:
        trackers.append({
            "name": ct["name"],
            "domain": ct["domain"],
            "category": ct["category"],
            "description": ct["description"],
            "privacy_policy_url": ct["privacy_policy_url"],
            "risk": 2,
            "times_seen": name_counts.get(ct["name"], 0),
            "is_custom": True,
        })

    # Sort by times_seen desc, then risk desc
    trackers.sort(key=lambda x: (x.get("times_seen", 0), x.get("risk", 0)), reverse=True)

    return jsonify(trackers)


# ── Extension version (auto-update check) ────────────────────────────────────
EXTENSION_VERSION = "1.0.0"

@app.route("/api/extension/version", methods=["GET", "OPTIONS"])
def extension_version():
    """Return the current expected extension version. No auth required."""
    if request.method == "OPTIONS":
        return _extension_cors_preflight()
    resp = jsonify({"version": EXTENSION_VERSION, "min_version": "1.0.0"})
    return _add_extension_cors(resp)


# ── Admin extension stats ─────────────────────────────────────────────────────
@app.route("/api/admin/extension-stats", methods=["GET"])
@require_admin
def admin_extension_stats():
    """Aggregate extension stats across all users for AdminDashboard."""
    today = datetime.now(timezone.utc).date().isoformat()
    from datetime import timedelta
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).date().isoformat()

    total_visits_today = query_one(
        """SELECT COUNT(*) as cnt FROM INTERACTION_LOG
           WHERE event_type = 'page_visit' AND timestamp >= ?""",
        (today,),
    )
    total_visits_week = query_one(
        """SELECT COUNT(*) as cnt FROM INTERACTION_LOG
           WHERE event_type = 'page_visit' AND timestamp >= ?""",
        (week_ago,),
    )
    active_users_today = query_one(
        """SELECT COUNT(DISTINCT user_id) as cnt FROM INTERACTION_LOG
           WHERE event_type = 'page_visit' AND timestamp >= ?""",
        (today,),
    )
    high_risk_today = query_one(
        """SELECT COUNT(*) as cnt FROM PRIVACY_FLAGS pf
           JOIN INTERACTION_LOG il ON il.log_id = pf.log_id
           WHERE pf.type = 'high_risk_page' AND il.timestamp >= ?""",
        (today,),
    )

    # Top domains network-wide today
    domain_rows = query_all(
        """SELECT details FROM INTERACTION_LOG
           WHERE event_type = 'page_visit' AND timestamp >= ?""",
        (today,),
    )
    domain_counts = {}
    for row in domain_rows:
        d = row["details"] or ""
        if "Domain:" in d:
            domain = d.split("Domain:")[1].split("|")[0].strip()
            if domain:
                domain_counts[domain] = domain_counts.get(domain, 0) + 1
    top_domains = sorted(
        [{"domain": k, "visits": v} for k, v in domain_counts.items()],
        key=lambda x: x["visits"], reverse=True
    )[:5]

    return jsonify({
        "visits_today": total_visits_today["cnt"] if total_visits_today else 0,
        "visits_week": total_visits_week["cnt"] if total_visits_week else 0,
        "active_users_today": active_users_today["cnt"] if active_users_today else 0,
        "high_risk_flags_today": high_risk_today["cnt"] if high_risk_today else 0,
        "top_domains_today": top_domains,
    })


# ── API Key management ────────────────────────────────────────────────────────
@app.route("/api/extension/keys", methods=["GET"])
@require_auth
def list_extension_keys():
    """List all extension API keys for the logged-in user."""
    rows = query_all(
        """SELECT key_id, key_prefix, label, scope, created_at, last_used
           FROM EXTENSION_API_KEYS WHERE user_id = ?
           ORDER BY created_at DESC""",
        (g.current_user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/extension/keys", methods=["POST"])
@require_auth
@limiter.limit("10/hour")
def create_extension_key():
    """Generate a new extension API key for the logged-in user."""
    data = request.get_json(silent=True) or {}
    label = sanitize_text(data.get("label", "Extension Key"), 80)
    scope = data.get("scope", "rw")
    if scope not in ("r", "rw"):
        scope = "rw"

    raw_key = "ast_" + secrets.token_urlsafe(32)
    key_hash = _hash_key(raw_key)
    key_prefix = raw_key[:12]

    execute(
        """INSERT INTO EXTENSION_API_KEYS (user_id, key_hash, key_prefix, label, scope, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (g.current_user_id, key_hash, key_prefix, label, scope, now_iso()),
    )
    row = query_one(
        "SELECT key_id FROM EXTENSION_API_KEYS WHERE key_hash = ?", (key_hash,)
    )
    return jsonify({
        "key_id": row["key_id"] if row else None,
        "key": raw_key,  # Only time the full key is returned — show once
        "key_prefix": key_prefix,
        "label": label,
        "scope": scope,
    }), 201


@app.route("/api/extension/keys/<int:key_id>", methods=["DELETE"])
@require_auth
def delete_extension_key(key_id):
    """Revoke an extension API key."""
    row = query_one(
        "SELECT key_id FROM EXTENSION_API_KEYS WHERE key_id = ? AND user_id = ?",
        (key_id, g.current_user_id),
    )
    if not row:
        return jsonify({"error": "Key not found"}), 404
    execute("DELETE FROM EXTENSION_API_KEYS WHERE key_id = ?", (key_id,))
    return jsonify({"ok": True})


# ── Custom trackers (T5) ──────────────────────────────────────────────────────
@app.route("/api/admin/custom-trackers", methods=["GET"])
@require_admin
def list_custom_trackers():
    rows = query_all(
        """SELECT ct.tracker_id, ct.name, ct.domain, ct.category, ct.description,
                  ct.privacy_policy_url, ct.created_at, u.username
           FROM CUSTOM_TRACKERS ct
           LEFT JOIN USER u ON u.user_id = ct.added_by
           ORDER BY ct.created_at DESC""",
        (),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/admin/custom-trackers", methods=["POST"])
@require_admin
def create_custom_tracker():
    data = request.get_json(silent=True) or {}
    name = sanitize_text(data.get("name", ""), 100)
    domain = sanitize_text(data.get("domain", ""), 200).lower().strip()
    category = data.get("category", "analytics")
    description = sanitize_text(data.get("description", ""), 500) or None
    privacy_policy_url = data.get("privacy_policy_url", "").strip() or None
    if category not in ("analytics", "advertising", "fingerprinting", "session_replay", "social"):
        category = "analytics"
    if not name or not domain:
        return jsonify({"error": "name and domain required"}), 400
    try:
        execute(
            "INSERT INTO CUSTOM_TRACKERS (added_by, name, domain, category, description, privacy_policy_url, created_at) VALUES (?,?,?,?,?,?,?)",
            (g.current_user_id, name, domain, category, description, privacy_policy_url, now_iso()),
        )
    except Exception:
        return jsonify({"error": "Domain already exists"}), 409
    row = query_one("SELECT tracker_id FROM CUSTOM_TRACKERS WHERE domain = ?", (domain,))
    return jsonify({"ok": True, "tracker_id": row["tracker_id"] if row else None}), 201


@app.route("/api/admin/custom-trackers/<int:tracker_id>", methods=["DELETE"])
@require_admin
def delete_custom_tracker(tracker_id):
    execute("DELETE FROM CUSTOM_TRACKERS WHERE tracker_id = ?", (tracker_id,))
    return jsonify({"ok": True})


# Endpoint for extension background.js to fetch custom trackers
@app.route("/api/extension/custom-trackers", methods=["GET", "OPTIONS"])
def extension_custom_trackers():
    if request.method == "OPTIONS":
        return _extension_cors_preflight()
    # Public endpoint — no auth needed; custom trackers are non-sensitive
    rows = query_all(
        "SELECT name, domain, category, description, privacy_policy_url FROM CUSTOM_TRACKERS ORDER BY domain",
        (),
    )
    return _add_extension_cors(jsonify([row_to_dict(r) for r in rows]))


# ── Notifications (T6) ────────────────────────────────────────────────────────
@app.route("/api/notifications", methods=["GET"])
@require_auth
def get_notifications():
    # ?all=1 returns read + unread; default is unread only
    show_all = request.args.get("all") == "1"
    where = "user_id = ?" if show_all else "user_id = ? AND read = 0"
    rows = query_all(
        f"SELECT notif_id, type, message, read, created_at FROM NOTIFICATION_LOG WHERE {where} ORDER BY created_at DESC LIMIT 50",
        (g.current_user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/notifications/create", methods=["POST"])
@require_auth
@limiter.limit("30 per hour", key_func=get_user_key)
def create_notification():
    """Allow client-side events (e.g. bulk reanalysis) to insert a NOTIFICATION_LOG entry."""
    data = request.get_json(silent=True) or {}
    _ALLOWED_NOTIF_TYPES = {"info", "alert", "bulk_reanalysis", "weekly_digest", "reanalysis"}
    ntype = data.get("type", "info")
    if ntype not in _ALLOWED_NOTIF_TYPES:
        ntype = "info"
    message = sanitize_text(data.get("message", ""), max_len=512)
    if not message:
        return jsonify({"error": "message required"}), 400
    execute(
        "INSERT INTO NOTIFICATION_LOG (user_id, type, message, read, created_at) VALUES (?, ?, ?, 0, ?)",
        (g.current_user_id, ntype, message, now_iso()),
    )
    return jsonify({"ok": True})


@app.route("/api/notifications/read", methods=["POST"])
@require_auth
def mark_notifications_read():
    data = request.get_json(silent=True) or {}
    ids = data.get("ids", data.get("notif_ids", []))
    if ids:
        placeholders = ",".join("?" * len(ids))
        execute(
            f"UPDATE NOTIFICATION_LOG SET read = 1 WHERE user_id = ? AND notif_id IN ({placeholders})",
            [g.current_user_id] + [int(i) for i in ids],
        )
    else:
        # Mark all read
        execute(
            "UPDATE NOTIFICATION_LOG SET read = 1 WHERE user_id = ?",
            (g.current_user_id,),
        )
    return jsonify({"ok": True})


@app.route("/api/notifications/<int:notif_id>", methods=["DELETE"])
@require_auth
def delete_notification(notif_id):
    execute(
        "DELETE FROM NOTIFICATION_LOG WHERE notif_id = ? AND user_id = ?",
        (notif_id, g.current_user_id),
    )
    return jsonify({"ok": True})


# ── Admin extension daily stats (T8) ──────────────────────────────────────────
@app.route("/api/admin/extension-daily-stats", methods=["GET"])
@require_admin
def admin_extension_daily_stats():
    """Returns last 30 days of page_visit counts for the line chart."""
    from datetime import timedelta
    rows = query_all(
        """SELECT date(timestamp) as day, COUNT(*) as visits
           FROM INTERACTION_LOG
           WHERE event_type = 'page_visit'
             AND timestamp >= date('now', '-30 days')
           GROUP BY day
           ORDER BY day ASC""",
        (),
    )
    # Fill in zeros for missing days
    result_map = {r["day"]: r["visits"] for r in rows}
    today = datetime.now(timezone.utc).date()
    chart = []
    for i in range(29, -1, -1):
        day = (today - timedelta(days=i)).isoformat()
        chart.append({"day": day, "visits": result_map.get(day, 0)})
    return jsonify(chart)


# ── Admin extension live stream (T12) ─────────────────────────────────────────
@app.route("/api/admin/extension-stream", methods=["GET"])
@require_admin
def admin_extension_stream():
    """SSE stream of real-time page_visit events across all users."""
    def generate():
        last_id = query_one(
            "SELECT COALESCE(MAX(log_id), 0) as max_id FROM INTERACTION_LOG",
            (),
        )["max_id"]
        yield "data: {\"connected\": true}\n\n"
        start_time = time.time()
        max_duration = 300  # 5-minute max per connection; client should reconnect
        while time.time() - start_time < max_duration:
            time.sleep(2)
            rows = query_all(
                """SELECT il.log_id, il.user_id, u.username, il.event_type, il.details, il.timestamp
                   FROM INTERACTION_LOG il
                   LEFT JOIN USER u ON u.user_id = il.user_id
                   WHERE il.log_id > ? AND il.event_type = 'page_visit'
                   ORDER BY il.log_id ASC LIMIT 20""",
                (last_id,),
            )
            for row in rows:
                last_id = row["log_id"]
                yield f"data: {json.dumps(row_to_dict(row))}\n\n"
        yield "data: {\"timeout\": true}\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


# ── T4: Domain risk score (read-only key OK) ─────────────────────────────────
@app.route("/api/extension/domain-score", methods=["GET", "OPTIONS"])
def extension_domain_score():
    """Quick cached risk score for a domain. Usable with read-only API keys."""
    if request.method == "OPTIONS":
        return _extension_cors_preflight()
    row = _get_api_key_row(request)
    if not row:
        return _add_extension_cors(jsonify({"error": "Unauthorized"})), 401
    uid = row["user_id"]
    domain = request.args.get("domain", "").strip()
    if not domain:
        return _add_extension_cors(jsonify({"error": "domain required"})), 400
    log_row = query_one(
        """SELECT details FROM INTERACTION_LOG
           WHERE user_id=? AND event_type='page_visit' AND details LIKE ?
           ORDER BY log_id DESC LIMIT 1""",
        (uid, f"%Domain: {domain}%"),
    )
    if not log_row:
        return _add_extension_cors(jsonify({"domain": domain, "score": None, "level": None}))
    # Parse risk from associated flag (high_risk_page → high; 0 flags → low)
    flag_row = query_one(
        """SELECT pf.type FROM PRIVACY_FLAGS pf
           JOIN INTERACTION_LOG il ON il.log_id = pf.log_id
           WHERE il.user_id=? AND il.event_type='page_visit' AND il.details LIKE ?
           ORDER BY il.log_id DESC LIMIT 1""",
        (uid, f"%Domain: {domain}%"),
    )
    level = "high" if flag_row else "low"
    snap = query_one(
        "SELECT score FROM RISK_SCORE_SNAPSHOT WHERE user_id=? ORDER BY timestamp DESC LIMIT 1",
        (uid,),
    )
    score = snap["score"] if snap else 0
    return _add_extension_cors(jsonify({"domain": domain, "score": score, "level": level}))


# ── T6: Export extension data as CSV ─────────────────────────────────────────
@app.route("/api/extension/export-csv", methods=["GET"])
@require_auth
def extension_export_csv():
    """Download all user's page_visit events as CSV."""
    import csv
    import io
    uid = g.current_user_id
    rows = query_all(
        """SELECT il.timestamp, il.details, pf.type as flag_type
           FROM INTERACTION_LOG il
           LEFT JOIN PRIVACY_FLAGS pf ON pf.log_id = il.log_id
           WHERE il.user_id=? AND il.event_type='page_visit'
           ORDER BY il.timestamp DESC""",
        (uid,),
    )
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["timestamp", "domain", "page_title", "tracker_count", "flag_type"])
    for row in rows:
        details = row["details"] or ""
        domain = ""
        title = ""
        tracker_count = 0
        m_domain = __import__("re").search(r"Domain: ([^\s|]+)", details)
        m_page = __import__("re").search(r"Page: ([^|]+)", details)
        m_trackers = __import__("re").search(r"Trackers: ([^|]+)", details)
        if m_domain: domain = m_domain.group(1)
        if m_page: title = m_page.group(1).strip()
        if m_trackers: tracker_count = len([t for t in m_trackers.group(1).split(",") if t.strip()])
        writer.writerow([row["timestamp"], domain, title, tracker_count, row["flag_type"] or ""])
    output = out.getvalue()
    from flask import make_response
    resp = make_response(output)
    resp.headers["Content-Type"] = "text/csv"
    csv_name = f"extension-data-{now_iso()[:10]}.csv"
    resp.headers["Content-Disposition"] = (
        f"attachment; filename=\"{csv_name}\"; filename*=UTF-8''{csv_name}"
    )
    return resp


# ── T7: Server-side blocklist sync ────────────────────────────────────────────
@app.route("/api/extension/blocklist", methods=["GET", "OPTIONS"])
@limiter.limit("60 per minute", methods=["GET"])
def extension_blocklist_get():
    if request.method == "OPTIONS":
        return _extension_cors_preflight()
    row = _get_api_key_row(request)
    if not row:
        return _add_extension_cors(jsonify({"error": "Unauthorized"})), 401
    uid = row["user_id"]
    rows = query_all(
        "SELECT domain FROM EXTENSION_BLOCKLIST WHERE user_id=? ORDER BY domain",
        (uid,),
    )
    domains = [r["domain"] for r in rows]
    return _add_extension_cors(jsonify(domains))


@app.route("/api/extension/blocklist", methods=["POST"])
@require_api_key_rw
def extension_blocklist_add():
    uid = g.current_user_id
    data = request.get_json(silent=True) or {}
    domain = sanitize_text(data.get("domain", ""), 200).lower().strip()
    if not domain:
        return _add_extension_cors(jsonify({"error": "domain required"})), 400
    execute(
        "INSERT OR IGNORE INTO EXTENSION_BLOCKLIST (user_id, domain, created_at) VALUES (?,?,?)",
        (uid, domain, now_iso()),
    )
    return _add_extension_cors(jsonify({"ok": True}))


@app.route("/api/extension/blocklist/<path:domain>", methods=["OPTIONS"])
def extension_blocklist_delete_preflight(domain):
    return _extension_cors_preflight()


@app.route("/api/extension/blocklist/<path:domain>", methods=["DELETE"])
@require_api_key_rw
def extension_blocklist_delete(domain):
    execute("DELETE FROM EXTENSION_BLOCKLIST WHERE user_id=? AND domain=?", (g.current_user_id, domain))
    return _add_extension_cors(jsonify({"ok": True}))


# ── T12: Admin impersonation ──────────────────────────────────────────────────
@app.route("/api/admin/impersonation-log", methods=["GET"])
@require_admin
@limiter.limit("20 per minute")
def admin_impersonation_log():
    """Return all admin_access notifications across all users (admin only)."""
    rows = query_all(
        """SELECT n.notif_id, n.user_id, u.username, n.message, n.created_at
           FROM NOTIFICATION_LOG n
           JOIN USER u ON u.user_id = n.user_id
           WHERE n.type = 'admin_access'
           ORDER BY n.created_at DESC
           LIMIT 200""",
        (),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/admin/impersonate/<int:user_id>", methods=["POST"])
@require_admin
def impersonate_user(user_id):
    target = query_one("SELECT user_id, username FROM USER WHERE user_id=?", (user_id,))
    if not target:
        return jsonify({"error": "User not found"}), 404
    # Store original admin session
    session["original_user_id"] = g.current_user_id
    session["original_username"] = session.get("username", "")
    session["original_token"] = session["token"]
    _set_session_user(target["user_id"])
    session["is_impersonating"] = True
    # T10: Audit log — notify target user that an admin viewed their account
    admin_username = session.get("original_username", "admin")
    try:
        execute(
            "INSERT INTO NOTIFICATION_LOG (user_id, type, message, read, created_at) VALUES (?,?,?,0,?)",
            (user_id, "admin_access",
             f"An administrator ({admin_username}) accessed your account via impersonation.",
             now_iso()),
        )
    except Exception:
        pass
    return jsonify({"ok": True, "username": target["username"]})


# T2: Session-authenticated blocklist endpoints (for web dashboard)
@app.route("/api/user/blocklist", methods=["GET"])
@require_auth
def user_blocklist_get():
    """List the current user's blocked domains (session auth)."""
    rows = query_all(
        "SELECT domain, created_at FROM EXTENSION_BLOCKLIST WHERE user_id=? ORDER BY domain",
        (g.current_user_id,),
    )
    return jsonify([row_to_dict(r) for r in rows])


@app.route("/api/user/blocklist", methods=["POST"])
@require_auth
@limiter.limit("60 per hour", key_func=get_user_key)
def user_blocklist_add():
    data = request.get_json(silent=True) or {}
    domain = sanitize_text(data.get("domain", ""), 200).lower().strip()
    if not domain:
        return jsonify({"error": "domain required"}), 400
    try:
        execute(
            "INSERT OR IGNORE INTO EXTENSION_BLOCKLIST (user_id, domain, created_at) VALUES (?,?,?)",
            (g.current_user_id, domain, now_iso()),
        )
    except Exception:
        pass
    return jsonify({"ok": True})


@app.route("/api/user/blocklist/<path:domain>", methods=["DELETE"])
@require_auth
def user_blocklist_delete(domain):
    execute("DELETE FROM EXTENSION_BLOCKLIST WHERE user_id=? AND domain=?", (g.current_user_id, domain))
    return jsonify({"ok": True})


@app.route("/api/admin/apps/<int:metadata_id>/icon", methods=["POST"])
@require_admin
def admin_upload_app_icon(metadata_id):
    """Accept a base64-encoded image and store it as the app icon."""
    import base64, re as _re
    data = request.get_json(silent=True) or {}
    data_url = data.get("data_url", "")
    # Validate it's a data URL with an image mime type
    if not _re.match(r'^data:image/(png|jpeg|webp|gif|svg\+xml);base64,', data_url):
        return jsonify({"error": "Expected base64 image data URL (png/jpeg/webp/gif/svg)"}), 400
    # Limit size: ~200 KB base64 ≈ ~150 KB raw
    if len(data_url) > 280_000:
        return jsonify({"error": "Image too large (max ~200 KB)"}), 413
    execute(
        "UPDATE APP_METADATA SET icon_data_url=? WHERE metadata_id=?",
        (data_url, metadata_id),
    )
    return jsonify({"ok": True})


@app.route("/api/user/extension-settings", methods=["GET"])
@require_auth
def user_ext_settings_get():
    row = query_one("SELECT settings FROM USER_EXTENSION_SETTINGS WHERE user_id=?", (g.current_user_id,))
    if row:
        import json as _json
        try:
            return jsonify(_json.loads(row["settings"]))
        except Exception:
            return jsonify({})
    return jsonify({})


@app.route("/api/user/extension-settings", methods=["PUT"])
@require_auth
def user_ext_settings_put():
    import json as _json
    data = request.get_json(silent=True) or {}
    payload = _json.dumps(data)
    execute(
        """INSERT INTO USER_EXTENSION_SETTINGS (user_id, settings, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings, updated_at=excluded.updated_at""",
        (g.current_user_id, payload, now_iso()),
    )
    return jsonify({"ok": True})


# ============================================================
# GDPR / USER DATA SELF-SERVICE
# ============================================================

@app.route("/api/user/audit-log", methods=["GET"])
@require_auth
@limiter.limit("20 per hour", key_func=get_user_key)
def user_audit_log():
    """Return the current user's own audit trail — logins, settings changes, impersonations."""
    uid = g.current_user_id
    rows = query_all(
        """SELECT type, message, created_at
           FROM NOTIFICATION_LOG
           WHERE user_id = ? AND type IN ('admin_access', 'login', 'settings_change', 'risk_spike', 'weekly_digest')
           ORDER BY created_at DESC LIMIT 200""",
        (uid,),
    )
    return jsonify([row_to_dict(r) for r in rows])


# Every table with a user_id column: its name in the export, and the columns to export.
# A new table goes here so that export and account deletion both cover it.
_USER_TABLES = {
    "INTERACTION_LOG": ("interaction_logs", "log_id, event_type, timestamp, details"),
    "RISK_SCORE_SNAPSHOT": ("risk_snapshots", "score, timestamp"),
    "SETTINGS_PROFILE": ("settings_profiles", "profile_name, mode, data, is_active, creation_date"),
    "USER_APPS": ("apps", "*"),
    "APP_SCORE_HISTORY": ("app_score_history", "metadata_id, score, level, analyzed_at"),
    "DISMISSED_RECOMMENDATIONS": ("dismissed_recommendations", "rec_id, status, dismissed_at"),
    "CUSTOM_FLAG_RULES": ("custom_flag_rules", "name, keyword, field, severity, created_at"),
    "NOTIFICATION_LOG": ("notifications", "type, message, read, created_at"),
    "CHAT_HISTORY": ("chat_history", "role, content, created_at"),
    "TOKEN_USAGE": ("token_usage", "date, model, input_tokens, output_tokens"),
    "EXTENSION_API_KEYS": ("extension_keys", "key_prefix, label, scope, created_at, last_used"),
    "EXTENSION_BLOCKLIST": ("extension_blocklist", "domain, created_at"),
    "USER_EXTENSION_SETTINGS": ("extension_settings", "settings, updated_at"),
    "WEBAUTHN_CREDENTIAL": ("passkeys", "transports, created_at"),
}


@app.route("/api/user/export", methods=["GET"])
@require_auth
@limiter.limit("5 per hour", key_func=get_user_key)
def export_user_data():
    """
    GDPR data portability — returns all data belonging to the current user
    as a JSON download.
    """
    uid = g.current_user_id
    export = {
        "exported_at": now_iso(),
        "user": row_to_dict(query_one("SELECT user_id, username, email, creation_date FROM USER WHERE user_id=?", (uid,))),
        "privacy_flags": [row_to_dict(r) for r in query_all(
            "SELECT f.flag_id, f.severity, f.description, f.type, l.timestamp "
            "FROM PRIVACY_FLAGS f JOIN INTERACTION_LOG l ON l.log_id=f.log_id "
            "WHERE l.user_id=? ORDER BY f.flag_id DESC", (uid,))],
    }
    for table, (name, columns) in _USER_TABLES.items():
        export[name] = [row_to_dict(r) for r in query_all(f"SELECT {columns} FROM {table} WHERE user_id=?", (uid,))]

    resp = jsonify(export)
    safe_name = f"assistant-export-{uid}.json"
    resp.headers["Content-Disposition"] = (
        f"attachment; filename=\"{safe_name}\"; filename*=UTF-8''{safe_name}"
    )
    return resp


@app.route("/api/user/me", methods=["DELETE"])
@require_auth
@limiter.limit("3 per hour", key_func=get_user_key)
def delete_own_account():
    """
    GDPR right to erasure — permanently deletes the current user's account
    and all associated data. Requires confirmation token in body.
    """
    data = request.get_json(silent=True) or {}
    confirm = data.get("confirm", "")
    if confirm != "DELETE_MY_ACCOUNT":
        return jsonify({"error": "Send {\"confirm\": \"DELETE_MY_ACCOUNT\"} to confirm deletion"}), 400

    uid = g.current_user_id
    with transaction() as run:
        run("DELETE FROM PRIVACY_FLAGS WHERE log_id IN (SELECT log_id FROM INTERACTION_LOG WHERE user_id=?)", (uid,))
        for table in _USER_TABLES:
            run(f"DELETE FROM {table} WHERE user_id=?", (uid,))
        run("DELETE FROM USER WHERE user_id=?", (uid,))

    session.clear()
    logger.info(f"Account deleted: user_id={uid}")
    return jsonify({"ok": True, "message": "Account and all associated data permanently deleted."})


@app.route("/api/admin/impersonate/exit", methods=["POST"])
@require_auth
def exit_impersonation():
    if not session.get("is_impersonating"):
        return jsonify({"error": "Not currently impersonating"}), 400
    orig_id = session.pop("original_user_id", None)
    orig_name = session.pop("original_username", "")
    session.pop("is_impersonating", None)
    if orig_id:
        session["user_id"] = orig_id
        session["username"] = orig_name
        session["token"] = session.pop("original_token", None)
    return jsonify({"ok": True})


# ── CORS helpers for extension endpoints ─────────────────────────────────────
def _add_extension_cors(response):
    """Add permissive CORS headers for extension endpoints."""
    if isinstance(response, tuple):
        resp, status = response
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Api-Key"
        return resp, status
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Api-Key"
    return response


def _extension_cors_preflight():
    resp = jsonify({})
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Api-Key"
    resp.headers["Access-Control-Max-Age"] = "86400"
    return resp, 204


# ============================================================
# MAIN
# ============================================================

if __name__ == "__main__":
    app.run(port=5000, debug=not IS_PRODUCTION)