/**
 * MyAsset — Global Application Shell (shell.js)
 * Renders the single, shared navigation sidebar into #appSidebar on every page,
 * wires the mobile drawer, verifies the session, and fills in the signed-in user.
 */
(function () {
  'use strict';

  const NAVIGATION_CONFIG = [
    {
      section: 'MAIN',
      items: [
        {
          id: 'overview',
          label: 'Overview',
          path: 'overview.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']
        },
        {
          id: 'field',
          label: 'Field Portal',
          path: 'field.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line></svg>',
          roles: ['FIELD WORKER']
        },
        {
          id: 'activity',
          label: 'Activity',
          path: 'activity.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        },
        {
          id: 'alerts',
          label: 'Alerts',
          path: 'alerts.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']
        },
        {
          id: 'notifications',
          label: 'Notifications',
          path: 'notifications.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16v12H5.17L4 17.17V4z"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF', 'FIELD WORKER']
        }
      ]
    },
    {
      section: 'MANAGE',
      items: [
        {
          id: 'assets',
          label: 'Assets',
          path: 'assets.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'FIELD WORKER']
        },
        {
          id: 'employees',
          label: 'Employees',
          path: 'employees.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        },
        {
          id: 'work-orders',
          label: 'Work Orders',
          path: 'work-orders.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']
        },
        {
          id: 'assignments',
          label: 'Assignments',
          path: 'assignments.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        },
        {
          id: 'checked-out',
          label: 'Checked Out',
          path: 'assignments.html?filter=checked-out',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        },
        {
          id: 'locations',
          label: 'Locations',
          path: 'locations.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        },
        {
          id: 'maintenance',
          label: 'Maintenance',
          path: 'maintenance.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']
        },
        {
          id: 'transfers',
          label: 'Transfers',
          path: 'transfers.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']
        },
        {
          id: 'ble-monitoring',
          label: 'BLE Gateways',
          path: 'ble-monitoring.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12.55a11 11 0 0 1 14.08 0"></path><path d="M1.42 9a16 16 0 0 1 21.16 0"></path><path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path><line x1="12" y1="20" x2="12.01" y2="20"></line></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']
        },
        {
          id: 'requests',
          label: 'Requests',
          path: 'requests.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF', 'SITE / CREW SUPERVISOR']
        }
      ]
    },
    {
      section: 'INSIGHTS',
      items: [
        {
          id: 'reports',
          label: 'Reports',
          path: 'reports.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>',
          roles: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']
        }
      ]
    },
    {
      section: 'SYSTEM',
      items: [
        {
          id: 'admin',
          label: 'Administration',
          path: 'admin.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>',
          roles: ['ADMIN']
        },
        {
          id: 'settings',
          label: 'Settings',
          path: 'settings.html',
          icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>',
          roles: ['ADMIN']
        }
      ]
    }
  ];

  function esc(v) {
    if (window.MyAsset && window.MyAsset.escapeHtml) return window.MyAsset.escapeHtml(v);
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getActiveId() {
    const page = window.location.pathname.split('/').pop() || 'overview.html';
    const search = window.location.search;
    if (page === 'admin.html') return 'admin';
    if (page === 'assignments.html' && search.includes('filter=checked-out')) return 'checked-out';
    if (page === 'assignments.html') return 'assignments';
    if (page === 'asset-details.html') return 'assets';

    for (const group of NAVIGATION_CONFIG) {
      for (const item of group.items) {
        if (item.path.split('?')[0] === page) return item.id;
      }
    }
    return 'overview';
  }

  function renderSidebar() {
    const activeId = getActiveId();
    const userRole = window.currentUser ? (window.currentUser.role_name || window.currentUser.role || '').toUpperCase() : '';
    const landing = window.MyAsset && window.MyAsset.getLandingPage ? window.MyAsset.getLandingPage(userRole) : 'overview.html';
    let html = '<div class="app-brand" data-href="' + esc(landing) + '" role="link" tabindex="0" aria-label="MyAsset Pro — Home">' +
      '<div class="app-brand-icon" aria-hidden="true">⚡</div>' +
      '<span class="app-brand-text">MyAsset Pro</span>' +
      '</div><nav class="app-nav" aria-label="Primary">';

    NAVIGATION_CONFIG.forEach(function (group) {
      let groupItemsHtml = '';
      group.items.forEach(function (item) {
        if (!item.roles || item.roles.includes(userRole)) {
          const isActive = item.id === activeId;
          groupItemsHtml += '<a href="' + item.path + '" class="app-nav-link' + (isActive ? ' active' : '') + '" title="' + esc(item.label) + '"' + (isActive ? ' aria-current="page"' : '') + '>' +
            '<span class="app-nav-link-content">' + item.icon + '<span class="app-nav-label">' + esc(item.label) + '</span></span></a>';
        }
      });
      if (groupItemsHtml) {
        html += '<div class="app-nav-group"><div class="app-nav-title">' + esc(group.section) + '</div>' + groupItemsHtml + '</div>';
      }
    });

    html += '</nav>';
    return html;
  }

  function setupDrawer(sidebar) {
    const menuBtn = document.getElementById('appMenuBtn');
    let scrim = document.getElementById('appScrim');
    if (!scrim) {
      scrim = document.createElement('div');
      scrim.className = 'app-scrim';
      scrim.id = 'appScrim';
      sidebar.parentNode.insertBefore(scrim, sidebar.nextSibling);
    }

    function setOpen(open) {
      sidebar.classList.toggle('is-open', open);
      scrim.classList.toggle('is-visible', open);
      document.body.classList.toggle('nav-open', open);
      if (menuBtn) {
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        menuBtn.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      }
    }

    if (menuBtn) {
      menuBtn.setAttribute('aria-controls', 'appSidebar');
      menuBtn.setAttribute('aria-expanded', 'false');
      menuBtn.addEventListener('click', function () { setOpen(!sidebar.classList.contains('is-open')); });
    }
    scrim.addEventListener('click', function () { setOpen(false); });
    sidebar.addEventListener('click', function (e) {
      if (e.target.closest('a.app-nav-link')) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && sidebar.classList.contains('is-open')) {
        setOpen(false);
        if (menuBtn) menuBtn.focus();
      }
    });
    window.matchMedia('(min-width: 768px)').addEventListener('change', function (e) {
      if (e.matches) setOpen(false);
    });
  }

  function titleCase(str) {
    return String(str || '').toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
  }

  function initialsOf(str) {
    const words = String(str || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  function renderUser(user) {
    const chip = document.getElementById('appUser');
    if (!chip || !user) return;
    const role = user.role_name || user.role || '';
    const label = (window.MyAsset && window.MyAsset.getRoleLabel) ? window.MyAsset.getRoleLabel(role) : (titleCase(role) || 'Signed in');
    const avatar = chip.querySelector('.app-avatar');
    const name = chip.querySelector('.app-user-name');
    if (avatar) avatar.textContent = initialsOf(role);
    if (name) name.textContent = label;
    chip.title = label;
    chip.hidden = false;

    let dropdown = chip.querySelector('.app-user-dropdown');
    if (!dropdown) {
      dropdown = document.createElement('div');
      dropdown.className = 'app-user-dropdown';
      chip.appendChild(dropdown);

      chip.addEventListener('click', function (e) {
        dropdown.classList.toggle('is-open');
        e.stopPropagation();
      });
      document.addEventListener('click', function () {
        dropdown.classList.remove('is-open');
      });
    }

    const canSeeSettings = role.toUpperCase() === 'ADMIN';
    dropdown.innerHTML =
      '<div class="dropdown-header">' +
      '<div class="dropdown-header-name">' + esc(user.first_name || 'User') + ' ' + esc(user.last_name || '') + '</div>' +
      '<div class="dropdown-header-email">' + esc(user.email) + '</div>' +
      '</div>' +
      (canSeeSettings ? '<div class="dropdown-item" data-user-action="settings">Settings</div>' : '') +
      '<div class="dropdown-item text-danger" id="logoutBtn">Log out</div>';
    const settingsItem = dropdown.querySelector('[data-user-action="settings"]');
    if (settingsItem) {
      settingsItem.addEventListener('click', function (e) {
        e.stopPropagation();
        window.location.href = 'settings.html';
      });
    }
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function (e) {
        e.stopPropagation();
        try {
          await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
        } catch (_) {}
        window.currentUser = null;
        window.showToast('Signed out successfully', 'success');
        setTimeout(function () { window.location.href = '/pages/login.html'; }, 400);
      });
    }
  }

  async function initShell() {
    if (!window.location.pathname.includes('login.html')) {
      try {
        const res = await fetch('/api/v1/auth/session', { credentials: 'same-origin' });
        if (!res.ok) {
          window.location.href = '/pages/login.html';
          return;
        }
        const data = await res.json();
        window.currentUser = data.user;

        const pageName = window.location.pathname.split('/').pop() || 'overview.html';
        const roleUpper = String(data.user.role_name || data.user.role || '').toUpperCase();
        const adminOnlyPages = ['admin.html', 'settings.html'];
        const fwAllowedPages = ['field.html', 'assets.html', 'asset-details.html', 'requests.html', 'notifications.html'];
        if (adminOnlyPages.includes(pageName) && roleUpper !== 'ADMIN') {
          window.location.href = window.MyAsset ? window.MyAsset.getLandingPage(roleUpper) : '/pages/overview.html';
          return;
        }
        if (roleUpper === 'FIELD WORKER' && !fwAllowedPages.includes(pageName)) {
          window.location.href = '/pages/field.html';
          return;
        }

        const sidebar = document.getElementById('appSidebar');
        if (sidebar) {
          sidebar.innerHTML = renderSidebar();
          const brand = sidebar.querySelector('.app-brand');
          if (brand) {
            const go = function () { window.location.href = brand.dataset.href; };
            brand.addEventListener('click', go);
            brand.addEventListener('keydown', function (e) {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            });
          }
          setupDrawer(sidebar);
        }

        // Hide topbar Alerts icon for Field Worker
        const alertsLink = document.querySelector('.app-topbar-actions a[href="alerts.html"]');
        if (alertsLink && data.user.role_name === 'FIELD WORKER') {
          alertsLink.style.display = 'none';
        }

        renderUser(data.user);
      } catch (e) {
        window.location.href = '/pages/login.html';
        return;
      }
    }

    window.dispatchEvent(new Event('shell-ready'));
  }

  if (document.getElementById('appSidebar') || document.readyState !== 'loading') {
    initShell();
  } else {
    document.addEventListener('DOMContentLoaded', initShell);
  }
})();
