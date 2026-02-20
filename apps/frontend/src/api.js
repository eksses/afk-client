const API_BASE = '/api';

async function request(path, options = {}) {
    const token = localStorage.getItem('token');
    const headers = {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...options.headers,
    };

    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const data = await res.json();

    if (!res.ok) {
        throw new Error(data.error || 'Request failed');
    }

    return data;
}

export const api = {
    // Auth
    login: (username, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
    register: (username, password, email) => request('/auth/register', { method: 'POST', body: JSON.stringify({ username, password, email }) }),
    getMe: () => request('/auth/me'),

    // Bots
    getBots: () => request('/bots'),
    getBot: (id) => request(`/bots/${id}`),
    createBot: (data) => request('/bots', { method: 'POST', body: JSON.stringify(data) }),
    updateBot: (id, data) => request(`/bots/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteBot: (id) => request(`/bots/${id}`, { method: 'DELETE' }),
    startBot: (id) => request(`/bots/${id}/start`, { method: 'POST' }),
    stopBot: (id) => request(`/bots/${id}/stop`, { method: 'POST' }),
    sendChat: (id, message) => request(`/bots/${id}/chat`, { method: 'POST', body: JSON.stringify({ message }) }),
    goto: (id, x, y, z) => request(`/bots/${id}/goto`, { method: 'POST', body: JSON.stringify({ x, y, z }) }),
    follow: (id, player) => request(`/bots/${id}/follow`, { method: 'POST', body: JSON.stringify({ player }) }),
    toggleBehavior: (id, behavior, enabled, config) => request(`/bots/${id}/behavior`, { method: 'POST', body: JSON.stringify({ behavior, enabled, config }) }),

    // Admin
    getTiers: () => request('/admin/tiers'),
    createTier: (data) => request('/admin/tiers', { method: 'POST', body: JSON.stringify(data) }),
    updateTier: (id, data) => request(`/admin/tiers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteTier: (id) => request(`/admin/tiers/${id}`, { method: 'DELETE' }),
    getUsers: () => request('/admin/users'),
    updateUser: (id, data) => request(`/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteUser: (id) => request(`/admin/users/${id}`, { method: 'DELETE' }),
    getStats: () => request('/admin/stats'),

    // Proxies
    getProxies: () => request('/admin/proxies'),
    createProxy: (data) => request('/proxies', { method: 'POST', body: JSON.stringify(data) }),
    deleteProxy: (id) => request(`/proxies/${id}`, { method: 'DELETE' }),
};
