"""One person cannot reach another's data, and leaving takes all of yours with you."""
import pytest

import db

NOW = "2026-01-01T00:00:00+00:00"


def uid_of(c):
    return c.get("/api/session").get_json()["user"]["user_id"]


def rows(table, uid):
    return db.query_one(f"SELECT COUNT(*) AS n FROM {table} WHERE user_id = ?", (uid,))["n"]


def tables_with_user_id():
    names = [r["name"] for r in db.query_all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")]
    return {n for n in names if any(c["name"] == "user_id" for c in db.query_all(f"PRAGMA table_info({n})"))}


def flagged_log(uid):
    log = db.execute("INSERT INTO INTERACTION_LOG (user_id, event_type, details, timestamp) VALUES (?, 'page_visit', 'secret-visit', ?)", (uid, NOW))
    db.execute("INSERT INTO PRIVACY_FLAGS (log_id, severity, type, description) VALUES (?, 3, 'high_risk_page', 'secret-flag')", (log,))
    return log


def analyzed(uid, score):
    if not db.query_one("SELECT 1 AS x FROM APP_METADATA"):
        db.execute("INSERT INTO APP_METADATA (slug, display_name, category, default_risk_score, default_risk_level) VALUES ('zed', 'Zed', 'Social', 61, 'medium')")
    app = db.query_one("SELECT metadata_id FROM APP_METADATA")["metadata_id"]
    db.execute("INSERT INTO USER_APPS (user_id, metadata_id, display_name, last_risk_score, last_risk_level) VALUES (?, ?, 'Zed', ?, 'high')", (uid, app, score))
    return app


def add_user(name):
    return db.execute("INSERT INTO USER (username, email, creation_date) VALUES (?, ?, '1')", (name, f"{name}@example.test"))


def fill_every_table(uid):
    """One row in every table that holds a person's data."""
    flagged_log(uid)
    app = analyzed(uid, 77)
    for sql in (
        "INSERT INTO RISK_SCORE_SNAPSHOT (user_id, score, timestamp) VALUES (?, 5, '1')",
        "INSERT INTO SETTINGS_PROFILE (user_id, mode, data, creation_date, profile_name) VALUES (?, 'strict', '{}', '1', 'secret-profile')",
        "INSERT INTO DISMISSED_RECOMMENDATIONS (user_id, rec_id, dismissed_at) VALUES (?, 'secret-rec', '1')",
        "INSERT INTO CHAT_HISTORY (user_id, session_key, role, content, created_at) VALUES (?, 'k', 'user', 'secret-chat', '1')",
        f"INSERT INTO APP_SCORE_HISTORY (user_id, metadata_id, score, level, analyzed_at) VALUES (?, {app}, 77, 'high', 'secret-score-date')",
        "INSERT INTO TOKEN_USAGE (user_id, date, input_tokens) VALUES (?, 'secret-usage-date', 1)",
        "INSERT INTO CUSTOM_FLAG_RULES (user_id, name, keyword) VALUES (?, 'secret-rule', 'x')",
        "INSERT INTO EXTENSION_API_KEYS (user_id, key_hash, key_prefix, label, created_at) VALUES (?, 'the-key-hash', 'ast_1', 'secret-label', '1')",
        "INSERT INTO NOTIFICATION_LOG (user_id, type, message, created_at) VALUES (?, 'info', 'secret-notice', '1')",
        "INSERT INTO EXTENSION_BLOCKLIST (user_id, domain, created_at) VALUES (?, 'secret.example', '1')",
        "INSERT INTO USER_EXTENSION_SETTINGS (user_id, settings, updated_at) VALUES (?, 'secret-ext-settings', '1')",
    ):
        db.execute(sql, (uid,))


# ── Other people's data ────────────────────────────────────────

def test_deleting_a_log_never_touches_someone_elses_flags(account):
    alice, bob = account("alice")[0], account("bob")[0]
    log = flagged_log(uid_of(bob))
    assert alice.delete(f"/api/logs/{log}").status_code == 404
    assert db.query_one("SELECT COUNT(*) AS n FROM PRIVACY_FLAGS")["n"] == 1
    assert bob.delete(f"/api/logs/{log}").status_code == 204
    assert db.query_one("SELECT COUNT(*) AS n FROM PRIVACY_FLAGS")["n"] == 0


def test_bulk_delete_reports_only_what_it_deleted(account):
    alice, bob = account("alice")[0], account("bob")[0]
    ids = [flagged_log(uid_of(alice)), flagged_log(uid_of(bob))]
    assert alice.post("/api/logs/bulk-delete", json={"ids": ids}).get_json() == {"deleted": 1}


def test_comparing_yourself_does_not_reveal_other_scores(account):
    alice = account("alice")[0]
    app = analyzed(uid_of(alice), 40)
    for n in range(3):
        analyzed(add_user(f"few{n}"), 90 + n)
    few = alice.get(f"/api/app-percentile/{app}").get_json()
    assert few == {"my_score": 40, "percentile": None}
    analyzed(add_user("fifth"), 20)
    enough = alice.get(f"/api/app-percentile/{app}").get_json()
    assert enough == {"my_score": 40, "percentile": 20, "sample_size": 5, "mean": 66.6}


@pytest.mark.parametrize("scope, expected", [("r", 403), ("rw", 200)])
def test_only_a_read_write_key_can_change_the_blocklist(account, browser, scope, expected):
    c = account("alice")[0]
    head = {"X-Api-Key": c.post("/api/extension/keys", json={"scope": scope}).get_json()["key"]}
    db.execute("INSERT INTO EXTENSION_BLOCKLIST (user_id, domain, created_at) VALUES (?, 'old.example', '1')", (uid_of(c),))
    ext = browser()
    assert ext.post("/api/extension/blocklist", json={"domain": "new.example"}, headers=head).status_code == expected
    assert ext.delete("/api/extension/blocklist/old.example", headers=head).status_code == expected
    assert ext.get("/api/extension/blocklist", headers=head).get_json() == (["old.example"] if scope == "r" else ["new.example"])


# ── Leaving ────────────────────────────────────────────────────

def test_deleting_an_account_removes_everything_and_nobody_else(account):
    alice, bob = account("alice")[0], account("bob")[0]
    a, b = uid_of(alice), uid_of(bob)
    fill_every_table(a)
    analyzed(b, 10)
    assert {t for t in tables_with_user_id() if not rows(t, a)} == set(), "this test must fill every table"
    assert alice.delete("/api/user/me", json={"confirm": "DELETE_MY_ACCOUNT"}).status_code == 200
    assert {t for t in tables_with_user_id() if rows(t, a)} == set()
    assert db.query_one("SELECT COUNT(*) AS n FROM PRIVACY_FLAGS")["n"] == 0
    assert rows("USER", b) == rows("USER_APPS", b) == 1


def test_a_deletion_that_fails_removes_nothing(account, m):
    alice = account("alice")[0]
    a = uid_of(alice)
    fill_every_table(a)
    db.run_ddl("CREATE TRIGGER stop BEFORE DELETE ON USER BEGIN SELECT RAISE(ABORT, 'disk full'); END;")
    m.app.config["PROPAGATE_EXCEPTIONS"] = False
    assert alice.delete("/api/user/me", json={"confirm": "DELETE_MY_ACCOUNT"}).status_code == 500
    assert {t for t in tables_with_user_id() if not rows(t, a)} == set()


def test_the_export_holds_everything_except_secrets(account):
    alice = account("alice")[0]
    fill_every_table(uid_of(alice))
    r = alice.get("/api/user/export")
    assert r.status_code == 200
    for value in ("visit", "flag", "profile", "rec", "chat", "score-date", "usage-date", "rule", "label", "notice", "ext-settings"):
        assert f"secret-{value}" in r.text, value
    assert "secret.example" in r.text
    assert r.get_json()["passkeys"][0]["transports"] == '["internal"]'
    for hidden in ("the-key-hash", "public_key", "key_hash", "session_token"):
        assert hidden not in r.text, hidden


# ── Pages that crashed ─────────────────────────────────────────

def test_the_catalog_lists_apps_with_their_shared_score(account):
    alice = account("alice")[0]
    analyzed(uid_of(alice), 40)
    for path in ("/api/catalog", "/api/catalog?q=ze"):
        got = alice.get(path)
        assert got.status_code == 200
        assert [(a["display_name"], a["last_risk_score"], a["last_risk_level"]) for a in got.get_json()] == [("Zed", 61, "medium")]


def test_a_notification_can_be_created_and_read(account):
    alice = account("alice")[0]
    assert alice.post("/api/notifications/create", json={"message": "Checked 3 apps"}).status_code == 200
    assert "Checked 3 apps" in alice.get("/api/notifications").text


def test_one_persons_summary_requests_do_not_use_up_anothers(account, m):
    alice, bob = account("alice")[0], account("bob")[0]
    m.limiter.enabled = True
    m.limiter.reset()
    assert [alice.get("/api/assistant/summary").status_code for _ in range(7)] == [200] * 6 + [429]
    assert bob.get("/api/assistant/summary").status_code == 200
