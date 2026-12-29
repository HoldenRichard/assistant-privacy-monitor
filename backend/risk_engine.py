# risk_engine.py
# ============================================================
# RISK ENGINE — Unified scoring + profile logic
# Phase 1: App Analyzer Integration + Fair-Mode Simulation
# ============================================================

import os
import random
from datetime import datetime, timezone, timedelta
import json

# Set FAIR_MODE=true in your environment to augment real data with
# simulated history (useful for demos with little real data).
# Defaults to False so the portfolio build shows actual data.
FAIR_MODE = os.environ.get("FAIR_MODE", "false").lower() == "true"

# ============================================================
# GLOBAL TIME PROVIDER (can be overridden from app.py)
# ============================================================

def _default_now():
    # Use timezone-aware UTC to avoid naive/aware comparison bugs.
    return datetime.now(timezone.utc)

# app.py's /api/assistant/summary overrides this to keep the
# engine's idea of "now" aligned with DB timestamps.
NOW_FN = _default_now


# ============================================================
# INPUT NORMALIZATION
# ============================================================

def _normalize_app_fields(app_name, url, category):
    """Normalize raw inputs so heuristics never crash on None."""
    name = (app_name or "").strip()
    lower_name = name.lower()

    url_normalized = (url or "").strip().lower()
    # Strip trailing slashes for consistent matching
    while url_normalized.endswith("/"):
        url_normalized = url_normalized[:-1]

    cat = (category or "other").strip().lower()
    if not cat:
        cat = "other"

    return name, lower_name, url_normalized, cat


# ============================================================
# HEURISTIC APP PROFILE (BRAND-AWARE)
# ============================================================

def heuristic_profile_for_app(app_name, url=None, category=None):
    """
    Deterministic heuristic privacy profile for a given app or website.

    Returns a dict used to seed APP_METADATA and power per-user analysis.

    Keys:
      - default_risk_score: int (0–100)
      - default_risk_level: "low" | "medium" | "high"
      - trackers: [ { name, type, risk }, ... ]
      - practices: [ { id, label, risk, description }, ... ]
      - summary_short: str  (one-line overview)
      - summary_long:  str  (paragraph explanation)
      - dimensions: [ { id, label, score, weight, notes }, ... ]
      - summary: str (alias to summary_short for backwards compatibility)
    """
    name, lower_name, url_norm, cat = _normalize_app_fields(app_name, url, category)

    # ---------- BRAND FLAGS ----------
    is_tiktok = "tiktok" in lower_name or "tik tok" in lower_name or "tiktok.com" in url_norm
    is_instagram = "instagram" in lower_name or "insta" in lower_name or "instagram.com" in url_norm
    is_facebook = "facebook" in lower_name or lower_name == "fb" or "facebook.com" in url_norm
    is_snapchat = "snapchat" in lower_name or lower_name == "snap" or "snapchat.com" in url_norm
    is_twitter = (
        "twitter" in lower_name
        or lower_name == "x"
        or "twitter.com" in url_norm
        or "x.com" in url_norm
    )
    is_reddit = "reddit" in lower_name or "reddit.com" in url_norm
    is_youtube = "youtube" in lower_name or "youtu.be" in url_norm or "youtube.com" in url_norm

    is_discord = "discord" in lower_name or "discord.com" in url_norm
    is_slack = "slack" in lower_name or "slack.com" in url_norm

    is_linkedin = "linkedin" in lower_name or "linkedin.com" in url_norm

    is_notion = "notion" in lower_name or "notion.so" in url_norm
    is_trello = "trello" in lower_name or "trello.com" in url_norm
    is_todoist = "todoist" in lower_name or "todoist.com" in url_norm

    is_netflix = "netflix" in lower_name or "netflix.com" in url_norm
    is_spotify = "spotify" in lower_name or "spotify.com" in url_norm

    is_uber = "uber" in lower_name or "uber.com" in url_norm
    is_lyft = "lyft" in lower_name or "lyft.com" in url_norm

    finance_keywords = [
        "bank", "credit union", "chase", "wells fargo", "capital one",
        "boa", "robinhood", "coinbase", "paypal", "venmo", "cash app", "cashapp"
    ]
    is_finance = cat == "finance" or any(kw in lower_name for kw in finance_keywords)

    is_amazon = "amazon" in lower_name or "amazon.com" in url_norm
    is_shopping_brand = any(
        kw in lower_name for kw in ["ebay", "walmart", "target", "etsy"]
    )
    is_shopping = cat == "shopping" or is_amazon or is_shopping_brand

    is_productivity_cat = cat == "productivity" or any(
        [is_notion, is_trello, is_todoist, is_slack]
    )

    is_social_cat = cat == "social" or any(
        [
            is_tiktok, is_instagram, is_facebook, is_snapchat,
            is_twitter, is_reddit, is_discord
        ]
    )

    is_kid_or_learning = any(
        kw in lower_name for kw in ["coolmath", "cool math", "prodigy", "khan academy", "abcya"]
    ) or any(kw in url_norm for kw in ["coolmathgames", "khanacademy"])

    # ---------- BASE SCORES (generic starting point) ----------
    collection = 55
    sharing = 50
    tracking = 55
    base_long = (
        "This service shows typical moderate data collection and tracking for a modern app or website."
    )

    # ---------- BRAND / CATEGORY OVERRIDES ----------
    if is_tiktok:
        collection, sharing, tracking = 88, 82, 92
        base_long = (
            "TikTok is widely reported to collect extensive behavioral, device, and location data. "
            "It heavily personalizes your feed and ads based on a detailed engagement profile."
        )
    elif is_facebook:
        collection, sharing, tracking = 86, 80, 90
        base_long = (
            "Facebook builds deep social and behavioral profiles, combining on-platform activity "
            "with tracking pixels across the web. Data is used for targeted advertising and ranking."
        )
    elif is_instagram:
        collection, sharing, tracking = 80, 74, 84
        base_long = (
            "Instagram captures rich engagement data (likes, comments, viewing behavior) and ties it "
            "to your identity for recommendations and advertising."
        )
    elif is_snapchat:
        collection, sharing, tracking = 78, 68, 82
        base_long = (
            "Snapchat collects engagement, friend graph, and often location data. "
            "It uses this for features, analytics, and advertising."
        )
    elif is_twitter:
        collection, sharing, tracking = 78, 72, 86
        base_long = (
            "Twitter/X collects behavioral data across sessions and may track you across devices. "
            "Data is used for feed ranking, recommendations, and ads."
        )
    elif is_reddit:
        collection, sharing, tracking = 76, 68, 82
        base_long = (
            "Reddit tracks browsing, voting, and participation across communities. "
            "This history shapes your recommendations and ad targeting."
        )
    elif is_youtube:
        collection, sharing, tracking = 82, 74, 88
        base_long = (
            "YouTube logs detailed watch history across devices. "
            "This history is core to its recommendation engine and advertising model."
        )
    elif is_discord:
        collection, sharing, tracking = 72, 60, 70
        base_long = (
            "Discord stores communication metadata and usage patterns. "
            "It may integrate with anti-abuse systems and limited analytics."
        )
    elif is_slack:
        collection, sharing, tracking = 70, 58, 62
        base_long = (
            "Slack collects workspace communication metadata and some usage analytics, "
            "typically in a professional context."
        )
    elif is_linkedin:
        collection, sharing, tracking = 82, 76, 82
        base_long = (
            "LinkedIn aggregates identity, employment history, and network connections. "
            "This persistent profile is shared with recruiters and advertisers."
        )
    elif is_finance:
        collection, sharing, tracking = 78, 58, 48
        base_long = (
            "Financial apps handle highly sensitive account and transaction data. "
            "Tracking may be more limited, but any misuse or breach has serious impact."
        )
    elif is_amazon:
        collection, sharing, tracking = 82, 78, 86
        base_long = (
            "Amazon tracks nearly every interaction, from searches to purchases, across many devices. "
            "This behavior is profiled for recommendations and targeted offers."
        )
    elif is_shopping:
        collection, sharing, tracking = 76, 72, 80
        base_long = (
            "Online shopping platforms profile your browsing and purchase history. "
            "Data is routinely shared with partners and ad networks."
        )
    elif is_notion:
        collection, sharing, tracking = 72, 56, 52
        base_long = (
            "Notion stores large amounts of user-generated content (notes, docs, tasks). "
            "Third-party tracking is more limited than ad-driven platforms, but stored content may be sensitive."
        )
    elif is_productivity_cat:
        collection, sharing, tracking = 64, 52, 46
        base_long = (
            "Productivity tools collect usage data and may store work or personal content. "
            "They often rely less on third-party advertising trackers."
        )
    elif is_netflix:
        collection, sharing, tracking = 74, 60, 72
        base_long = (
            "Streaming platforms like Netflix log detailed viewing patterns and device usage "
            "to inform recommendations and content strategy."
        )
    elif is_spotify:
        collection, sharing, tracking = 78, 64, 78
        base_long = (
            "Spotify profiles listening history, playlists, and device data to drive personalization and advertising."
        )
    elif is_uber or is_lyft:
        collection, sharing, tracking = 86, 68, 90
        base_long = (
            "Ride-hailing apps rely heavily on precise location history, trip records, and behavioral data. "
            "Location trails can be highly sensitive."
        )
    elif is_kid_or_learning:
        collection, sharing, tracking = 46, 34, 30
        base_long = (
            "Educational or kid-focused sites like CoolMath typically have lower tracking, "
            "but you should still review ads and data-sharing practices."
        )
    elif is_social_cat:
        collection, sharing, tracking = 74, 68, 80
        base_long = (
            "Social platforms usually collect large amounts of behavioral and social-graph data "
            "and often rely on targeted advertising."
        )
    elif url_norm:
        # Generic web fallback when we have a URL but no brand match
        collection, sharing, tracking = 58, 52, 58
        base_long = (
            "This appears to be a general website or app. Expect moderate analytics and logging, "
            "with possible sharing to third-party services."
        )

    # ---------- OVERALL SCORE + LEVEL ----------
    overall = round(collection * 0.4 + sharing * 0.3 + tracking * 0.3)
    if overall >= 75:
        level = "high"
    elif overall >= 50:
        level = "medium"
    else:
        level = "low"

    # ---------- TRACKERS ----------
    trackers = []

    if tracking >= 80:
        trackers.append({
            "name": "Behavioral tracking",
            "type": "analytics/ads",
            "risk": "high",
        })
    elif tracking >= 60:
        trackers.append({
            "name": "Usage analytics",
            "type": "analytics",
            "risk": "medium",
        })

    if is_social_cat or is_amazon or is_shopping or is_youtube or is_spotify:
        trackers.append({
            "name": "Ad network pixels",
            "type": "ads",
            "risk": "medium" if level != "high" else "high",
        })

    if is_uber or is_lyft or is_snapchat:
        trackers.append({
            "name": "Location tracking",
            "type": "location",
            "risk": "high",
        })

    # ---------- PRACTICES ----------
    practices = []

    if collection >= 80:
        practices.append({
            "id": "behavioral_profile",
            "label": "Builds behavioral profile",
            "risk": "high",
            "description": "The service likely builds a detailed behavioral profile from your activity, devices, and history.",
        })
    elif collection >= 60:
        practices.append({
            "id": "collects_usage",
            "label": "Collects usage data",
            "risk": "medium",
            "description": "The service records how you use it (pages visited, clicks, device info) for analytics and personalization.",
        })

    if is_finance:
        practices.append({
            "id": "financial_data",
            "label": "Handles financial data",
            "risk": "high",
            "description": "Financial and payment data is extremely sensitive; misuse or breach can have serious consequences.",
        })

    if is_linkedin:
        practices.append({
            "id": "identity_profile",
            "label": "Builds real-identity profile",
            "risk": "high",
            "description": "The service maintains a long-lived profile tied to your real identity, work history, and connections.",
        })

    if is_youtube or is_reddit or is_discord:
        practices.append({
            "id": "content_history",
            "label": "Tracks content history",
            "risk": "medium",
            "description": "Your viewing or reading history is logged and used to shape recommendations and communities.",
        })

    if is_uber or is_lyft:
        practices.append({
            "id": "location_history",
            "label": "Maintains location history",
            "risk": "high",
            "description": "Trip locations over time can reveal where you live, work, and spend time — highly sensitive patterns.",
        })

    if is_amazon or is_shopping:
        practices.append({
            "id": "purchase_profile",
            "label": "Profiles purchases",
            "risk": "medium",
            "description": "Your shopping and browsing history is profiled to recommend products and target offers.",
        })

    if is_notion or is_productivity_cat:
        practices.append({
            "id": "stores_content",
            "label": "Stores personal/work content",
            "risk": "medium",
            "description": "Notes, documents, or tasks stored in this service may contain sensitive information.",
        })

    if is_kid_or_learning:
        practices.append({
            "id": "child_audience",
            "label": "Likely child/learning audience",
            "risk": "low",
            "description": "This service appears to target learning or kids; tracking may be lower but ads can still appear.",
        })

    if not practices:
        practices.append({
            "id": "generic_collection",
            "label": "Collects personal data",
            "risk": level,
            "description": "Like most digital services, this app or site collects some combination of personal and technical data.",
        })

    # ---------- DIMENSIONS ----------
    dimensions = [
        {
            "id": "collection",
            "label": "Data collection",
            "score": collection,
            "weight": 0.4,
            "notes": "Higher scores mean more aggressive collection of behavioral, device, or content data.",
        },
        {
            "id": "sharing",
            "label": "Data sharing",
            "score": sharing,
            "weight": 0.3,
            "notes": "Higher scores suggest more sharing of your data with partners, advertisers, or internal teams.",
        },
        {
            "id": "tracking",
            "label": "Tracking activity",
            "score": tracking,
            "weight": 0.3,
            "notes": "Higher scores reflect stronger tracking across sessions, devices, or sites.",
        },
    ]

    # ---------- SUMMARIES ----------
    pretty_name = name or "This service"
    summary_short = f"{pretty_name} overall privacy risk: {level} (score {overall}/100)."

    summary_long = base_long + " "
    if level == "high":
        summary_long += (
            "Overall this is a high-risk service: you should review its settings carefully, "
            "limit what you share, and consider whether you trust it with sensitive data."
        )
    elif level == "medium":
        summary_long += (
            "Overall this is a medium-risk service: typical of modern platforms. "
            "Tuning privacy settings and limiting data sharing can meaningfully reduce your exposure."
        )
    else:
        summary_long += (
            "Overall this is a relatively low-risk service compared with most apps. "
            "Still, it's worth occasionally reviewing your data and settings."
        )

    return {
        "default_risk_score": overall,
        "default_risk_level": level,
        "trackers": trackers,
        "practices": practices,
        "dimensions": dimensions,
        "summary_short": summary_short,
        "summary_long": summary_long,
        # Backwards-compatible field
        "summary": summary_short,
    }


# ============================================================
# PER-USER APP ANALYSIS (used by app_analyzer)
# ============================================================

def analyze_app_for_user(user_id, metadata_row, url=None, category=None):
    """
    Compute the risk analysis payload for a specific user + app.

    We recompute the heuristic profile using the app's display_name,
    canonical_url, and category so that changes to the heuristic logic
    always take effect without needing migrations.
    """
    # metadata_row can be a sqlite Row or a dict
    if metadata_row:
        if isinstance(metadata_row, dict):
            display_name = metadata_row.get("display_name") or metadata_row.get("name") or ""
            canonical_url = metadata_row.get("canonical_url") or metadata_row.get("url")
            cat = metadata_row.get("category")
        else:
            display_name = metadata_row["display_name"]
            canonical_url = metadata_row["canonical_url"]
            cat = metadata_row["category"]
    else:
        display_name = ""
        canonical_url = None
        cat = None

    if url:
        canonical_url = url
    if category:
        cat = category

    profile = heuristic_profile_for_app(display_name, canonical_url, cat)

    score = profile["default_risk_score"]
    level = profile["default_risk_level"]
    trackers = profile.get("trackers", [])
    practices = profile.get("practices", [])
    dimensions = profile.get("dimensions", [])
    summary_short = profile.get("summary_short")
    summary_long = profile.get("summary_long") or summary_short

    # Auto-generate flags (used by app_analyzer)
    flags = []
    if score >= 75:
        flags.append({
            "type": "high_risk_app",
            "severity": "high",
            "message": f"{display_name} appears to be a high-risk application.",
        })
    elif score >= 50:
        flags.append({
            "type": "medium_risk_app",
            "severity": "medium",
            "message": f"{display_name} shows moderate privacy concerns.",
        })

    return {
        "risk_score": score,
        "risk_level": level,
        "summary_short": summary_short,
        "summary_long": summary_long,
        "summary": summary_short,  # backwards compat
        "dimensions": dimensions,
        "trackers": trackers,
        "practices": practices,
        "flags": flags,
    }


# ============================================================
# FAIR-MODE: GENERATE FAKE USER RISK HISTORY
# ============================================================

def generate_fake_risk_history(existing_snaps):
    """
    Build a simulated risk history for sparkline + trend,
    based on real score OR generate a baseline if none exists.

    existing_snaps is the raw list from the DB (as dicts) where each
    snapshot has a "score" field.
    """

    now = NOW_FN()

    history = []

    # If we already have snapshots, adapt them
    if existing_snaps:
        # Be defensive: only use numeric scores
        scores = [s.get("score") for s in existing_snaps if isinstance(s.get("score"), (int, float))]
        last_score = scores[-1] if scores else random.randint(40, 65)
    else:
        # Start user at a medium-ish baseline score
        last_score = random.randint(40, 65)

    # Create 6 historical points that fluctuate
    for i in range(6):
        delta = random.randint(-4, 4)
        new_score = max(5, min(95, last_score + delta))
        last_score = new_score

        history.append({
            "score": new_score,
            "timestamp": (now - timedelta(hours=(6 - i) * 4)).isoformat(),
        })

    return history


# ============================================================
# SNAPSHOT STUB (used by app_analyzer / future trends)
# ============================================================

def update_user_risk_snapshot(user_id, score=None):
    """
    Persist a risk score snapshot for the user and return the result.

    `score` defaults to 60 (medium baseline) when not supplied.
    Pass the actual analyzed app's risk score to get a more accurate history.
    """
    from db import execute

    now = NOW_FN()
    if score is None:
        score = 60

    if score >= 75:
        level = "high"
    elif score >= 50:
        level = "medium"
    else:
        level = "low"

    ts = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    execute(
        "INSERT INTO RISK_SCORE_SNAPSHOT (user_id, score, timestamp) VALUES (?, ?, ?)",
        (user_id, score, ts),
    )

    # T3: Insert notification if score is high and no alert sent in last 24h
    if score >= 75:
        from db import query_one
        from datetime import timedelta
        cutoff = (now - timedelta(hours=24)).isoformat()
        existing = query_one(
            "SELECT notif_id FROM NOTIFICATION_LOG WHERE user_id=? AND type='high_risk_analysis' AND created_at>=?",
            (user_id, cutoff),
        )
        if not existing:
            execute(
                "INSERT INTO NOTIFICATION_LOG (user_id, type, message, read, created_at) VALUES (?,?,?,0,?)",
                (user_id, "high_risk_analysis",
                 f"A high-risk analysis completed: your privacy score is {score:.0f}/100. Review your apps and recent activity.",
                 ts),
            )

    return {
        "risk_score": score,
        "risk_level": level,
        "last_updated": ts,
    }


# ============================================================
# SUMMARY ENGINE (used by /api/assistant/summary)
# ============================================================

def _compute_risk_from_history(history):
    """
    Given a list of {score, timestamp}, compute:
      - current_score
      - level
      - trend {direction, delta}
    """
    if not history:
        return {
            "score": 60,
            "level": "medium",
            "trend": {"direction": "flat", "delta": 0},
        }

    # Ensure sorted by timestamp just in case
    try:
        history_sorted = sorted(
            history,
            key=lambda h: h.get("timestamp") or "",
        )
    except Exception:
        history_sorted = history

    current_score = history_sorted[-1]["score"]
    if current_score >= 75:
        level = "high"
    elif current_score >= 50:
        level = "medium"
    else:
        level = "low"

    if len(history_sorted) >= 2:
        prev_score = history_sorted[-2]["score"]
        delta = current_score - prev_score
        if delta > 2:
            direction = "up"
        elif delta < -2:
            direction = "down"
        else:
            direction = "flat"
    else:
        delta = 0
        direction = "flat"

    return {
        "score": current_score,
        "level": level,
        "trend": {"direction": direction, "delta": delta},
    }


def _summarize_flags(flags_7d, now):
    """
    Build the flag_summary block used on the Assistant Overview.
    """
    total_flags = len(flags_7d)

    # 24h cutoff
    cutoff_24h = now - timedelta(hours=24)

    total_24h = 0
    severity_rank = {"low": 1, "medium": 2, "high": 3}
    highest_severity = None
    by_type = {}

    for f in flags_7d:
        # 24h window
        created_at = f.get("created_at")
        if isinstance(created_at, datetime) and created_at >= cutoff_24h:
            total_24h += 1

        sev = str(f.get("severity") or "").lower()
        if sev:
            if highest_severity is None or severity_rank.get(sev, 0) > severity_rank.get(highest_severity, 0):
                highest_severity = sev

        t = f.get("type") or "other"
        by_type[t] = by_type.get(t, 0) + 1

    if highest_severity is None and total_flags > 0:
        highest_severity = "low"
    if highest_severity is None:
        highest_severity = "none"

    return {
        "total_flags": total_flags,
        "total_flags_24h": total_24h,
        "highest_severity": highest_severity,
        "by_type": by_type,
    }


def _build_top_concerns(logs_7d, flags_7d, apps, now):
    """
    Build the `top_concerns` list for the Assistant Overview.

    Each item looks like:
      {
        "entity_id": <app_id or 0>,
        "name": "Instagram",
        "risk_score": 82,
        "severity": "high",
        "flags_last_window": 2,
        "flags_last_7d": 5,
        "notes": "..."
      }
    """
    # Map app_id -> app record
    app_index = {}
    for app in apps or []:
        # app_id is "id" in assistant_summary's query
        app_id = app.get("id")
        if app_id is not None:
            app_index[app_id] = app

    # Group flags by app
    flags_by_app = {}
    for f in flags_7d:
        app_id = f.get("app_id")
        key = app_id if app_id is not None else 0  # 0 => generic / unknown app
        flags_by_app.setdefault(key, []).append(f)

    concerns = []
    cutoff_window = now - timedelta(hours=24)
    sev_rank = {"low": 1, "medium": 2, "high": 3}

    for app_id, flist in flags_by_app.items():
        name = "Recent activity"
        if app_id in app_index:
            name = app_index[app_id].get("name") or name

        total_flags = len(flist)
        flags_last_window = 0
        highest_sev = None
        note = None

        for f in flist:
            created_at = f.get("created_at")
            if isinstance(created_at, datetime) and created_at >= cutoff_window:
                flags_last_window += 1

            sev = str(f.get("severity") or "").lower()
            if sev:
                if highest_sev is None or sev_rank.get(sev, 0) > sev_rank.get(highest_sev, 0):
                    highest_sev = sev

            if not note and f.get("description"):
                note = f["description"]

        if highest_sev is None:
            highest_sev = "low"

        # Rough risk_score derived from flags and severity
        base = 50
        base += min(total_flags * 2, 14)
        if highest_sev == "medium":
            base += 8
        elif highest_sev == "high":
            base += 16
        risk_score = max(20, min(95, base))

        concerns.append({
            "entity_id": app_id,
            "name": name,
            "risk_score": risk_score,
            "severity": highest_sev,
            "flags_last_window": flags_last_window,
            "flags_last_7d": total_flags,
            "notes": note or "Recent activity generated privacy flags for this app or behavior.",
        })

    # If no concerns but we're in fair mode and have apps, synthesize something
    if not concerns and FAIR_MODE and apps:
        for app in apps[: min(2, len(apps))]:
            risk_score = random.randint(48, 78)
            severity = "high" if risk_score >= 75 else "medium" if risk_score >= 60 else "low"
            concerns.append({
                "entity_id": app.get("id") or 0,
                "name": app.get("name") or "Unknown app",
                "risk_score": risk_score,
                "severity": severity,
                "flags_last_window": random.randint(0, 2),
                "flags_last_7d": random.randint(1, 4),
                "notes": "Based on your recent simulated usage, this app stands out for tracking and data collection.",
            })

    # Sort by risk_score desc
    concerns.sort(key=lambda c: c["risk_score"], reverse=True)

    # Limit to top 3
    return concerns[:3]


def _build_profile_analysis(active_profile, other_profiles):
    """
    Turn the SETTINGS_PROFILE data into a higher-level analysis block
    for the Assistant Overview.
    """
    if not active_profile:
        return {
            "active_profile": None,
            "issues": [],
            "other_profiles": list(other_profiles) if other_profiles else [],
        }

    ap = dict(active_profile)

    mode = (ap.get("mode") or "balanced").lower()
    if mode == "relaxed":
        hardness = 0.3
    elif mode == "strict":
        hardness = 0.9
    else:
        hardness = 0.6

    ap["overall_hardness"] = hardness

    issues = []

    if mode == "relaxed":
        issues.append({
            "setting": "Tracking protection",
            "current_value": "relaxed",
            "recommended_value": "balanced",
            "reason": "Your profile is tuned for convenience. Tightening tracking protection will reduce background data collection.",
        })
        issues.append({
            "setting": "Ad personalization",
            "current_value": "on",
            "recommended_value": "limited",
            "reason": "Limiting ad personalization reduces cross-site profiling from advertisers.",
        })
    elif mode == "balanced":
        issues.append({
            "setting": "Location sharing",
            "current_value": "default",
            "recommended_value": "ask each time",
            "reason": "Confirming location access per app keeps sensitive movement data under tighter control.",
        })
    elif mode == "strict":
        # Strict users may get a "nice work" style non-issue suggestion
        issues.append({
            "setting": "Backup & data export",
            "current_value": "not reviewed",
            "recommended_value": "review settings",
            "reason": "Your strict profile is already locked down. The next step is checking how your data is backed up or exported.",
        })

    return {
        "active_profile": ap,
        "issues": issues,
        "other_profiles": list(other_profiles) if other_profiles else [],
    }


def _build_recommendations(risk, top_concerns, flag_summary, profile_analysis):
    """
    Produce a small set of high-level recommendations the assistant can
    surface. This is intentionally simple but feels intelligent.
    """
    recs = []

    # 1) If overall risk is high, suggest a global review
    if risk["level"] == "high":
        recs.append({
            "id": "review-global-privacy-settings",
            "title": "Do a quick privacy pass across your main accounts",
            "description": "Your overall risk is high. Start by reviewing privacy and security settings for your most-used apps.",
            "estimated_impact": {
                "risk_delta": "-8 to -15",
                "confidence": "high",
            },
            "requires_confirmation": False,
            "highlight": True,
        })

    # 2) If we have a top concern, recommend acting on it
    if top_concerns:
        worst = top_concerns[0]
        recs.append({
            "id": f"review-{worst['entity_id']}-permissions",
            "title": f"Check permissions for {worst['name']}",
            "description": f"{worst['name']} has generated the most recent privacy flags. Reviewing its permissions and privacy controls could meaningfully lower your risk.",
            "estimated_impact": {
                "risk_delta": "-4 to -10",
                "confidence": "medium",
            },
            "requires_confirmation": True,
            "highlight": risk["level"] != "low",
        })

    # 3) Profile-based recommendation
    ap = profile_analysis.get("active_profile")
    if ap:
        mode = (ap.get("mode") or "balanced").lower()
        if mode == "relaxed":
            recs.append({
                "id": "tighten-profile-mode",
                "title": "Switch your privacy profile to Balanced",
                "description": "You are currently in a relaxed profile. A Balanced mode keeps most conveniences while trimming unnecessary tracking.",
                "estimated_impact": {
                    "risk_delta": "-3 to -7",
                    "confidence": "medium",
                },
                "requires_confirmation": True,
                "highlight": False,
            })
        elif mode == "balanced":
            recs.append({
                "id": "explore-strict-mode",
                "title": "Try Strict mode for sensitive periods",
                "description": "For travel, medical searches, or other sensitive activities, consider temporarily switching to a stricter profile.",
                "estimated_impact": {
                    "risk_delta": "-2 to -5",
                    "confidence": "low",
                },
                "requires_confirmation": False,
                "highlight": False,
            })

    return recs


def _build_narrative(risk, top_concerns, flag_summary):
    """
    Provide a single long-form narrative string for the overview hero card.
    """
    level = risk["level"]
    trend = risk["trend"]["direction"]
    flags_7d = flag_summary["total_flags"]

    intro = ""
    if level == "high":
        intro = "Your privacy risk is currently high. "
    elif level == "medium":
        intro = "Your privacy risk is in a medium range — typical for an active account. "
    else:
        intro = "Your privacy risk is currently on the lower side compared with most users. "

    trend_text = ""
    if trend == "up":
        trend_text = "Risk has been creeping up based on recent activity. "
    elif trend == "down":
        trend_text = "Risk has been trending down thanks to fewer risky events. "
    else:
        trend_text = "Risk has been fairly stable recently. "

    if flags_7d == 0:
        flags_text = "No recent flags were raised in the last week."
    elif flags_7d == 1:
        flags_text = "One event in the last week triggered a privacy flag."
    else:
        flags_text = f"{flags_7d} events in the last week triggered privacy flags."

    return {
        "long": intro + trend_text + flags_text,
    }


def compute_extension_risk(trackers, local_score=0):
    """
    Server-side risk scoring for page events from the browser extension.

    trackers: list of {name, category, domain} dicts
    local_score: the pre-computed local score from the extension (0-100)

    Returns {score, level, message}
    """
    CATEGORY_WEIGHTS = {
        "fingerprinting": 30,
        "session_replay": 22,
        "advertising": 18,
        "social": 12,
        "analytics": 10,
    }

    score = 0
    seen = set()
    cat_points = {}   # category → points contributed
    cat_counts = {}   # category → tracker count
    for t in trackers:
        domain = t.get("domain", "")
        cat = t.get("category", "")
        if domain not in seen:
            seen.add(domain)
            pts = CATEGORY_WEIGHTS.get(cat, 10)
            score += pts
            cat_points[cat] = cat_points.get(cat, 0) + pts
            cat_counts[cat] = cat_counts.get(cat, 0) + 1

    score = min(100, score)

    # Blend with local_score (local can capture things not in our list)
    blended = round(score * 0.7 + local_score * 0.3)
    blended = max(0, min(100, blended))

    if blended >= 70:
        level = "high"
        message = f"High privacy risk: {len(trackers)} tracker{'s' if len(trackers) != 1 else ''} found including invasive categories."
    elif blended >= 40:
        level = "medium"
        message = f"Moderate tracking: {len(trackers)} tracker{'s' if len(trackers) != 1 else ''} detected."
    else:
        level = "low"
        if trackers:
            message = f"Low risk. {len(trackers)} tracker{'s' if len(trackers) != 1 else ''} detected."
        else:
            message = "No trackers detected on this page."

    # Build per-category breakdown for score explanation
    CAT_LABELS = {
        "fingerprinting": "Fingerprinting",
        "session_replay": "Session Replay",
        "advertising": "Advertising",
        "social": "Social",
        "analytics": "Analytics",
    }
    breakdown = []
    for cat, pts in sorted(cat_points.items(), key=lambda x: -x[1]):
        breakdown.append({
            "category": cat,
            "label": CAT_LABELS.get(cat, cat.title()),
            "points": pts,
            "trackers": cat_counts.get(cat, 0),
        })

    return {"score": blended, "level": level, "message": message, "breakdown": breakdown}


def generate_privacy_summary(user_id, data_source):
    """
    Aggregates recent logs/flags/snapshots/apps into a summary object that
    the assistant engine and Assistant Overview page can reason over.

    This function is the single contract for /api/assistant/summary.
    """
    now = NOW_FN()

    # -----------------------------
    # CORE DATA
    # -----------------------------
    logs_7d = data_source.get_logs_last_7d(user_id, now) or []
    flags_7d = data_source.get_flags_last_7d(user_id, now) or []
    snapshots = data_source.get_snapshots(user_id) or []
    apps = data_source.get_apps_for_user(user_id) or []

    active_profile = data_source.get_active_profile_for_user(user_id)
    other_profiles = data_source.get_other_profiles_for_user(user_id)

    # -----------------------------
    # RISK HISTORY
    # -----------------------------
    history_from_snaps = []
    for snap in snapshots:
        score = snap.get("score")
        ts = snap.get("timestamp")
        if isinstance(score, (int, float)) and ts is not None:
            history_from_snaps.append({
                "score": score,
                "timestamp": ts,
            })

    risk_history = history_from_snaps

    if FAIR_MODE:
        # Overlay a synthetic history so the chart and trends look interesting
        fake_history = generate_fake_risk_history(snapshots)
        risk_history = fake_history

    # -----------------------------
    # OVERALL RISK BLOCK
    # -----------------------------
    risk = _compute_risk_from_history(risk_history)

    # -----------------------------
    # TOP CONCERNS / FLAGS / PROFILE / RECOMMENDATIONS
    # -----------------------------
    flag_summary = _summarize_flags(flags_7d, now)
    top_concerns = _build_top_concerns(logs_7d, flags_7d, apps, now)
    profile_analysis = _build_profile_analysis(active_profile, other_profiles)
    recommendations = _build_recommendations(risk, top_concerns, flag_summary, profile_analysis)
    narrative = _build_narrative(risk, top_concerns, flag_summary)

    # -----------------------------
    # ACTIVITY AGGREGATE (simple)
    # -----------------------------
    cutoff_24h = now - timedelta(hours=24)
    logs_24h = [
        log for log in logs_7d
        if isinstance(log.get("timestamp"), datetime) and log["timestamp"] >= cutoff_24h
    ]
    flags_24h = [
        f for f in flags_7d
        if isinstance(f.get("created_at"), datetime) and f["created_at"] >= cutoff_24h
    ]
    activity = {
        "logs_last_24h": len(logs_24h),
        "logs_last_7d": len(logs_7d),
        "flags_last_24h": len(flags_24h),
        "flags_last_7d": len(flags_7d),
    }

    # -----------------------------
    # FINAL SUMMARY OBJECT
    # -----------------------------
    return {
        "timestamp": now.isoformat(),
        "logs_last_7d": logs_7d,
        "flags_last_7d": flags_7d,
        "snapshots": snapshots,
        "apps": apps,
        "active_profile": active_profile,
        "other_profiles": other_profiles,
        "risk_overview": {
            "recent_flags": len(flags_7d),
            "recent_logs": len(logs_7d),
        },

        # New structured blocks used by AssistantOverview + UserDashboard
        "risk": risk,
        "risk_history": risk_history,
        "activity": activity,
        "top_concerns": top_concerns,
        "flag_summary": flag_summary,
        "profile_analysis": profile_analysis,
        "recommendations": recommendations,
        "narrative": narrative,
    }
