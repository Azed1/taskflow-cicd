# Conteneur "web" : nginx non-root qui sert l'interface et relaie /api vers le conteneur "api"
FROM nginxinc/nginx-unprivileged:1.27-alpine

ARG GIT_COMMIT=local
LABEL org.opencontainers.image.title="taskflow-web" \
      org.opencontainers.image.revision="${GIT_COMMIT}"

# Correctifs de sécurité Alpine (l'image nginx tourne déjà avec un utilisateur non-root)
USER root
RUN apk upgrade --no-cache
USER nginx

# Fichiers appartenant à root, en lecture seule pour nginx : le serveur ne peut pas les modifier
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY web/public/ /usr/share/nginx/html/

EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/nginx-health || exit 1
