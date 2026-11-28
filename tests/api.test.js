'use strict';

const request = require('supertest');
const { createApp } = require('../src/app');
const { TaskStore } = require('../src/store');

describe('API TaskFlow', () => {
  let app;
  let store;

  beforeEach(() => {
    store = new TaskStore();
    app = createApp({ store });
  });

  describe('endpoints d\'exploitation', () => {
    test('GET /health renvoie ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });

    test('GET /ready renvoie ready', async () => {
      const res = await request(app).get('/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ready');
    });

    test('GET /version expose la version et le commit', async () => {
      const res = await request(app).get('/version');
      expect(res.status).toBe(200);
      expect(res.body.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(res.body).toHaveProperty('commit');
    });

    test('GET /metrics expose les métriques Prometheus', async () => {
      await request(app).post('/api/tasks').send({ title: 'a' });
      const res = await request(app).get('/metrics');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/plain/);
      expect(res.text).toContain('http_requests_total');
      expect(res.text).toContain('taskflow_tasks');
    });

    test('les en-têtes de sécurité sont présents', async () => {
      const res = await request(app).get('/health');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });
  });

  describe('CRUD /api/tasks', () => {
    test('liste vide au démarrage', async () => {
      const res = await request(app).get('/api/tasks');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    test('POST crée une tâche', async () => {
      const res = await request(app).post('/api/tasks').send({ title: '  Écrire le rapport  ', priority: 'high' });
      expect(res.status).toBe(201);
      expect(res.headers.location).toBe('/api/tasks/1');
      expect(res.body).toMatchObject({ id: 1, title: 'Écrire le rapport', priority: 'high', done: false });
    });

    test('POST applique la priorité par défaut', async () => {
      const res = await request(app).post('/api/tasks').send({ title: 'x' });
      expect(res.body.priority).toBe('medium');
    });

    test.each([
      [{}, 'title'],
      [{ title: '   ' }, 'title'],
      [{ title: 'a'.repeat(201) }, '200'],
      [{ title: 'ok', priority: 'urgent' }, 'priority'],
      [{ title: 'ok', done: 'oui' }, 'done'],
    ])('POST rejette %j', async (body, expected) => {
      const res = await request(app).post('/api/tasks').send(body);
      expect(res.status).toBe(400);
      expect(res.body.errors.join(' ')).toContain(expected);
    });

    test('POST rejette un tableau JSON', async () => {
      const res = await request(app).post('/api/tasks').send([1, 2]);
      expect(res.status).toBe(400);
    });

    test('POST rejette un JSON malformé', async () => {
      const res = await request(app)
        .post('/api/tasks')
        .set('Content-Type', 'application/json')
        .send('{"title":');
      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual(['JSON invalide']);
    });

    test('GET /:id renvoie la tâche', async () => {
      await request(app).post('/api/tasks').send({ title: 'a' });
      const res = await request(app).get('/api/tasks/1');
      expect(res.status).toBe(200);
      expect(res.body.title).toBe('a');
    });

    test('GET /:id renvoie 404 si absente', async () => {
      const res = await request(app).get('/api/tasks/42');
      expect(res.status).toBe(404);
    });

    test.each(['abc', '0', '-1', '1.5', '01'])('GET /%s renvoie 400', async (id) => {
      const res = await request(app).get(`/api/tasks/${id}`);
      expect(res.status).toBe(400);
    });

    test('PATCH met à jour sans toucher id ni createdAt', async () => {
      const created = (await request(app).post('/api/tasks').send({ title: 'a' })).body;
      const res = await request(app)
        .patch('/api/tasks/1')
        .send({ done: true, title: 'b', id: 99, createdAt: 'x' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 1, title: 'b', done: true, createdAt: created.createdAt });
    });

    test('PATCH valide les champs', async () => {
      await request(app).post('/api/tasks').send({ title: 'a' });
      const res = await request(app).patch('/api/tasks/1').send({ priority: 'zzz' });
      expect(res.status).toBe(400);
    });

    test('PATCH renvoie 404 / 400 sur id', async () => {
      expect((await request(app).patch('/api/tasks/7').send({ done: true })).status).toBe(404);
      expect((await request(app).patch('/api/tasks/x').send({ done: true })).status).toBe(400);
    });

    test('DELETE supprime la tâche', async () => {
      await request(app).post('/api/tasks').send({ title: 'a' });
      expect((await request(app).delete('/api/tasks/1')).status).toBe(204);
      expect((await request(app).get('/api/tasks/1')).status).toBe(404);
      expect((await request(app).delete('/api/tasks/1')).status).toBe(404);
      expect((await request(app).delete('/api/tasks/x')).status).toBe(400);
    });

    test('filtre ?done=true / ?done=false et statistiques', async () => {
      await request(app).post('/api/tasks').send({ title: 'a' });
      await request(app).post('/api/tasks').send({ title: 'b' });
      await request(app).patch('/api/tasks/2').send({ done: true });

      expect((await request(app).get('/api/tasks?done=true')).body.map((t) => t.id)).toEqual([2]);
      expect((await request(app).get('/api/tasks?done=false')).body.map((t) => t.id)).toEqual([1]);
      expect((await request(app).get('/api/stats')).body).toEqual({ total: 2, done: 1, pending: 1 });
    });
  });

  describe('divers', () => {
    test('route inconnue → 404 JSON', async () => {
      const res = await request(app).get('/nope');
      expect(res.status).toBe(404);
      expect(res.body.errors).toBeDefined();
    });

    test('sert le frontend', async () => {
      const res = await request(app).get('/');
      expect(res.status).toBe(200);
      expect(res.text).toContain('TaskFlow');
    });

    test('erreur interne → 500', async () => {
      const broken = new TaskStore();
      broken.stats = () => {
        throw new Error('boom');
      };
      const res = await request(createApp({ store: broken })).get('/api/stats');
      expect(res.status).toBe(500);
      expect(res.body.errors).toEqual(['Erreur interne du serveur']);
    });
  });
});
