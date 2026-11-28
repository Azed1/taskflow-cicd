'use strict';

const LABELS = { low: 'Basse', medium: 'Moyenne', high: 'Haute' };
const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) throw new Error((data.errors || ['Erreur']).join(', '));
  return data;
}

function render(tasks) {
  const list = $('tasks');
  list.replaceChildren();
  for (const task of tasks) {
    const li = document.createElement('li');
    if (task.done) li.classList.add('done');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = task.done;
    cb.addEventListener('change', () => update(task.id, { done: cb.checked }));

    const title = document.createElement('span');
    title.className = 't';
    title.textContent = task.title;

    const prio = document.createElement('span');
    prio.className = `p ${task.priority}`;
    prio.textContent = LABELS[task.priority];

    const del = document.createElement('button');
    del.textContent = 'Supprimer';
    del.addEventListener('click', () => remove(task.id));

    li.append(cb, title, prio, del);
    list.append(li);
  }
}

async function refresh() {
  const [tasks, stats] = await Promise.all([api('/api/tasks'), api('/api/stats')]);
  render(tasks);
  $('stats').textContent = `${stats.total} tâche(s) · ${stats.done} terminée(s) · ${stats.pending} en cours`;
}

async function update(id, changes) {
  await api(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(changes) });
  refresh();
}

async function remove(id) {
  await api(`/api/tasks/${id}`, { method: 'DELETE' });
  refresh();
}

$('new-task').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  try {
    await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: $('title').value, priority: $('priority').value }),
    });
    $('title').value = '';
    refresh();
  } catch (err) {
    $('error').textContent = err.message;
  }
});

api('/version').then((v) => {
  $('version').textContent = `v${v.version} · commit ${v.commit.slice(0, 7)}`;
});
refresh();
