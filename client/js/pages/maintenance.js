(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allSchedules = [];

  function openScheduleDrawer(assetId) {
    document.getElementById('scheduleDrawer').classList.add('open');
    if (assetId) {
      document.getElementById('maintAsset').value = assetId;
    }
  }

  function closeScheduleDrawer() {
    document.getElementById('scheduleDrawer').classList.remove('open');
  }

  async function submitMaintSchedule(e) {
    e.preventDefault();
    const asset_id = Number(document.getElementById('maintAsset').value);
    const title = document.getElementById('maintType').value.trim();
    const due_date = document.getElementById('maintDate').value;
    const priority = document.getElementById('maintPriority').value;
    const techName = document.getElementById('maintTech').value;
    const notesInput = document.getElementById('maintNotes').value.trim();
    const notes = techName ? `${notesInput ? notesInput + ' ' : ''}[Tech: ${techName}]` : notesInput;

    if (!asset_id || Number.isNaN(asset_id)) {
      window.showToast?.('Please select a valid registered asset unit', 'error');
      return;
    }
    if (!title || !due_date) {
      window.showToast?.('Please fill out all required fields', 'error');
      return;
    }

    try {
      const res = await fetch('/api/v1/maintenance/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id, title, due_date, priority, notes })
      });

      if (res.ok) {
        window.showToast?.('Maintenance scheduled for asset', 'success');
        closeScheduleDrawer();
        document.getElementById('maintType').value = '';
        document.getElementById('maintNotes').value = '';
        await loadMaintenanceData();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to schedule maintenance', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Error scheduling task', 'error');
    }
  }

  async function completeScheduleAction(id, title) {
    const notes = prompt(`Mark "${title}" as completed?\nEnter optional technician notes:`, 'Completed regular service routine');
    if (notes === null) return;

    try {
      const res = await fetch(`/api/v1/maintenance/schedules/${encodeURIComponent(id)}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes })
      });

      if (res.ok) {
        window.showToast?.('Service marked completed and maintenance record logged', 'success');
        await loadMaintenanceData();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to mark completed', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Error completing maintenance', 'error');
    }
  }

  async function loadMaintenanceData() {
    try {
      const [statsRes, schedRes, assetsRes, empsRes] = await Promise.all([
        fetch('/api/v1/maintenance/stats'),
        fetch('/api/v1/maintenance/schedules'),
        fetch('/api/v1/assets'),
        fetch('/api/v1/employees')
      ]);

      if (statsRes.ok) {
        const stats = await statsRes.json();
        document.getElementById('kpiDueToday').textContent = stats.due_today || stats.dueToday || 0;
        document.getElementById('kpiUpcoming').textContent = stats.upcoming || 0;
        document.getElementById('kpiOverdue').textContent = stats.overdue || 0;
        document.getElementById('kpiInMaintenance').textContent = stats.in_maintenance || stats.inMaintenance || 0;

        document.getElementById('overdueCardTitle').textContent = `${stats.overdue || 0} Overdue Tasks`;
        document.getElementById('overdueCardDesc').textContent = (stats.overdue || 0) > 0
          ? 'Requires immediate workshop attention and inspection.'
          : 'All scheduled maintenance tasks are currently up to date.';

        document.getElementById('fleetHealthScore').textContent = `${stats.fleet_health || stats.fleetHealth || '100%'}`;
        document.getElementById('fleetHealthSummary').textContent = `${stats.completed || 0} tasks completed. ${stats.in_maintenance || stats.inMaintenance || 0} assets in workshop.`;
      }

      if (schedRes.ok) {
        const data = await schedRes.json();
        allSchedules = Array.isArray(data) ? data : [];
        renderSchedulesTable(allSchedules);

        if (allSchedules.length > 0) {
          const nextSched = allSchedules.find((s) => s.status !== 'COMPLETED') || allSchedules[0];
          document.getElementById('nextServiceHighlight').textContent = `${nextSched.title || nextSched.maintenance_type || 'Service'} (${nextSched.asset_name || 'Asset'}) · ${new Date(nextSched.due_date).toLocaleDateString()}`;
        }
      }

      if (assetsRes.ok) {
        const data = await assetsRes.json();
        const assets = Array.isArray(data) ? data : [];
        const assetSelect = document.getElementById('maintAsset');
        if (assets.length === 0) {
          assetSelect.innerHTML = '<option value="">No assets registered</option>';
        } else {
          assetSelect.innerHTML = '';
          assets.forEach((a) => {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = `${a.name} (${a.tag_id || 'NO-TAG'})`;
            assetSelect.appendChild(opt);
          });
        }
      }

      if (empsRes && empsRes.ok) {
        const data = await empsRes.json();
        const emps = Array.isArray(data) ? data : [];
        const techSelect = document.getElementById('maintTech');
        if (emps.length > 0) {
          techSelect.innerHTML = '';
          emps.forEach((emp) => {
            const opt = document.createElement('option');
            opt.value = `${emp.first_name} ${emp.last_name}`;
            opt.textContent = `${emp.first_name} ${emp.last_name} (${emp.role_name || 'Staff'})`;
            techSelect.appendChild(opt);
          });
        } else {
          techSelect.innerHTML = '<option value="Internal Service Team">Internal Service Team</option>';
        }
      }
    } catch (e) {
      console.error(e);
      document.getElementById('maintTableBody').innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Error loading maintenance data.</td></tr>';
    }
  }

  function renderSchedulesTable(schedules) {
    const tbody = document.getElementById('maintTableBody');
    if (!schedules || schedules.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 30px; color: var(--text-tertiary);">No maintenance schedules found. Click "+ Schedule Maintenance" to create one.</td></tr>';
      return;
    }

    tbody.innerHTML = schedules.map((s) => {
      const priority = s.priority || 'Medium';
      const priorityClass = priority === 'Critical' ? 'priority-critical' : (priority === 'High' ? 'priority-high' : 'priority-medium');
      const status = (s.status || 'UPCOMING').toUpperCase();
      const isCompleted = status === 'COMPLETED';
      const statusBadge = isCompleted ? 'pill-ok' : (status === 'OVERDUE' ? 'pill-alert' : (status === 'DUE SOON' ? 'pill-attn' : 'pill-neutral'));
      const title = s.title || s.maintenance_type || 'General Service';

      return `
        <tr data-status="${esc(status)}" data-priority="${esc(priority)}" data-category="${esc(s.asset_type || 'General')}">
          <td>
            <a href="asset-details.html?id=${encodeURIComponent(s.asset_id)}" style="display: flex; align-items: center; gap: 10px; text-decoration: none; color: inherit;">
              <div style="width: 32px; height: 32px; border-radius: 8px; background: rgba(255,255,255,0.9); border: 1px solid rgba(200,192,175,0.4); display: flex; align-items: center; justify-content: center;">🔧</div>
              <div>
                <strong style="font-size: 13.5px;">${esc(s.asset_name || 'Asset')}</strong>
                <div class="mono" style="font-size: 11px; color: var(--emerald-deep);">${esc(s.asset_tag || s.tag_id || '')}</div>
              </div>
            </a>
          </td>
          <td>${esc(title)}</td>
          <td><span style="font-weight: 600;">${esc(new Date(s.due_date).toLocaleDateString())}</span></td>
          <td>${esc(s.technician_name || 'Maintenance Team')}</td>
          <td><span class="priority-pill ${priorityClass}">${esc(priority)}</span></td>
          <td><span class="pill-badge ${statusBadge}">${esc(status)}</span></td>
          <td style="text-align: center;">
            <div style="display: flex; gap: 6px; justify-content: center;">
              ${!isCompleted ? `<button type="button" class="pill-btn pill-btn-emerald" style="padding: 4px 10px; font-size: 11.5px;" data-complete-id="${Number(s.id)}" data-complete-title="${esc(title)}">Complete</button>` : '<span style="font-size:11px; color:var(--text-tertiary);">Done</span>'}
              <div class="dropdown-wrapper">
                <button type="button" class="action-menu-btn" data-toggle-menu>•••</button>
                <div class="dropdown-menu">
                  <a class="dropdown-item" style="display:block; text-decoration:none; color:inherit;" href="asset-details.html?id=${encodeURIComponent(s.asset_id)}">👁️ View Asset</a>
                </div>
              </div>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function filterMaintTable() {
    const q = (document.getElementById('maintSearchInput')?.value || '').toLowerCase();
    const statusVal = document.getElementById('statusFilterSelect')?.value || 'all';
    const priorityVal = document.getElementById('priorityFilterSelect')?.value || 'all';

    const filtered = allSchedules.filter((s) => {
      const title = s.title || s.maintenance_type || '';
      const text = `${s.asset_name || ''} ${title} ${s.asset_tag || ''} ${s.tag_id || ''}`.toLowerCase();
      const matchesSearch = !q || text.includes(q);
      const matchesStatus = statusVal === 'all' || (s.status || '').toUpperCase() === statusVal.toUpperCase();
      const matchesPriority = priorityVal === 'all' || (s.priority || '').toLowerCase() === priorityVal.toLowerCase();
      return matchesSearch && matchesStatus && matchesPriority;
    });

    renderSchedulesTable(filtered);
  }

  function filterByOverdue() {
    const sel = document.getElementById('statusFilterSelect');
    if (sel) sel.value = 'OVERDUE';
    filterMaintTable();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-open-schedule]').forEach((el) => el.addEventListener('click', () => openScheduleDrawer()));
    document.querySelectorAll('[data-close-schedule]').forEach((el) => el.addEventListener('click', closeScheduleDrawer));
    document.getElementById('scheduleForm')?.addEventListener('submit', submitMaintSchedule);
    document.getElementById('filterOverdueBtn')?.addEventListener('click', filterByOverdue);

    document.getElementById('maintSearchInput')?.addEventListener('input', filterMaintTable);
    document.getElementById('statusFilterSelect')?.addEventListener('change', filterMaintTable);
    document.getElementById('priorityFilterSelect')?.addEventListener('change', filterMaintTable);
    document.getElementById('categoryFilterSelect')?.addEventListener('change', filterMaintTable);

    document.getElementById('maintTableBody')?.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-toggle-menu]');
      if (toggleBtn) {
        e.stopPropagation();
        const menu = toggleBtn.nextElementSibling;
        document.querySelectorAll('.dropdown-menu').forEach((m) => { if (m !== menu) m.classList.remove('open'); });
        menu?.classList.toggle('open');
        return;
      }
      const completeBtn = e.target.closest('[data-complete-id]');
      if (completeBtn) {
        completeScheduleAction(completeBtn.getAttribute('data-complete-id'), completeBtn.getAttribute('data-complete-title') || 'Maintenance');
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.action-menu-btn')) {
        document.querySelectorAll('.dropdown-menu').forEach((m) => m.classList.remove('open'));
      }
    });
  });

  window.addEventListener('shell-ready', loadMaintenanceData);
  if (window.currentUser) loadMaintenanceData();
})();
