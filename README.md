# AssIstant

A privacy monitor with two parts: a web dashboard and a Chrome extension. The extension spots known trackers on the pages you visit and scores each page. The dashboard keeps the history, scores the apps you use and suggests what to change.

It started as a database course project and grew from there.

![Signing in, analyzing an app and opening the risk history](docs/demo.gif)

## Why I built it

<!-- Holden: write this -->

## What was hard

<!-- Holden: write this -->

## What it does

- **Finds trackers.** The extension checks each page's requests against a list of 97 trackers, shows a score from 0 to 100 and sends the result to your dashboard once you connect it.
- **Scores apps.** Enter an app's name and the dashboard rates its data collection, sharing and tracking.
- **Shows the trend.** Charts of your score over time, a six-part risk breakdown, app comparisons, a weekly report card and a history for each site.
- **Explains it in plain words.** With a Claude API key, Claude writes the summary and answers questions in the chat. Claude never sets a score. Without a key, the summary comes from fixed text and the chat is off.
- **Signs you in with a passkey.** There are no passwords.
- **Lets you leave.** Download your data, or delete your account and everything in it.

| | |
|---|---|
| ![Dashboard](docs/dashboard.png) | ![Six-part risk breakdown](docs/breakdown.png) |
| ![Risk history chart](docs/history.png) | ![One app's risk detail](docs/app-detail.png) |
| ![Privacy chat](docs/chat.png) | <img src="docs/popup.png" alt="Extension popup showing four trackers" width="280"> |

The pictures use made-up accounts, and the popup shows a test page.

## How it works

```
Chrome extension  --API key-->  Flask API  -->  SQLite
React dashboard   --session-->      |
                                    +-->  Claude API (optional, words only)
```

| Part | Built with |
|---|---|
| Dashboard | React 19, React Router 7, Vite 7, Recharts |
| API | Python 3.12, Flask, Flask-Limiter, py_webauthn |
| Database | SQLite. The code can also use Postgres through `DATABASE_URL`, but this version hasn't been tested on it |
| Extension | Manifest V3, plain JavaScript |
| AI text | Claude Opus 4.6 for the summary, Claude Haiku 4.5 for the chat |

**App scores are estimates.** They come from rules about the app's name, address and category, in `backend/risk_engine.py`. Nothing inspects the app itself.

**Page scores come from what loaded.** Each known tracker adds points by type. Session replay counts more than analytics, for example.

**Your data stays yours.** Each request is limited to the signed-in account. Admin pages need an admin account. Extension keys are stored as hashes and can be read-only. Sign-in, chat, analysis and extension requests have rate limits.

## Run it

You need Python 3.12 and Node 20.19 or newer.

**1. API**, at `http://localhost:5000`:

```bash
cd backend
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
python seed_demo.py               # optional: made-up people and activity
DEMO_LOGIN=true python app.py     # Windows PowerShell: $env:DEMO_LOGIN="true"; python app.py
```

**2. Dashboard**, in a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. Create an account with a passkey, or type `demo_user` or `demo_admin` and choose "Demo sign-in". Passkeys need `localhost`, not `127.0.0.1`.

**3. Extension:**

1. In the dashboard, open Settings and generate an extension key.
2. In Chrome, open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick the `extension` folder.
3. Enter `http://localhost:5173` and the key on the welcome screen.

### Settings

All are optional on your own computer.

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | not set | Turns on Claude's summary and the chat. Calls cost money |
| `DEMO_LOGIN` | `false` | `true` lets you sign in by typing a username. Ignored in production |
| `FLASK_SECRET_KEY` | random at each start | Signs sessions. Required in production |
| `DB_PATH` | `backend/assistant_final_project.db` | SQLite file. Created if missing |
| `DATABASE_URL` | not set | Uses Postgres instead of SQLite |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN` | `localhost`, `http://localhost:5173` | The site passkeys belong to |
| `FAIR_MODE` | `false` | `true` fills gaps with simulated data |

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest tests
```

They use a temporary database and a simulated passkey, and never call Claude. The CI workflow runs them, the dashboard's lint and build, and a syntax check of the extension.

## What the extension sends

The extension runs on every `http` and `https` page. Until you enter a dashboard address and key, it sends nothing.

About 4 seconds after a page loads, it sends this to your dashboard, and nowhere else:

- the domain, page title and time
- the trackers it saw (name, type and domain) and a risk score
- your extension key, so the dashboard knows whose visit it is

The full page address stays in your browser.

The rest stays in your browser: page signals such as heavy storage use, your last 30 scores for each site, and your settings. A site you add to the ignore list is also saved to your dashboard.

To stop it, pause it from the popup, turn off "Sync to dashboard automatically" in its settings, or add a site to the ignore list.

## Known limits

- Your overall score is the score of the last app you analyzed, not an average.
- The ignore list saved on the dashboard doesn't sync back to the extension.
- The extension looks for page fingerprinting, but that check probably misses most of it.
- If you lose your only passkey, there is no way back into the account.
- Scheduled jobs, such as the weekly digest, only run if you also install `apscheduler`.
- The Docker setup is untested, and it loses the database when the container is removed.
