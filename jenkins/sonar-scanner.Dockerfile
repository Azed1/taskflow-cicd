# Image du scanner SonarQube compatible ARM (la VM) et x86.
# L'image officielle sonarsource/sonar-scanner-cli n'existe qu'en x86 (amd64) :
# on assemble donc Java (multi-architecture) et le scanner « sans JRE ».
#
# Construite automatiquement par le Jenkinsfile si elle est absente :
#   docker build -t taskflow-sonar-scanner:7.2-java21 -f jenkins/sonar-scanner.Dockerfile jenkins

FROM alpine:3.20 AS download
ARG SCANNER_VERSION=7.2.0.5079
RUN wget -q -O /tmp/scanner.zip \
      "https://binaries.sonarsource.com/Distribution/sonar-scanner-cli/sonar-scanner-cli-${SCANNER_VERSION}.zip" \
 && unzip -q /tmp/scanner.zip -d /opt \
 && mv /opt/sonar-scanner-${SCANNER_VERSION} /opt/sonar-scanner

FROM eclipse-temurin:21-jre
COPY --from=download /opt/sonar-scanner /opt/sonar-scanner
ENV PATH="/opt/sonar-scanner/bin:${PATH}" \
    SONAR_SCANNER_OPTS="-Dsonar.scanner.skipJreProvisioning=true"
WORKDIR /src
