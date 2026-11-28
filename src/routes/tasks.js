'use strict';

const express = require('express');
const { validateTask } = require('../validation');

function tasksRouter(store) {
  const router = express.Router();

  const parseId = (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1 || String(id) !== req.params.id) {
      res.status(400).json({ errors: ['Identifiant invalide'] });
      return null;
    }
    return id;
  };

  router.get('/', (req, res) => {
    let done;
    if (req.query.done === 'true') done = true;
    else if (req.query.done === 'false') done = false;
    res.json(store.list({ done }));
  });

  router.get('/:id', (req, res) => {
    const id = parseId(req, res);
    if (id === null) return;
    const task = store.get(id);
    if (!task) return res.status(404).json({ errors: ['Tâche introuvable'] });
    res.json(task);
  });

  router.post('/', (req, res) => {
    const errors = validateTask(req.body);
    if (errors.length) return res.status(400).json({ errors });
    const task = store.create(req.body);
    req.log.info({ taskId: task.id }, 'tâche créée');
    res.status(201).location(`/api/tasks/${task.id}`).json(task);
  });

  router.patch('/:id', (req, res) => {
    const id = parseId(req, res);
    if (id === null) return;
    const errors = validateTask(req.body, { partial: true });
    if (errors.length) return res.status(400).json({ errors });
    const { title, priority, done } = req.body;
    const changes = Object.fromEntries(
      Object.entries({ title, priority, done }).filter(([, v]) => v !== undefined),
    );
    const task = store.update(id, changes);
    if (!task) return res.status(404).json({ errors: ['Tâche introuvable'] });
    res.json(task);
  });

  router.delete('/:id', (req, res) => {
    const id = parseId(req, res);
    if (id === null) return;
    if (!store.remove(id)) return res.status(404).json({ errors: ['Tâche introuvable'] });
    req.log.info({ taskId: id }, 'tâche supprimée');
    res.status(204).end();
  });

  return router;
}

module.exports = { tasksRouter };
