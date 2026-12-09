'use strict';

const STATUSES = ['todo', 'in_progress', 'done'];
const PRIORITIES = ['low', 'medium', 'high'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (b) => b !== null && typeof b === 'object' && !Array.isArray(b);

function checkString(errors, body, field, { required, max, min = 1, label = field }) {
  const value = body[field];
  if (value === undefined) {
    if (required) errors.push(`Le champ "${label}" est obligatoire`);
    return;
  }
  if (typeof value !== 'string' || value.trim().length < min) {
    errors.push(min > 1 ? `Le champ "${label}" doit contenir au moins ${min} caractères` : `Le champ "${label}" est obligatoire`);
  } else if (value.trim().length > max) {
    errors.push(`Le champ "${label}" ne doit pas dépasser ${max} caractères`);
  }
}

// Vérification d'adresse e-mail sans expression régulière (pas de risque de lenteur catastrophique)
function isEmail(value) {
  if (typeof value !== 'string' || value.length > 254 || /\s/.test(value)) return false;
  const parts = value.split('@');
  if (parts.length !== 2 || parts[0] === '') return false;
  const domain = parts[1];
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

function checkEmail(errors, body) {
  if (!isEmail(body.email)) {
    errors.push('Adresse e-mail invalide');
  }
}

function validateRegister(body) {
  if (!isObject(body)) return ['Le corps de la requête doit être un objet JSON'];
  const errors = [];
  checkEmail(errors, body);
  checkString(errors, body, 'name', { required: true, max: 100 });
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 72) {
    errors.push('Le mot de passe doit contenir entre 8 et 72 caractères');
  }
  return errors;
}

function validateLogin(body) {
  if (!isObject(body)) return ['Le corps de la requête doit être un objet JSON'];
  const errors = [];
  checkEmail(errors, body);
  if (typeof body.password !== 'string' || body.password === '') errors.push('Mot de passe obligatoire');
  return errors;
}

function validateProject(body, { partial = false } = {}) {
  if (!isObject(body)) return ['Le corps de la requête doit être un objet JSON'];
  const errors = [];
  checkString(errors, body, 'name', { required: !partial, max: 100 });
  checkString(errors, body, 'description', { required: false, max: 1000, min: 0 });
  return errors;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

function validateTask(body, { partial = false } = {}) {
  if (!isObject(body)) return ['Le corps de la requête doit être un objet JSON'];
  const errors = [];
  checkString(errors, body, 'title', { required: !partial, max: 200 });
  checkString(errors, body, 'description', { required: false, max: 2000, min: 0 });
  if (body.status !== undefined && !STATUSES.includes(body.status)) {
    errors.push(`Le champ "status" doit valoir ${STATUSES.join(', ')}`);
  }
  if (body.priority !== undefined && !PRIORITIES.includes(body.priority)) {
    errors.push(`Le champ "priority" doit valoir ${PRIORITIES.join(', ')}`);
  }
  if (body.dueDate !== undefined && body.dueDate !== null && !isValidDate(body.dueDate)) {
    errors.push('Le champ "dueDate" doit être une date AAAA-MM-JJ');
  }
  if (body.assigneeId !== undefined && body.assigneeId !== null && !(Number.isInteger(body.assigneeId) && body.assigneeId > 0)) {
    errors.push('Le champ "assigneeId" doit être un identifiant d\'utilisateur');
  }
  return errors;
}

// Identifiant numérique strictement positif présent dans l'URL
function parseId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 && String(id) === value ? id : null;
}

module.exports = {
  validateRegister,
  validateLogin,
  validateProject,
  validateTask,
  parseId,
  STATUSES,
  PRIORITIES,
};
