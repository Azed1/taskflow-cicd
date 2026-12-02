'use strict';

const express = require('express');
const { validateTask, parseId } = require('../validation');
const { wrap, toTask, getRole } = require('./helpers');
const { TASK_SELECT } = require('./projects');

// Routes d'une tâche précise : /api/tasks/:id
function tasksRouter({ pool }) {
  const router = express.Router();

  // Charge la tâche si l'utilisateur est membre de son projet ; sinon répond 400/404
  async function load(req, res) {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ errors: ['Identifiant invalide'] });
      return null;
    }
    const { rows } = await pool.query(`${TASK_SELECT} WHERE t.id = $1`, [id]);
    if (!rows[0] || !(await getRole(pool, rows[0].project_id, req.userId))) {
      res.status(404).json({ errors: ['Tâche introuvable'] });
      return null;
    }
    return rows[0];
  }

  router.get(
    '/:id',
    wrap(async (req, res) => {
      const task = await load(req, res);
      if (task) res.json(toTask(task));
    }),
  );

  router.patch(
    '/:id',
    wrap(async (req, res) => {
      const errors = validateTask(req.body, { partial: true });
      if (errors.length) return res.status(400).json({ errors });
      const task = await load(req, res);
      if (!task) return;

      const { assigneeId } = req.body;
      if (assigneeId && !(await getRole(pool, task.project_id, assigneeId))) {
        return res.status(400).json({ errors: ['La personne assignée doit être membre du projet'] });
      }

      // Seuls les champs présents dans la requête sont modifiés
      const columns = {
        title: req.body.title?.trim(),
        description: req.body.description?.trim(),
        status: req.body.status,
        priority: req.body.priority,
        due_date: req.body.dueDate,
        assignee_id: assigneeId,
      };
      const sets = [];
      const params = [];
      for (const [column, value] of Object.entries(columns)) {
        if (value === undefined) continue;
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
      if (sets.length) {
        params.push(task.id);
        await pool.query(`UPDATE tasks SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
      }
      const { rows } = await pool.query(`${TASK_SELECT} WHERE t.id = $1`, [task.id]);
      res.json(toTask(rows[0]));
    }),
  );

  router.delete(
    '/:id',
    wrap(async (req, res) => {
      const task = await load(req, res);
      if (!task) return;
      await pool.query('DELETE FROM tasks WHERE id = $1', [task.id]);
      req.log.info({ taskId: task.id }, 'tâche supprimée');
      res.status(204).end();
    }),
  );

  return router;
}

module.exports = { tasksRouter };
