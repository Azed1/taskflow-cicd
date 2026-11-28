#!/bin/sh
# Déploie TaskFlow dans un conteneur Docker sur la machine Jenkins (la VM).
# Usage : sh jenkins/deploy.sh <environnement> <port> <image>
# En cas d'échec du contrôle de santé, l'ancienne version est remise en service.
set -eu

ENV_NAME="$1"
PORT="$2"
IMAGE="$3"
NAME="taskflow-$ENV_NAME"
NETWORK="devops"

docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK" >/dev/null

PREVIOUS=$(docker inspect --format '{{.Config.Image}}' "$NAME" 2>/dev/null || true)

start() {
  docker run -d --name "$NAME" \
    --restart unless-stopped \
    --network "$NETWORK" \
    -p "$PORT:3000" \
    -e LOG_LEVEL=info \
    --label logging=promtail \
    --label prometheus.scrape=true \
    --label env="$ENV_NAME" \
    "$1" >/dev/null
}

healthy() {
  i=0
  while [ $i -lt 20 ]; do
    if docker exec "$NAME" wget -qO- http://127.0.0.1:3000/health >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  return 1
}

echo "==> $ENV_NAME : déploiement de $IMAGE (version précédente : ${PREVIOUS:-aucune})"
docker rm -f "$NAME" >/dev/null 2>&1 || true
start "$IMAGE"

if healthy && docker exec "$NAME" wget -qO- http://127.0.0.1:3000/version | grep -q "${GIT_COMMIT_FULL:-}"; then
  echo "==> $ENV_NAME : OK sur le port $PORT"
  docker exec "$NAME" wget -qO- http://127.0.0.1:3000/version
  echo
  exit 0
fi

echo "==> $ENV_NAME : contrôle de santé en échec, journaux du conteneur :"
docker logs --tail 50 "$NAME" || true
docker rm -f "$NAME" >/dev/null 2>&1 || true

if [ -n "$PREVIOUS" ]; then
  echo "==> $ENV_NAME : retour à la version précédente $PREVIOUS"
  start "$PREVIOUS"
  healthy && echo "==> $ENV_NAME : version précédente rétablie"
fi
exit 1
