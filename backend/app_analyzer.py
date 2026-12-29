# app_analyzer.py
from datetime import datetime, timezone
import json
import re

from flask import Blueprint, request, jsonify, g, session

from db import query_one, query_all, execute

from risk_engine import (
    heuristic_profile_for_app,
    analyze_app_for_user,
    update_user_risk_snapshot,
)

app_analyzer_bp = Blueprint("app_analyzer", __name__, url_prefix="/api")


# -----------------------------
# Timestamp helper (fix)
# -----------------------------
def now_iso():
    """
    Returns standardized ISO timestamps.
    This avoids depending on NOW_FN from risk_engine and
    prevents circular imports.
    """
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


# -----------------------------
# Helpers
# -----------------------------
def _slugify_app_name(name: str) -> str:
    slug = name.strip().lower()
    slug = re.sub(r"[^a-z0-9]+", "-", slug)
    slug = re.sub(r"-+", "-", slug).strip("-")
    return slug or "app"


# -----------------------------
# METADATA
# -----------------------------
def get_or_create_app_metadata(app_name, url, category):
    slug = _slugify_app_name(app_name)

    row = query_one("""
        SELECT *
        FROM APP_METADATA
        WHERE slug = ?
    """, (slug,))

    if row:
        return row, False

    now = now_iso()

    new_id = execute("""
        INSERT INTO APP_METADATA (
            slug, display_name, canonical_url, category,
            default_risk_level, default_risk_score,
            trackers_json, practices_json,
            source, last_reviewed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, NULL, '[]', '[]', 'heuristic', ?, ?, ?)
    """, (
        slug, app_name, url, category,
        now, now, now
    ))

    new_row = query_one("""
        SELECT *
        FROM APP_METADATA
        WHERE metadata_id = ?
    """, (new_id,))

    return new_row, True


def update_app_metadata_with_profile(metadata_id, profile):
    now = now_iso()

    execute("""
        UPDATE APP_METADATA
        SET
            default_risk_score = ?,
            default_risk_level = ?,
            trackers_json      = ?,
            practices_json     = ?,
            last_reviewed_at   = ?,
            updated_at         = ?
        WHERE metadata_id = ?
    """, (
        profile.get("default_risk_score"),
        profile.get("default_risk_level"),
        json.dumps(profile.get("trackers", [])),
        json.dumps(profile.get("practices", [])),
        now,
        now,
        metadata_id,
    ))

    return query_one("""
        SELECT *
        FROM APP_METADATA
        WHERE metadata_id = ?
    """, (metadata_id,))


# -----------------------------
# LOGGING
# -----------------------------
def log_app_analysis(user_id, metadata_row, analysis):
    now = now_iso()

    details = json.dumps({
        "metadata_id": metadata_row["metadata_id"],
        "slug": metadata_row["slug"],
        "display_name": metadata_row["display_name"],
        "category": metadata_row.get("category"),
        "risk_score": analysis.get("risk_score"),
        "risk_level": analysis.get("risk_level"),
        "dimensions": analysis.get("dimensions", []),
    })

    log_id = execute("""
        INSERT INTO INTERACTION_LOG (
            event_type, timestamp, details, user_id, app_id
        ) VALUES (?, ?, ?, ?, NULL)
    """, ("analyze_app", now, details, user_id))

    return log_id


# -----------------------------
# FLAGS
# -----------------------------
def create_flags_from_risk(log_id, metadata_row, analysis):
    flags_in = analysis.get("flags", []) or []
    created_flags = []

    for f in flags_in:
        severity_str = f.get("severity", "medium").lower()
        severity_int = {"low": 1, "medium": 2, "high": 3, "critical": 4}.get(
            severity_str, 2
        )

        description = f.get("message") or f"Risk flag for {metadata_row['display_name']}"
        type_val = f.get("type", "generic")

        flag_id = execute("""
            INSERT INTO PRIVACY_FLAGS (severity, description, log_id, type, app_id)
            VALUES (?, ?, ?, ?, NULL)
        """, (
            severity_int, description, log_id, type_val
        ))

        created_flags.append({
            "flag_id": flag_id,
            "severity": severity_int,
            "description": description,
            "type": type_val,
        })

    return created_flags


# -----------------------------
# USER_APPS
# -----------------------------
def upsert_user_app(user_id, metadata_row, analysis):
    """
    Safely inserts or updates user-app records.
    Prevents UNIQUE constraint failures.
    """
    metadata_id = metadata_row["metadata_id"]
    display_name = metadata_row["display_name"]
    url = metadata_row.get("canonical_url")
    category = metadata_row.get("category")
    risk_score = analysis["risk_score"]
    risk_level = analysis["risk_level"]

    ts = now_iso()  # FIXED 🔥

    existing = query_one("""
        SELECT user_id, metadata_id
        FROM USER_APPS
        WHERE user_id = ? AND metadata_id = ?
    """, (user_id, metadata_id))

    if existing:
        execute("""
            UPDATE USER_APPS
            SET
                display_name = ?,
                url = ?,
                category = ?,
                last_risk_score = ?,
                last_risk_level = ?,
                last_analyzed_at = ?
            WHERE user_id = ? AND metadata_id = ?
        """, (
            display_name, url, category,
            risk_score, risk_level, ts,
            user_id, metadata_id
        ))
        return

    execute("""
        INSERT INTO USER_APPS
        (user_id, metadata_id, display_name, url, category,
         last_risk_score, last_risk_level, last_analyzed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        user_id, metadata_id, display_name, url, category,
        risk_score, risk_level, ts
    ))


# -----------------------------
# ENDPOINT
# -----------------------------
@app_analyzer_bp.route("/analyze-app", methods=["POST"])
def analyze_app():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Authentication required"}), 401
    g.current_user_id = user_id

    data = request.get_json(silent=True) or {}

    app_name = (data.get("app_name") or "").strip()
    url = (data.get("url") or "").strip() or None
    category = (data.get("category") or "").strip() or None

    if not app_name:
        return jsonify({"error": "app_name is required"}), 400

    # 1. Load/create metadata
    metadata_row, created = get_or_create_app_metadata(app_name, url, category)

    # 2. Generate heuristic metadata
    if created or metadata_row.get("default_risk_score") is None:
        profile = heuristic_profile_for_app(app_name, url, category)
        metadata_row = update_app_metadata_with_profile(metadata_row["metadata_id"], profile)

    # 3. Full per-user analysis
    analysis = analyze_app_for_user(user_id, metadata_row, url, category)

    # 4. Log event
    log_id = log_app_analysis(user_id, metadata_row, analysis)

    # 5. Create flags
    flags_out = create_flags_from_risk(log_id, metadata_row, analysis)

    # 6. Save to USER_APPS
    upsert_user_app(user_id, metadata_row, analysis)

    # 6b. Log per-app score history for comparison sparklines
    execute("""
        INSERT INTO APP_SCORE_HISTORY (user_id, metadata_id, score, level, analyzed_at)
        VALUES (?, ?, ?, ?, ?)
    """, (
        user_id,
        metadata_row["metadata_id"],
        analysis["risk_score"],
        analysis["risk_level"],
        now_iso(),
    ))

    # 7. Update snapshot — use this app's score as the current data point
    snapshot = update_user_risk_snapshot(user_id, score=analysis["risk_score"])

    return jsonify({
        "app": {
            "metadata_id": metadata_row["metadata_id"],
            "slug": metadata_row["slug"],
            "display_name": metadata_row["display_name"],
            "canonical_url": metadata_row.get("canonical_url"),
            "category": metadata_row.get("category"),
            "source": metadata_row.get("source"),
        },
        "risk": {
            "score": analysis.get("risk_score"),
            "level": analysis.get("risk_level"),
            "summary": analysis.get("summary"),
            "dimensions": analysis.get("dimensions", []),
        },
        "trackers": analysis.get("trackers", []),
        "practices": analysis.get("practices", []),
        "flags": flags_out,
        "snapshot": snapshot,
    }), 200
