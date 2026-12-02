'use strict';

const request = require('supertest');
const { setup, resetDb, registerUser, bearer, createProject } = require('./helpers');

let pool;
let app;
let alice;
let bob;
let project;

const newTask = (body, token = alice.token, projectId = project.id) =>
  request(app).post(`/api/projects/${projectId}/tasks`).set(bearer(token)).send(body);

beforeAll(async () => {
  ({ pool, app } = await setup());
});
beforeEach(async () => {
  await resetDb(pool);
  alice = await registerUser(app, { name: 'Alice' });
  bob = await registerUser(app, { name: 'Bob' });
  project = await createProject(app, alice.token);
});
afterAll(() => pool.end());

describe('Création de tâches', () => {
  test('valeurs par défaut', async () => {
    const res = await newTask({ title: '  Écrire les tests  ' }).expect(201);
    expect(res.headers.location).toBe(`/api/tasks/${res.body.id}`);
    expect(res.body).toMatchObject({
      title: 'Écrire les tests',
      status: 'todo',
      priority: 'medium',
      dueDate: null,
      assigneeId: null,
      createdBy: alice.user.id,
      projectId: project.id,
    });
  });

  test('avec échéance, priorité et personne assignée', async () => {
    const res = await newTask({ title: 'Livrer', priority: 'high', dueDate: '2030-06-15', assigneeId: alice.user.id }).expect(201);
    expect(res.body).toMatchObject({ dueDate: '2030-06-15', priority: 'high', assigneeName: 'Alice' });
  });

  test.each([
    [{}, /title/],
    [{ title: 'x'.repeat(201) }, /200/],
    [{ title: 'ok', status: 'fini' }, /status/],
    [{ title: 'ok', priority: 'urgent' }, /priority/],
    [{ title: 'ok', dueDate: '2030-02-30' }, /dueDate/],
    [{ title: 'ok', dueDate: 'demain' }, /dueDate/],
    [{ title: 'ok', assigneeId: 'bob' }, /assigneeId/],
    [{ title: 'ok', description: 12 }, /description/],
  ])('refuse des données invalides (%j)', async (body, message) => {
    const res = await newTask(body).expect(400);
    expect(res.body.errors.join(' ')).toMatch(message);
  });

  test("on n'assigne qu'un membre du projet", async () => {
    const res = await newTask({ title: 'ok', assigneeId: bob.user.id }).expect(400);
    expect(res.body.errors[0]).toMatch(/membre/);
  });

  test("un non-membre ne peut pas créer de tâche", async () => {
    await newTask({ title: 'intrus' }, bob.token).expect(404);
  });
});

describe('Liste, filtres et statistiques', () => {
  beforeEach(async () => {
    await request(app).post(`/api/projects/${project.id}/members`).set(bearer(alice.token)).send({ email: bob.user.email });
    await newTask({ title: 'Basse', priority: 'low' });
    await newTask({ title: 'Haute', priority: 'high', status: 'in_progress', assigneeId: bob.user.id });
    await newTask({ title: 'En retard', dueDate: '2000-01-01' });
    await newTask({ title: 'Finie', status: 'done', dueDate: '2000-01-01' });
  });

  test('triées par priorité', async () => {
    const res = await request(app).get(`/api/projects/${project.id}/tasks`).set(bearer(bob.token)).expect(200);
    expect(res.body.map((t) => t.title)).toEqual(['Haute', 'En retard', 'Finie', 'Basse']);
  });

  test('filtre par statut et par personne assignée', async () => {
    const byStatus = await request(app).get(`/api/projects/${project.id}/tasks?status=done`).set(bearer(alice.token));
    expect(byStatus.body.map((t) => t.title)).toEqual(['Finie']);
    const byUser = await request(app).get(`/api/projects/${project.id}/tasks?assigneeId=${bob.user.id}`).set(bearer(alice.token));
    expect(byUser.body.map((t) => t.title)).toEqual(['Haute']);
  });

  test('statistiques du projet', async () => {
    const res = await request(app).get(`/api/projects/${project.id}/stats`).set(bearer(alice.token)).expect(200);
    expect(res.body).toEqual({ total: 4, todo: 2, inProgress: 1, done: 1, overdue: 1 });
    const list = await request(app).get('/api/projects').set(bearer(alice.token));
    expect(list.body[0].taskCount).toBe(4);
  });

  test("un non-membre n'accède ni aux tâches ni aux statistiques", async () => {
    const carol = await registerUser(app);
    await request(app).get(`/api/projects/${project.id}/tasks`).set(bearer(carol.token)).expect(404);
    await request(app).get(`/api/projects/${project.id}/stats`).set(bearer(carol.token)).expect(404);
  });
});

describe('Modification et suppression', () => {
  test('mise à jour partielle', async () => {
    const t = (await newTask({ title: 'Initiale', dueDate: '2030-01-01' })).body;
    const res = await request(app)
      .patch(`/api/tasks/${t.id}`)
      .set(bearer(alice.token))
      .send({ status: 'in_progress', title: ' Renommée ' })
      .expect(200);
    expect(res.body).toMatchObject({ title: 'Renommée', status: 'in_progress', priority: 'medium', dueDate: '2030-01-01' });

    const cleared = await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({ dueDate: null }).expect(200);
    expect(cleared.body.dueDate).toBeNull();

    const same = await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({}).expect(200);
    expect(same.body.title).toBe('Renommée');
  });

  test('assignation contrôlée et données validées', async () => {
    const t = (await newTask({ title: 'T' })).body;
    await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({ assigneeId: bob.user.id }).expect(400);
    await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({ status: 'perdu' }).expect(400);
    await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({ title: '' }).expect(400);
    const res = await request(app).patch(`/api/tasks/${t.id}`).set(bearer(alice.token)).send({ assigneeId: alice.user.id }).expect(200);
    expect(res.body.assigneeName).toBe('Alice');
  });

  test("un non-membre ne lit, ne modifie ni ne supprime la tâche", async () => {
    const t = (await newTask({ title: 'Privée' })).body;
    await request(app).get(`/api/tasks/${t.id}`).set(bearer(bob.token)).expect(404);
    await request(app).patch(`/api/tasks/${t.id}`).set(bearer(bob.token)).send({ status: 'done' }).expect(404);
    await request(app).delete(`/api/tasks/${t.id}`).set(bearer(bob.token)).expect(404);
  });

  test('suppression', async () => {
    const t = (await newTask({ title: 'À supprimer' })).body;
    await request(app).delete(`/api/tasks/${t.id}`).set(bearer(alice.token)).expect(204);
    await request(app).get(`/api/tasks/${t.id}`).set(bearer(alice.token)).expect(404);
    await request(app).get('/api/tasks/0').set(bearer(alice.token)).expect(400);
    await request(app).get('/api/tasks/1e3').set(bearer(alice.token)).expect(400);
  });

  test('supprimer le projet supprime ses tâches', async () => {
    const t = (await newTask({ title: 'Liée' })).body;
    await request(app).delete(`/api/projects/${project.id}`).set(bearer(alice.token)).expect(204);
    const { rowCount } = await pool.query('SELECT 1 FROM tasks WHERE id = $1', [t.id]);
    expect(rowCount).toBe(0);
  });
});
