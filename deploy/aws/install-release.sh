#!/usr/bin/env bash
# Runs on the server. Installs one version of the app without interrupting the match:
# the two copies are replaced one at a time, and the other keeps bowling and serving fans.
set -euo pipefail
version=${1:?Usage: install-release.sh <commit>}

export AWS_REGION=${AWS_REGION:-ap-southeast-2}
cd /opt/krikbuzz/deploy

# Settings live in AWS Parameter Store, encrypted, and are readable only by this server.
umask 077
aws ssm get-parameters-by-path --path /krikbuzz --with-decryption \
  --query 'Parameters[].[Name,Value]' --output text |
  sed -E 's#^/krikbuzz/([A-Z_]+)\t(.*)$#\1=\2#' > .env
# The app's own database password is worked out from the main one, so there is no second secret to
# look after. It does not work the other way round.
if ! grep -q '^APP_DB_PASSWORD=' .env; then
  main=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
  own=$(printf 'krikbuzz app database login' | openssl dgst -sha256 -hmac "$main" -r | cut -d' ' -f1)
  echo "APP_DB_PASSWORD=$own" >> .env
fi
export VERSION=$version

docker compose build --quiet app-a
docker compose up --detach --wait postgres redis
docker compose run --rm database-login
for copy in app-b app-a; do
  docker compose up --detach --no-deps --wait "$copy"
done
docker compose up --detach --wait caddy
# Passed in directly: git replaces the file, and the running container still sees the one before.
docker compose exec -T caddy caddy reload --config - --adapter caddyfile < Caddyfile

# Keep recent versions for a quick way back, and clear the rest.
docker image prune --all --force --filter until=72h > /dev/null
docker compose ps --format 'table {{.Service}}\t{{.Image}}\t{{.Status}}'
