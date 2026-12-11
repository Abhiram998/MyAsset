/**
 * MyAsset — Shared Frontend Core Utilities (core.js)
 * Provides CSRF-aware fetch, safe HTML escaping, toast notifications, and auth redirect handling.
 */
(function () {
  'use strict';

  function getCookie(name) {
    const prefix = name + '=';
    const parts = document.cookie ? document.cookie.split(';') : [];
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i].trim();
      if (c.startsWith(prefix)) {
        return decodeURIComponent(c.slice(prefix.length));
      }
    }
    return '';
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, function (c) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c];
    });
  }

  function showToast(message, type) {
    const kind = type || 'info';
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.style.cssText = 'position:fixed;bottom:24px;right:24px;display:flex;flex-direction:column;gap:10px;z-index:9999;';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    const bgColors = { info: '#17201F', success: '#005B4F', error: '#D32F2F', warning: '#F57C00' };
    toast.style.cssText =
      'background:' + (bgColors[kind] || bgColors.info) +
      ';color:#fff;padding:12px 20px;border-radius:8px;font-family:Inter,sans-serif;font-size:14px;font-weight:500;' +
      'box-shadow:0 4px 12px rgba(0,0,0,0.15);opacity:0;transform:translateY(20px);transition:opacity 0.3s ease, transform 0.3s ease;';
    toast.textContent = String(message || '');
    container.appendChild(toast);

    requestAnimationFrame(function () {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });

    setTimeout(function () {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(20px)';
      setTimeout(function () { toast.remove(); }, 300);
    }, 4000);
  }

  function getRoleLabel(roleName) {
    const key = String(roleName || '').toUpperCase();
    const labels = window.currentUser && window.currentUser.role_labels;
    if (labels && labels[key]) return labels[key];
    return key.toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }) || 'User';
  }

  function getLandingPage(roleName) {
    const key = String(roleName || '').toUpperCase();
    if (key === 'FIELD WORKER') return '/pages/field.html';
    if (key === 'MAINTENANCE STAFF') return '/pages/maintenance.html';
    if (key === 'SITE / CREW SUPERVISOR') return '/pages/locations.html';
    return '/pages/overview.html';
  }

  window.MyAsset = {
    escapeHtml: escapeHtml,
    getCsrfToken: function () { return getCookie('csrf_token'); },
    getRoleLabel: getRoleLabel,
    getLandingPage: getLandingPage,
    showToast: showToast
  };
  window.showToast = showToast;
  window.escapeHtml = escapeHtml;

  // Wrap global fetch once so all state-changing API calls attach CSRF token & handle 401 consistently
  if (!window.__myAssetFetchWrapped) {
    window.__myAssetFetchWrapped = true;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const opts = init ? Object.assign({}, init) : {};
      const method = (opts.method || 'GET').toUpperCase();
      const url = typeof input === 'string' ? input : (input && input.url) || '';

      if (!opts.credentials) {
        opts.credentials = 'same-origin';
      }

      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && url.indexOf('/api/') !== -1) {
        const csrf = getCookie('csrf_token');
        const headers = new Headers(opts.headers || {});
        if (csrf && !headers.has('X-CSRF-Token')) {
          headers.set('X-CSRF-Token', csrf);
        }
        opts.headers = headers;
      }

      const response = await originalFetch(input, opts);
      if (response.status === 401 && !window.location.pathname.includes('login.html')) {
        window.currentUser = null;
        window.location.href = '/pages/login.html';
      }
      return response;
    };
  }
})();
