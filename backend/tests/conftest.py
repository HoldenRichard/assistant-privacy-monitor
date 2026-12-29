"""Tests run on a new, empty SQLite file. They never open the real database or call Claude."""
import os
import sys
import tempfile
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="assistant-tests-")
# Set before importing the app. An empty value also stops .env from supplying a real one.
os.environ.update(DB_PATH=f"{_TMP}/import.db", FLASK_SECRET_KEY="test-only", ANTHROPIC_API_KEY="", SENTRY_DSN="", DEMO_LOGIN="")
for name in ("DATABASE_URL", "FLASK_ENV", "IS_PRODUCTION", "STRICT_AUTH"):
    os.environ.pop(name, None)
sys.path.insert(0, str(Path(__file__).parent.parent))

import pytest

import db
import app as app_module
from passkey import Passkey, sign_up


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "test.db")
    app_module.init_db_extensions()
    app_module.limiter.enabled = False


@pytest.fixture
def m():
    return app_module


@pytest.fixture
def browser():
    """Each call is a separate browser with its own cookies."""
    return lambda: app_module.app.test_client()


@pytest.fixture
def account(browser):
    """account("alice") signs up a new person and returns their browser and passkey."""
    def make(username):
        c, key = browser(), Passkey()
        assert sign_up(c, username, key).status_code == 201
        return c, key
    return make
