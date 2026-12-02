'use strict';

// Transmet les erreurs des gestionnaires asynchrones au gestionnaire d'erreurs d'Express
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const toUser = (r) => ({ id: r.id, email: r.email, name: r.name, createdAt: r.created_at });

const toProject = (r) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  ownerId: r.owner_id,
  role: r.role,
  taskCount: r.task_count === undefined ? undefined : Number(r.task_count),
  createdAt: r.created_at,
});

const formatDate = (d) => {
  if (!d) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const toTask = (r) => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  description: r.description,
  status: r.status,
  priority: r.priority,
  dueDate: formatDate(r.due_date),
  assigneeId: r.assignee_id,
  assigneeName: r.assignee_name || null,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// Rôle de l'utilisateur dans le projet : 'owner', 'member' ou null s'il n'en fait pas partie
async function getRole(pool, projectId, userId) {
  const { rows } = await pool.query('SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2', [
    projectId,
    userId,
  ]);
  return rows[0] ? rows[0].role : null;
}

module.exports = { wrap, toUser, toProject, toTask, getRole };
