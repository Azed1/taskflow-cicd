# TaskFlow — Application web avec pipeline CI/CD (Jenkins)

Projet DevOps — BUT DAIA 2026/2027.

TaskFlow est une application de **gestion de projets d'équipe** : comptes utilisateurs, projets partagés entre
membres, tâches assignées avec statut, priorité et échéance. Elle tourne en **3 conteneurs**
(interface nginx, API Node.js, base PostgreSQL) et sert de support à une chaîne d'**intégration et de
déploiement continus** pilotée par **Jenkins**, du `git push` jusqu'à la production supervisée, avec
**alertes par e-mail**.

## Architecture

```
                      ┌──────────────── un environnement (staging :8081 / production :8082) ───────────────┐
 navigateur ──HTTP──► │  web (nginx)  ──/api──►  api (Node.js/Express)  ──SQL──►  db (PostgreSQL + volume) │
                      │   réseau "front"            │        réseau "back" (interne, sans Internet)        │
                      └─────────────────────────────┼────────────────────────────────────────────────────────┘
                                                    └── réseau "devops" ──► Prometheus / Promtail (supervision)
```

- **web** : seul conteneur exposé ; sert l'interface et relaie `/api` vers l'API ; en-têtes de sécurité (CSP…).
- **api** : authentification (JWT, mots de passe bcrypt), projets, membres, tâches ; migrations SQL au démarrage.
- **db** : PostgreSQL, données conservées dans un volume Docker d'un déploiement à l'autre ; joignable uniquement par l'API.

## Pipeline Jenkins

```
 git push ──► Jenkins
   1. Checkout            récupération du code (Git)
   2. Lint + tests        ESLint, 55 tests Jest sur une vraie base PostgreSQL jetable, couverture ≥ 80 %
   3. Audit               npm audit (dépendances vulnérables)
   4. SonarQube           qualité + sécurité, quality gate ; risque HIGH ⇒ arrêt + e-mail d'alerte
   5. Build Docker        images taskflow-api et taskflow-web, taguées par commit
   6. Trivy               faille HIGH/CRITICAL dans une image ⇒ arrêt + e-mail d'alerte
   7. Staging             3 conteneurs (port 8081), contrôle de santé de bout en bout
   8. Validation          bouton « Déployer » (humain)
   9. Production          3 conteneurs (port 8082), retour arrière automatique ⇒ e-mail « Production OK » ou « ÉCHEC »
```

| Exigence | Mise en œuvre | Fichiers |
|---|---|---|
| Gestion du code source | Git + GitHub, branches `main` / `develop` | `.gitignore` |
| Application avec base de données | API REST + PostgreSQL, comptes, projets, membres, tâches | `api/`, `web/` |
| Tests automatisés | 55 tests (unitaires + intégration sur PostgreSQL), couverture bloquante, rapport JUnit | `api/tests/`, `jenkins/test-with-db.sh` |
| Analyse de qualité et de sécurité | ESLint, `npm audit`, SonarQube (quality gate + risques HIGH), Trivy | `sonar-project.properties`, `jenkins/sonar-security.js` |
| Construction et images Docker | 2 images multi-étapes non-root, `HEALTHCHECK` | `api/Dockerfile`, `web/Dockerfile` |
| Déploiement multi-conteneurs | 3 conteneurs par environnement, réseaux séparés, secrets générés, rollback | `deploy/docker-compose.yml`, `jenkins/deploy.sh` |
| Notifications | E-mails : production OK / échec, alertes sécurité, pipeline en échec | `jenkins/notify.sh`, `Jenkinsfile` |
| Supervision et journalisation | Prometheus, alertes, Grafana, logs JSON dans Loki | `monitoring/` |

## L'API

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Inscription, connexion (renvoie un jeton JWT) |
| GET | `/api/auth/me` | Compte connecté |
| GET / POST | `/api/projects` | Mes projets / créer un projet |
| GET / PATCH / DELETE | `/api/projects/:id` | Détail (avec membres), modifier, supprimer (propriétaire) |
| POST / DELETE | `/api/projects/:id/members[/:userId]` | Ajouter un membre par e-mail / le retirer (propriétaire) |
| GET / POST | `/api/projects/:id/tasks?status=&assigneeId=` | Tâches du projet / créer une tâche |
| GET | `/api/projects/:id/stats` | Total, à faire, en cours, terminées, en retard |
| GET / PATCH / DELETE | `/api/tasks/:id` | Lire, modifier (statut, priorité, échéance, assignation), supprimer |
| GET | `/health`, `/ready`, `/version` | Sondes (`/ready` vérifie la base) et version déployée |
| GET | `/metrics` | Métriques Prometheus (non exposé par nginx) |

Sécurité : mots de passe hachés (bcrypt), jetons JWT signés, limitation des tentatives de connexion,
requêtes SQL paramétrées, accès réservé aux membres d'un projet, en-têtes HTTP de sécurité, interface sans `innerHTML`.

## Démarrage

### Sur le poste (tests)

```bash
npm install
npm run db:test      # base PostgreSQL de test (conteneur, port 5434)
npm test
```

### Sur la VM

```bash
docker network create devops                     # une seule fois
cd jenkins && DOCKER_GID=$(getent group docker | cut -d: -f3) docker compose up -d --build   # Jenkins + Mailpit
cd .. && docker compose up -d --build --remove-orphans                                       # supervision + instance locale
```

| Service | URL |
|---|---|
| Jenkins | http://localhost:8080 |
| Staging / production | http://localhost:8081 / http://localhost:8082 |
| Instance locale | http://localhost:3000 |
| Boîte mail de test (Mailpit) | http://localhost:8025 |
| Prometheus / Grafana (admin / admin) | http://localhost:9090 / http://localhost:3001 |

### Configuration Jenkins

Job *Pipeline* → *Pipeline script from SCM* → Git → URL du dépôt, branche `*/main`, script `Jenkinsfile`.

Identifiants (*Administrer Jenkins → Credentials → System → Global → Add credentials*) :

| ID | Type | Contenu | Utilisé si |
|---|---|---|---|
| `sonar-token` | Secret text | Jeton SonarQube / SonarQube Cloud | `RUN_SONAR` coché |
| `smtp-gmail` | Username with password | Adresse Gmail + **mot de passe d'application** Google | `MAIL_MODE = gmail` |

Paramètres du build :

| Paramètre | Défaut | Rôle |
|---|---|---|
| `RUN_SONAR` | oui | Analyse SonarQube + contrôle des risques HIGH |
| `SONAR_HOST_URL` | `https://sonarcloud.io` | SonarQube Cloud, ou `http://localhost:9000` pour un serveur local |
| `SONAR_ORGANIZATION` / `SONAR_PROJECT_KEY` | — / `taskflow` | Organisation (Cloud) et clé du projet |
| `MAIL_MODE` | `mailpit` | `mailpit` (boîte de test), `gmail` (vrais e-mails) ou `aucun` |
| `MAIL_TO` | — | Destinataire des notifications |
| `PUSH_IMAGE` | non | Publication sur Docker Hub (identifiants `dockerhub`) |
| `DEPLOY_PROD` | oui | Validation manuelle puis déploiement en production |

### SonarQube

- **SonarQube Cloud** (recommandé, gratuit pour un dépôt public, aucune RAM consommée sur la VM) :
  se connecter avec GitHub sur https://sonarcloud.io, importer le dépôt, désactiver l'*Automatic Analysis*
  (*Administration → Analysis Method*), créer un jeton (*My Account → Security*).
- **Serveur local** : `cd jenkins && docker compose --profile sonar up -d` (≈ 3 Go de RAM en plus),
  puis `SONAR_HOST_URL = http://localhost:9000`.

## Démonstrations

- **Le pipeline protège la production** : casser un test, pousser → arrêt à *Lint & tests*, e-mail « Pipeline en échec », production inchangée.
- **Alerte sécurité** : ajouter dans `api/src/` une ligne `const password = 'admin123';` → SonarQube signale un risque HIGH, e-mail d'alerte, rien n'est déployé.
- **Retour arrière** : si la nouvelle version ne passe pas le contrôle de santé, l'ancienne est relancée automatiquement et un e-mail « ÉCHEC production » est envoyé.

## Arborescence

```
.
├── Jenkinsfile                  # pipeline CI/CD
├── api/                         # API Node.js : src/, migrations SQL, tests, Dockerfile
├── web/                         # interface (public/) + nginx.conf + Dockerfile
├── deploy/docker-compose.yml    # un environnement = 3 conteneurs
├── jenkins/                     # image Jenkins, Mailpit, scripts (tests, déploiement, e-mails, sécurité)
├── docker-compose.yml           # supervision + instance locale
└── monitoring/                  # Prometheus, alertes, Promtail, Grafana
```
