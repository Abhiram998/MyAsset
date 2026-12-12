(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allSchedules = [];
  let allRequests = [];
  let allEmployees = [];
  let currentRequestDetail = null;
  let currentUserRole = '';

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
    const is_recurring = document.getElementById('maintIsRecurring')?.value === '1';
    const intervalRaw = document.getElementById('maintIntervalDays')?.value;
    const interval_days = intervalRaw ? Number(intervalRaw) : null;
    const timezone = document.getElementById('maintTimezone')?.value.trim() || 'UTC';
    const restrict_on_overdue = Boolean(document.getElementById('maintRestrictOnOverdue')?.checked);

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
        body: JSON.stringify({ asset_id, title, due_date, priority, notes, is_recurring, interval_days, timezone, restrict_on_overdue })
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
      const [statsRes, schedRes, assetsRes, empsRes, reqsRes, sumRes, sessRes] = await Promise.all([
        fetch('/api/v1/maintenance/stats'),
        fetch('/api/v1/maintenance/schedules'),
        fetch('/api/v1/assets'),
        fetch('/api/v1/employees'),
        fetch('/api/v1/maintenance/requests'),
        fetch('/api/v1/maintenance/summary'),
        fetch('/api/v1/auth/session')
      ]);
      if (sessRes && sessRes.ok) {
        const sData = await sessRes.json().catch(() => ({}));
        currentUserRole = sData.user?.role_name || '';
      }
      if (sumRes && sumRes.ok) {
        const sum = await sumRes.json();
        const uEl = document.getElementById('sumUnsafeAssets');
        const oEl = document.getElementById('sumOpenReqs');
        const iEl = document.getElementById('sumInspPending');
        const cEl = document.getElementById('sumTotalCost');
        if (uEl) uEl.textContent = sum.unsafe_assets ?? 0;
        if (oEl) oEl.textContent = sum.open_requests ?? 0;
        if (iEl) iEl.textContent = sum.inspection_pending ?? 0;
        if (cEl) {
          cEl.textContent = (sum.total_recorded_costs && sum.total_recorded_costs.length > 0)
            ? sum.total_recorded_costs.map(r => `${r.currency_code} ${Number(r.total_cost).toFixed(2)}`).join(', ')
            : 'USD 0.00';
        }
      }
      if (reqsRes && reqsRes.ok) {
        const rData = await reqsRes.json();
        allRequests = Array.isArray(rData) ? rData : [];
        renderRequestsTable();
      }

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
        const reqAssetSelect = document.getElementById('reqAssetSelect');
        if (assets.length === 0) {
          assetSelect.innerHTML = '<option value="">No assets registered</option>';
          if (reqAssetSelect) reqAssetSelect.innerHTML = '<option value="">No assets registered</option>';
        } else {
          assetSelect.innerHTML = '';
          if (reqAssetSelect) reqAssetSelect.innerHTML = '';
          assets.forEach((a) => {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = `${a.name} (${a.tag_id || 'NO-TAG'})`;
            assetSelect.appendChild(opt);
            if (reqAssetSelect) reqAssetSelect.appendChild(opt.cloneNode(true));
          });
        }
      }

      if (empsRes && empsRes.ok) {
        const data = await empsRes.json();
        const emps = Array.isArray(data) ? data : [];
        allEmployees = emps;
        const techSelect = document.getElementById('maintTech');
        const mrAssignSelect = document.getElementById('mrAssignSelect');
        if (emps.length > 0) {
          techSelect.innerHTML = '';
          if (mrAssignSelect) mrAssignSelect.innerHTML = '<option value="">— Select Technician —</option>';
          emps.forEach((emp) => {
            const opt = document.createElement('option');
            opt.value = `${emp.first_name} ${emp.last_name}`;
            opt.textContent = `${emp.first_name} ${emp.last_name} (${emp.role_name || 'Staff'})`;
            techSelect.appendChild(opt);
            if (mrAssignSelect) {
              const aOpt = document.createElement('option');
              aOpt.value = emp.id;
              aOpt.textContent = `${emp.first_name} ${emp.last_name} (${emp.role_name || 'Staff'})`;
              mrAssignSelect.appendChild(aOpt);
            }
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
          <td><span class="pill-badge ${statusBadge}">${esc(status)}</span>${s.is_overdue ? ' <span class="pill-badge pill-alert" style="font-size:10px;">OVERDUE</span>' : ''}${s.is_recurring ? ' <span class="pill-badge pill-neutral" style="font-size:10px;">' + esc(s.interval_days || '') + 'd</span>' : ''}</td>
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

  function renderRequestsTable() {
    const tbody = document.getElementById('maintRequestsTableBody');
    if (!tbody) return;
    const filter = (document.getElementById('reqStatusFilter')?.value || '').toUpperCase();
    const rows = allRequests.filter(r => !filter || (r.status || '').toUpperCase() === filter || (r.canonical_status || '').toUpperCase() === filter);
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-tertiary);">No maintenance requests found.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(r => {
      const hazardBadge = r.is_safety_hazard ? ' <span class="pill-badge pill-alert" style="font-size:10px;">SAFETY HAZARD</span>' : '';
      const st = r.canonical_status || r.status || 'REPORTED';
      const costText = `${esc(r.currency_code || 'USD')} ${Number(r.total_cost || 0).toFixed(2)}`;
      return `
        <tr>
          <td><strong>${esc(r.asset_name || 'Asset')}</strong><div class="mono" style="font-size:11px; color:var(--emerald-deep);">${esc(r.asset_tag || '')}</div></td>
          <td>${esc(r.description || '')}${hazardBadge}<div style="font-size:11px; color:var(--text-secondary);">Severity: ${esc(r.severity || 'MEDIUM')} · Priority: ${esc(r.priority || 'MEDIUM')}</div></td>
          <td><span class="pill-badge ${st === 'CLEARED' || st === 'CLOSED' ? 'pill-ok' : (st === 'REPAIR_COMPLETED' || st === 'INSPECTION_PENDING' ? 'pill-attn' : 'pill-neutral')}">${esc(st)}</span></td>
          <td>${esc(r.assignee_name || 'Unassigned')}</td>
          <td class="mono">${costText}</td>
          <td style="text-align:center;"><button type="button" class="pill-btn pill-btn-light" style="padding:4px 10px; font-size:11.5px;" data-open-mr="${Number(r.id)}">Manage / Inspect</button></td>
        </tr>
      `;
    }).join('');
  }

  async function openMaintRequestModal(id) {
    try {
      const res = await fetch(`/api/v1/maintenance/requests/${encodeURIComponent(id)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to load request');
      currentRequestDetail = d;
      document.getElementById('mrModalTitle').textContent = `Request #${d.id} — ${d.asset_name || 'Asset'}`;
      document.getElementById('mrModalSummary').innerHTML = `
        <div><strong>Issue:</strong> ${esc(d.description)}</div>
        <div style="margin-top:4px;"><strong>Asset Condition:</strong> ${esc(d.operational_condition || 'UNKNOWN')} ${d.safety_clearance_required ? '<span class="pill-badge pill-alert">SAFETY LOCK ACTIVE</span>' : ''} · <strong>Status:</strong> ${esc(d.canonical_status || d.status)} · <strong>Severity:</strong> ${esc(d.severity || 'MEDIUM')}</div>
        <div style="margin-top:4px;"><strong>Reporter:</strong> ${esc(d.reporter_name || 'N/A')} · <strong>Assigned:</strong> ${esc(d.assignee_name || 'Unassigned')} · <strong>Total Cost:</strong> ${esc(d.currency_code || 'USD')} ${Number(d.total_cost || 0).toFixed(2)} (Parts: ${Number(d.parts_cost || 0).toFixed(2)}, Labor: ${Number(d.labor_cost || 0).toFixed(2)}, External: ${Number(d.external_service_cost || 0).toFixed(2)})</div>
      `;
      const canOps = ['ADMIN', 'OPERATIONS MANAGER'].includes(currentUserRole);
      const canRepair = ['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(currentUserRole);
      document.getElementById('mrApproveSection').style.display = canOps ? 'block' : 'none';
      document.getElementById('mrProgressSection').style.display = canRepair ? 'block' : 'none';
      document.getElementById('mrAddPartRow').style.display = canRepair ? 'flex' : 'none';
      document.getElementById('mrInspFormWrap').style.display = canRepair ? 'block' : 'none';

      if (d.assigned_staff_id) document.getElementById('mrAssignSelect').value = d.assigned_staff_id;
      document.getElementById('mrStatusSelect').value = ['IN_PROGRESS', 'REPAIR_COMPLETED', 'ON_HOLD', 'CLOSED', 'CANCELLED'].includes(d.canonical_status) ? d.canonical_status : 'IN_PROGRESS';
      document.getElementById('mrLaborInput').value = d.labor_cost || 0;
      document.getElementById('mrExternalInput').value = d.external_service_cost || 0;
      document.getElementById('mrDurationInput').value = d.repair_duration_minutes || 0;
      document.getElementById('mrDiagnosisInput').value = d.diagnosis || '';
      document.getElementById('mrRepairSummaryInput').value = d.repair_summary || '';

      document.getElementById('mrPartsList').innerHTML = (d.parts || []).length > 0
        ? d.parts.map(p => `<div>• ${esc(p.part_name)}: ${Number(p.quantity)} × ${esc(p.currency_code)} ${Number(p.unit_cost).toFixed(2)} = <strong>${Number(p.total_cost).toFixed(2)}</strong></div>`).join('')
        : '<span style="color:var(--text-tertiary);">No parts recorded.</span>';

      document.getElementById('mrInspHistory').innerHTML = (d.inspections || []).length > 0
        ? d.inspections.map(i => `<div style="margin-bottom:4px;"><strong>${esc(i.decision)}</strong> by ${esc(i.inspector_email)} — Func: ${i.functional_test_passed ? '✓' : '✕'}, Safety: ${i.safety_test_passed ? '✓' : '✕'} · ${esc(i.notes)}</div>`).join('')
        : '<span style="color:var(--text-tertiary);">No formal inspections recorded yet.</span>';

      document.getElementById('maintRequestModal').classList.add('open');
    } catch (err) {
      window.showToast?.(err.message, 'error');
    }
  }

  function closeMaintRequestModal() {
    document.getElementById('maintRequestModal')?.classList.remove('open');
    currentRequestDetail = null;
  }

  async function submitNewMaintRequest(e) {
    e.preventDefault();
    try {
      const res = await fetch('/api/v1/maintenance/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: Number(document.getElementById('reqAssetSelect').value),
          description: document.getElementById('reqDescInput').value.trim(),
          priority: document.getElementById('reqPrioritySelect').value,
          severity: document.getElementById('reqSeveritySelect').value,
          is_safety_hazard: Boolean(document.getElementById('reqHazardCheck').checked)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to report fault');
      window.showToast?.(data.message || 'Fault reported', 'success');
      document.getElementById('newMaintReqModal').classList.remove('open');
      document.getElementById('reqDescInput').value = '';
      document.getElementById('reqHazardCheck').checked = false;
      await loadMaintenanceData();
    } catch (err) {
      window.showToast?.(err.message, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-open-schedule]').forEach((el) => el.addEventListener('click', () => openScheduleDrawer()));
    document.querySelectorAll('[data-close-schedule]').forEach((el) => el.addEventListener('click', closeScheduleDrawer));
    document.getElementById('scheduleForm')?.addEventListener('submit', submitMaintSchedule);
    document.getElementById('filterOverdueBtn')?.addEventListener('click', filterByOverdue);

    document.getElementById('openNewMaintReqBtn')?.addEventListener('click', () => document.getElementById('newMaintReqModal').classList.add('open'));
    document.getElementById('closeNewMaintReqBtn')?.addEventListener('click', () => document.getElementById('newMaintReqModal').classList.remove('open'));
    document.getElementById('cancelNewMaintReqBtn')?.addEventListener('click', () => document.getElementById('newMaintReqModal').classList.remove('open'));
    document.getElementById('newMaintReqForm')?.addEventListener('submit', submitNewMaintRequest);
    document.getElementById('reqStatusFilter')?.addEventListener('change', renderRequestsTable);
    document.getElementById('closeMrModalBtn')?.addEventListener('click', closeMaintRequestModal);

    document.getElementById('maintRequestsTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-mr]');
      if (btn) openMaintRequestModal(btn.getAttribute('data-open-mr'));
    });

    document.getElementById('mrApproveAssignBtn')?.addEventListener('click', async () => {
      if (!currentRequestDetail) return;
      try {
        const res = await fetch(`/api/v1/maintenance/requests/${currentRequestDetail.id}/approve`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assigned_staff_id: document.getElementById('mrAssignSelect').value ? Number(document.getElementById('mrAssignSelect').value) : null })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Approval failed');
        window.showToast?.('Request approved & assigned', 'success');
        await loadMaintenanceData();
        await openMaintRequestModal(currentRequestDetail.id);
      } catch (err) { window.showToast?.(err.message, 'error'); }
    });

    document.getElementById('mrSaveProgressBtn')?.addEventListener('click', async () => {
      if (!currentRequestDetail) return;
      try {
        const res = await fetch(`/api/v1/maintenance/requests/${currentRequestDetail.id}/progress`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: document.getElementById('mrStatusSelect').value,
            diagnosis: document.getElementById('mrDiagnosisInput').value,
            repair_summary: document.getElementById('mrRepairSummaryInput').value,
            reason: document.getElementById('mrRepairSummaryInput').value,
            labor_cost: Number(document.getElementById('mrLaborInput').value || 0),
            external_service_cost: Number(document.getElementById('mrExternalInput').value || 0),
            repair_duration_minutes: Number(document.getElementById('mrDurationInput').value || 0)
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Update failed');
        window.showToast?.('Repair progress saved', 'success');
        await loadMaintenanceData();
        await openMaintRequestModal(currentRequestDetail.id);
      } catch (err) { window.showToast?.(err.message, 'error'); }
    });

    document.getElementById('mrAddPartBtn')?.addEventListener('click', async () => {
      if (!currentRequestDetail) return;
      try {
        const res = await fetch(`/api/v1/maintenance/requests/${currentRequestDetail.id}/parts`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            part_name: document.getElementById('mrPartName').value.trim(),
            quantity: Number(document.getElementById('mrPartQty').value),
            unit_cost: Number(document.getElementById('mrPartUnitCost').value || 0),
            currency_code: currentRequestDetail.currency_code || 'USD'
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Failed to add part');
        document.getElementById('mrPartName').value = '';
        document.getElementById('mrPartQty').value = '';
        document.getElementById('mrPartUnitCost').value = '';
        window.showToast?.('Part recorded', 'success');
        await loadMaintenanceData();
        await openMaintRequestModal(currentRequestDetail.id);
      } catch (err) { window.showToast?.(err.message, 'error'); }
    });

    document.getElementById('mrSubmitInspBtn')?.addEventListener('click', async () => {
      if (!currentRequestDetail) return;
      try {
        const res = await fetch(`/api/v1/maintenance/requests/${currentRequestDetail.id}/inspect`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: document.getElementById('mrInspDecision').value,
            functional_test_passed: Boolean(document.getElementById('mrFuncTestCheck').checked),
            safety_test_passed: Boolean(document.getElementById('mrSafetyTestCheck').checked),
            notes: document.getElementById('mrInspNotes').value.trim()
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Inspection submission failed');
        document.getElementById('mrInspNotes').value = '';
        window.showToast?.('Safety inspection recorded', 'success');
        await loadMaintenanceData();
        await openMaintRequestModal(currentRequestDetail.id);
      } catch (err) { window.showToast?.(err.message, 'error'); }
    });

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
