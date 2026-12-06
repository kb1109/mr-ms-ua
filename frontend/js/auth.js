/**
 * Authentication Helper & Route Guards
 */

const Auth = {
  // Guard a dashboard page by required role
  async requireAuth(allowedRole) {
    const token = API.getToken();
    if (!token) {
      window.location.href = `/pages/login.html?redirect=${encodeURIComponent(window.location.pathname)}`;
      return null;
    }

    try {
      const res = await API.get('/auth/me');
      const user = res.user;
      API.setUser(user);

      if (allowedRole && user.role !== allowedRole && user.role !== 'admin') {
        // Redirect to appropriate dashboard if role does not match
        showToast(`Access denied for role: ${user.role}`, 'error');
        if (user.role === 'judge') window.location.href = '/pages/judge.html';
        else if (user.role === 'tabulator') window.location.href = '/pages/tabulator.html';
        else window.location.href = '/pages/admin.html';
        return null;
      }

      this.renderUserBadge(user);
      return user;
    } catch (err) {
      API.setToken(null);
      API.setUser(null);
      window.location.href = `/pages/login.html?redirect=${encodeURIComponent(window.location.pathname)}`;
      return null;
    }
  },

  renderUserBadge(user) {
    const userContainer = document.getElementById('current-user-display');
    if (userContainer) {
      userContainer.innerHTML = `
        <div style="text-align: right;">
          <div style="font-weight: 700; color: #fff;">${user.fullName}</div>
          <div style="font-size: 0.78rem; color: #F2B93B;">${user.title ? user.title + ' • ' : ''}${user.role.toUpperCase()}</div>
        </div>
        <span class="user-role-badge">${user.role}</span>
        <button id="logout-btn" class="btn btn-outline btn-sm" style="margin-left: 0.75rem;">Logout</button>
      `;

      document.getElementById('logout-btn')?.addEventListener('click', () => this.logout());
    }
  },

  async logout() {
    try {
      await API.post('/auth/logout');
    } catch (_) {}
    API.setToken(null);
    API.setUser(null);
    showToast('Logged out successfully.', 'info');
    setTimeout(() => {
      window.location.href = '/pages/login.html';
    }, 500);
  }
};
