'use strict';

const express = require('express');
const helmet = require('helmet');
const pino = require('pino');
const pinoHttp = require('pino-http');

const { config: defaultConfig } = require('./config');
const { requireAuth } = require('./auth');
const { createMetrics } = require('./metrics');
const { authRouter } = require('./routes/auth');
const { projectsRouter } = require('./routes/projects');
const { tasksRouter } = require('./routes/tasks');
const pkg = require('../../package.json');

function createLogger(config) {
  return pino({
    level: config.logLevel,
    base: { service: 'taskflow-api', version: pkg.version, env: config.appEnv },
    redact: ['req.headers.authorization', '*.password'],
  });
}

function createApp({ pool, config = defaultConfig, logger = createLogger(config) }) {
  const metrics = createMetrics(pool);
  const app = express();

  app.disable('x-powered-by');
  // Derrière le proxy nginx : l'adresse IP réelle du client sert à limiter les tentatives de connexion
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => ['/health', '/ready', '/metrics'].includes(req.url) },
    }),
  );
  app.use(metrics.middleware);

  // --- Endpoints d'exploitation ------------------------------------------
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
  });

  // Prêt = la base de données répond
  app.get('/ready', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ready', database: 'ok' });
    } catch (err) {
      req.log.error({ err: err.message }, 'base de données injoignable');
      res.status(503).json({ status: 'unavailable', database: 'error' });
    }
  });

  app.get('/version', (req, res) => {
    res.json({
      version: pkg.version,
      commit: process.env.GIT_COMMIT || 'local',
      buildDate: process.env.BUILD_DATE || null,
      environment: config.appEnv,
    });
  });

  app.get('/metrics', async (req, res, next) => {
    try {
      res.set('Content-Type', metrics.register.contentType);
      res.end(await metrics.register.metrics());
    } catch (err) {
      next(err);
    }
  });

  // --- API métier ----------------------------------------------------------
  const auth = requireAuth(config.jwtSecret);
  app.use('/api/auth', authRouter({ pool, config }));
  app.use('/api/projects', auth, projectsRouter({ pool }));
  app.use('/api/tasks', auth, tasksRouter({ pool }));

  // --- Gestion des erreurs -------------------------------------------------
  app.use((req, res) => res.status(404).json({ errors: ['Ressource introuvable'] }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ errors: ['JSON invalide'] });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ errors: ['Requête trop volumineuse'] });
    }
    req.log.error({ err }, 'erreur non gérée');
    res.status(500).json({ errors: ['Erreur interne du serveur'] });
  });

  return app;
}

module.exports = { createApp, createLogger };
