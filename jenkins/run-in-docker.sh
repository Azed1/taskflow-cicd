#!/bin/sh
# Exécute une commande dans un conteneur jetable, sur une copie de l'espace de travail.
# Aucun plugin Jenkins requis : seule la commande docker est utilisée.
# Fonctionne que Jenkins soit installé sur la VM ou lancé dans un conteneur.
#
# Usage : sh jenkins/run-in-docker.sh <image> "<commande>" [options docker...]
# Exemple : sh jenkins/run-in-docker.sh node:20-alpine "npm ci && npm test"
set -eu

IMAGE="$1"
CMD="$2"
shift 2

NAME="ci-$(echo "${BUILD_TAG:-local}" | tr -c 'a-zA-Z0-9_.-' '-')-$$"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker create --name "$NAME" -w /src "$@" "$IMAGE" sh -c "$CMD" >/dev/null
docker cp ./. "$NAME":/src

if docker start -a "$NAME"; then status=0; else status=$?; fi

# Récupère les rapports (tests, couverture) même en cas d'échec
for dir in reports coverage; do
  docker cp "$NAME":/src/$dir ./ >/dev/null 2>&1 || true
done

exit $status
