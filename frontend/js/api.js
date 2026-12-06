/**
 * Centralized API Client
 * Manages JWT headers, error interception, and JSON requests
 */

const API = {
  baseUrl: '/api',

  getToken() {
    return localStorage.getItem('ua_auth_token') || null;
  },

  setToken(token) {
    if (token) {
      localStorage.setItem('ua_auth_token', token);
    } else {
      localStorage.removeItem('ua_auth_token');
    }
  },

  getUser() {
    try {
      const u = localStorage.getItem('ua_auth_user');
      return u ? JSON.parse(u) : null;
    } catch (_) {
      return null;
    }
  },

  setUser(user) {
    if (user) {
      localStorage.setItem('ua_auth_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('ua_auth_user');
    }
  },

  async request(endpoint, options = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const token = this.getToken();

    const headers = {
      ...options.headers
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    if (!(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers
      });

      // Handle session expiration
      if (response.status === 401 && !endpoint.includes('/auth/login')) {
        this.setToken(null);
        this.setUser(null);
        showToast('Session expired. Please log in again.', 'error');
        setTimeout(() => {
          window.location.href = '/pages/login.html';
        }, 1200);
        throw new Error('Unauthorized');
      }

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.message || `Request failed with status ${response.status}`);
      }

      return data;
    } catch (err) {
      console.error(`API Error on [${options.method || 'GET'} ${endpoint}]:`, err);
      throw err;
    }
  },

  get(endpoint) {
    return this.request(endpoint, { method: 'GET' });
  },

  post(endpoint, body) {
    return this.request(endpoint, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body)
    });
  },

  put(endpoint, body) {
    return this.request(endpoint, {
      method: 'PUT',
      body: body instanceof FormData ? body : JSON.stringify(body)
    });
  },

  delete(endpoint) {
    return this.request(endpoint, { method: 'DELETE' });
  }
};
