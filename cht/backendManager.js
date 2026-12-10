// ── Tournament Manager — Backend API Manager ──
// Appelé depuis popup.js pour toutes les requêtes backend

const TM_API = (() => {
  function getBackendUrl() {
    return localStorage.getItem("tm_backend_url") || "https://e65cf8d9-a308-4a03-9b9c-30a66ebda36b-00-1znijhx3bc0ti.worf.replit.dev";
  }
  function getToken() {
    return localStorage.getItem("tm_token") || null;
  }
  async function call(method, path, body) {
    const url = getBackendUrl() + path;
    const token = getToken();
    const opts = {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { "x-tourn-token": token } : {}) },
    };
    if (body && method !== "GET") opts.body = JSON.stringify(body);
    const res = await fetch(url, opts);
    return res.json();
  }
  return {
    getBackendUrl,
    login: (identifier, password) => call("POST", "/api/tourn/login", { identifier, password }),
    logout: () => call("POST", "/api/tourn/logout"),
    me: () => call("GET", "/api/tourn/me"),
    sendRequest: (data) => call("POST", "/api/tourn/request", data),
    checkRequest: (id) => call("GET", `/api/tourn/request/${id}`),
    // Admin
    admin: {
      stats: () => call("GET", "/api/tourn/admin/stats"),
      requests: (status) => call("GET", "/api/tourn/admin/requests" + (status ? `?status=${status}` : "")),
      acceptRequest: (id, role) => call("PUT", `/api/tourn/admin/requests/${id}/accept`, { role }),
      rejectRequest: (id, message) => call("PUT", `/api/tourn/admin/requests/${id}/reject`, { message }),
      deleteRequest: (id) => call("DELETE", `/api/tourn/admin/requests/${id}`),
      users: (q) => call("GET", "/api/tourn/admin/users" + (q ? `?q=${encodeURIComponent(q)}` : "")),
      banUser: (id, reason) => call("PUT", `/api/tourn/admin/users/${id}/ban`, { reason }),
      unbanUser: (id) => call("PUT", `/api/tourn/admin/users/${id}/unban`),
      deleteUser: (id) => call("DELETE", `/api/tourn/admin/users/${id}`),
      changeRole: (id, role) => call("PUT", `/api/tourn/admin/users/${id}/role`, { role }),
      resetPassword: (id, newPassword) => call("PUT", `/api/tourn/admin/users/${id}/reset-password`, { newPassword }),
      logs: () => call("GET", "/api/tourn/admin/logs"),
      createUser: (data) => call("POST", "/api/tourn/admin/users", data),
    }
  };
})();
