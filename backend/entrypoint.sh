#!/usr/bin/env bash
set -e

echo ">>> Waiting for database..."
python - <<'PY'
import os, socket, sys, time
from urllib.parse import urlparse

url = os.environ.get("DATABASE_URL", "")
if url:
    u = urlparse(url)
    host = u.hostname or "localhost"
    port = u.port or 5432
else:
    host = os.environ.get("DB_HOST") or os.environ.get("MYSQL_HOST") or "localhost"
    port = int(os.environ.get("DB_PORT") or os.environ.get("MYSQL_PORT") or "5432")

ready = False
for i in range(60):
    try:
        s = socket.create_connection((host, port), timeout=1)
        s.close()
        ready = True
        break
    except OSError:
        print(f">>> Waiting for db {host}:{port}... ({i + 1}/60)", flush=True)
        time.sleep(2)

print(">>> Database is ready." if ready else ">>> WARNING: db not reachable yet, trying anyway")
PY

echo ">>> Running Alembic migrations..."
HERE="$(cd "$(dirname "$0")" && pwd)"
alembic -c "$HERE/alembic.ini" upgrade head

echo ">>> Starting application..."
exec "$@"
