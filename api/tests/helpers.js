'use strict';

const request = require('supertest');
const { config } = require('../src/config');
const { createPool, migrate } = require('../src/db');
const { createApp } = require('../src/app');

// Prépare une base de test migrée et une application branchée dessus.
async function setup() {
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  const app = createApp({ pool, config });
  return { pool, app };
}

async function resetDb(pool) {
  await pool.query('TRUNCATE tasks, project_members, projects, users RESTART IDENTITY CASCADE');
}

let counter = 0;
async function registerUser(app, overrides = {}) {
  counter += 1;
  const body = {
    email: `user${counter}@exemple.fr`,
    name: `Utilisateur ${counter}`,
    password: 'motdepasse-solide',
    ...overrides,
  };
  const res = await request(app).post('/api/auth/register').send(body).expect(201);
  return { token: res.body.token, user: res.body.user, password: body.password };
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function createProject(app, token, body) {
  const res = await request(app)
    .post('/api/projects')
    .set(bearer(token))
    .send(body ?? { name: 'Projet test' })
    .expect(201);
  return res.body;
}

module.exports = { setup, resetDb, registerUser, bearer, createProject };
