# backend/gunicorn.conf.py
# Gunicorn production server configuration.
# Usage: gunicorn -c gunicorn.conf.py "app:app"

import multiprocessing
import os

# ── Binding ──────────────────────────────────────────────────
_port = os.environ.get("PORT", os.environ.get("GUNICORN_PORT", "5000"))
bind = os.environ.get("GUNICORN_BIND", f"0.0.0.0:{_port}")

# ── Workers ──────────────────────────────────────────────────
# SQLite + WAL mode handles multiple readers well;
# keep workers at 2x CPU cores for light concurrency.
workers = int(os.environ.get("GUNICORN_WORKERS", 2))
worker_class = "sync"        # SSE streaming works with sync workers
threads     = 2              # 2 threads per worker for light concurrency

# ── Timeouts ─────────────────────────────────────────────────
timeout          = 120       # generous timeout for Claude API SSE streams
keepalive        = 5
graceful_timeout = 30

# ── Logging ──────────────────────────────────────────────────
loglevel     = os.environ.get("LOG_LEVEL", "info")
accesslog    = "-"           # stdout
errorlog     = "-"           # stderr
access_log_format = '%(h)s "%(r)s" %(s)s %(b)s %(D)sµs'

# ── Security ─────────────────────────────────────────────────
limit_request_line   = 8192
limit_request_fields = 100
forwarded_allow_ips  = "*"   # trust X-Forwarded-* from nginx proxy
