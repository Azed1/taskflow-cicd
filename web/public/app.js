'use strict';

// Interface TaskFlow : aucun innerHTML (protection XSS), tout passe par l'API REST.

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'taskflow-token';
const STATUS_LABELS = { todo: 'À faire', in_progress: 'En cours', done: 'Terminé' };
const PRIORITY_LABELS = { low: 'Basse', medium: 'Moyenne', high: 'Haute' };

const state = { token: null, user: null, projects: [], project: null, registerMode: false };

// Crée un élément DOM avec ses attributs et ses enfants (texte ou éléments)
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function readToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function saveToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // stockage indisponible : la session ne survivra pas au rechargement
  }
}

// Identifiant d'URL : uniquement un entier positif (empêche de détourner l'adresse de l'API)
function num(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Identifiant invalide');
  return n;
}

// Seules les routes de l'API de TaskFlow (même origine) peuvent être appelées
const ROUTE_RE = /^\/(?:version|api\/(?:auth\/(?:login|register|me)|projects(?:\/\d{1,12}(?:\/(?:tasks|stats|members(?:\/\d{1,12})?))?)?|tasks\/\d{1,12}))$/;

async function api(path, { method = 'GET', body } = {}) {
  if (!ROUTE_RE.test(path)) throw new Error('Route non autorisée');
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401 && state.token) {
    logout();
    throw new Error('Session expirée, reconnectez-vous');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.errors || ['Erreur inattendue']).join(' · '));
  return data;
}

function showError(id, err) {
  $(id).textContent = err ? err.message : '';
}

// --- Authentification -------------------------------------------------------
function setRegisterMode(on) {
  state.registerMode = on;
  $('auth-title').textContent = on ? 'Créer un compte' : 'Connexion';
  $('auth-submit').textContent = on ? 'Créer mon compte' : 'Se connecter';
  $('auth-switch').textContent = on ? "J'ai déjà un compte : me connecter" : 'Pas encore de compte ? Créer un compte';
  $('name-field').hidden = !on;
  $('auth-name').required = on;
  $('auth-password').autocomplete = on ? 'new-password' : 'current-password';
  showError('auth-error', null);
}

async function submitAuth(event) {
  event.preventDefault();
  const body = { email: $('auth-email').value, password: $('auth-password').value };
  if (state.registerMode) body.name = $('auth-name').value;
  try {
    const data = await api(state.registerMode ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
    state.token = data.token;
    state.user = data.user;
    saveToken(data.token);
    $('auth-form').reset();
    await enterApp();
  } catch (err) {
    showError('auth-error', err);
  }
}

function logout() {
  state.token = null;
  state.user = null;
  state.project = null;
  saveToken(null);
  $('app-view').hidden = true;
  $('session').hidden = true;
  $('auth-view').hidden = false;
}

async function enterApp() {
  $('auth-view').hidden = true;
  $('app-view').hidden = false;
  $('session').hidden = false;
  $('user-name').textContent = state.user.name;
  await loadProjects();
}

// --- Projets ----------------------------------------------------------------
async function loadProjects(selectId) {
  state.projects = await api('/api/projects');
  const list = $('projects');
  list.replaceChildren(
    ...state.projects.map((p) =>
      el(
        'li',
        {},
        el(
          'button',
          {
            type: 'button',
            class: 'project',
            'data-id': String(p.id),
            onclick: () => openProject(p.id),
          },
          el('span', {}, p.name),
          el('span', { class: 'count' }, String(p.taskCount)),
        ),
      ),
    ),
  );
  const target = selectId || (state.project && state.project.id);
  if (target) await openProject(target);
  else if (state.projects[0]) await openProject(state.projects[0].id);
  else {
    $('project').hidden = true;
    $('empty').hidden = false;
  }
}

async function createProject(event) {
  event.preventDefault();
  try {
    const p = await api('/api/projects', { method: 'POST', body: { name: $('project-name').value } });
    $('project-form').reset();
    await loadProjects(p.id);
  } catch (err) {
    alert(err.message);
  }
}

async function openProject(id) {
  const project = await api(`/api/projects/${num(id)}`);
  state.project = project;
  $('empty').hidden = true;
  $('project').hidden = false;
  $('project-title').textContent = project.name;
  const isOwner = project.role === 'owner';
  $('delete-project').hidden = !isOwner;
  $('member-form').hidden = !isOwner;
  for (const btn of document.querySelectorAll('#projects .project')) {
    btn.classList.toggle('active', btn.dataset.id === String(project.id));
  }
  renderMembers();
  await Promise.all([loadTasks(), loadStats()]);
}

async function deleteProject() {
  if (!confirm(`Supprimer le projet « ${state.project.name} » et toutes ses tâches ?`)) return;
  await api(`/api/projects/${num(state.project.id)}`, { method: 'DELETE' });
  state.project = null;
  await loadProjects();
}

async function loadStats() {
  const s = await api(`/api/projects/${num(state.project.id)}/stats`);
  const parts = [`${s.total} tâche(s)`, `${s.done} terminée(s)`];
  if (s.overdue) parts.push(`${s.overdue} en retard`);
  $('project-stats').textContent = parts.join(' · ');
}

// --- Membres ----------------------------------------------------------------
function renderMembers() {
  const { members, role } = state.project;
  $('members').replaceChildren(
    ...members.map((m) =>
      el(
        'li',
        { class: 'member' },
        el('span', {}, `${m.name} `),
        el('span', { class: 'muted' }, `${m.email}${m.role === 'owner' ? ' · propriétaire' : ''}`),
        role === 'owner' && m.role !== 'owner'
          ? el('button', { type: 'button', class: 'link-danger', onclick: () => removeMember(m) }, 'Retirer')
          : '',
      ),
    ),
  );
  $('task-assignee').replaceChildren(
    el('option', { value: '' }, 'Personne'),
    ...members.map((m) => el('option', { value: String(m.id) }, m.name)),
  );
}

async function addMember(event) {
  event.preventDefault();
  try {
    await api(`/api/projects/${num(state.project.id)}/members`, { method: 'POST', body: { email: $('member-email').value } });
    $('member-form').reset();
    showError('error', null);
    await openProject(state.project.id);
  } catch (err) {
    showError('error', err);
  }
}

async function removeMember(member) {
  if (!confirm(`Retirer ${member.name} du projet ?`)) return;
  await api(`/api/projects/${num(state.project.id)}/members/${num(member.id)}`, { method: 'DELETE' });
  await openProject(state.project.id);
}

// --- Tâches -----------------------------------------------------------------
function taskItem(task) {
  const overdue = task.dueDate && task.status !== 'done' && task.dueDate < new Date().toISOString().slice(0, 10);
  const statusSelect = el(
    'select',
    { 'aria-label': 'Statut', onchange: (e) => updateTask(task, { status: e.target.value }) },
    ...Object.entries(STATUS_LABELS).map(([value, label]) =>
      el('option', { value, selected: value === task.status ? 'selected' : false }, label),
    ),
  );
  return el(
    'li',
    { class: `task ${task.status}` },
    el('div', { class: 'task-title' }, task.title),
    el(
      'div',
      { class: 'task-meta' },
      el('span', { class: `p ${task.priority}` }, PRIORITY_LABELS[task.priority]),
      task.dueDate ? el('span', { class: overdue ? 'due overdue' : 'due' }, `échéance ${task.dueDate}`) : '',
      el('span', { class: 'muted' }, task.assigneeName ? `→ ${task.assigneeName}` : 'non assignée'),
    ),
    el(
      'div',
      { class: 'task-actions' },
      statusSelect,
      el('button', { type: 'button', class: 'link-danger', onclick: () => deleteTask(task) }, 'Supprimer'),
    ),
  );
}

async function loadTasks() {
  const tasks = await api(`/api/projects/${num(state.project.id)}/tasks`);
  for (const status of Object.keys(STATUS_LABELS)) {
    $(`col-${status}`).replaceChildren(...tasks.filter((t) => t.status === status).map(taskItem));
  }
}

// Recharge la liste des projets (compteurs) et le projet ouvert (tâches, statistiques)
async function refreshProject() {
  await loadProjects();
}

async function createTask(event) {
  event.preventDefault();
  const body = { title: $('task-title').value, priority: $('task-priority').value };
  if ($('task-due').value) body.dueDate = $('task-due').value;
  if ($('task-assignee').value) body.assigneeId = Number($('task-assignee').value);
  try {
    await api(`/api/projects/${num(state.project.id)}/tasks`, { method: 'POST', body });
    $('task-form').reset();
    showError('error', null);
    await refreshProject();
  } catch (err) {
    showError('error', err);
  }
}

async function updateTask(task, changes) {
  try {
    await api(`/api/tasks/${num(task.id)}`, { method: 'PATCH', body: changes });
    await refreshProject();
  } catch (err) {
    showError('error', err);
  }
}

async function deleteTask(task) {
  try {
    await api(`/api/tasks/${num(task.id)}`, { method: 'DELETE' });
    await refreshProject();
  } catch (err) {
    showError('error', err);
  }
}

// --- Démarrage --------------------------------------------------------------
async function loadVersion() {
  try {
    const v = await api('/version');
    $('version').textContent = `v${v.version} · commit ${String(v.commit).slice(0, 7)} · ${v.environment}`;
  } catch {
    $('version').textContent = '';
  }
}

async function start() {
  $('auth-form').addEventListener('submit', submitAuth);
  $('auth-switch').addEventListener('click', (e) => {
    e.preventDefault();
    setRegisterMode(!state.registerMode);
  });
  $('logout').addEventListener('click', logout);
  $('project-form').addEventListener('submit', createProject);
  $('task-form').addEventListener('submit', createTask);
  $('member-form').addEventListener('submit', addMember);
  $('delete-project').addEventListener('click', deleteProject);
  void loadVersion();

  state.token = readToken();
  if (state.token) {
    try {
      state.user = await api('/api/auth/me');
      await enterApp();
      return;
    } catch {
      logout();
    }
  }
  logout();
}

start().catch(() => logout());
