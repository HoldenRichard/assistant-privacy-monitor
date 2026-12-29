def breakdown(c):
    body = c.get("/api/assistant/summary").get_json()
    return {d["dimension"]: d["score"] for d in body["risk_dimensions"]}, body


def test_the_breakdown_counts_your_own_apps(account):
    c = account("alice")[0]
    for name in ("TikTok", "Snapchat"):
        assert c.post("/api/analyze-app", json={"app_name": name, "category": "Social"}).status_code == 200
    # The app pages show TikTok at 87 with sharing 82, and Snapchat at 76 with sharing 68 and location tracking.
    scores, body = breakdown(c)
    assert scores["App Risk"] == 81
    assert scores["Data Sharing"] == 75
    assert scores["Location Exposure"] == 50
    assert scores["Activity Footprint"] == 4  # two events, two points each
    assert body["activity"]["logs_last_24h"] == 2


def test_the_breakdown_ignores_other_peoples_apps(account):
    account("bob")[0].post("/api/analyze-app", json={"app_name": "TikTok"})
    scores, _ = breakdown(account("alice")[0])
    assert scores["App Risk"] == scores["Data Sharing"] == scores["Location Exposure"] == 0


def test_the_breakdown_reads_apps_saved_as_plain_text(account, m):
    """Older demo data stored trackers and practices as plain names."""
    c = account("alice")[0]
    c.post("/api/analyze-app", json={"app_name": "Example Maps"})
    m.execute("UPDATE APP_METADATA SET trackers_json = '[\"Ads\"]', practices_json = '[\"Location history\"]'")
    assert breakdown(c)[0]["Location Exposure"] == 100
