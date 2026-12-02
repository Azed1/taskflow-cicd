'use strict';

const request = require('supertest');
const { config, assertConfig } = require('../src/config');
const { createPool, waitForDatabase, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { setup, resetDb, registerUser, bearer, createProject } = require('./helpers');

let pool;
let app;

beforeAll(async () => {
  ({ pool, app } = await setup());
});
afterAll(() => pool.end());

describe("Endpoints d'exploitation", () => {
  test('GET /health', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  test('GET /ready vérifie la base de données', async () => {
    const res = await request(app).get('/ready').expect(200);
    expect(res.body).toEqual({ status: 'ready', database: 'ok' });
  });

  test('GET /ready répond 503 si la base est injoignable', async () => {
    const broken = createPool('postgres://personne:x@127.0.0.1:1/aucune');
    const res = await request(createApp({ pool: broken, config })).get('/ready').expect(503);
    expect(res.body.database).toBe('error');
    await broken.end();
  });

  test('GET /version indique le commit déployé', async () => {
    process.env.GIT_COMMIT = 'abc1234';
    const res = await request(app).get('/version').expect(200);
    expect(res.body).toMatchObject({ version: '2.0.0', commit: 'abc1234' });
    delete process.env.GIT_COMMIT;
  });

  test('GET /metrics expose les métriques HTTP et métier', async () => {
    await resetDb(pool);
    const { token } = await registerUser(app);
    const p = await createProject(app, token);
    await request(app).post(`/api/projects/${p.id}/tasks`).set(bearer(token)).send({ title: 'm', status: 'done' });

    const res = await request(app).get('/metrics').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toMatch(/http_requests_total/);
    expect(res.text).toMatch(/taskflow_tasks\{status="done",app="taskflow"\} 1/);
    expect(res.text).toMatch(/taskflow_users\{app="taskflow"\} 1/);
  });

  test('GET /metrics répond 500 si la base est injoignable', async () => {
    const broken = createPool('postgres://personne:x@127.0.0.1:1/aucune');
    await request(createApp({ pool: broken, config })).get('/metrics').expect(500);
    await broken.end();
  });

  test('en-têtes de sécurité présents', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  test('route inconnue, JSON invalide, requête trop grosse', async () => {
    await request(app).get('/inexistant').expect(404);
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"oups"');
    expect(bad.status).toBe(400);
    expect(bad.body.errors).toEqual(['JSON invalide']);
    const big = await request(app).post('/api/auth/register').send({ name: 'x'.repeat(20000) });
    expect(big.status).toBe(413);
  });

  test('erreur interne : 500 sans détail technique', async () => {
    const failing = { query: () => Promise.reject(new Error('panne SQL secrète')) };
    const res = await request(createApp({ pool: failing, config }))
      .post('/api/auth/register')
      .send({ email: 'a@b.fr', name: 'A', password: 'motdepasse' })
      .expect(500);
    expect(JSON.stringify(res.body)).not.toMatch(/secrète/);
  });
});

describe('Base de données et configuration', () => {
  test('les migrations peuvent être rejouées sans effet', async () => {
    await migrate(pool);
    const { rows } = await pool.query('SELECT name FROM schema_migrations');
    expect(rows.map((r) => r.name)).toEqual(['001_schema_initial.sql']);
  });

  test("waitForDatabase réessaie puis abandonne", async () => {
    const broken = createPool('postgres://personne:x@127.0.0.1:1/aucune');
    const log = { warn: jest.fn() };
    await expect(waitForDatabase(broken, { retries: 2, delayMs: 10, log })).rejects.toThrow();
    expect(log.warn).toHaveBeenCalledTimes(1);
    await broken.end();
    await expect(waitForDatabase(pool)).resolves.toBeUndefined();
  });

  test('assertConfig exige DATABASE_URL et un JWT_SECRET assez long', () => {
    const saved = { ...config };
    expect(() => assertConfig()).not.toThrow();
    config.jwtSecret = 'court';
    expect(() => assertConfig()).toThrow(/JWT_SECRET/);
    config.databaseUrl = '';
    expect(() => assertConfig()).toThrow(/DATABASE_URL/);
    Object.assign(config, saved);
  });
});
