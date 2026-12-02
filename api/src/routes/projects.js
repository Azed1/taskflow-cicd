'use strict';

const express = require('express');
const { validateProject, validateTask, parseId, STATUSES } = require('../validation');
const { wrap, toProject, toTask, toUser, getRole } = require('./helpers');

const TASK_SELECT = `
  SELECT t.*, u.name AS assignee_name
  FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id`;

function projectsRouter({ pool }) {
  const router = express.Router();

  // Vérifie l'identifiant et l'appartenance au projet ; renvoie { projectId, role } ou null (réponse déjà envoyée)
  async function access(req, res, { ownerOnly = false } = {}) {
    const projectId = parseId(req.params.id);
    if (projectId === null) {
      res.status(400).json({ errors: ['Identifiant invalide'] });
      return null;
    }
    const role = await getRole(pool, projectId, req.userId);
    if (!role) {
      // 404 plutôt que 403 : on ne révèle pas l'existence des projets des autres
      res.status(404).json({ errors: ['Projet introuvable'] });
      return null;
    }
    if (ownerOnly && role !== 'owner') {
      res.status(403).json({ errors: ['Action réservée au propriétaire du projet'] });
      return null;
    }
    return { projectId, role };
  }

  router.get(
    '/',
    wrap(async (req, res) => {
      const { rows } = await pool.query(
        `SELECT p.*, m.role, (SELECT count(*) FROM tasks t WHERE t.project_id = p.id) AS task_count
         FROM projects p JOIN project_members m ON m.project_id = p.id AND m.user_id = $1
         ORDER BY p.created_at DESC, p.id DESC`,
        [req.userId],
      );
      res.json(rows.map(toProject));
    }),
  );

  router.post(
    '/',
    wrap(async (req, res) => {
      const errors = validateProject(req.body);
      if (errors.length) return res.status(400).json({ errors });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          'INSERT INTO projects (name, description, owner_id) VALUES ($1, $2, $3) RETURNING *',
          [req.body.name.trim(), (req.body.description || '').trim(), req.userId],
        );
        await client.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')", [
          rows[0].id,
          req.userId,
        ]);
        await client.query('COMMIT');
        req.log.info({ projectId: rows[0].id }, 'projet créé');
        res.status(201).json(toProject({ ...rows[0], role: 'owner', task_count: 0 }));
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }),
  );

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const a = await access(req, res);
      if (!a) return;
      const project = await pool.query('SELECT * FROM projects WHERE id = $1', [a.projectId]);
      const members = await pool.query(
        `SELECT u.id, u.email, u.name, u.created_at, m.role
         FROM project_members m JOIN users u ON u.id = m.user_id
         WHERE m.project_id = $1 ORDER BY m.role DESC, u.name`,
        [a.projectId],
      );
      res.json({
        ...toProject({ ...project.rows[0], role: a.role }),
        members: members.rows.map((r) => ({ ...toUser(r), role: r.role })),
      });
    }),
  );

  router.patch(
    '/:id',
    wrap(async (req, res) => {
      const errors = validateProject(req.body, { partial: true });
      if (errors.length) return res.status(400).json({ errors });
      const a = await access(req, res, { ownerOnly: true });
      if (!a) return;
      const { rows } = await pool.query(
        `UPDATE projects SET name = COALESCE($1, name), description = COALESCE($2, description)
         WHERE id = $3 RETURNING *`,
        [req.body.name?.trim() ?? null, req.body.description?.trim() ?? null, a.projectId],
      );
      res.json(toProject({ ...rows[0], role: a.role }));
    }),
  );

  router.delete(
    '/:id',
    wrap(async (req, res) => {
      const a = await access(req, res, { ownerOnly: true });
      if (!a) return;
      await pool.query('DELETE FROM projects WHERE id = $1', [a.projectId]);
      req.log.info({ projectId: a.projectId }, 'projet supprimé');
      res.status(204).end();
    }),
  );

  // --- Membres ----------------------------------------------------------------
  router.post(
    '/:id/members',
    wrap(async (req, res) => {
      const a = await access(req, res, { ownerOnly: true });
      if (!a) return;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!email) return res.status(400).json({ errors: ['Adresse e-mail obligatoire'] });
      const user = await pool.query('SELECT id, email, name, created_at FROM users WHERE email = $1', [email]);
      if (!user.rows[0]) return res.status(404).json({ errors: ["Aucun compte n'utilise cette adresse"] });
      const inserted = await pool.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'member')
         ON CONFLICT DO NOTHING`,
        [a.projectId, user.rows[0].id],
      );
      if (!inserted.rowCount) return res.status(409).json({ errors: ['Cette personne fait déjà partie du projet'] });
      res.status(201).json({ ...toUser(user.rows[0]), role: 'member' });
    }),
  );

  router.delete(
    '/:id/members/:userId',
    wrap(async (req, res) => {
      const a = await access(req, res, { ownerOnly: true });
      if (!a) return;
      const userId = parseId(req.params.userId);
      if (userId === null) return res.status(400).json({ errors: ['Identifiant invalide'] });
      if (userId === req.userId) return res.status(400).json({ errors: ['Le propriétaire ne peut pas quitter son projet'] });
      const removed = await pool.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [
        a.projectId,
        userId,
      ]);
      if (!removed.rowCount) return res.status(404).json({ errors: ['Membre introuvable'] });
      await pool.query('UPDATE tasks SET assignee_id = NULL WHERE project_id = $1 AND assignee_id = $2', [
        a.projectId,
        userId,
      ]);
      res.status(204).end();
    }),
  );

  // --- Tâches du projet ------------------------------------------------------
  router.get(
    '/:id/tasks',
    wrap(async (req, res) => {
      const a = await access(req, res);
      if (!a) return;
      const params = [a.projectId];
      let where = 't.project_id = $1';
      if (STATUSES.includes(req.query.status)) {
        params.push(req.query.status);
        where += ` AND t.status = $${params.length}`;
      }
      const assigneeId = parseId(String(req.query.assigneeId ?? ''));
      if (assigneeId) {
        params.push(assigneeId);
        where += ` AND t.assignee_id = $${params.length}`;
      }
      const { rows } = await pool.query(
        `${TASK_SELECT} WHERE ${where}
         ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.due_date NULLS LAST, t.id`,
        params,
      );
      res.json(rows.map(toTask));
    }),
  );

  router.post(
    '/:id/tasks',
    wrap(async (req, res) => {
      const errors = validateTask(req.body);
      if (errors.length) return res.status(400).json({ errors });
      const a = await access(req, res);
      if (!a) return;
      const assigneeId = req.body.assigneeId ?? null;
      if (assigneeId && !(await getRole(pool, a.projectId, assigneeId))) {
        return res.status(400).json({ errors: ["La personne assignée doit être membre du projet"] });
      }
      const { rows } = await pool.query(
        `INSERT INTO tasks (project_id, title, description, status, priority, due_date, assignee_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          a.projectId,
          req.body.title.trim(),
          (req.body.description || '').trim(),
          req.body.status || 'todo',
          req.body.priority || 'medium',
          req.body.dueDate || null,
          assigneeId,
          req.userId,
        ],
      );
      const task = await pool.query(`${TASK_SELECT} WHERE t.id = $1`, [rows[0].id]);
      req.log.info({ taskId: rows[0].id, projectId: a.projectId }, 'tâche créée');
      res.status(201).location(`/api/tasks/${rows[0].id}`).json(toTask(task.rows[0]));
    }),
  );

  router.get(
    '/:id/stats',
    wrap(async (req, res) => {
      const a = await access(req, res);
      if (!a) return;
      const { rows } = await pool.query(
        `SELECT
           count(*)                                                AS total,
           count(*) FILTER (WHERE status = 'todo')                 AS todo,
           count(*) FILTER (WHERE status = 'in_progress')          AS in_progress,
           count(*) FILTER (WHERE status = 'done')                 AS done,
           count(*) FILTER (WHERE status <> 'done' AND due_date < CURRENT_DATE) AS overdue
         FROM tasks WHERE project_id = $1`,
        [a.projectId],
      );
      const r = rows[0];
      res.json({
        total: Number(r.total),
        todo: Number(r.todo),
        inProgress: Number(r.in_progress),
        done: Number(r.done),
        overdue: Number(r.overdue),
      });
    }),
  );

  return router;
}

module.exports = { projectsRouter, TASK_SELECT };
