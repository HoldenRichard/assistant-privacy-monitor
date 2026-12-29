import json

import seed_demo


def test_the_demo_shows_what_the_app_itself_finds(m, monkeypatch):
    seed_demo.seed()
    monkeypatch.setattr(m, "DEMO_LOGIN", True)
    c = m.app.test_client()
    assert c.post("/api/login", json={"username": "demo_user"}).status_code == 200
    apps = {a["display_name"]: a for a in c.get("/api/user-apps").get_json()}
    assert "TikTok" in apps
    for row in m.query_all("SELECT trackers_json, practices_json FROM APP_METADATA"):
        assert all(t["name"] for t in json.loads(row["trackers_json"]))
        assert all(p["label"] for p in json.loads(row["practices_json"]))
