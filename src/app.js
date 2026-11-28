'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const pino = require('pino');
const pinoHttp = require('pino-http');

const { TaskStore } = require('./store');
const { tasksRouter } = require('./routes/tasks');
const { register, metricsMiddleware, tasksGauge } = require('./metrics');
const pkg = require('../package.json');

function createApp({ store = new TaskStore(), logger } = {}) {
  const log =
    logger ||
    pino({
      level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
      base: { service: 'taskflow', version: pkg.version },
    });

  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      // L'application est servie en HTTP derrière le cluster : pas de montée forcée en HTTPS
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    }),
  );
  app.use(express.json({ limit: '10kb' }));
  app.use(
    pinoHttp({
      logger: log,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => ['/health', '/ready', '/metrics'].includes(req.url) },
    }),
  );
  app.use(metricsMiddleware);

  // --- Endpoints d'exploitation ------------------------------------------
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
  });

  app.get('/ready', (req, res) => {
    res.json({ status: 'ready' });
  });

  app.get('/version', (req, res) => {
    res.json({
      version: pkg.version,
      commit: process.env.GIT_COMMIT || 'local',
      buildDate: process.env.BUILD_DATE || null,
    });
  });

  app.get('/metrics', async (req, res) => {
    const s = store.stats();
    tasksGauge.set({ state: 'done' }, s.done);
    tasksGauge.set({ state: 'pending' }, s.pending);
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  // --- API métier ----------------------------------------------------------
  app.use('/api/tasks', tasksRouter(store));
  app.get('/api/stats', (req, res) => res.json(store.stats()));

  // --- Frontend statique ---------------------------------------------------
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // --- Gestion des erreurs -------------------------------------------------
  app.use((req, res) => res.status(404).json({ errors: ['Ressource introuvable'] }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ errors: ['JSON invalide'] });
    }
    req.log.error({ err }, 'erreur non gérée');
    res.status(500).json({ errors: ['Erreur interne du serveur'] });
  });

  return app;
}

module.exports = { createApp };
