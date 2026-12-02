#!/bin/sh
# Lance une commande (lint + tests) dans un conteneur Node relié à une base PostgreSQL jetable,
# créée pour ce build puis supprimée : les tests s'exécutent sur une vraie base de données.
# Usage : sh jenkins/test-with-db.sh "<commande>"
set -eu

ID="$(echo "${BUILD_TAG:-local}" | tr -c 'a-zA-Z0-9_.-' '-')-$$"
NET="ci-net-$ID"
DB="ci-db-$ID"

cleanup() {
  docker rm -f "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" -e POSTGRES_PASSWORD=test postgres:16-alpine >/dev/null

echo "==> attente de la base PostgreSQL de test"
i=0
until docker exec "$DB" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; do
  i=$((i + 1))
  if [ $i -gt 60 ]; then
    docker logs "$DB"
    echo "PostgreSQL n'a pas démarré"
    exit 1
  fi
  sleep 1
done

sh jenkins/run-in-docker.sh node:20-alpine "$1" \
  --network "$NET" -e DATABASE_URL="postgres://postgres:test@$DB:5432/postgres"
