# Image Jenkins prête pour le projet : plugins + client Docker (avec Docker Compose).
# Tag "lts" : les plugins installés ci-dessous sont toujours les derniers,
# ils exigent donc une version LTS récente de Jenkins.
FROM jenkins/jenkins:lts-jdk21

USER root

# Client Docker (+ buildx/compose) récupéré depuis l'image officielle : pilote le Docker de la VM
COPY --from=docker:27.3.1-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:27.3.1-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

USER jenkins

COPY plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt
