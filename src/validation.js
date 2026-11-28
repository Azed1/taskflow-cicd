'use strict';

const PRIORITIES = ['low', 'medium', 'high'];
const MAX_TITLE = 200;

function validateTask(body, { partial = false } = {}) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Le corps de la requête doit être un objet JSON'];
  }

  if (!partial || body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim() === '') {
      errors.push('Le champ "title" est obligatoire');
    } else if (body.title.trim().length > MAX_TITLE) {
      errors.push(`Le champ "title" ne doit pas dépasser ${MAX_TITLE} caractères`);
    }
  }

  if (body.priority !== undefined && !PRIORITIES.includes(body.priority)) {
    errors.push(`Le champ "priority" doit valoir ${PRIORITIES.join(', ')}`);
  }

  if (body.done !== undefined && typeof body.done !== 'boolean') {
    errors.push('Le champ "done" doit être un booléen');
  }

  return errors;
}

module.exports = { validateTask, PRIORITIES, MAX_TITLE };
