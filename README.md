# TaskFlow — Application web avec pipeline CI/CD (Jenkins)

Projet DevOps — BUT DAIA 2026/2027.

TaskFlow est une application web de gestion de tâches (API REST Node.js/Express + interface web).
Elle sert de support à une chaîne d'**intégration et de déploiement continus** pilotée par **Jenkins**,
qui automatise tout le cycle de vie : du `git push` jusqu'à la mise en production supervisée.

## Vue d'ensemble du pipeline

```
 git push ──► Jenkins
              1. Checkout          récupération du code (Git)
              2. Lint + tests      ESLint, 36 tests Jest, couverture ≥ 80 % (bloquant)
              3. Qualité           npm audit, SonarQube + quality gate (option)
              4. Build Docker      image taguée par commit
              5. Scan Trivy        échec si faille critique/haute corrigeable
              6. Staging           conteneur taskflow-staging (port 8081) + contrôle de santé
              7. Validation        bouton « Déployer » (humain)
              8. Production        conteneur taskflow-production (port 8082), retour arrière auto
                         │
      Supervision : Prometheus + Grafana + Loki découvrent les conteneurs déployés
```

| Exigence du sujet | Mise en œuvre | Fichiers |
|---|---|---|
| Gestion du code source | Git + GitHub, branches `main` / `develop`, Pull Requests | `.gitignore` |
| Tests automatisés | 36 tests Jest + Supertest, seuil de couverture bloquant, rapport JUnit dans Jenkins | `tests/`, `package.json` |
| Analyse de qualité | ESLint, `npm audit`, SonarQube avec quality gate | `eslint.config.js`, `sonar-project.properties` |
| Construction et packaging | `npm ci`, image versionnée par commit | `Jenkinsfile` |
| Création d'images Docker | Build multi-étapes, `node:20-alpine`, utilisateur non-root, `HEALTHCHECK`, scan Trivy | `Dockerfile` |
| Déploiement sur un serveur ou un cluster | Serveur : conteneurs staging/production sur la VM, rollback automatique. Cluster (option) : Kubernetes | `jenkins/deploy.sh`, `k8s/` |
| Supervision et journalisation | Métriques Prometheus, alertes, tableau de bord Grafana, logs JSON centralisés dans Loki | `src/metrics.js`, `monitoring/` |

## L'application

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/tasks?done=true\|false` | Liste des tâches (filtre optionnel) |
| GET | `/api/tasks/:id` | Détail d'une tâche |
| POST | `/api/tasks` | Création `{ "title": "...", "priority": "low\|medium\|high" }` |
| PATCH | `/api/tasks/:id` | Mise à jour partielle (`title`, `priority`, `done`) |
| DELETE | `/api/tasks/:id` | Suppression |
| GET | `/api/stats` | Total / terminées / en cours |
| GET | `/health`, `/ready` | Sondes de santé |
| GET | `/version` | Version et commit Git déployés (traçabilité) |
| GET | `/metrics` | Métriques au format Prometheus |

Le stockage est en mémoire : le sujet porte sur le pipeline, pas sur la persistance.

## Démarrage

Prérequis sur la VM (ou le poste) : Docker et Docker Compose. Node.js ≥ 20 seulement pour lancer les tests à la main.

### 1. Application seule

```bash
npm install
npm test
npm start            # http://localhost:3000
```

### 2. Réseau commun (une seule fois)

```bash
docker network create devops
```

### 3. Jenkins

```bash
cd jenkins
DOCKER_GID=$(getent group docker | cut -d: -f3) docker compose up -d --build   # VM Linux
# sur Mac (Docker Desktop) : DOCKER_GID=0 docker compose up -d --build
docker exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

1. Ouvrir http://localhost:8080, coller le mot de passe.
2. Les plugins sont déjà installés : « Sélectionner les plugins », tout décocher, créer le compte admin.
3. *Nouvel item → Pipeline* → *Pipeline script from SCM* → Git → URL du dépôt, branche `*/main`, script `Jenkinsfile`.
4. *Lancer un build*. Au premier lancement, Jenkins découvre les paramètres ; les suivants proposent
   *Build with Parameters*.

**Jenkins déjà installé sur la VM (celui du cours) ?** Il suffit que :
- les plugins *Pipeline*, *Git*, *JUnit* et *Timestamper* soient installés (plugins suggérés par défaut) ;
- l'utilisateur `jenkins` puisse lancer Docker :
  `sudo usermod -aG docker jenkins && sudo systemctl restart jenkins`.

Ni Node.js ni le plugin *Docker Pipeline* ne sont nécessaires : les étapes Node.js tournent dans un
conteneur lancé par `jenkins/run-in-docker.sh`.

Paramètres du pipeline :

| Paramètre | Défaut | Rôle |
|---|---|---|
| `RUN_SONAR` | non | Analyse SonarQube + quality gate |
| `PUSH_IMAGE` | non | Publication sur Docker Hub (identifiants Jenkins `dockerhub`) |
| `DEPLOY_PROD` | oui | Validation manuelle puis déploiement en production |
| `DEPLOY_K8S` | non | Déploiement sur un cluster Kubernetes (kubectl configuré) |

### 4. Supervision

Depuis la racine du projet :

```bash
docker compose up -d --build
```

| Service | URL |
|---|---|
| Application (instance locale) | http://localhost:3000 |
| Staging / production (Jenkins) | http://localhost:8081 / http://localhost:8082 |
| Prometheus | http://localhost:9090 (*Status → Targets*, onglet *Alerts*) |
| Grafana | http://localhost:3001 (admin / admin) → dossier *TaskFlow* |

Prometheus et Promtail découvrent automatiquement tout conteneur TaskFlow, y compris ceux déployés par Jenkins.

### 5. SonarQube (optionnel)

```bash
cd jenkins && docker compose --profile sonar up -d
```

1. http://localhost:9000 (admin / admin), créer un jeton.
2. Jenkins → *Administrer → System* → *SonarQube servers* : nom `sonarqube`, URL `http://sonarqube:9000`, jeton
   ajouté comme identifiant de type *Secret text*.
3. SonarQube → *Administration → Webhooks* : `http://jenkins:8080/sonarqube-webhook/` (pour le quality gate).
4. Lancer le pipeline avec `RUN_SONAR` coché.

## Démontrer que le pipeline protège la production

1. Casser un test (par ex. remplacer un `200` par `201` dans `tests/api.test.js`), commit, push, relancer le build.
2. Le pipeline s'arrête en rouge à l'étape *Tests* ; http://localhost:8081 garde l'ancienne version.
3. Corriger, pousser : tout repasse au vert et `/version` affiche le nouveau commit.

## Sécurité

- Image Alpine minimale, utilisateur non-root ; sur Kubernetes : système de fichiers en lecture seule,
  capacités Linux supprimées.
- En-têtes HTTP de sécurité (Helmet), requêtes limitées à 10 ko, validation stricte des entrées.
- Interface web sans `innerHTML` (protection XSS), aucun script inline (compatible CSP).
- Double contrôle des dépendances : `npm audit` + Trivy.

## Supervision et journalisation

- **Métriques** : `http_requests_total`, `http_request_duration_seconds`, `taskflow_tasks`, métriques Node.js.
- **Alertes** (`monitoring/alerts.yml`) : application indisponible, taux d'erreurs 5xx > 5 %, latence p95 > 500 ms.
- **Logs** : JSON structurés (pino), collectés par Promtail, consultables dans Grafana via Loki.

## Arborescence

```
.
├── Jenkinsfile                   # pipeline CI/CD
├── jenkins/                      # image Jenkins, compose Jenkins/SonarQube, script de déploiement
├── src/  public/  tests/         # application et tests
├── Dockerfile                    # image de production
├── docker-compose.yml            # supervision + instance locale
├── monitoring/                   # Prometheus, alertes, Promtail, Grafana
├── k8s/                          # manifestes Kubernetes (option)
└── alternatives/                 # même pipeline pour GitHub Actions (non utilisé)
```
