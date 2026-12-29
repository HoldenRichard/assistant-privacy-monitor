import os
import subprocess
import sys

import pytest

import db
from passkey import ES256, RS256, Passkey, sign_up


def sign_in(c, key):
    options = c.post("/api/webauthn/auth-options", json={}).get_json()
    return c.post("/api/webauthn/auth", json=key.sign_in(options))


def who(c):
    return (c.get("/api/session").get_json().get("user") or {}).get("username")


def count(table):
    return db.query_one(f"SELECT COUNT(*) AS n FROM {table}")["n"]


# ── Signing up and in ──────────────────────────────────────────

@pytest.mark.parametrize("alg", [ES256, RS256], ids=["phone or security key", "windows hello"])
def test_sign_up_then_sign_in_from_another_browser(browser, alg):
    first, second, key = browser(), browser(), Passkey(alg)
    assert sign_up(first, "alice", key).status_code == 201
    assert who(first) == "alice"
    assert sign_in(second, key).status_code == 200
    assert who(second) == "alice"


@pytest.mark.parametrize("name", ["alice", "ALICE"])
def test_a_taken_username_is_refused(account, browser, name):
    account("alice")
    other = browser()
    assert sign_up(other, name, Passkey()).status_code == 409
    assert who(other) is None
    assert count("WEBAUTHN_CREDENTIAL") == 1


def test_a_username_taken_while_the_prompt_is_open_is_refused(account, browser):
    slow, key = browser(), Passkey()
    options = slow.post("/api/webauthn/signup-options", json={"username": "alice"}).get_json()
    account("alice")
    assert slow.post("/api/webauthn/signup", json=key.create(options)).status_code == 409
    assert who(slow) is None
    assert count("WEBAUTHN_CREDENTIAL") == 1


def test_a_failed_passkey_creates_no_account(browser):
    c = browser()
    options = c.post("/api/webauthn/signup-options", json={"username": "alice"}).get_json()
    options["challenge"] = "d3Jvbmc"
    assert c.post("/api/webauthn/signup", json=Passkey().create(options)).status_code == 400
    assert count("USER") == 0 and who(c) is None


def test_a_passkey_already_in_use_creates_no_account(account, browser):
    _, key = account("alice")
    copy = Passkey(credential_id=key.id)
    assert sign_up(browser(), "bob", copy).status_code == 409
    assert count("USER") == 1


@pytest.mark.parametrize("name", ["", "has space", "<b>", "x" * 65])
def test_a_bad_username_is_refused(browser, name):
    assert browser().post("/api/webauthn/signup-options", json={"username": name}).status_code == 400


def test_someone_elses_signature_does_not_sign_you_in(account, browser):
    _, key = account("alice")
    c, forged = browser(), Passkey(credential_id=key.id)
    assert sign_in(c, forged).status_code == 401
    assert who(c) is None


def test_the_sign_in_prompt_does_not_reveal_an_accounts_passkeys(account, browser):
    account("alice")
    options = browser().post("/api/webauthn/auth-options", json={"username": "alice"}).get_json()
    assert not options.get("allowCredentials")


def test_no_email_is_shown_for_an_account_that_never_gave_one(account):
    c, _ = account("alice")
    uid = c.get("/api/session").get_json()["user"]["user_id"]
    for path in ("/api/session", f"/api/dashboard/user/{uid}", "/api/user/export", "/api/report-card"):
        r = c.get(path)
        assert r.status_code == 200, path
        assert "no-email" not in r.text, path
        assert "session_token" not in r.text, path


# ── Old ways in, now closed ────────────────────────────────────

def test_a_username_alone_does_not_sign_you_in(account, browser):
    account("alice")
    c = browser()
    assert c.post("/api/login", json={"username": "alice"}).status_code == 403
    assert who(c) is None


def test_demo_sign_in_works_only_when_turned_on(account, browser, m, monkeypatch):
    account("alice")
    c = browser()
    assert c.get("/api/session").get_json()["demo_login"] is False
    monkeypatch.setattr(m, "DEMO_LOGIN", True)
    assert c.get("/api/session").get_json()["demo_login"] is True
    assert c.post("/api/login", json={"username": "alice"}).status_code == 200
    assert who(c) == "alice"


@pytest.mark.parametrize("extra, expected", [({}, "True"), ({"FLASK_ENV": "production"}, "False"), ({"IS_PRODUCTION": "true"}, "False")])
def test_demo_sign_in_cannot_be_turned_on_in_production(tmp_path, extra, expected):
    env = {**os.environ, "DEMO_LOGIN": "true", "DB_PATH": str(tmp_path / "p.db"), **extra}
    out = subprocess.run([sys.executable, "-c", "import app; print(app.DEMO_LOGIN)"], env=env, capture_output=True, text=True,
                         cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert out.stdout.strip() == expected, out.stderr[-500:]


@pytest.mark.parametrize("method, path", [
    ("get", "/api/user/export"), ("get", "/api/flags"), ("post", "/api/analyze-app"),
    ("get", "/api/extension/score-history"), ("post", "/api/webauthn/register-options"), ("delete", "/api/user/me"),
])
def test_a_signed_out_visitor_is_nobody(account, browser, method, path):
    account("alice")  # user 1, who signed-out visitors used to become
    c = browser()
    assert getattr(c, method)(path, json={"app_name": "Zed", "confirm": "DELETE_MY_ACCOUNT"}).status_code == 401
    assert who(c) is None
    assert count("USER") == 1 and count("INTERACTION_LOG") == 0


# ── Sessions end when they should ──────────────────────────────

def with_cookie(c, cookie):
    c.set_cookie("session", cookie)
    return c


def test_a_copied_cookie_stops_working_after_logout(account, browser):
    c, key = account("alice")
    copied = c.get_cookie("session").value
    assert who(with_cookie(browser(), copied)) == "alice"
    c.post("/api/logout")
    assert who(with_cookie(browser(), copied)) is None
    assert sign_in(c, key).status_code == 200
    assert who(with_cookie(browser(), copied)) is None


def test_a_deleted_users_cookie_does_not_open_the_next_account(account, browser):
    c, _ = account("alice")
    copied, uid = c.get_cookie("session").value, c.get("/api/session").get_json()["user"]["user_id"]
    assert c.delete("/api/user/me", json={"confirm": "DELETE_MY_ACCOUNT"}).status_code == 200
    bob, _ = account("bob")
    assert bob.get("/api/session").get_json()["user"]["user_id"] == uid  # SQLite reuses the number
    assert who(with_cookie(browser(), copied)) is None


def test_an_admin_can_view_another_account_and_return(account):
    boss, _ = account("boss")
    alice, _ = account("alice")
    db.execute("UPDATE USER SET is_admin = 1 WHERE username = 'boss'")
    uid = alice.get("/api/session").get_json()["user"]["user_id"]
    assert boss.post(f"/api/admin/impersonate/{uid}").status_code == 200
    assert who(boss) == "alice"
    assert boss.post("/api/admin/impersonate/exit").status_code == 200
    assert who(boss) == "boss"


def test_an_admin_logging_out_while_viewing_signs_out_the_admin_only(account, browser):
    boss, _ = account("boss")
    alice, _ = account("alice")
    db.execute("UPDATE USER SET is_admin = 1 WHERE username = 'boss'")
    copied = boss.get_cookie("session").value
    boss.post(f"/api/admin/impersonate/{alice.get('/api/session').get_json()['user']['user_id']}")
    viewing = boss.get_cookie("session").value
    boss.post("/api/logout")
    assert who(alice) == "alice"
    assert who(with_cookie(browser(), copied)) is None
    assert who(with_cookie(browser(), viewing)) is None


def test_knowing_the_public_dev_key_is_not_enough_to_forge_a_session(account, browser):
    c, _ = account("alice")
    uid = c.get("/api/session").get_json()["user"]["user_id"]
    for guess in ({}, {"token": None}, {"token": ""}, {"token": "wrong"}):
        forged = browser()
        with forged.session_transaction() as s:  # signed with the app's real key
            s.update(user_id=uid, username="alice", **guess)
        assert who(forged) is None, guess
    c.post("/api/logout")  # the stored code is now empty, which must not match an empty guess
    forged = browser()
    with forged.session_transaction() as s:
        s.update(user_id=uid, token=None)
    assert who(forged) is None


# ── Managing passkeys ──────────────────────────────────────────

def test_your_only_passkey_cannot_be_removed_but_a_spare_can(account, browser):
    c, key = account("alice")
    first = c.get("/api/webauthn/credentials").get_json()[0]["id"]
    assert c.delete(f"/api/webauthn/credentials/{first}").status_code == 400
    options = c.post("/api/webauthn/register-options", json={}).get_json()
    assert c.post("/api/webauthn/register", json=Passkey().create(options)).status_code == 200
    assert c.delete(f"/api/webauthn/credentials/{first}").status_code == 204
    assert count("WEBAUTHN_CREDENTIAL") == 1
    refused = sign_in(browser(), key)
    assert refused.status_code == 404
    assert "removed" in refused.get_json()["error"]


def test_adding_a_passkey_cannot_touch_someone_elses(account):
    _, key = account("alice")
    bob, _ = account("bob")
    options = bob.post("/api/webauthn/register-options", json={}).get_json()
    fake = Passkey(credential_id=key.id)
    fake.uses = 1000
    assert bob.post("/api/webauthn/register", json=fake.create(options)).status_code == 409
    assert db.query_one("SELECT MAX(sign_count) AS n FROM WEBAUTHN_CREDENTIAL")["n"] < 1000


def test_a_passkeys_connection_types_come_back_as_a_list(account):
    c, _ = account("alice")
    assert c.get("/api/webauthn/credentials").get_json()[0]["transports"] == ["internal"]
