'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

function createPool(connectionString) {
  return new Pool({ connectionString, max: 10, idleTimeoutMillis: 30000 });
}

// Attend que PostgreSQL accepte les connexions (utile au démarrage des conteneurs).
async function waitForDatabase(pool, { retries = 30, delayMs = 1000, log } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt >= retries) throw err;
      if (log) log.warn({ attempt, err: err.message }, 'base de données indisponible, nouvel essai');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

// Applique, dans l'ordre et une seule fois, les fichiers SQL du dossier migrations/.
async function migrate(pool, { log } = {}) {
  const client = await pool.connect();
  try {
    // Verrou : deux instances de l'API ne migrent jamais en même temps
    await client.query('SELECT pg_advisory_lock(424242)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(200) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        if (log) log.info({ migration: file }, 'migration appliquée');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
    client.release();
  }
}

module.exports = { createPool, waitForDatabase, migrate };
