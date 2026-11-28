'use strict';

/**
 * Stockage en mémoire des tâches.
 * Volontairement simple : le but du projet est le pipeline CI/CD, pas la persistance.
 */
class TaskStore {
  constructor() {
    this.reset();
  }

  reset() {
    this.tasks = new Map();
    this.nextId = 1;
  }

  list({ done } = {}) {
    const all = [...this.tasks.values()];
    if (done === undefined) return all;
    return all.filter((t) => t.done === done);
  }

  get(id) {
    return this.tasks.get(id) || null;
  }

  create({ title, priority = 'medium' }) {
    const task = {
      id: this.nextId++,
      title: title.trim(),
      priority,
      done: false,
      createdAt: new Date().toISOString(),
    };
    this.tasks.set(task.id, task);
    return task;
  }

  update(id, changes) {
    const task = this.tasks.get(id);
    if (!task) return null;
    const updated = { ...task, ...changes, id: task.id, createdAt: task.createdAt };
    if (typeof updated.title === 'string') updated.title = updated.title.trim();
    this.tasks.set(id, updated);
    return updated;
  }

  remove(id) {
    return this.tasks.delete(id);
  }

  stats() {
    const all = this.list();
    const done = all.filter((t) => t.done).length;
    return { total: all.length, done, pending: all.length - done };
  }
}

module.exports = { TaskStore };
