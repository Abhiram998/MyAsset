(function () {
  'use strict';

  const esc = window.escapeHtml;
  let currentPrefs = {};

  function bindTabs() {
    const btns = document.querySelectorAll('.settings-nav-btn');
    const panels = document.querySelectorAll('.settings-panel');
    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        btns.forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        panels.forEach(function (p) { p.classList.remove('active'); });
        const target = btn.getAttribute('data-target');
        document.getElementById('panel-' + target)?.classList.add('active');
      });
    });
  }

  async function loadCompanySettings() {
    try {
      const res = await fetch('/api/v1/settings');
      if (res.ok) {
        const data = await res.json();
        document.getElementById('settingOrgName').value = data.company_name || '';
        document.getElementById('settingOrgCode').value = 'ORG-' + String(data.organization_id || 'PRIMARY');
        currentPrefs = data.notification_preferences || {};
        const emailChk = document.getElementById('prefEmailAlerts');
        const pushChk = document.getElementById('prefPushAlerts');
        if (emailChk) emailChk.checked = currentPrefs.email_alerts !== false;
        if (pushChk) pushChk.checked = !!currentPrefs.push_notifications;
      }
    } catch (e) {
      console.error(e);
    }
  }

  async function handleSaveCompany(e) {
    e.preventDefault();
    const company_name = document.getElementById('settingOrgName').value.trim();
    if (!company_name) {
      window.showToast('Company name is required', 'error');
      return;
    }
    try {
      const res = await fetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_name: company_name, notification_preferences: currentPrefs })
      });
      if (res.ok) {
        window.showToast('Company profile saved', 'success');
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to save settings', 'error');
      }
    } catch (err) {
      window.showToast('Error saving settings', 'error');
    }
  }

  async function handleSaveNotifications(e) {
    e.preventDefault();
    const company_name = document.getElementById('settingOrgName').value.trim();
    const email_alerts = !!document.getElementById('prefEmailAlerts')?.checked;
    const push_notifications = !!document.getElementById('prefPushAlerts')?.checked;
    currentPrefs = { email_alerts: email_alerts, push_notifications: push_notifications };

    try {
      const res = await fetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_name: company_name || undefined, notification_preferences: currentPrefs })
      });
      if (res.ok) {
        window.showToast('Notification preferences saved', 'success');
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to save preferences', 'error');
      }
    } catch (_) {
      window.showToast('Error saving notification preferences', 'error');
    }
  }

  async function loadUsers() {
    const tbody = document.getElementById('settingsUsersBody');
    try {
      const res = await fetch('/api/v1/users');
      if (res.ok) {
        const raw = await res.json();
        const allUsers = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        if (allUsers.length === 0) {
          tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:24px;">No users found.</td></tr>';
          return;
        }
        tbody.innerHTML = allUsers.map(function (u) {
          return '<tr style="border-bottom: 1px solid var(--status-neutral-bg);">' +
            '<td style="padding: 14px 18px;"><strong>' + esc(u.email) + '</strong></td>' +
            '<td style="padding: 14px 18px;"><span class="pill-badge pill-neutral">' + esc(u.role_name || u.role) + '</span></td>' +
            '<td style="padding: 14px 18px;">' + (u.employee_name ? esc(u.employee_name) : '<span style="color:var(--text-tertiary);">Direct Account</span>') + '</td>' +
            '<td style="padding: 14px 18px;">' + esc(u.created_at ? new Date(u.created_at).toLocaleDateString() : '—') + '</td></tr>';
        }).join('');
      } else {
        const err = await res.json().catch(function () { return {}; });
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:24px; color:var(--accent-danger);">' + esc(err.error || 'Failed to load system users') + '</td></tr>';
      }
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:24px; color:var(--accent-danger);">Error connecting to server</td></tr>';
    }
  }

  function openAddUserModal() {
    document.getElementById('addUserModal').classList.add('open');
  }
  function closeAddUserModal() {
    document.getElementById('addUserModal').classList.remove('open');
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    const email = document.getElementById('newUserEmail').value.trim();
    const password = document.getElementById('newUserPassword').value;
    const role_name = document.getElementById('newUserRole').value;

    if (!email) { window.showToast('Please enter an email address', 'error'); return; }
    if (!password || password.length < 12) { window.showToast('Password must be at least 12 characters', 'error'); return; }
    if (!role_name) { window.showToast('Please select a role', 'error'); return; }

    try {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password, role_name: role_name })
      });
      const data = await res.json();
      if (res.ok) {
        window.showToast('User created successfully', 'success');
        closeAddUserModal();
        document.getElementById('newUserEmail').value = '';
        document.getElementById('newUserPassword').value = '';
        await loadUsers();
      } else {
        window.showToast(data.error || 'Failed to create user', 'error');
      }
    } catch (_) {
      window.showToast('Error creating user', 'error');
    }
  }

  async function loadRfid() {
    try {
      const res = await fetch('/api/v1/rfid');
      if (res.ok) {
        const raw = await res.json();
        const rfidList = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        const container = document.getElementById('plannedRfidList');
        if (rfidList.length === 0) {
          container.innerHTML = '<div style="color:var(--text-tertiary); font-size:13px;">No planned devices configured. (Planned for future phase)</div>';
          return;
        }
        container.innerHTML = rfidList.map(function (r) {
          return '<div style="background: rgba(234,230,220,0.3); padding: 10px 14px; border-radius: 8px; font-size: 13px;">' +
            '<strong>' + esc(r.name || 'Gateway') + '</strong> · ' + esc(r.location_name || 'Unassigned') +
            ' · Status: <em>' + esc(r.status || 'PLANNED') + '</em></div>';
        }).join('');
      }
    } catch (e) {
      console.error(e);
    }
  }

  async function loadRoleLabels() {
    try {
      const res = await fetch('/api/v1/config');
      if (!res.ok) return;
      const cfg = await res.json();
      const labels = cfg.role_labels || {};
      const map = [
        ['labelAdmin', 'ADMIN', 'Admin'],
        ['labelOps', 'OPERATIONS MANAGER', 'Operations Manager'],
        ['labelSup', 'SITE / CREW SUPERVISOR', 'Site / Crew Supervisor'],
        ['labelMaint', 'MAINTENANCE STAFF', 'Maintenance Staff'],
        ['labelWorker', 'FIELD WORKER', 'Field Worker']
      ];
      map.forEach(function (entry) {
        const el = document.getElementById(entry[0]);
        if (el) el.value = labels[entry[1]] || entry[2];
      });
    } catch (_) {}
  }

  async function handleSaveRoleLabels(e) {
    e.preventDefault();
    const role_labels = {
      'ADMIN': document.getElementById('labelAdmin').value.trim(),
      'OPERATIONS MANAGER': document.getElementById('labelOps').value.trim(),
      'SITE / CREW SUPERVISOR': document.getElementById('labelSup').value.trim(),
      'MAINTENANCE STAFF': document.getElementById('labelMaint').value.trim(),
      'FIELD WORKER': document.getElementById('labelWorker').value.trim()
    };
    try {
      const res = await fetch('/api/v1/config/role-labels', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role_labels: role_labels })
      });
      const data = await res.json();
      if (res.ok) {
        window.showToast('Role display names updated', 'success');
      } else {
        window.showToast(data.error || 'Failed to update role labels', 'error');
      }
    } catch (_) {
      window.showToast('Error saving role labels', 'error');
    }
  }

  async function handleResetRoleLabels() {
    try {
      const res = await fetch('/api/v1/config/role-labels/reset', { method: 'POST' });
      if (res.ok) {
        window.showToast('Role display names reset to defaults', 'success');
        await loadRoleLabels();
      }
    } catch (_) {
      window.showToast('Error resetting role labels', 'error');
    }
  }

  async function loadAttendancePolicy() {
    try {
      const res = await fetch('/api/v1/config');
      if (!res.ok) return;
      const cfg = await res.json();
      const att = cfg.policies?.attendance || {};
      const modeEl = document.getElementById('attPolicyMode');
      const radEl = document.getElementById('attGeoRadius');
      const tolEl = document.getElementById('attGeoTolerance');
      const brkEl = document.getElementById('attAllowBreaks');
      if (modeEl && att.mode) modeEl.value = att.mode;
      if (radEl && att.gps_radius_meters) radEl.value = att.gps_radius_meters;
      if (tolEl && att.gps_accuracy_tolerance_meters) tolEl.value = att.gps_accuracy_tolerance_meters;
      if (brkEl) brkEl.checked = att.allow_breaks !== false;
    } catch (_) {}
  }

  async function handleSaveAttendancePolicy(e) {
    e.preventDefault();
    const payload = {
      policies: {
        attendance: {
          mode: document.getElementById('attPolicyMode').value,
          gps_radius_meters: Number(document.getElementById('attGeoRadius').value) || 150,
          gps_accuracy_tolerance_meters: Number(document.getElementById('attGeoTolerance').value) || 200,
          allow_breaks: !!document.getElementById('attAllowBreaks').checked
        }
      }
    };
    const res = await fetch('/api/v1/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      window.showToast('Attendance policy saved', 'success');
    } else {
      const err = await res.json().catch(() => ({}));
      window.showToast(err.error || 'Failed to save attendance policy', 'error');
    }
  }

  bindTabs();
  document.getElementById('companySettingsForm')?.addEventListener('submit', handleSaveCompany);
  document.getElementById('attendancePolicyForm')?.addEventListener('submit', handleSaveAttendancePolicy);
  document.getElementById('notificationSettingsForm')?.addEventListener('submit', handleSaveNotifications);
  document.getElementById('roleLabelsForm')?.addEventListener('submit', handleSaveRoleLabels);
  document.getElementById('resetRoleLabelsBtn')?.addEventListener('click', handleResetRoleLabels);
  document.getElementById('openAddUserModalBtn')?.addEventListener('click', openAddUserModal);
  document.getElementById('closeAddUserModalBtn')?.addEventListener('click', closeAddUserModal);
  document.getElementById('cancelAddUserModalBtn')?.addEventListener('click', closeAddUserModal);
  document.getElementById('createUserForm')?.addEventListener('submit', handleCreateUser);

  window.addEventListener('shell-ready', function () {
    const isAdmin = window.currentUser && window.currentUser.role_name === 'ADMIN';
    const addBtn = document.getElementById('openAddUserModalBtn');
    if (addBtn && !isAdmin) addBtn.style.display = 'none';
    Promise.all([loadCompanySettings(), loadUsers(), loadRfid(), loadRoleLabels(), loadAttendancePolicy()]);
  });
})();
