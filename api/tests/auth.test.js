'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { config } = require('../src/config');
const { createApp } = require('../src/app');
const { setup, resetDb, registerUser, bearer } = require('./helpers');

let pool;
let app;

beforeAll(async () => {
  ({ pool, app } = await setup());
});
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

describe('Inscription', () => {
  test('crée un compte et renvoie un jeton, sans exposer le mot de passe', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'Alice@Exemple.fr', name: ' Alice ', password: 'motdepasse-solide' })
      .expect(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ email: 'alice@exemple.fr', name: 'Alice' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|motdepasse/);

    const { rows } = await pool.query('SELECT password_hash FROM users');
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$10\$/);
  });

  test('refuse une adresse déjà utilisée (409)', async () => {
    await registerUser(app, { email: 'bob@exemple.fr' });
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'BOB@exemple.fr', name: 'Bob', password: 'motdepasse-solide' })
      .expect(409);
    expect(res.body.errors[0]).toMatch(/déjà utilisée/);
  });

  test.each([
    [{ email: 'pas-un-email', name: 'X', password: 'motdepasse' }, /e-mail/],
    [{ email: 'a@b.fr', name: '', password: 'motdepasse' }, /name/],
    [{ email: 'a@b.fr', name: 'X', password: 'court' }, /8 et 72/],
    [['tableau'], /objet JSON/],
  ])('valide les données reçues (%j)', async (body, message) => {
    const res = await request(app).post('/api/auth/register').send(body).expect(400);
    expect(res.body.errors.join(' ')).toMatch(message);
  });
});

describe('Connexion', () => {
  test('renvoie un jeton avec les bons identifiants', async () => {
    const { user, password } = await registerUser(app);
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password }).expect(200);
    const payload = jwt.verify(res.body.token, config.jwtSecret);
    expect(Number(payload.sub)).toBe(user.id);
  });

  test('refuse un mauvais mot de passe ou un compte inconnu avec le même message', async () => {
    const { user } = await registerUser(app);
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'mauvais-mdp' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'inconnu@exemple.fr', password: 'x' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  test('valide les données reçues', async () => {
    await request(app).post('/api/auth/login').send({ email: 'a@b.fr' }).expect(400);
    await request(app).post('/api/auth/login').send('texte').expect(400);
  });

  test('bloque les tentatives répétées (force brute)', async () => {
    const isolated = createApp({ pool, config: { ...config, loginRateLimit: 3 } });
    const attempt = () => request(isolated).post('/api/auth/login').send({ email: 'x@exemple.fr', password: 'x' });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.errors[0]).toMatch(/Trop de tentatives/);
  });
});

describe('Profil et jeton', () => {
  test('GET /api/auth/me renvoie le compte connecté', async () => {
    const { token, user } = await registerUser(app);
    const res = await request(app).get('/api/auth/me').set(bearer(token)).expect(200);
    expect(res.body).toMatchObject({ id: user.id, email: user.email });
  });

  test('refuse une requête sans jeton, avec un jeton invalide ou expiré', async () => {
    await request(app).get('/api/auth/me').expect(401);
    await request(app).get('/api/auth/me').set('Authorization', 'Basic abc').expect(401);
    await request(app).get('/api/auth/me').set(bearer('faux.jeton.jwt')).expect(401);
    const expired = jwt.sign({ sub: '1' }, config.jwtSecret, { expiresIn: -10 });
    await request(app).get('/api/auth/me').set(bearer(expired)).expect(401);
    const otherKey = jwt.sign({ sub: '1' }, 'une-autre-cle-secrete-tres-longue');
    await request(app).get('/api/auth/me').set(bearer(otherKey)).expect(401);
  });

  test("refuse le jeton d'un compte supprimé", async () => {
    const { token } = await registerUser(app);
    await resetDb(pool);
    await request(app).get('/api/auth/me').set(bearer(token)).expect(401);
  });

  test('les routes métier exigent une authentification', async () => {
    await request(app).get('/api/projects').expect(401);
    await request(app).get('/api/tasks/1').expect(401);
  });
});
