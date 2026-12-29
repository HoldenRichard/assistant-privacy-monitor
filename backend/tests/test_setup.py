"""Signing keys, and what happens with and without Claude. No test calls Claude."""
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace as Obj

import pytest

import assistant_engine

BACKEND = Path(__file__).parent.parent


def start(tmp_path, **env):
    env = {**os.environ, "DB_PATH": str(tmp_path / "s.db"), **env}
    return subprocess.run([sys.executable, "-c", "import app; print(app.app.secret_key)"], env=env, cwd=BACKEND, capture_output=True, text=True)


@pytest.mark.parametrize("key", ["", "dev-secret-change-me", "change-me-in-production"])
def test_production_refuses_a_missing_or_public_key(tmp_path, key):
    out = start(tmp_path, FLASK_ENV="production", FLASK_SECRET_KEY=key)
    assert out.returncode != 0 and "FLASK_SECRET_KEY" in out.stderr


def test_a_local_key_is_random(tmp_path):
    first, second = (start(tmp_path, FLASK_SECRET_KEY="").stdout.strip() for _ in range(2))
    assert len(first) >= 32 and first != second


class FakeClaude:
    """Stands in for anthropic.Anthropic. Remembers what it was asked."""

    def __init__(self, reply):
        self.reply, self.asked, self.messages = reply, [], self

    def create(self, **kw):
        self.asked.append(kw)
        if isinstance(self.reply, Exception):
            raise self.reply
        return Obj(content=[Obj(type="text", text=self.reply)], usage=Obj(input_tokens=3, output_tokens=2))

    def stream(self, **kw):
        fake, final = self, self.create(**kw)

        class Stream:
            text_stream = [fake.reply]
            __enter__ = lambda s: s
            __exit__ = lambda s, *a: None
            get_final_message = lambda s: final
        return Stream()


def summary(c):
    r = c.get("/api/assistant/summary")
    assert r.status_code == 200
    return r.get_json()


def test_claude_writes_the_words_but_not_the_score(account, monkeypatch):
    c = account("alice")[0]
    plain = summary(c)
    fake = FakeClaude('{"short": "Short from Claude.", "long": "Long from Claude."}')
    monkeypatch.setattr(assistant_engine, "_get_claude_client", lambda: fake)
    written = summary(c)
    assert fake.asked[0]["model"] == "claude-opus-4-6"
    assert "Long from Claude." in str(written) and "Long from Claude." not in str(plain)
    assert written["risk"] == plain["risk"]


@pytest.mark.parametrize("client", [None, FakeClaude("not json"), FakeClaude(RuntimeError("down"))], ids=["no key", "bad reply", "outage"])
def test_the_summary_still_works_without_claude(account, monkeypatch, client):
    monkeypatch.setattr(assistant_engine, "_get_claude_client", lambda: client)
    got = summary(account("alice")[0])
    assert got["risk"]["score"] is not None and got["narrative"]["short"] and got["narrative"]["long"]


def test_chat_says_so_when_there_is_no_key(account):
    r = account("alice")[0].post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 503 and "not configured" in r.get_json()["error"]


@pytest.mark.parametrize("stream", [False, True])
def test_chat_answers_through_claude(account, m, monkeypatch, stream):
    fake = FakeClaude("Use a tracker blocker.")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "fake")
    monkeypatch.setattr(m.anthropic, "Anthropic", lambda api_key: fake)
    r = account("alice")[0].post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}], "stream": stream})
    assert r.status_code == 200 and "Use a tracker blocker." in r.text
    assert fake.asked[0]["model"] == "claude-haiku-4-5-20251001"
