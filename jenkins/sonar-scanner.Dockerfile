# Image du scanner SonarQube compatible ARM (la VM) et x86.
# L'image officielle sonarsource/sonar-scanner-cli n'existe qu'en x86 (amd64) :
# on assemble donc Java 21 (multi-architecture), le scanner « sans JRE » et Node.js
# (nécessaire à SonarQube pour analyser le JavaScript).
#
# Construite automatiquement par le Jenkinsfile si elle est absente :
#   docker build -t taskflow-sonar-scanner:7.2-java21-node22 -f jenkins/sonar-scanner.Dockerfile jenkins

FROM alpine:3.20 AS download
ARG SCANNER_VERSION=7.2.0.5079
RUN wget -q -O /tmp/scanner.zip \
      "https://binaries.sonarsource.com/Distribution/sonar-scanner-cli/sonar-scanner-cli-${SCANNER_VERSION}.zip" \
 && unzip -q /tmp/scanner.zip -d /opt \
 && mv /opt/sonar-scanner-${SCANNER_VERSION} /opt/sonar-scanner

FROM node:22-bookworm-slim AS node

FROM eclipse-temurin:21-jre
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=download /opt/sonar-scanner /opt/sonar-scanner
ENV PATH="/opt/sonar-scanner/bin:${PATH}" \
    SONAR_SCANNER_OPTS="-Dsonar.scanner.skipJreProvisioning=true"
WORKDIR /src
