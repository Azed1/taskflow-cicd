'use strict';

const { config, assertConfig } = require('./config');
const { createPool, waitForDatabase, migrate } = require('./db');
const { createApp, createLogger } = require('./app');

async function main() {
  const log = createLogger(config);
  assertConfig();

  const pool = createPool(config.databaseUrl);
  await waitForDatabase(pool, { log });
  await migrate(pool, { log });

  const app = createApp({ pool, config, logger: log });
  const server = app.listen(config.port, () => {
    log.info({ port: config.port }, `TaskFlow API à l'écoute sur le port ${config.port}`);
  });

  // Arrêt propre : on termine les requêtes en cours puis on ferme les connexions à la base
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      log.info(`${signal} reçu, arrêt en cours`);
      server.close(() => pool.end().finally(() => process.exit(0)));
      setTimeout(() => process.exit(1), 10000).unref();
    });
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ level: 60, msg: 'démarrage impossible', err: err.message }));
  process.exit(1);
});
