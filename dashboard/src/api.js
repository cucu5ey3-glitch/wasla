// API wrapper for frontend - connects to dashboard-server proxy (port 3000) which forwards to backend (port 3001)
class WhatsAppBotAPI {
  static getToken() { return localStorage.getItem('dash_token') || ''; }
  static getUser() { 
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  }
  static getHeaders() {
    const h = { 'Content-Type': 'application/json' };
    const t = this.getToken();
    if (t) h['Authorization'] = `Bearer ${t}`;
    return h;
  }
  static async request(endpoint, options = {}) {
    try {
      const res = await fetch('/api' + endpoint, { ...options, headers: { ...this.getHeaders(), ...options.headers } });
      return await res.json();
    } catch (error) {
      return { error: 'فشل في الاتصال بالخادم' };
    }
  }

  // Auth
  static async register(data) { return this.request('/auth/register', { method: 'POST', body: JSON.stringify(data) }); }
  static async login(data) { return this.request('/auth/login', { method: 'POST', body: JSON.stringify(data) }); }
  static async me() { return this.request('/auth/me'); }
  static async logout() { return this.request('/auth/logout', { method: 'POST' }); }

  // Sessions
  static async getSessionStatus() { return this.request('/sessions/status'); }
  static async getQR() { return this.request('/sessions/qr'); }
  static async startSession() { return this.request('/sessions/start', { method: 'POST', body: JSON.stringify({}) }); }
  static async stopSession() { return this.request('/sessions/stop', { method: 'POST', body: JSON.stringify({}) }); }
  static async restartSession() { return this.request('/sessions/restart', { method: 'POST', body: JSON.stringify({}) }); }
  static async logoutSession() { return this.request('/sessions/logout', { method: 'POST', body: JSON.stringify({}) }); }
  static async getAllSessions() { return this.request('/sessions'); }

  // Admin: control ANY user's session (requires admin role).
  static async adminStartSession(userId) { return this.request('/admin/sessions/' + userId + '/start', { method: 'POST', body: JSON.stringify({}) }); }
  static async adminStopSession(userId) { return this.request('/admin/sessions/' + userId + '/stop', { method: 'POST', body: JSON.stringify({}) }); }
  static async adminRestartSession(userId) { return this.request('/admin/sessions/' + userId + '/restart', { method: 'POST', body: JSON.stringify({}) }); }
  static async adminLogoutSession(userId) { return this.request('/admin/sessions/' + userId + '/logout', { method: 'POST', body: JSON.stringify({}) }); }
  static async adminToggleAdmin(userId, makeAdmin) { return this.request('/admin/users/toggle-admin', { method: 'POST', body: JSON.stringify({ userId, isAdmin: makeAdmin }) }); }
  static async requestPairingCode(phone) { return this.request('/sessions/pairing-code', { method: 'POST', body: JSON.stringify({ phone }) }); }

  // Dashboard
  static async getDashboard() { return this.request('/status'); }
  static async getStats() { return this.request('/stats'); }
  static async getActivities(limit = 50) { return this.request('/activities?limit=' + limit); }
  static async getMessages(limit = 100) { return this.request('/messages?limit=' + limit); }
  static async getUsers(limit = 500) { return this.request('/users?limit=' + limit); }
  static async getUser(jid) { return this.request('/user?jid=' + encodeURIComponent(jid)); }
  static async getUserMessages(jid, limit = 100) { return this.request('/user/messages?jid=' + encodeURIComponent(jid) + '&limit=' + limit); }
  static async blockUser(jid) { return this.request('/users/block?jid=' + encodeURIComponent(jid)); }
  static async unblockUser(jid) { return this.request('/users/unblock?jid=' + encodeURIComponent(jid)); }

  // Chat Presence (Auto-Pause / Auto-Resume)
  static async setChatActive(jid) { return this.request('/chat/presence', { method: 'POST', body: JSON.stringify({ jid }) }); }
  static async clearChatActive(jid) { return this.request('/chat/presence', { method: 'DELETE', body: JSON.stringify({ jid }) }); }
  static async getChatActive()   { return this.request('/chat/presence'); }

  // Admin
  static async isAdmin() {
    const u = this.getUser();
    return !!u.isAdmin;
  }
}
window.WhatsAppBotAPI = WhatsAppBotAPI;