#!/bin/bash
set -eu
cd "$(dirname "$0")"

# Print image build output as plain text, then start the containers.
docker compose --progress plain build
docker compose up -d
# Clear previously detached app processes before launching fresh ones.
docker compose restart backend frontend

backend_id="$(docker compose ps -q backend)"
frontend_id="$(docker compose ps -q frontend)"

if [ -z "$backend_id" ] || [ -z "$frontend_id" ]; then
  echo "Could not find the backend/frontend containers." >&2
  exit 1
fi

docker exec "$frontend_id" npm install
docker exec "$backend_id" sh -c ': > /tmp/app.log'
docker exec "$frontend_id" sh -c ': > /tmp/app.log'
docker exec -d "$backend_id" sh -c 'cargo run --manifest-path /app/Cargo.toml >> /tmp/app.log 2>&1'
docker exec -d "$frontend_id" sh -c 'npm run dev -- --host 0.0.0.0 >> /tmp/app.log 2>&1'

echo "open in your browser: 'http://localhost:5173'"
echo "Ctrl+C stops log following. Stop the containers with 'docker compose down'."
docker compose logs --follow --tail=all backend frontend
