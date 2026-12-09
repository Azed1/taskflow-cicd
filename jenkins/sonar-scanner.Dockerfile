# Image du scanner SonarQube compatible ARM (la VM) et x86.
# L'image officielle sonarsource/sonar-scanner-cli n'existe qu'en x86 (amd64) :
# on assemble donc Java 21 (multi-architecture), le scanner « sans JRE » et Node.js
# (nécessaire à SonarQube pour analyser le JavaScript).
#
# Construite automatiquement par le Jenkinsfile si elle est absente :
#   docker build -t taskflow-sonar-scanner:7.2-j21-n22-v2 -f jenkins/sonar-scanner.Dockerfile jenkins

FROM alpine:3.20 AS download
ARG SCANNER_VERSION=7.2.0.5079
# HTTPS uniquement, sans suivre de redirection
RUN apk add --no-cache curl \
 && curl -fsS --proto "=https" --tlsv1.2 -o /tmp/scanner.zip \
      "https://binaries.sonarsource.com/Distribution/sonar-scanner-cli/sonar-scanner-cli-${SCANNER_VERSION}.zip" \
 && unzip -q /tmp/scanner.zip -d /opt \
 && mv /opt/sonar-scanner-${SCANNER_VERSION} /opt/sonar-scanner

FROM node:22-bookworm-slim AS node

FROM eclipse-temurin:21-jre
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=download /opt/sonar-scanner /opt/sonar-scanner
ENV PATH="/opt/sonar-scanner/bin:${PATH}" \
    SONAR_SCANNER_OPTS="-Dsonar.scanner.skipJreProvisioning=true"
# Utilisateur sans privilèges par défaut. Le Jenkinsfile lance le conteneur en root
# uniquement pour pouvoir écrire dans la copie de l'espace de travail (/src).
RUN groupadd --system scanner && useradd --system --gid scanner --create-home scanner
USER scanner
WORKDIR /src
