#!/bin/bash
set -eu
cd "$(dirname "$0")"

# Start PostgreSQL and the two development containers first. The app processes
# are started below with docker exec so they stay attached to these containers.
docker compose up -d --build
# Clear previously detached app processes before launching fresh ones.
docker compose restart backend frontend

backend_id="$(docker compose ps -q backend)"
frontend_id="$(docker compose ps -q frontend)"

if [ -z "$backend_id" ] || [ -z "$frontend_id" ]; then
  echo "Could not find the backend/frontend containers." >&2
  exit 1
fi

docker exec -d "$backend_id" cargo run --manifest-path /app/Cargo.toml
docker exec "$frontend_id" npm install
docker exec -d "$frontend_id" npm run dev -- --host 0.0.0.0

echo "open in your browser: 'http://localhost:5173'"
echo "stop to execute 'docker compose down'"
