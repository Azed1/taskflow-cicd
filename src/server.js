'use strict';

const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const app = createApp();

const server = app.listen(PORT, () => {
  console.log(JSON.stringify({ level: 30, msg: `TaskFlow écoute sur le port ${PORT}` }));
});

// Arrêt propre (important pour Kubernetes : SIGTERM avant suppression du pod)
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log(JSON.stringify({ level: 30, msg: `${signal} reçu, arrêt en cours` }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
