// Pipeline CI/CD de TaskFlow pour Jenkins.
// Prérequis sur la machine Jenkins : Docker, accessible à l'utilisateur jenkins.
// Plugins utilisés : Pipeline, Git, JUnit, Timestamper (+ SonarQube Scanner si RUN_SONAR).
// Les étapes Node.js tournent dans un conteneur node:20-alpine (jenkins/run-in-docker.sh) :
// ni Node.js ni le plugin Docker Pipeline ne sont nécessaires.

pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
    timeout(time: 45, unit: 'MINUTES')
  }

  parameters {
    booleanParam(name: 'RUN_SONAR', defaultValue: false, description: 'Analyse SonarQube + quality gate (serveur SonarQube requis)')
    booleanParam(name: 'PUSH_IMAGE', defaultValue: false, description: 'Publier l\'image sur Docker Hub (identifiants "dockerhub" requis)')
    booleanParam(name: 'DEPLOY_PROD', defaultValue: true, description: 'Proposer le déploiement en production après le staging')
    booleanParam(name: 'DEPLOY_K8S', defaultValue: false, description: 'Déployer aussi sur Kubernetes (kubectl configuré requis)')
  }

  environment {
    IMAGE = 'taskflow'
    STAGING_PORT = '8081'
    PROD_PORT = '8082'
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
      }
    }

    // ------------------------------------------------------------------
    // 2. Tests automatisés + analyse de qualité (dans un conteneur Node)
    // ------------------------------------------------------------------
    stage('Lint & tests') {
      steps {
        sh '''
          sh jenkins/run-in-docker.sh node:20-alpine \
            "npm ci --no-audit --no-fund && npm run lint && npm run test:ci"
        '''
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

    stage('SonarQube') {
      when { expression { params.RUN_SONAR } }
      steps {
        withSonarQubeEnv('sonarqube') {
          sh '''
            sh jenkins/run-in-docker.sh sonarsource/sonar-scanner-cli:11.1 \
              "sonar-scanner -Dsonar.host.url=$SONAR_HOST_URL -Dsonar.token=$SONAR_AUTH_TOKEN" \
              --entrypoint= --network devops
          '''
        }
      }
    }

    stage('Quality gate') {
      when { expression { params.RUN_SONAR } }
      steps {
        timeout(time: 5, unit: 'MINUTES') {
          waitForQualityGate abortPipeline: true
        }
      }
    }

    // ------------------------------------------------------------------
    // 3. Construction, packaging et image Docker
    // ------------------------------------------------------------------
    stage('Build image Docker') {
      steps {
        sh '''
          docker build \
            --build-arg GIT_COMMIT=$GIT_COMMIT_FULL \
            --build-arg BUILD_DATE=$BUILD_DATE \
            -t $IMAGE:$TAG -t $IMAGE:latest .
        '''
      }
    }

    stage('Scan de sécurité (Trivy)') {
      steps {
        sh '''
          # --network host : utilise le DNS de la VM (le DNS par défaut des conteneurs
          # ne résout pas ghcr.io / mirror.gcr.io sous VMware)
          docker run --rm --network host \
            -v /var/run/docker.sock:/var/run/docker.sock \
            -v trivy-cache:/root/.cache/ \
            aquasec/trivy:0.57.1 image \
              --db-repository ghcr.io/aquasecurity/trivy-db:2,mirror.gcr.io/aquasec/trivy-db:2 \
              --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed --no-progress \
              $IMAGE:$TAG
        '''
      }
    }

    stage('Publication de l\'image') {
      when { expression { params.PUSH_IMAGE } }
      steps {
        withCredentials([usernamePassword(credentialsId: 'dockerhub',
                                          usernameVariable: 'DH_USER', passwordVariable: 'DH_PASS')]) {
          sh '''
            echo "$DH_PASS" | docker login -u "$DH_USER" --password-stdin
            docker tag $IMAGE:$TAG $DH_USER/$IMAGE:$TAG
            docker tag $IMAGE:$TAG $DH_USER/$IMAGE:latest
            docker push $DH_USER/$IMAGE:$TAG
            docker push $DH_USER/$IMAGE:latest
            docker logout
          '''
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Déploiement continu
    // ------------------------------------------------------------------
    stage('Déploiement staging') {
      steps {
        sh 'sh jenkins/deploy.sh staging $STAGING_PORT $IMAGE:$TAG'
      }
    }

    stage('Validation production') {
      when { expression { params.DEPLOY_PROD } }
      steps {
        timeout(time: 30, unit: 'MINUTES') {
          input message: "Déployer le commit ${env.TAG} en production ?", ok: 'Déployer'
        }
      }
    }

    stage('Déploiement production') {
      when { expression { params.DEPLOY_PROD } }
      steps {
        sh 'sh jenkins/deploy.sh production $PROD_PORT $IMAGE:$TAG'
      }
    }

    stage('Déploiement Kubernetes') {
      when { expression { params.DEPLOY_K8S } }
      steps {
        sh '''
          kubectl apply -k k8s/
          kubectl -n taskflow set image deployment/taskflow taskflow=$IMAGE:$TAG
          if ! kubectl -n taskflow rollout status deployment/taskflow --timeout=180s; then
            kubectl -n taskflow rollout undo deployment/taskflow
            exit 1
          fi
        '''
      }
    }
  }

  // --------------------------------------------------------------------
  // 5. Supervision du pipeline lui-même
  // --------------------------------------------------------------------
  post {
    success {
      echo "Pipeline réussi : taskflow:${env.TAG} déployé."
    }
    failure {
      echo 'Pipeline en échec : voir l\'étape en rouge et ses journaux.'
    }
    always {
      // rapport de couverture HTML consultable dans les artefacts du build (coverage/lcov-report/index.html)
      archiveArtifacts artifacts: 'reports/**, coverage/**', allowEmptyArchive: true
      sh 'docker image prune -f >/dev/null || true'
    }
  }
}
