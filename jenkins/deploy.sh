#!/bin/sh
# Déploie un environnement TaskFlow (3 conteneurs : web, api, db) sur la machine Jenkins (la VM).
# Usage : sh jenkins/deploy.sh <environnement> <port> <image-api> <image-web>
#
# - Les secrets (mot de passe de la base, clé JWT) sont générés au premier déploiement et
#   conservés sur le serveur Jenkins, jamais dans Git.
# - La base de données garde ses données d'un déploiement à l'autre (volume Docker).
# - En cas d'échec du contrôle de santé, l'ancienne version est remise en service.
# Code de sortie : 0 = OK, 1 = échec + retour à la version précédente, 2 = échec sans version précédente.
# Un résumé est écrit dans reports/deploy-<environnement>.txt (repris dans les e-mails).
set -eu

ENV_NAME="$1"
PORT="$2"
API_IMAGE_NEW="$3"
WEB_IMAGE_NEW="$4"
PROJECT="taskflow-$ENV_NAME"
COMPOSE_FILE="deploy/docker-compose.yml"
SECRETS_DIR="${JENKINS_HOME:-$HOME}/taskflow-secrets"
SECRETS_FILE="$SECRETS_DIR/$ENV_NAME.env"
REPORT="reports/deploy-$ENV_NAME.txt"

mkdir -p reports
: > "$REPORT"
say() { echo "==> $ENV_NAME : $*"; echo "$*" >> "$REPORT"; }

docker network inspect devops >/dev/null 2>&1 || docker network create devops >/dev/null

# --- Secrets propres à l'environnement --------------------------------------
random() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32; }
if [ ! -f "$SECRETS_FILE" ]; then
  mkdir -p "$SECRETS_DIR" && chmod 700 "$SECRETS_DIR"
  umask 077
  printf 'DB_PASSWORD=%s\nJWT_SECRET=%s\n' "$(random)" "$(random)" > "$SECRETS_FILE"
  say "secrets générés dans $SECRETS_FILE"
fi
set -a
. "$SECRETS_FILE"
set +a
export ENV_NAME WEB_PORT="$PORT"

# Ancienne version (pour un éventuel retour arrière)
PREV_API=$(docker inspect --format '{{.Config.Image}}' "$PROJECT-api-1" 2>/dev/null || true)
PREV_WEB=$(docker inspect --format '{{.Config.Image}}' "$PROJECT-web-1" 2>/dev/null || true)

# Ancien déploiement à un seul conteneur (version 1 du projet) : libère le port
docker rm -f "$PROJECT" >/dev/null 2>&1 || true

compose() {
  API_IMAGE="${API_IMAGE:-$API_IMAGE_NEW}" WEB_IMAGE="${WEB_IMAGE:-$WEB_IMAGE_NEW}" \
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" "$@"
}

up() {
  API_IMAGE="$1" WEB_IMAGE="$2" compose up -d --remove-orphans --wait --wait-timeout 120
}

# Contrôle de bout en bout : web -> api -> db, et bonne version déployée
check() {
  i=0
  while [ $i -lt 20 ]; do
    if docker exec "$PROJECT-web-1" wget -qO- http://127.0.0.1:8080/ready 2>/dev/null | grep -q '"database":"ok"'; then
      docker exec "$PROJECT-web-1" wget -qO- http://127.0.0.1:8080/version | grep -q "${GIT_COMMIT_FULL:-}" && return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  return 1
}

say "déploiement de $API_IMAGE_NEW + $WEB_IMAGE_NEW (version précédente : ${PREV_API:-aucune})"
if up "$API_IMAGE_NEW" "$WEB_IMAGE_NEW" && check; then
  say "OK : http://localhost:$PORT répond, base de données joignable"
  say "version en ligne : $(docker exec "$PROJECT-web-1" wget -qO- http://127.0.0.1:8080/version)"
  compose ps --format '{{.Name}}  {{.Status}}' | tee -a "$REPORT"
  exit 0
fi

say "ÉCHEC du contrôle de santé. Derniers journaux :"
compose logs --tail 30 api web 2>&1 | tee -a "$REPORT" || true

if [ -n "$PREV_API" ] && [ -n "$PREV_WEB" ]; then
  say "retour à la version précédente ($PREV_API)"
  if up "$PREV_API" "$PREV_WEB"; then
    say "version précédente rétablie : le service reste disponible"
  else
    say "le retour arrière a lui aussi échoué : intervention nécessaire"
  fi
  exit 1
fi
say "aucune version précédente à rétablir"
exit 2
