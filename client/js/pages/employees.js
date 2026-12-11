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
    document.getElementById('addEmployeeForm')?.reset();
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

    document.querySelectorAll('.wf-tab-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tab = btn.getAttribute('data-wf-tab');
        document.querySelectorAll('.wf-tab-btn').forEach((b) => {
          b.classList.remove('pill-btn-emerald');
          b.classList.add('pill-btn-light');
        });
        btn.classList.remove('pill-btn-light');
        btn.classList.add('pill-btn-emerald');
        ['directory', 'teams', 'schedules', 'attendance'].forEach((p) => {
          const el = document.getElementById(`wf-panel-${p}`);
          if (el) el.style.display = p === tab ? '' : 'none';
        });
        if (tab === 'teams') await loadTeamsPanel();
        if (tab === 'schedules') await loadSchedulesPanel();
        if (tab === 'attendance') await loadAttendancePanel();
      });
    });

    document.getElementById('createTeamForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('teamNameInput').value.trim();
      const zone_id = document.getElementById('teamZoneSelect').value ? Number(document.getElementById('teamZoneSelect').value) : null;
      const description = document.getElementById('teamDescInput').value.trim() || null;
      const r = await fetch('/api/v1/teams', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, zone_id, description })
      });
      if (r.ok) {
        document.getElementById('createTeamForm').reset();
        window.showToast?.('Team created', 'success');
        await loadTeamsPanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to create team', 'error');
      }
    });

    document.getElementById('teamsListContainer')?.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-add-member-team]');
      if (!form) return;
      e.preventDefault();
      const teamId = form.getAttribute('data-add-member-team');
      const employee_id = Number(form.querySelector('[name="emp_id"]').value);
      const is_lead = form.querySelector('[name="is_lead"]').checked;
      if (!employee_id) return;
      const r = await fetch(`/api/v1/teams/${encodeURIComponent(teamId)}/members`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_id, is_lead })
      });
      if (r.ok) {
        window.showToast?.('Member added to team', 'success');
        await loadTeamsPanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to add member', 'error');
      }
    });

    document.getElementById('teamsListContainer')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-remove-member]');
      if (!btn) return;
      const teamId = btn.getAttribute('data-team-id');
      const empId = btn.getAttribute('data-remove-member');
      const r = await fetch(`/api/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(empId)}`, { method: 'DELETE' });
      if (r.ok) {
        window.showToast?.('Member removed', 'success');
        await loadTeamsPanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to remove member', 'error');
      }
    });

    document.getElementById('createScheduleForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById('schedNameInput').value.trim(),
        zone_id: document.getElementById('schedZoneSelect').value ? Number(document.getElementById('schedZoneSelect').value) : null,
        start_time: document.getElementById('schedStartInput').value,
        end_time: document.getElementById('schedEndInput').value,
        timezone: document.getElementById('schedTzInput').value.trim() || 'UTC',
        effective_start_date: document.getElementById('schedEffStartInput').value
      };
      const r = await fetch('/api/v1/schedules', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (r.ok) {
        window.showToast?.('Schedule created', 'success');
        await loadSchedulesPanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to create schedule', 'error');
      }
    });

    document.getElementById('schedulesListContainer')?.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-assign-sched]');
      if (!form) return;
      e.preventDefault();
      const schedId = form.getAttribute('data-assign-sched');
      const empVal = form.querySelector('[name="emp_id"]').value;
      const teamVal = form.querySelector('[name="team_id"]').value;
      const r = await fetch(`/api/v1/schedules/${encodeURIComponent(schedId)}/assign`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: empVal ? Number(empVal) : null,
          team_id: teamVal ? Number(teamVal) : null
        })
      });
      if (r.ok) {
        window.showToast?.('Schedule assigned', 'success');
        await loadSchedulesPanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Schedule assignment conflict or error', 'error');
      }
    });

    document.getElementById('attCorrectionsTableBody')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-review-corr-id]');
      if (!btn) return;
      const id = btn.getAttribute('data-review-corr-id');
      const decision = btn.getAttribute('data-decision');
      const notes = prompt(`Enter mandatory review notes for ${decision}:`);
      if (!notes || !notes.trim()) return;
      const r = await fetch(`/api/v1/attendance/corrections/${encodeURIComponent(id)}/review`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, review_notes: notes.trim() })
      });
      if (r.ok) {
        window.showToast?.(`Correction ${decision}`, 'success');
        await loadAttendancePanel();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to review correction', 'error');
      }
    });
  });

  async function ensureZonesLoaded() {
    if (cachedZones.length === 0) await loadZonesForSelect();
    ['teamZoneSelect', 'schedZoneSelect'].forEach((id) => {
      const sel = document.getElementById(id);
      if (sel) {
        const cur = sel.value;
        populateZoneSelect(sel);
        if (cur) sel.value = cur;
      }
    });
  }

  async function loadTeamsPanel() {
    await ensureZonesLoaded();
    const container = document.getElementById('teamsListContainer');
    if (!container) return;
    const res = await fetch('/api/v1/teams');
    if (!res.ok) {
      container.innerHTML = '<div class="neu-panel">Unable to load teams.</div>';
      return;
    }
    const teams = await res.json();
    const empOpts = allEmployees.map(e => `<option value="${Number(e.id)}">${esc(e.first_name)} ${esc(e.last_name)}</option>`).join('');
    if (!teams.length) {
      container.innerHTML = '<div class="neu-panel" style="grid-column:1/-1;">No teams created yet.</div>';
      return;
    }
    container.innerHTML = teams.map(t => `
      <div class="neu-panel">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <strong>${esc(t.name)}</strong>
          <span class="pill-badge pill-neutral">${esc(t.zone_name || 'Org-Wide')}</span>
        </div>
        <div style="font-size:12px; color:var(--text-secondary); margin-bottom:10px;">${esc(t.description || 'No description')}</div>
        <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:10px;">
          ${(t.members || []).map(m => `
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; padding:4px 8px; background:var(--status-neutral-bg); border-radius:8px;">
              <span>${esc(m.first_name)} ${esc(m.last_name)} ${m.is_lead ? '<span class="pill-badge pill-ok" style="font-size:10px;">LEAD</span>' : ''}</span>
              <button type="button" class="pill-btn pill-btn-light" style="padding:2px 8px; font-size:11px;" data-team-id="${Number(t.id)}" data-remove-member="${Number(m.employee_id)}">Remove</button>
            </div>
          `).join('') || '<div style="font-size:12px; color:var(--text-tertiary);">No members yet</div>'}
        </div>
        <form data-add-member-team="${Number(t.id)}" style="display:flex; gap:6px; align-items:center;">
          <select name="emp_id" class="filter-select" style="flex:1; font-size:12px;"><option value="">+ Member...</option>${empOpts}</select>
          <label style="font-size:11px;"><input type="checkbox" name="is_lead"> Lead</label>
          <button type="submit" class="pill-btn pill-btn-emerald" style="padding:5px 10px; font-size:11.5px;">Add</button>
        </form>
      </div>
    `).join('');
  }

  async function loadSchedulesPanel() {
    await ensureZonesLoaded();
    const effInput = document.getElementById('schedEffStartInput');
    if (effInput && !effInput.value) effInput.value = new Date().toISOString().slice(0, 10);
    const container = document.getElementById('schedulesListContainer');
    if (!container) return;
    const [sRes, tRes] = await Promise.all([fetch('/api/v1/schedules'), fetch('/api/v1/teams')]);
    const schedules = sRes.ok ? await sRes.json() : [];
    const teams = tRes.ok ? await tRes.json() : [];
    const empOpts = allEmployees.map(e => `<option value="${Number(e.id)}">${esc(e.first_name)} ${esc(e.last_name)}</option>`).join('');
    const teamOpts = teams.map(t => `<option value="${Number(t.id)}">${esc(t.name)}</option>`).join('');
    if (!schedules.length) {
      container.innerHTML = '<div class="neu-panel">No schedules created yet.</div>';
      return;
    }
    container.innerHTML = schedules.map(s => `
      <div class="neu-panel">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
          <div>
            <strong>${esc(s.name)}</strong>
            <span class="mono" style="font-size:12px; margin-left:8px; color:var(--emerald-deep);">${esc(s.start_time)}–${esc(s.end_time)} (${esc(s.timezone || 'UTC')})</span>
          </div>
          <span class="pill-badge pill-ok">${esc(s.zone_name || 'Any Zone')}</span>
        </div>
        <div style="font-size:12px; color:var(--text-secondary); margin-bottom:10px;">
          Assigned: ${(s.assignments || []).map(a => esc(a.employee_name || a.team_name)).join(', ') || 'None yet'}
        </div>
        <form data-assign-sched="${Number(s.id)}" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <select name="emp_id" class="filter-select" style="font-size:12px;"><option value="">Assign Employee...</option>${empOpts}</select>
          <select name="team_id" class="filter-select" style="font-size:12px;"><option value="">Or Assign Team...</option>${teamOpts}</select>
          <button type="submit" class="pill-btn pill-btn-emerald" style="padding:5px 12px; font-size:11.5px;">Assign</button>
        </form>
      </div>
    `).join('');
  }

  async function loadAttendancePanel() {
    const kpiBox = document.getElementById('attOverviewKpis');
    const tbody = document.getElementById('attOverviewTableBody');
    const cbody = document.getElementById('attCorrectionsTableBody');
    const [ovRes, corRes] = await Promise.all([
      fetch('/api/v1/attendance/overview'),
      fetch('/api/v1/attendance/corrections')
    ]);
    if (ovRes.ok) {
      const ov = await ovRes.json();
      const s = ov.summary || {};
      const cards = [
        ['Scheduled Today', s.scheduled_today || 0],
        ['Checked In', s.checked_in || 0],
        ['On Break', s.on_break || 0],
        ['Checked Out', s.checked_out || 0],
        ['Pending Review', s.pending_review || 0],
        ['Missing Check-In', s.missing_check_in || 0],
        ['Pending Corrections', s.pending_corrections || 0]
      ];
      kpiBox.innerHTML = cards.map(([label, val]) => `
        <div class="neu-panel" style="padding:14px;">
          <div style="font-size:11px; color:var(--text-secondary); text-transform:uppercase;">${esc(label)}</div>
          <div style="font-size:22px; font-weight:800; margin-top:4px;">${Number(val)}</div>
        </div>
      `).join('');

      tbody.innerHTML = (ov.employees || []).map(e => `
        <tr style="border-bottom:1px solid var(--status-neutral-bg);">
          <td style="padding:12px 16px;"><strong>${esc(e.first_name)} ${esc(e.last_name)}</strong></td>
          <td style="padding:12px 16px;">${esc(e.primary_zone_name || '—')}</td>
          <td style="padding:12px 16px;"><span class="pill-badge ${e.attendance_status === 'CHECKED_IN' ? 'pill-ok' : (e.attendance_status === 'MISSING_CHECK_IN' ? 'pill-alert' : 'pill-neutral')}">${esc(e.attendance_status)}</span></td>
          <td style="padding:12px 16px;">${esc(e.verification_status || '—')}</td>
          <td style="padding:12px 16px;">${e.check_in_at ? esc(new Date(e.check_in_at).toLocaleTimeString()) : '—'}</td>
          <td style="padding:12px 16px;">${e.recorded_minutes ? `${(e.recorded_minutes / 60).toFixed(2)}h` : '—'}</td>
          <td style="padding:12px 16px;">${e.is_late ? '<span class="pill-badge pill-attn">LATE</span>' : '—'}</td>
        </tr>
      `).join('') || '<tr><td colspan="7" style="padding:20px; text-align:center;">No active employees.</td></tr>';
    } else if (kpiBox) {
      kpiBox.innerHTML = '<div class="neu-panel">Attendance overview unavailable for your role.</div>';
    }

    if (corRes.ok) {
      const corrs = await corRes.json();
      cbody.innerHTML = corrs.map(c => `
        <tr style="border-bottom:1px solid var(--status-neutral-bg);">
          <td style="padding:12px 16px;"><strong>${esc(c.employee_name)}</strong></td>
          <td style="padding:12px 16px;">${esc(c.work_date)}</td>
          <td style="padding:12px 16px;">${esc(c.reason)}</td>
          <td style="padding:12px 16px;"><span class="pill-badge ${c.status === 'APPROVED' ? 'pill-ok' : (c.status === 'REJECTED' ? 'pill-alert' : 'pill-attn')}">${esc(c.status)}</span></td>
          <td style="padding:12px 16px;">
            ${c.status === 'PENDING' ? `
              <button type="button" class="pill-btn pill-btn-emerald" style="padding:3px 10px; font-size:11px;" data-review-corr-id="${Number(c.id)}" data-decision="APPROVED">Approve</button>
              <button type="button" class="pill-btn pill-btn-light" style="padding:3px 10px; font-size:11px;" data-review-corr-id="${Number(c.id)}" data-decision="REJECTED">Reject</button>
            ` : esc(c.review_notes || '—')}
          </td>
        </tr>
      `).join('') || '<tr><td colspan="5" style="padding:20px; text-align:center; color:var(--text-tertiary);">No attendance correction requests.</td></tr>';
    }
  }

  window.addEventListener('shell-ready', loadEmployees);
  if (window.currentUser) loadEmployees();
})();
