'use strict';

const request = require('supertest');
const { setup, resetDb, registerUser, bearer, createProject } = require('./helpers');

let pool;
let app;
let alice;
let bob;

beforeAll(async () => {
  ({ pool, app } = await setup());
});
beforeEach(async () => {
  await resetDb(pool);
  alice = await registerUser(app, { name: 'Alice' });
  bob = await registerUser(app, { name: 'Bob' });
});
afterAll(() => pool.end());

describe('Projets', () => {
  test('création puis liste des projets de l’utilisateur', async () => {
    const p = await createProject(app, alice.token, { name: '  Site web  ', description: 'Refonte' });
    expect(p).toMatchObject({ name: 'Site web', description: 'Refonte', role: 'owner', ownerId: alice.user.id, taskCount: 0 });

    const mine = await request(app).get('/api/projects').set(bearer(alice.token)).expect(200);
    expect(mine.body.map((x) => x.id)).toEqual([p.id]);
    const others = await request(app).get('/api/projects').set(bearer(bob.token)).expect(200);
    expect(others.body).toEqual([]);
  });

  test('valide le nom du projet', async () => {
    await request(app).post('/api/projects').set(bearer(alice.token)).send({ name: '' }).expect(400);
    await request(app).post('/api/projects').set(bearer(alice.token)).send({ name: 'x'.repeat(101) }).expect(400);
    await request(app).post('/api/projects').set(bearer(alice.token)).send({ name: 'ok', description: 5 }).expect(400);
  });

  test('détail avec la liste des membres', async () => {
    const p = await createProject(app, alice.token);
    const res = await request(app).get(`/api/projects/${p.id}`).set(bearer(alice.token)).expect(200);
    expect(res.body.members).toEqual([expect.objectContaining({ id: alice.user.id, role: 'owner' })]);
  });

  test("un non-membre ne voit pas le projet (404) et l'identifiant est contrôlé", async () => {
    const p = await createProject(app, alice.token);
    await request(app).get(`/api/projects/${p.id}`).set(bearer(bob.token)).expect(404);
    await request(app).get('/api/projects/abc').set(bearer(alice.token)).expect(400);
    await request(app).get('/api/projects/999').set(bearer(alice.token)).expect(404);
  });

  test('seul le propriétaire modifie ou supprime le projet', async () => {
    const p = await createProject(app, alice.token);
    await request(app).post(`/api/projects/${p.id}/members`).set(bearer(alice.token)).send({ email: bob.user.email }).expect(201);

    await request(app).patch(`/api/projects/${p.id}`).set(bearer(bob.token)).send({ name: 'Piraté' }).expect(403);
    await request(app).delete(`/api/projects/${p.id}`).set(bearer(bob.token)).expect(403);

    const res = await request(app).patch(`/api/projects/${p.id}`).set(bearer(alice.token)).send({ name: 'Renommé' }).expect(200);
    expect(res.body).toMatchObject({ name: 'Renommé', description: '' });
    await request(app).patch(`/api/projects/${p.id}`).set(bearer(alice.token)).send({ name: '' }).expect(400);

    await request(app).delete(`/api/projects/${p.id}`).set(bearer(alice.token)).expect(204);
    await request(app).get(`/api/projects/${p.id}`).set(bearer(alice.token)).expect(404);
  });
});

describe('Membres', () => {
  test('ajout d’un membre par e-mail, qui voit alors le projet', async () => {
    const p = await createProject(app, alice.token);
    const res = await request(app)
      .post(`/api/projects/${p.id}/members`)
      .set(bearer(alice.token))
      .send({ email: bob.user.email.toUpperCase() })
      .expect(201);
    expect(res.body).toMatchObject({ id: bob.user.id, role: 'member' });

    const list = await request(app).get('/api/projects').set(bearer(bob.token)).expect(200);
    expect(list.body[0]).toMatchObject({ id: p.id, role: 'member' });
  });

  test('cas d’erreur : e-mail vide, compte inconnu, déjà membre', async () => {
    const p = await createProject(app, alice.token);
    const add = (email) => request(app).post(`/api/projects/${p.id}/members`).set(bearer(alice.token)).send({ email });
    expect((await add('')).status).toBe(400);
    expect((await add('personne@exemple.fr')).status).toBe(404);
    expect((await add(bob.user.email)).status).toBe(201);
    expect((await add(bob.user.email)).status).toBe(409);
  });

  test('retrait d’un membre : ses tâches sont désassignées', async () => {
    const p = await createProject(app, alice.token);
    await request(app).post(`/api/projects/${p.id}/members`).set(bearer(alice.token)).send({ email: bob.user.email });
    const task = await request(app)
      .post(`/api/projects/${p.id}/tasks`)
      .set(bearer(alice.token))
      .send({ title: 'Pour Bob', assigneeId: bob.user.id })
      .expect(201);

    await request(app).delete(`/api/projects/${p.id}/members/${alice.user.id}`).set(bearer(alice.token)).expect(400);
    await request(app).delete(`/api/projects/${p.id}/members/abc`).set(bearer(alice.token)).expect(400);
    await request(app).delete(`/api/projects/${p.id}/members/${bob.user.id}`).set(bearer(alice.token)).expect(204);
    await request(app).delete(`/api/projects/${p.id}/members/${bob.user.id}`).set(bearer(alice.token)).expect(404);

    const after = await request(app).get(`/api/tasks/${task.body.id}`).set(bearer(alice.token)).expect(200);
    expect(after.body.assigneeId).toBeNull();
    await request(app).get(`/api/projects/${p.id}`).set(bearer(bob.token)).expect(404);
  });
});
