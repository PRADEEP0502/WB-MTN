'use strict';

const BASE_URL = 'https://api.todoist.com/api/v1';

class TodoistError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function createTodoist(token) {
    async function request(method, path, body) {
        const response = await fetch(BASE_URL + path, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body && { 'Content-Type': 'application/json' }),
            },
            body: body && JSON.stringify(body),
            signal: AbortSignal.timeout(20000),
        });
        const text = await response.text();
        if (!response.ok) {
            const hint = response.status === 401 ? ' (check TODOIST_API_TOKEN in .env)' : '';
            throw new TodoistError(
                response.status,
                `Todoist error ${response.status}${hint}: ${text.slice(0, 200)}`,
            );
        }
        return text ? JSON.parse(text) : null;
    }

    async function listAll(path) {
        const items = [];
        let cursor = null;
        do {
            const query = cursor ? `${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : '';
            const page = await request('GET', path + query);
            items.push(...page.results);
            cursor = page.next_cursor;
        } while (cursor);
        return items;
    }

    return {
        listProjects: () => listAll('/projects'),
        listSections: () => listAll('/sections'),
        listCollaborators: (projectId) => listAll(`/projects/${encodeURIComponent(projectId)}/collaborators`),
        listTasks: (projectId) => listAll(`/tasks?project_id=${encodeURIComponent(projectId)}`),
        // With parentId the task becomes a sub-task, in the parent's section.
        createTask: ({ title, description, projectId, sectionId, parentId, dueDate, label, labels = [], responsibleUid }) =>
            request('POST', '/tasks', {
                content: title,
                description,
                ...(parentId ? { parent_id: parentId } : sectionId ? { section_id: sectionId } : { project_id: projectId }),
                due_date: dueDate,
                // Todoist API v1 takes assignee_id; tasks it returns show it as responsible_uid.
                ...(responsibleUid && { assignee_id: responsibleUid }),
                labels: [label, ...labels].filter(Boolean).map((l) => l.replace(/\s+/g, '_')), // Todoist labels have no spaces
            }),
        getTask: (taskId) => request('GET', `/tasks/${encodeURIComponent(taskId)}`),
        addComment: (taskId, content) => request('POST', '/comments', { task_id: taskId, content }),
        closeTask: (taskId) => request('POST', `/tasks/${encodeURIComponent(taskId)}/close`),
        updateTask: (taskId, { title, dueDate, responsibleUid }) =>
            request('POST', `/tasks/${encodeURIComponent(taskId)}`, {
                content: title,
                due_date: dueDate,
                ...(responsibleUid && { assignee_id: responsibleUid }),
            }),
        deleteTask: (taskId) => request('DELETE', `/tasks/${encodeURIComponent(taskId)}`),
    };
}

module.exports = { createTodoist };
