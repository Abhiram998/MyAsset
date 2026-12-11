(function () {
  'use strict';

  const esc = window.escapeHtml;
  let cachedRoles = [];
  let cachedUsers = [];

  function switchAdminTab(tabName, btn) {
    document.querySelectorAll('.admin-tab-btn').forEach(function (b) { b.classList.remove('active'); });
    document.querySelectorAll('.admin-panel').forEach(function (p) { p.classList.remove('active'); });
    btn.classList.add('active');
    const panel = document.getElementById('tab-' + tabName);
    if (panel) panel.classList.add('active');

    if (tabName === 'audit') loadAuditLogs();
    if (tabName === 'rfid') loadRfidDevices();
    if (tabName === 'roles') loadRoles();
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.remove('open');
  }

  function populateRoleSelect(selectId, selectedId) {
    const sel = document.getElementById(selectId);
    sel.innerHTML = '<option value="">Select Role</option>';
    cachedRoles.forEach(function (r) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.name;
      if (selectedId && Number(selectedId) === Number(r.id)) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function openAddUserModal() {
    populateRoleSelect('newRoleSelect');
    document.getElementById('addUserForm').reset();
    document.getElementById('addUserModal').classList.add('open');
  }

  function openEditRoleModal(userId, name, currentRoleId) {
    document.getElementById('editUserId').value = userId;
    document.getElementById('editUserName').value = name;
    populateRoleSelect('editRoleSelect', currentRoleId);
    document.getElementById('editRoleModal').classList.add('open');
  }

  function openAddRfidModal() {
    loadLocationsForRfid();
    document.getElementById('addRfidForm').reset();
    document.getElementById('addRfidModal').classList.add('open');
  }

  async function loadRoles() {
    try {
      const res = await fetch('/api/v1/users/roles');
      if (res.ok) {
        const raw = await res.json();
        cachedRoles = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        const container = document.getElementById('rolesListContainer');
        container.innerHTML = cachedRoles.map(function (r) {
          return '<div style="background: var(--status-neutral-bg); padding: 14px 18px; border-radius: 12px; display: flex; justify-content: space-between; align-items: center;">' +
            '<div><strong style="font-size: 14px; font-family: \'Outfit\', sans-serif;">' + esc(r.name) + '</strong>' +
            '<div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">' + esc(r.description || 'System access role') + '</div></div>' +
            '<span class="pill-badge pill-ok">Active</span></div>';
        }).join('');
      }
    } catch (e) {
      console.error(e);
    }
  }

  async function loadUsers() {
    try {
      const res = await fetch('/api/v1/users');
      if (!res.ok) {
        const err = await res.json().catch(function () { return {}; });
        throw new Error(err.error || 'Failed to load users');
      }
      const raw = await res.json();
      cachedUsers = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
      renderUsers(cachedUsers);
    } catch (err) {
      const tbody = document.getElementById('usersTableBody');
      tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 20px; color: var(--accent-danger);">' + esc(err.message) + '</td></tr>';
    }
  }

  function renderUsers(users) {
    const tbody = document.getElementById('usersTableBody');
    if (!Array.isArray(users) || !users.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; padding: 24px; color: var(--text-secondary);">No system users found.</td></tr>';
      return;
    }
    tbody.innerHTML = users.map(function (u) {
      const name = ((u.first_name || '') + ' ' + (u.last_name || '')).trim() || 'User';
      const role = u.role_name || 'No Role';
      const dateStr = u.created_at ? new Date(u.created_at).toLocaleDateString() : '—';
      const active = u.is_active === undefined ? true : (u.is_active === true || u.is_active === 1);
      const statusBadge = active ? '<span class="pill-badge pill-ok">Active</span>' : '<span class="pill-badge pill-alert">Deactivated</span>';
      const toggleLabel = active ? 'Deactivate' : 'Activate';

      return '<tr style="border-bottom: 1px solid var(--status-neutral-bg);">' +
        '<td style="padding: 14px 18px;"><strong>' + esc(name) + '</strong><br>' +
        '<span style="font-size: 11px; color: var(--text-tertiary);">' + esc(u.email) + '</span></td>' +
        '<td style="padding: 14px 18px;"><span class="pill-badge pill-neutral">' + esc(role) + '</span></td>' +
        '<td style="padding: 14px 18px;">' + esc(dateStr) + '</td>' +
        '<td style="padding: 14px 18px;">' + statusBadge + '</td>' +
        '<td style="padding: 14px 18px; text-align: center; display: flex; gap: 6px; justify-content: center;">' +
        '<button type="button" class="pill-btn pill-btn-light btn-edit-role" style="padding: 4px 12px; font-size: 11.5px;" data-user-id="' + esc(u.id) + '" data-user-name="' + esc(name) + '" data-role-id="' + esc(u.role_id) + '">Edit Role</button>' +
        '<button type="button" class="pill-btn pill-btn-light btn-toggle-status" style="padding: 4px 12px; font-size: 11.5px;" data-user-id="' + esc(u.id) + '" data-next-active="' + (!active ? 'true' : 'false') + '">' + toggleLabel + '</button>' +
        '</td></tr>';
    }).join('');
  }

  function filterAdminTable() {
    const q = (document.getElementById('adminSearchInput')?.value || '').toLowerCase();
    const filtered = cachedUsers.filter(function (u) {
      const text = ((u.first_name || '') + ' ' + (u.last_name || '') + ' ' + (u.email || '') + ' ' + (u.role_name || '')).toLowerCase();
      return text.includes(q);
    });
    renderUsers(filtered);
  }

  async function handleAddUser(e) {
    e.preventDefault();
    const first_name = document.getElementById('newFirstName').value.trim();
    const last_name = document.getElementById('newLastName').value.trim();
    const email = document.getElementById('newEmail').value.trim();
    const password = document.getElementById('newPassword').value;
    const role_id = document.getElementById('newRoleSelect').value;

    if (password.length < 12) {
      window.showToast('Password must be at least 12 characters', 'error');
      return;
    }

    try {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ first_name: first_name, last_name: last_name, email: email, password: password, role_id: role_id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create user');
      window.showToast('User created successfully!', 'success');
      closeModal('addUserModal');
      loadUsers();
    } catch (err) {
      window.showToast(err.message, 'error');
    }
  }

  async function handleEditRole(e) {
    e.preventDefault();
    const userId = document.getElementById('editUserId').value;
    const role_id = document.getElementById('editRoleSelect').value;
    try {
      const res = await fetch('/api/v1/users/' + encodeURIComponent(userId) + '/role', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role_id: role_id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update role');
      window.showToast('Role updated and user sessions invalidated.', 'success');
      closeModal('editRoleModal');
      loadUsers();
    } catch (err) {
      window.showToast(err.message, 'error');
    }
  }

  async function toggleUserStatus(userId, nextActive) {
    try {
      const res = await fetch('/api/v1/users/' + encodeURIComponent(userId) + '/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update status');
      window.showToast(data.message || 'Account status updated', 'success');
      loadUsers();
    } catch (err) {
      window.showToast(err.message, 'error');
    }
  }

  async function loadLocationsForRfid() {
    try {
      const res = await fetch('/api/v1/locations');
      if (res.ok) {
        const locations = await res.json();
        const sel = document.getElementById('newRfidLocationSelect');
        sel.innerHTML = '<option value="">No specific location</option>';
        (Array.isArray(locations) ? locations : []).forEach(function (l) {
          const opt = document.createElement('option');
          opt.value = l.id;
          opt.textContent = l.name;
          sel.appendChild(opt);
        });
      }
    } catch (_) {}
  }

  async function loadRfidDevices() {
    try {
      const res = await fetch('/api/v1/rfid');
      if (!res.ok) throw new Error('Failed to load RFID devices');
      const raw = await res.json();
      const devices = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
      const container = document.getElementById('rfidListContainer');
      if (!devices.length) {
        container.innerHTML = '<div style="color: var(--text-secondary); padding: 14px;">No RFID devices configured yet. Hardware integration is planned for a future phase.</div>';
        return;
      }
      container.innerHTML = devices.map(function (d) {
        return '<div style="background: var(--status-neutral-bg); padding: 14px 18px; border-radius: 12px; display: flex; justify-content: space-between; align-items: center;">' +
          '<div><strong style="font-size: 14px;">' + esc(d.name) + '</strong>' +
          '<div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">' + esc(d.location_name || 'General Site Checkpoint') + '</div></div>' +
          '<span class="pill-badge pill-neutral">PLANNED HARDWARE</span></div>';
      }).join('');
    } catch (e) {
      console.error(e);
    }
  }

  async function handleAddRfid(e) {
    e.preventDefault();
    const name = document.getElementById('newRfidName').value.trim();
    const location_id = document.getElementById('newRfidLocationSelect').value;
    try {
      const res = await fetch('/api/v1/rfid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, location_id: location_id || null })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add device');
      window.showToast('Planned RFID device registered', 'success');
      closeModal('addRfidModal');
      loadRfidDevices();
    } catch (err) {
      window.showToast(err.message, 'error');
    }
  }

  async function loadAuditLogs() {
    try {
      const res = await fetch('/api/v1/audit');
      if (!res.ok) return;
      const raw = await res.json();
      const acts = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
      const tbody = document.getElementById('adminAuditBody');
      if (!acts.length) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; padding: 24px; color: var(--text-secondary);">No audit logs yet.</td></tr>';
        return;
      }
      tbody.innerHTML = acts.map(function (a) {
        const actor = (a.actor_email || 'System') + (a.actor_role ? ' (' + a.actor_role + ')' : '');
        const detail = (a.entity_type || '') + (a.entity_id ? ' #' + a.entity_id : '') + (a.reason ? ' — ' + a.reason : '');
        return '<tr style="border-bottom: 1px solid var(--status-neutral-bg);">' +
          '<td style="padding: 12px 18px;"><strong>' + esc(actor) + '</strong></td>' +
          '<td style="padding: 12px 18px;"><span class="pill-badge pill-neutral">' + esc(a.action) + '</span></td>' +
          '<td style="padding: 12px 18px; color: var(--text-secondary);">' + esc(detail || '—') + '</td>' +
          '<td style="padding: 12px 18px;" class="mono">' + esc(new Date(a.created_at).toLocaleString()) + '</td></tr>';
      }).join('');
    } catch (_) {}
  }

  document.querySelectorAll('.admin-tab-btn[data-tab]').forEach(function (btn) {
    btn.addEventListener('click', function () { switchAdminTab(btn.dataset.tab, btn); });
  });
  document.getElementById('adminSearchInput')?.addEventListener('input', filterAdminTable);
  document.getElementById('openAddUserBtn')?.addEventListener('click', openAddUserModal);
  document.getElementById('openAddRfidBtn')?.addEventListener('click', openAddRfidModal);
  document.getElementById('addUserForm')?.addEventListener('submit', handleAddUser);
  document.getElementById('editRoleForm')?.addEventListener('submit', handleEditRole);
  document.getElementById('addRfidForm')?.addEventListener('submit', handleAddRfid);
  document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () { closeModal(btn.dataset.closeModal); });
  });
  document.getElementById('usersTableBody')?.addEventListener('click', function (e) {
    const editBtn = e.target.closest('.btn-edit-role');
    if (editBtn) {
      openEditRoleModal(editBtn.dataset.userId, editBtn.dataset.userName, editBtn.dataset.roleId);
      return;
    }
    const statusBtn = e.target.closest('.btn-toggle-status');
    if (statusBtn) {
      toggleUserStatus(statusBtn.dataset.userId, statusBtn.dataset.nextActive === 'true');
    }
  });

  window.addEventListener('shell-ready', function () {
    loadRoles();
    loadUsers();
  });
})();
