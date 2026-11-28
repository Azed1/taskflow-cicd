'use strict';

const { TaskStore } = require('../src/store');
const { validateTask } = require('../src/validation');

describe('TaskStore', () => {
  test('incrémente les identifiants', () => {
    const s = new TaskStore();
    expect(s.create({ title: 'a' }).id).toBe(1);
    expect(s.create({ title: 'b' }).id).toBe(2);
  });

  test('update renvoie null si absente', () => {
    expect(new TaskStore().update(1, { done: true })).toBeNull();
  });

  test('reset vide le store', () => {
    const s = new TaskStore();
    s.create({ title: 'a' });
    s.reset();
    expect(s.list()).toEqual([]);
    expect(s.create({ title: 'b' }).id).toBe(1);
  });
});

describe('validateTask', () => {
  test('accepte une tâche valide', () => {
    expect(validateTask({ title: 'ok', priority: 'low', done: false })).toEqual([]);
  });

  test('mode partiel : title optionnel', () => {
    expect(validateTask({ done: true }, { partial: true })).toEqual([]);
  });

  test('rejette null', () => {
    expect(validateTask(null)).toHaveLength(1);
  });
});
