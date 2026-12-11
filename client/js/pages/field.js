(function () {
  'use strict';

  const esc = window.escapeHtml;
  let currentUser = null;

  function updateClock() {
    const now = new Date();
    const el = document.getElementById('currentTimeDisplay');
    if (el) el.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  async function loadFieldData() {
    updateClock();
    try {
      const authRes = await fetch('/api/v1/auth/session');
      if (!authRes.ok) {
        window.location.href = '/pages/login.html';
        return;
      }
      const sess = await authRes.json();
      currentUser = sess.user;
      window.currentUser = currentUser;
      const fullName = ((currentUser.first_name || '') + ' ' + (currentUser.last_name || '')).trim() || currentUser.email || 'Field Worker';
      const roleLabel = (window.MyAsset && window.MyAsset.getRoleLabel) ? window.MyAsset.getRoleLabel(currentUser.role_name) : (currentUser.role_name || 'FIELD WORKER');
      document.getElementById('workerFullName').textContent = fullName;
      const initials = fullName.split(/\s+/).map(function (n) { return n[0]; }).join('').substring(0, 2).toUpperCase() || 'FW';
      document.getElementById('workerInitials').textContent = initials;
      document.getElementById('workerRoleSite').innerHTML = esc(roleLabel) + ' · <span class="site-pill">Active Scope</span>';

      const profileCard = document.getElementById('workerProfileCard');
      if (profileCard) {
        profileCard.innerHTML =
          '<div class="field-card-header"><div><h3 class="field-card-title">' + esc(fullName) + '</h3>' +
          '<p class="field-card-sub">' + esc(currentUser.email) + '</p></div>' +
          '<span class="status-chip in-progress">' + esc(roleLabel) + '</span></div>';
      }

      const results = await Promise.all([
        fetch('/api/v1/assignments'),
        fetch('/api/v1/tasks')
      ]);

      if (results[0].ok) {
        const allAsn = await results[0].json();
        const myAssignments = (Array.isArray(allAsn) ? allAsn : []).filter(function (a) { return !a.returned_at; });
        document.getElementById('assetCountBadge').textContent = myAssignments.length + ' Active';
        renderFieldAssets(myAssignments);
      }

      if (results[1].ok) {
        const myTasks = await results[1].json();
        const list = Array.isArray(myTasks) ? myTasks : [];
        document.getElementById('taskCountBadge').textContent = list.length + ' Tasks';
        renderFieldTasks(list);
      }
    } catch (e) {
      console.error(e);
      document.getElementById('assetsContainer').innerHTML = '<div style="color: var(--accent-danger); font-size: 13px; text-align: center; padding: 20px;">Error connecting to database</div>';
      document.getElementById('tasksContainer').innerHTML = '<div style="color: var(--accent-danger); font-size: 13px; text-align: center; padding: 20px;">Error connecting to database</div>';
    }
  }

  function renderFieldAssets(assignments) {
    const container = document.getElementById('assetsContainer');
    if (!assignments || assignments.length === 0) {
      container.innerHTML = '<div style="color: var(--text-secondary); font-size: 13px; text-align: center; padding: 24px; background: var(--panel-bg); border-radius: 14px;">No equipment currently checked out to your profile.</div>';
      return;
    }
    container.innerHTML = assignments.map(function (a) {
      return '<div class="field-card">' +
        '<div class="field-card-header"><div>' +
        '<h3 class="field-card-title">' + esc(a.asset_name) + '</h3>' +
        '<p class="field-card-sub">Deployed since ' + esc(new Date(a.assigned_at).toLocaleDateString()) + '</p>' +
        '</div><span class="status-chip checked-out">Checked Out</span></div>' +
        '<div class="field-card-footer">' +
        '<span class="field-card-meta">' + esc(a.asset_tag || 'TAG') + ' · ' + esc(a.zone_name || 'Assigned') + '</span>' +
        '<button type="button" class="btn-field-action btn-checkin-asset" data-assignment-id="' + esc(a.id) + '" data-asset-name="' + esc(a.asset_name) + '">Check In</button>' +
        '</div></div>';
    }).join('');
  }

  function renderFieldTasks(tasks) {
    const container = document.getElementById('tasksContainer');
    if (!tasks || tasks.length === 0) {
      container.innerHTML = '<div style="color: var(--text-secondary); font-size: 13px; text-align: center; padding: 24px; background: var(--panel-bg); border-radius: 14px;">No pending work orders or tasks.</div>';
      return;
    }
    container.innerHTML = tasks.map(function (task) {
      let statusClass = 'upcoming';
      if (task.status === 'IN PROGRESS') statusClass = 'in-progress';
      else if (task.status === 'COMPLETED') statusClass = 'completed';

      // Field Worker can only advance ASSIGNED -> IN PROGRESS -> VERIFICATION (never self-verify COMPLETED)
      const canAdvance = task.status === 'ASSIGNED' || task.status === 'IN PROGRESS';
      const nextLabel = task.status === 'ASSIGNED' ? 'Start Task →' : 'Submit for Verification →';

      return '<div class="field-card">' +
        '<div class="field-card-header"><div>' +
        '<h3 class="field-card-title">' + esc(task.title) + '</h3>' +
        '<p class="field-card-sub">' + esc(task.description || 'Standard task instructions') + '</p>' +
        '</div><span class="status-chip ' + statusClass + '">' + esc(task.status) + '</span></div>' +
        '<div class="field-card-footer">' +
        '<span class="field-card-meta">' + (task.due_date ? 'DUE ' + esc(new Date(task.due_date).toLocaleDateString()) : 'ACTIVE') + '</span>' +
        (canAdvance
          ? '<button type="button" class="btn-field-secondary btn-advance-task" data-task-id="' + esc(task.id) + '" data-task-status="' + esc(task.status) + '">' + nextLabel + '</button>'
          : (task.status === 'VERIFICATION'
              ? '<span style="font-size:11px; color:var(--brand-accent); font-weight:700;">⏳ Awaiting Verification</span>'
              : '<span style="font-size:11px; color:var(--status-ok-text); font-weight:700;">✓ Verified</span>')) +
        '</div></div>';
    }).join('');
  }

  async function returnFieldAsset(assignmentId, assetName) {
    if (!confirm('Confirm check-in and return for "' + assetName + '"?')) return;
    try {
      const res = await fetch('/api/v1/assignments/' + encodeURIComponent(assignmentId) + '/return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Returned via Field Mobile View' })
      });
      if (res.ok) {
        window.showToast('"' + assetName + '" returned successfully.', 'success');
        await loadFieldData();
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to check in asset', 'error');
      }
    } catch (_) {
      window.showToast('Error returning asset', 'error');
    }
  }

  async function advanceTaskStatus(taskId, currentStatus) {
    const nextMap = { 'ASSIGNED': 'IN PROGRESS', 'IN PROGRESS': 'VERIFICATION' };
    const nextStatus = nextMap[currentStatus];
    if (!nextStatus) return;
    if (!confirm('Advance task lifecycle to "' + nextStatus + '"?')) return;

    try {
      const res = await fetch('/api/v1/tasks/' + encodeURIComponent(taskId) + '/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      if (res.ok) {
        window.showToast('Task advanced to ' + nextStatus, 'success');
        await loadFieldData();
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to update task status', 'error');
      }
    } catch (_) {
      window.showToast('Error updating task', 'error');
    }
  }

  document.getElementById('reportIssueQuickBtn')?.addEventListener('click', function () {
    window.location.href = 'requests.html';
  });
  document.getElementById('scanCardBtn')?.addEventListener('click', function () {
    const code = prompt('Enter Asset Tag ID to lookup (e.g. AST-0001):');
    if (code) window.location.href = 'assets.html?search=' + encodeURIComponent(code.trim());
  });
  document.getElementById('fieldLogoutBtn')?.addEventListener('click', async function () {
    try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {}
    window.location.href = '/pages/login.html';
  });
  document.querySelectorAll('.nav-item[data-field-tab]').forEach(function (item) {
    item.addEventListener('click', function () {
      const tab = item.dataset.fieldTab;
      document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.remove('active'); });
      item.classList.add('active');
      const secTasks = document.getElementById('secTasks');
      const secEquip = document.getElementById('secEquipment');
      const secProf = document.getElementById('secProfile');
      if (tab === 'home') {
        if (secTasks) secTasks.style.display = '';
        if (secEquip) secEquip.style.display = '';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'tasks') {
        if (secTasks) secTasks.style.display = '';
        if (secEquip) secEquip.style.display = 'none';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'equipment') {
        if (secTasks) secTasks.style.display = 'none';
        if (secEquip) secEquip.style.display = '';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'profile') {
        if (secTasks) secTasks.style.display = 'none';
        if (secEquip) secEquip.style.display = 'none';
        if (secProf) secProf.style.display = '';
      }
    });
  });
  document.getElementById('assetsContainer')?.addEventListener('click', function (e) {
    const btn = e.target.closest('.btn-checkin-asset');
    if (btn) returnFieldAsset(btn.dataset.assignmentId, btn.dataset.assetName);
  });
  document.getElementById('tasksContainer')?.addEventListener('click', function (e) {
    const btn = e.target.closest('.btn-advance-task');
    if (btn) advanceTaskStatus(btn.dataset.taskId, btn.dataset.taskStatus);
  });

  window.addEventListener('DOMContentLoaded', loadFieldData);
})();
