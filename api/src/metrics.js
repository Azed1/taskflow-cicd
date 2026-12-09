'use strict';

const client = require('prom-client');

function createMetrics(pool) {
  const register = new client.Registry();
  register.setDefaultLabels({ app: 'taskflow' });
  client.collectDefaultMetrics({ register });

  const httpRequests = new client.Counter({
    name: 'http_requests_total',
    help: 'Nombre total de requêtes HTTP',
    labelNames: ['method', 'route', 'status'],
    registers: [register],
  });

  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Durée des requêtes HTTP en secondes',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.3, 0.5, 1, 2],
    registers: [register],
  });

  // Indicateurs métier lus dans la base au moment de la collecte par Prometheus
  const tasksGauge = new client.Gauge({
    name: 'taskflow_tasks',
    help: 'Nombre de tâches par statut',
    labelNames: ['status'],
    registers: [register],
    async collect() {
      const { rows } = await pool.query('SELECT status, count(*)::int AS n FROM tasks GROUP BY status');
      this.reset();
      for (const status of ['todo', 'in_progress', 'done']) {
        const row = rows.find((r) => r.status === status);
        this.set({ status }, row ? row.n : 0);
      }
    },
  });

  const usersGauge = new client.Gauge({
    name: 'taskflow_users',
    help: "Nombre de comptes utilisateurs",
    registers: [register],
    async collect() {
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
      this.set(rows[0].n);
    },
  });

  function middleware(req, res, next) {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
      const labels = { method: req.method, route, status: res.statusCode };
      httpRequests.inc(labels);
      end(labels);
    });
    next();
  }

  return { register, middleware, gauges: { tasks: tasksGauge, users: usersGauge } };
}

module.exports = { createMetrics };
