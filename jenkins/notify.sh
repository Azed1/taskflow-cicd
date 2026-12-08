#!/bin/sh
# Envoie un e-mail de notification depuis Jenkins.
# Usage : sh jenkins/notify.sh "<sujet>" <fichier-contenant-le-message>
#
# Variables :
#   MAIL_MODE  mailpit (boîte de test locale, défaut) | gmail | aucun
#   MAIL_TO    destinataire (défaut : equipe@taskflow.local, ou l'adresse Gmail)
#   SMTP_USER / SMTP_PASS  adresse Gmail et mot de passe d'application (mode gmail)
#   SMTP_URL / MAIL_NETWORK  pour forcer un autre serveur (tests)
#
# L'envoi passe par un conteneur curl : aucun plugin Jenkins n'est nécessaire.
# Un e-mail qui ne part pas ne fait jamais échouer le pipeline (simple avertissement).
set -u

SUBJECT="$1"
BODY_FILE="$2"
MODE="${MAIL_MODE:-mailpit}"
NETWORK="${MAIL_NETWORK:-host}" # réseau de la VM : son DNS résout smtp.gmail.com

case "$MODE" in
  aucun)
    echo "[notification] désactivée : $SUBJECT"
    exit 0
    ;;
  mailpit)
    URL="${SMTP_URL:-smtp://localhost:1025}"
    FROM="jenkins@taskflow.local"
    TO="${MAIL_TO:-equipe@taskflow.local}"
    ;;
  gmail)
    URL="${SMTP_URL:-smtps://smtp.gmail.com:465}"
    FROM="${SMTP_USER:?SMTP_USER manquant (identifiant Jenkins smtp-gmail)}"
    TO="${MAIL_TO:-$SMTP_USER}"
    ;;
  *)
    echo "[notification] MAIL_MODE inconnu : $MODE" >&2
    exit 0
    ;;
esac

# Sujet encodé (accents), date au format des e-mails
SUBJECT_B64=$(printf '%s' "$SUBJECT" | base64 | tr -d '\n')
DATE=$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')

MESSAGE=$(mktemp)
trap 'rm -f "$MESSAGE"' EXIT
{
  printf 'From: TaskFlow CI <%s>\r\n' "$FROM"
  printf 'To: %s\r\n' "$TO"
  printf 'Subject: =?UTF-8?B?%s?=\r\n' "$SUBJECT_B64"
  printf 'Date: %s\r\n' "$DATE"
  printf 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n'
  cat "$BODY_FILE"
} > "$MESSAGE"

set -- -sS --connect-timeout 10 --max-time 60 --url "$URL" --mail-from "$FROM" --mail-rcpt "$TO" --upload-file -
if [ "$MODE" = gmail ]; then
  # Identifiants passés par variables d'environnement : jamais visibles dans la ligne de commande
  set -- "$@" --ssl-reqd --variable '%SMTP_USER' --variable '%SMTP_PASS' --expand-user '{{SMTP_USER}}:{{SMTP_PASS}}'
fi

# timeout : un e-mail ne doit jamais bloquer le pipeline (téléchargement lent, serveur muet…)
if timeout 120 docker run --rm -i --network "$NETWORK" -e SMTP_USER -e SMTP_PASS curlimages/curl:8.11.1 "$@" < "$MESSAGE"; then
  echo "[notification] e-mail envoyé à $TO : $SUBJECT"
else
  echo "[notification] AVERTISSEMENT : l'e-mail n'a pas pu être envoyé ($MODE)" >&2
fi
exit 0
