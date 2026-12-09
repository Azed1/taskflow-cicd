// Pipeline CI/CD de TaskFlow pour Jenkins.
//
// Prérequis sur la machine Jenkins : Docker (avec Docker Compose), accessible à l'utilisateur jenkins.
// Plugins utilisés : Pipeline, Git, JUnit, Timestamper, Credentials Binding.
// Identifiants Jenkins (Administrer Jenkins > Credentials) :
//   - sonar-token  (Secret text)          : jeton SonarQube / SonarQube Cloud   [si RUN_SONAR]
//   - smtp-gmail   (Username with password): adresse Gmail + mot de passe d'application [si MAIL_MODE=gmail]
//
// Architecture déployée (par environnement) : web (nginx) -> api (Node.js) -> db (PostgreSQL)

pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
    timeout(time: 60, unit: 'MINUTES')
  }

  parameters {
    booleanParam(name: 'RUN_SONAR', defaultValue: true, description: 'Analyse SonarQube : qualité + sécurité (alerte e-mail si risque HIGH)')
    string(name: 'SONAR_HOST_URL', defaultValue: 'https://sonarcloud.io', description: 'Adresse de SonarQube (Cloud : https://sonarcloud.io, serveur local : http://localhost:9000)')
    string(name: 'SONAR_ORGANIZATION', defaultValue: 'azed1', description: 'Organisation SonarQube Cloud (laisser vide pour un serveur SonarQube)')
    string(name: 'SONAR_PROJECT_KEY', defaultValue: 'Azed1_taskflow-cicd', description: 'Clé du projet dans SonarQube')
    choice(name: 'MAIL_MODE', choices: ['mailpit', 'gmail', 'aucun'], description: 'Notifications : mailpit = boîte de test (http://localhost:8025), gmail = vrais e-mails')
    string(name: 'MAIL_TO', defaultValue: '', description: 'Destinataire des notifications (vide = adresse par défaut du mode choisi)')
    booleanParam(name: 'PUSH_IMAGE', defaultValue: false, description: 'Publier les images sur Docker Hub (identifiants "dockerhub" requis)')
    booleanParam(name: 'DEPLOY_PROD', defaultValue: true, description: 'Proposer le déploiement en production après le staging')
  }

  environment {
    API_REPO = 'taskflow-api'
    WEB_REPO = 'taskflow-web'
    STAGING_PORT = '8081'
    PROD_PORT = '8082'
    // Valeurs par défaut si un paramètre n'existe pas encore (premier build après une modification)
    SONAR_HOST_URL = "${params.SONAR_HOST_URL ?: 'https://sonarcloud.io'}"
    SONAR_ORGANIZATION = "${params.SONAR_ORGANIZATION ?: 'azed1'}"
    SONAR_PROJECT_KEY = "${params.SONAR_PROJECT_KEY ?: 'Azed1_taskflow-cicd'}"
    MAIL_MODE = "${params.MAIL_MODE ?: 'mailpit'}"
    MAIL_TO = "${params.MAIL_TO ?: ''}"
  }

  stages {
    // ------------------------------------------------------------------
    // 1. Gestion du code source
    // ------------------------------------------------------------------
    stage('Checkout') {
      steps {
        checkout scm
        script {
          env.GIT_COMMIT_FULL = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
          env.TAG = env.GIT_COMMIT_FULL.take(7)
          env.BUILD_DATE = sh(script: 'date -u +%Y-%m-%dT%H:%M:%SZ', returnStdout: true).trim()
          currentBuild.description = "commit ${env.TAG}"
        }
        sh 'mkdir -p reports'
      }
    }

    // ------------------------------------------------------------------
    // 2. Tests automatisés sur une vraie base PostgreSQL jetable
    // ------------------------------------------------------------------
    stage('Lint & tests') {
      steps {
        sh 'sh jenkins/test-with-db.sh "npm ci --no-audit --no-fund && npm run lint && npm run test:ci"'
      }
      post {
        always {
          junit allowEmptyResults: true, testResults: 'reports/junit.xml'
        }
      }
    }

    stage('Audit des dépendances') {
      steps {
        sh 'sh jenkins/run-in-docker.sh node:20-alpine "npm audit --omit=dev --audit-level=high"'
      }
    }

    // ------------------------------------------------------------------
    // 3. Analyse de qualité et de sécurité (SonarQube)
    // ------------------------------------------------------------------
    stage('SonarQube : qualité et sécurité') {
      when { expression { params.RUN_SONAR } }
      steps {
        withCredentials([string(credentialsId: 'sonar-token', variable: 'SONAR_TOKEN')]) {
          script {
            // Analyse + attente du verdict de la quality gate (pas de webhook nécessaire)
            // L'image officielle du scanner n'existe qu'en x86 : on construit la nôtre (ARM + x86) une seule fois
            def scan = sh(returnStatus: true, script: '''
              docker image inspect taskflow-sonar-scanner:7.2-j21-n22-v2 >/dev/null 2>&1 \
                || docker build --network host -t taskflow-sonar-scanner:7.2-j21-n22-v2 -f jenkins/sonar-scanner.Dockerfile jenkins
              sh jenkins/run-in-docker.sh taskflow-sonar-scanner:7.2-j21-n22-v2 \
                "sonar-scanner -Dsonar.projectKey=$SONAR_PROJECT_KEY ${SONAR_ORGANIZATION:+-Dsonar.organization=$SONAR_ORGANIZATION} -Dsonar.qualitygate.wait=true -Dsonar.qualitygate.timeout=300" \
                --entrypoint= --user 0:0 --network host -e SONAR_TOKEN -e SONAR_HOST_URL
            ''')

            // Recherche des risques de sécurité de gravité haute
            def security = sh(returnStatus: true, script: '''
              sh jenkins/run-in-docker.sh node:20-alpine "node jenkins/sonar-security.js" \
                --network host -e SONAR_TOKEN -e SONAR_HOST_URL -e SONAR_PROJECT_KEY -e SONAR_ORGANIZATION
            ''')

            if (security == 3) {
              sendMail("[TaskFlow] ALERTE sécurité : risque HIGH détecté par SonarQube (commit ${env.TAG})",
                     "SonarQube a détecté au moins un risque de sécurité de gravité haute.\n" +
                     "Le pipeline est arrêté : rien n'est déployé tant que ce n'est pas corrigé.\n\n" +
                     readFile('reports/sonar-security.txt'))
              error('Risque de sécurité HIGH détecté par SonarQube')
            }
            if (security != 0) {
              error('Contrôle de sécurité SonarQube impossible (jeton, adresse ou organisation incorrects ?)')
            }
            if (scan != 0) {
              error('Analyse SonarQube échouée : quality gate non respectée, ou scanner en erreur (voir le journal de la 1re commande de cette étape)')
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Construction et packaging : une image par conteneur applicatif
    // ------------------------------------------------------------------
    stage('Build des images Docker') {
      steps {
        sh '''
          docker build -f api/Dockerfile \
            --build-arg GIT_COMMIT=$GIT_COMMIT_FULL --build-arg BUILD_DATE=$BUILD_DATE \
            -t $API_REPO:$TAG -t $API_REPO:latest .
          docker build -f web/Dockerfile \
            --build-arg GIT_COMMIT=$GIT_COMMIT_FULL \
            -t $WEB_REPO:$TAG -t $WEB_REPO:latest .
        '''
      }
    }

    stage('Scan de sécurité des images (Trivy)') {
      steps {
        script {
          // Code 3 = faille HIGH/CRITICAL trouvée ; autre code non nul = scan impossible
          def rc = sh(returnStatus: true, script: '''
            : > reports/trivy.txt
            result=0
            # --network host : utilise le DNS de la VM (celui des conteneurs ne résout pas ghcr.io)
            TRIVY="docker run --rm --network host -v /var/run/docker.sock:/var/run/docker.sock -v trivy-cache:/root/.cache/ aquasec/trivy:0.57.1"

            # 1) Mise à jour de la base de failles, 5 minutes au plus (miroir Google d'abord, plus fiable)
            echo "Trivy : mise à jour de la base de failles (5 min max)..."
            echo "### Base de failles" >> reports/trivy.txt
            if ! timeout 300 docker run --rm --name "trivy-db-$BUILD_NUMBER" --network host \
                   -v trivy-cache:/root/.cache/ aquasec/trivy:0.57.1 image --download-db-only --no-progress \
                   --db-repository mirror.gcr.io/aquasec/trivy-db:2,ghcr.io/aquasecurity/trivy-db:2 \
                   >> reports/trivy.txt 2>&1; then
              docker rm -f "trivy-db-$BUILD_NUMBER" >/dev/null 2>&1 || true
              echo "Base non mise à jour : utilisation de celle déjà en cache" | tee -a reports/trivy.txt
            fi

            # 2) Analyse des deux images avec cette base
            for img in $API_REPO:$TAG $WEB_REPO:$TAG; do
              echo "Trivy : analyse de $img..."
              echo "### $img" >> reports/trivy.txt
              $TRIVY image --skip-db-update \
                  --exit-code 3 --severity HIGH,CRITICAL --ignore-unfixed --no-progress \
                  "$img" >> reports/trivy.txt 2>&1 || {
                    code=$?
                    if [ $code -eq 3 ]; then result=3; elif [ $result -eq 0 ]; then result=1; fi
                  }
            done
            cat reports/trivy.txt
            exit $result
          ''')
          if (rc == 3) {
            sendMail("[TaskFlow] ALERTE sécurité : faille HIGH/CRITICAL dans une image Docker (commit ${env.TAG})",
                   "Trivy a trouvé une faille connue de gravité haute ou critique, corrigeable, dans une image.\n" +
                   "Le pipeline est arrêté : rien n'est déployé.\n\n" + readFile('reports/trivy.txt'))
            error('Faille HIGH/CRITICAL détectée par Trivy')
          }
          if (rc != 0) {
            error('Scan Trivy impossible (voir le journal)')
          }
        }
      }
    }

    stage('Publication des images') {
      when { expression { params.PUSH_IMAGE } }
      steps {
        withCredentials([usernamePassword(credentialsId: 'dockerhub',
                                          usernameVariable: 'DH_USER', passwordVariable: 'DH_PASS')]) {
          sh '''
            echo "$DH_PASS" | docker login -u "$DH_USER" --password-stdin
            for repo in $API_REPO $WEB_REPO; do
              docker tag $repo:$TAG $DH_USER/$repo:$TAG
              docker tag $repo:$TAG $DH_USER/$repo:latest
              docker push $DH_USER/$repo:$TAG
              docker push $DH_USER/$repo:latest
            done
            docker logout
          '''
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Déploiement continu : 3 conteneurs par environnement
    // ------------------------------------------------------------------
    stage('Déploiement staging') {
      steps {
        script {
          def rc = sh(returnStatus: true, script: 'sh jenkins/deploy.sh staging $STAGING_PORT $API_REPO:$TAG $WEB_REPO:$TAG')
          if (rc != 0) {
            sendMail("[TaskFlow] Échec du déploiement en staging (commit ${env.TAG})",
                   "Le déploiement en staging a échoué ; la production n'a pas été touchée.\n\n" +
                   readFile('reports/deploy-staging.txt'))
            error('Déploiement staging en échec')
          }
        }
      }
    }

    stage('Validation production') {
      when { expression { params.DEPLOY_PROD } }
      steps {
        timeout(time: 30, unit: 'MINUTES') {
          input message: "Staging OK sur le port ${env.STAGING_PORT}. Déployer le commit ${env.TAG} en production ?", ok: 'Déployer'
        }
      }
    }

    stage('Déploiement production') {
      when { expression { params.DEPLOY_PROD } }
      steps {
        script {
          def rc = sh(returnStatus: true, script: 'sh jenkins/deploy.sh production $PROD_PORT $API_REPO:$TAG $WEB_REPO:$TAG')
          def report = readFile('reports/deploy-production.txt')
          if (rc == 0) {
            sendMail("[TaskFlow] ✅ Production OK : commit ${env.TAG} en ligne",
                   "La nouvelle version est déployée en production (port ${env.PROD_PORT}) et fonctionne :\n" +
                   "interface, API et base de données répondent.\n\n" + report)
          } else if (rc == 1) {
            sendMail("[TaskFlow] ❌ ÉCHEC production : retour automatique à la version précédente",
                   "Le déploiement du commit ${env.TAG} en production a échoué au contrôle de santé.\n" +
                   "L'ancienne version a été remise en service automatiquement.\n\n" + report)
            error('Déploiement production en échec (version précédente rétablie)')
          } else {
            sendMail("[TaskFlow] ❌ ÉCHEC production : service indisponible",
                   "Le déploiement du commit ${env.TAG} en production a échoué et aucune version précédente " +
                   "n'a pu être rétablie. Intervention nécessaire.\n\n" + report)
            error('Déploiement production en échec')
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------
  // 6. Suivi du pipeline lui-même
  // --------------------------------------------------------------------
  post {
    success {
      echo "Pipeline réussi : ${env.API_REPO}:${env.TAG} et ${env.WEB_REPO}:${env.TAG} déployés."
    }
    failure {
      script {
        // Un e-mail plus précis a déjà été envoyé pour les échecs de sécurité et de déploiement
        if (env.MAIL_SENT != 'true') {
          sendMail("[TaskFlow] Pipeline en échec (build #${env.BUILD_NUMBER}, commit ${env.TAG ?: '?'})",
                 "Le pipeline s'est arrêté avant le déploiement : rien n'a été mis en ligne.\n" +
                 "Ouvrez le journal du build pour voir l'étape en rouge.")
        }
      }
    }
    always {
      // Rapports consultables dans les artefacts du build (tests, couverture, sécurité, déploiements)
      archiveArtifacts artifacts: 'reports/**, coverage/**', allowEmptyArchive: true
      sh 'docker image prune -f >/dev/null || true'
    }
  }
}

// Envoie une notification par e-mail (voir jenkins/notify.sh)
def sendMail(String subject, String body) {
  def link = env.BUILD_URL ? "${env.BUILD_URL}console" : env.BUILD_TAG
  def footer = "\n\n--\nJournal du build : ${link}\nCommit : ${env.GIT_COMMIT_FULL ?: '?'}\n"
  writeFile file: 'reports/mail.txt', text: body + footer
  withEnv(["MAIL_SUBJECT=${subject}"]) {
    if (env.MAIL_MODE == 'gmail') {
      withCredentials([usernamePassword(credentialsId: 'smtp-gmail',
                                        usernameVariable: 'SMTP_USER', passwordVariable: 'SMTP_PASS')]) {
        sh 'sh jenkins/notify.sh "$MAIL_SUBJECT" reports/mail.txt'
      }
    } else {
      sh 'sh jenkins/notify.sh "$MAIL_SUBJECT" reports/mail.txt'
    }
  }
  env.MAIL_SENT = 'true'
}
