(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let isTableView = false;
  let allEmployees = [];
  let cachedZones = [];

  function toggleViewMode() {
    isTableView = !isTableView;
    document.getElementById('cardViewContainer').style.display = isTableView ? 'none' : 'grid';
    document.getElementById('tableViewContainer').style.display = isTableView ? 'block' : 'none';
    document.getElementById('viewToggleBtn').textContent = isTableView ? 'Switch to Card View' : 'Switch to Table View';
  }

  function getInitials(firstName, lastName) {
    const f = firstName ? firstName[0] : '';
    const l = lastName ? lastName[0] : '';
    return (f + l).toUpperCase() || 'EM';
  }

  function canManageEmployees() {
    return window.currentUser && (window.currentUser.role_name === 'ADMIN' || window.currentUser.role_name === 'OPERATIONS MANAGER');
  }

  function checkRolePermissions() {
    const canManage = canManageEmployees();
    const appAddBtn = document.getElementById('appAddEmployeeBtn');
    const pageAddBtn = document.getElementById('pageAddEmployeeBtn');
    const actionsHeader = document.getElementById('actionsColHeader');
    if (appAddBtn) appAddBtn.style.display = canManage ? '' : 'none';
    if (pageAddBtn) pageAddBtn.style.display = canManage ? '' : 'none';
    if (actionsHeader) actionsHeader.style.display = canManage ? '' : 'none';
  }

  function parseZones(emp) {
    let zones = 'Unassigned';
    if (emp.assigned_zone_names && typeof emp.assigned_zone_names === 'string' && emp.assigned_zone_names.trim()) {
      zones = emp.assigned_zone_names.trim();
    } else if (emp.assigned_zones) {
      if (Array.isArray(emp.assigned_zones) && emp.assigned_zones.length > 0) {
        zones = emp.assigned_zones.map((z) => (typeof z === 'object' && z !== null ? (z.name || z.zone_name) : z)).filter(Boolean).join(', ');
      } else if (typeof emp.assigned_zones === 'string' && emp.assigned_zones.trim()) {
        zones = emp.assigned_zones.trim();
      }
    } else if (emp.zones && Array.isArray(emp.zones) && emp.zones.length > 0) {
      zones = emp.zones.map((z) => z.name || z.zone_name || z).filter(Boolean).join(', ');
    }
    return zones || 'Unassigned';
  }

  function renderEmployees() {
    const cardContainer = document.getElementById('cardViewContainer');
    const tableBody = document.getElementById('tableBody');
    const canManage = canManageEmployees();

    if (allEmployees.length === 0) {
      cardContainer.innerHTML = '<div class="empty-state" style="grid-column: 1 / -1;">No employees registered yet.</div>';
      tableBody.innerHTML = '<tr><td colspan="7" class="empty-state" style="text-align: center; padding: 20px;">No employees found.</td></tr>';
      return;
    }

    cardContainer.innerHTML = '';
    tableBody.innerHTML = '';

    allEmployees.forEach((emp) => {
      const initials = getInitials(emp.first_name, emp.last_name);
      const fullName = `${emp.first_name} ${emp.last_name}`;
      const role = emp.role_name || emp.job_title || 'Staff';
      const badgeClass = role === 'ADMIN' ? 'pill-alert'
        : (role === 'SITE / CREW SUPERVISOR' ? 'pill-ok'
          : (role === 'MAINTENANCE STAFF' ? 'pill-attn' : 'pill-neutral'));
      const zones = parseZones(emp);

      const card = document.createElement('div');
      card.className = 'neu-panel employee-card';
      card.dataset.role = role;
      card.dataset.name = fullName.toLowerCase();

      card.innerHTML = `
        <div style="display: flex; gap: 14px; align-items: center; margin-bottom: 14px;">
          <div class="employee-avatar-box">${esc(initials)}</div>
          <div>
            <h3 style="font-size: 16px;">${esc(fullName)}</h3>
            <span class="pill-badge ${badgeClass}" style="font-size: 10px;">${esc(role)}</span>
          </div>
        </div>
        <div style="font-size: 12.5px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 6px;">
          <div>📍 <strong>Sites:</strong> ${esc(zones)}</div>
          <div>🟢 <strong>Status:</strong> ${esc(emp.status || 'ACTIVE')}</div>
          <div>📋 <strong>Tasks:</strong> ${Number(emp.task_count || 0)} Assigned</div>
          <div>⏱️ <strong>Joined:</strong> ${emp.created_at ? esc(new Date(emp.created_at).toLocaleDateString()) : '—'}</div>
        </div>
        ${canManage ? `
          <div style="margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--status-neutral-bg); display: flex; justify-content: flex-end;">
            <button type="button" class="pill-btn pill-btn-light" style="padding: 4px 12px; font-size: 11.5px;" data-edit-emp-id="${Number(emp.id)}">Edit / Assign Site ✎</button>
          </div>
        ` : ''}
      `;
      cardContainer.appendChild(card);

      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid var(--status-neutral-bg)';
      tr.className = 'employee-table-row';
      tr.dataset.role = role;
      tr.dataset.name = fullName.toLowerCase();

      tr.innerHTML = `
        <td style="padding: 14px 18px;"><strong>${esc(fullName)}</strong></td>
        <td style="padding: 14px 18px;"><span class="pill-badge ${badgeClass}">${esc(role)}</span></td>
        <td style="padding: 14px 18px;">${esc(zones)}</td>
        <td style="padding: 14px 18px;">${esc(emp.status || 'ACTIVE')}</td>
        <td style="padding: 14px 18px;">${Number(emp.task_count || 0)}</td>
        <td style="padding: 14px 18px;">${emp.created_at ? esc(new Date(emp.created_at).toLocaleDateString()) : '—'}</td>
        ${canManage ? `
          <td style="padding: 14px 18px; text-align: right;">
            <button type="button" class="pill-btn pill-btn-light" style="padding: 4px 10px; font-size: 11.5px;" data-edit-emp-id="${Number(emp.id)}">Edit ✎</button>
          </td>
        ` : '<td></td>'}
      `;
      tableBody.appendChild(tr);
    });
  }

  async function loadZonesForSelect() {
    try {
      const res = await fetch('/api/v1/zones');
      if (res.ok) {
        const raw = await res.json();
        cachedZones = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
      }
    } catch (e) {
      console.warn('Could not cache zones:', e);
    }
  }

  async function loadEmployees() {
    checkRolePermissions();
    try {
      const res = await fetch('/api/v1/employees');
      if (res.ok) {
        const raw = await res.json();
        allEmployees = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);

        const roles = [...new Set(allEmployees.map((e) => e.role_name || e.job_title))].filter(Boolean);
        const roleSelect = document.getElementById('roleFilterSelect');
        roleSelect.innerHTML = '<option value="all">All Roles</option>';
        roles.forEach((role) => {
          const opt = document.createElement('option');
          opt.value = role;
          opt.textContent = role;
          roleSelect.appendChild(opt);
        });

        renderEmployees();
      }
    } catch (e) {
      console.error(e);
      document.getElementById('cardViewContainer').innerHTML = '<div class="empty-state" style="grid-column: 1 / -1; color: var(--rose-crimson);">Failed to load employees</div>';
    }
  }

  function populateZoneSelect(selectEl) {
    selectEl.innerHTML = '<option value="">— Unassigned —</option>';
    cachedZones.forEach((z) => {
      const opt = document.createElement('option');
      opt.value = z.id;
      opt.textContent = z.name;
      selectEl.appendChild(opt);
    });
  }

  async function openAddEmployeeModal() {
    document.getElementById('addEmployeeModal').classList.add('open');
    const zoneSelect = document.getElementById('newZoneId');
    if (cachedZones.length === 0) await loadZonesForSelect();
    populateZoneSelect(zoneSelect);
  }

  function closeAddEmployeeModal() {
    document.getElementById('addEmployeeModal').classList.remove('open');
  }

  async function openEditEmployeeModal(empId) {
    const emp = allEmployees.find((e) => Number(e.id) === Number(empId));
    if (!emp) return;

    document.getElementById('editEmployeeId').value = emp.id;
    document.getElementById('editFirstName').value = emp.first_name || '';
    document.getElementById('editLastName').value = emp.last_name || '';
    document.getElementById('editStatus').value = emp.status || 'ACTIVE';

    const roleSelect = document.getElementById('editRoleName');
    roleSelect.value = emp.role_name || emp.job_title || 'FIELD WORKER';
    roleSelect.disabled = !(window.currentUser && window.currentUser.role_name === 'ADMIN');

    const zoneSelect = document.getElementById('editZoneId');
    if (cachedZones.length === 0) await loadZonesForSelect();
    populateZoneSelect(zoneSelect);

    if (emp.assigned_zones && Array.isArray(emp.assigned_zones) && emp.assigned_zones.length > 0) {
      const currentZoneName = typeof emp.assigned_zones[0] === 'object' ? emp.assigned_zones[0].name : emp.assigned_zones[0];
      const match = cachedZones.find((z) => z.name === currentZoneName);
      if (match) zoneSelect.value = match.id;
    }

    document.getElementById('editEmployeeModal').classList.add('open');
  }

  function closeEditEmployeeModal() {
    document.getElementById('editEmployeeModal').classList.remove('open');
  }

  async function handleEditEmployeeSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('editEmployeeId').value;
    const first_name = document.getElementById('editFirstName').value.trim();
    const last_name = document.getElementById('editLastName').value.trim();
    const status = document.getElementById('editStatus').value;
    const role_name = document.getElementById('editRoleName').value;
    const zone_id = document.getElementById('editZoneId').value ? Number(document.getElementById('editZoneId').value) : null;

    const payload = {
      first_name,
      last_name,
      status,
      role_name,
      zone_ids: zone_id ? [zone_id] : []
    };

    try {
      const res = await fetch(`/api/v1/employees/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        window.showToast?.('Employee details and site assignment updated', 'success');
        closeEditEmployeeModal();
        await loadEmployees();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to update employee', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Network error updating employee', 'error');
    }
  }

  async function handleAddEmployeeSubmit(e) {
    e.preventDefault();
    const first_name = document.getElementById('newFirstName').value.trim();
    const last_name = document.getElementById('newLastName').value.trim();
    const job_title = document.getElementById('newJobTitle').value.trim();
    const role_name = document.getElementById('newRoleName').value;
    const zone_id = document.getElementById('newZoneId').value ? Number(document.getElementById('newZoneId').value) : null;
    const email = document.getElementById('newEmail').value.trim() || undefined;
    const password = document.getElementById('newPassword').value || undefined;

    if (email && (!password || password.length < 12)) {
      window.showToast?.('Login password must be at least 12 characters', 'error');
      return;
    }

    const payload = {
      first_name,
      last_name,
      job_title: job_title || role_name,
      role_name,
      zone_ids: zone_id ? [zone_id] : [],
      email,
      password
    };

    try {
      const res = await fetch('/api/v1/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        window.showToast?.('Employee successfully registered', 'success');
        closeAddEmployeeModal();
        await loadEmployees();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to add employee', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Network error adding employee', 'error');
    }
  }

  function filterEmployees() {
    const q = (document.getElementById('employeeSearchInput')?.value || '').toLowerCase();
    const roleVal = document.getElementById('roleFilterSelect')?.value || 'all';

    document.querySelectorAll('.employee-card').forEach((card) => {
      const text = card.textContent.toLowerCase();
      const role = card.getAttribute('data-role');
      card.style.display = ((!q || text.includes(q)) && (roleVal === 'all' || role === roleVal)) ? '' : 'none';
    });

    document.querySelectorAll('.employee-table-row').forEach((row) => {
      const text = row.textContent.toLowerCase();
      const role = row.getAttribute('data-role');
      row.style.display = ((!q || text.includes(q)) && (roleVal === 'all' || role === roleVal)) ? '' : 'none';
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('employeeSearchInput')?.addEventListener('input', filterEmployees);
    document.getElementById('roleFilterSelect')?.addEventListener('change', filterEmployees);
    document.getElementById('viewToggleBtn')?.addEventListener('click', toggleViewMode);
    document.getElementById('appAddEmployeeBtn')?.addEventListener('click', openAddEmployeeModal);
    document.getElementById('pageAddEmployeeBtn')?.addEventListener('click', openAddEmployeeModal);
    document.querySelectorAll('[data-close-add-employee]').forEach((el) => el.addEventListener('click', closeAddEmployeeModal));
    document.querySelectorAll('[data-close-edit-employee]').forEach((el) => el.addEventListener('click', closeEditEmployeeModal));
    document.getElementById('addEmployeeForm')?.addEventListener('submit', handleAddEmployeeSubmit);
    document.getElementById('editEmployeeForm')?.addEventListener('submit', handleEditEmployeeSubmit);

    const handleEditClick = (e) => {
      const btn = e.target.closest('[data-edit-emp-id]');
      if (btn) openEditEmployeeModal(btn.getAttribute('data-edit-emp-id'));
    };
    document.getElementById('cardViewContainer')?.addEventListener('click', handleEditClick);
    document.getElementById('tableBody')?.addEventListener('click', handleEditClick);
  });

  window.addEventListener('shell-ready', loadEmployees);
  if (window.currentUser) loadEmployees();
})();
