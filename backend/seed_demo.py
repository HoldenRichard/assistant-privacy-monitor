"""
seed_demo.py - Fill a local SQLite database with made-up people and activity.

Usage:
    python seed_demo.py

Scores, trackers and flags come from the app's own analyzer. The people, the older
scores and the profiles are made up. Running it again adds a second batch of activity.
"""

import sys
from datetime import datetime, timedelta, timezone

import app as app_module
from db import DATABASE_URL, execute, query_one

USERS = {
    "demo_user": ["Gmail", "Spotify", "Facebook", "Instagram", "TikTok"],
    "alyssa_s": ["Signal", "Netflix", "Spotify"],
    "matt_dev": ["Discord", "Zoom", "GitHub"],
    "jdoe23": ["TikTok", "Snapchat", "Venmo"],
    "emma_w": ["WhatsApp", "Amazon Shopping", "Gmail"],
    "demo_admin": [],
}

APPS = {
    "Amazon Shopping": ("https://amazon.com", "Shopping"),
    "Discord": ("https://discord.com", "Social"),
    "Facebook": ("https://facebook.com", "Social"),
    "GitHub": ("https://github.com", "Productivity"),
    "Gmail": ("https://mail.google.com", "Productivity"),
    "Instagram": ("https://instagram.com", "Social"),
    "Netflix": ("https://netflix.com", "Entertainment"),
    "Signal": ("https://signal.org", "Messaging"),
    "Snapchat": ("https://snapchat.com", "Social"),
    "Spotify": ("https://spotify.com", "Music"),
    "TikTok": ("https://tiktok.com", "Social"),
    "Venmo": ("https://venmo.com", "Finance"),
    "WhatsApp": ("https://whatsapp.com", "Messaging"),
    "Zoom": ("https://zoom.us", "Productivity"),
}

# One score a week, oldest first, before today's analyses.
OLDER_SCORES = {
    "demo_user": [58, 61, 60, 64, 67, 66, 70, 73, 72],
    "alyssa_s": [48, 46, 47, 45, 44, 46, 45, 43, 44],
    "matt_dev": [50, 48, 46, 49, 52, 47, 49, 51, 50],
    "jdoe23": [66, 69, 71, 70, 74, 76, 75, 79, 81],
    "emma_w": [60, 58, 55, 57, 54, 56, 55, 57, 58],
}

PROFILES = [
    ("demo_user", "strict", "Strict", 0),
    ("demo_user", "balanced", "Everyday", 1),
    ("alyssa_s", "strict", "Strict", 1),
    ("matt_dev", "balanced", "Everyday", 1),
]


def ago(**kwargs):
    return (datetime.now(timezone.utc) - timedelta(**kwargs)).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def analyze(user_id, name):
    """Analyze an app exactly as the dashboard does, signed in as this person."""
    url, category = APPS[name]
    client = app_module.app.test_client()
    with app_module.app.test_request_context():
        app_module._start_session(user_id)
        signed_in = dict(app_module.session)
    with client.session_transaction() as s:
        s.update(signed_in)
    r = client.post("/api/analyze-app", json={"app_name": name, "url": url, "category": category})
    if r.status_code != 200:
        sys.exit(f"Could not analyze {name}: {r.status_code} {r.get_json()}")


def seed():
    app_module.init_db_extensions()  # creates any missing tables
    ids = {}
    for username in USERS:
        row = query_one("SELECT user_id FROM USER WHERE username = ?", (username,))
        ids[username] = row["user_id"] if row else execute(
            "INSERT INTO USER (username, email, creation_date, is_admin) VALUES (?, ?, ?, ?)",
            (username, f"{username}@example.com", ago(days=70), int(username == "demo_admin")),
        )
    for username, scores in OLDER_SCORES.items():
        for weeks, score in enumerate(reversed(scores), start=1):
            execute(
                "INSERT INTO RISK_SCORE_SNAPSHOT (user_id, score, timestamp) VALUES (?, ?, ?)",
                (ids[username], score, ago(weeks=weeks)),
            )
    for username, mode, name, active in PROFILES:
        execute(
            "INSERT INTO SETTINGS_PROFILE (mode, data, creation_date, user_id, profile_name, is_active) VALUES (?, '{}', ?, ?, ?, ?)",
            (mode, ago(days=60), ids[username], name, active),
        )
    for username, names in USERS.items():
        for name in names:
            analyze(ids[username], name)


if __name__ == "__main__":
    if DATABASE_URL:
        sys.exit("DATABASE_URL is set. This script only fills a local SQLite file.")
    seed()
    print("Demo data added. Start the backend with DEMO_LOGIN=true and sign in as demo_user or demo_admin.")
