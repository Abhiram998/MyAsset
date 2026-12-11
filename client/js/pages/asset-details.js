(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let currentAssetId = null;
  let currentAssetData = null;
  let activeAssignment = null;

  function getRole() {
    return ((window.currentUser && (window.currentUser.role_name || window.currentUser.role)) || '').toUpperCase();
  }

  async function loadAssetDetails() {
    const urlParams = new URLSearchParams(window.location.search);
    const qrToken = urlParams.get('qr');
    currentAssetId = urlParams.get('id');

    if (!currentAssetId && qrToken) {
      try {
        const qrRes = await fetch(`/api/v1/assets/qr/${encodeURIComponent(qrToken)}`);
        if (qrRes.ok) {
          const qrAsset = await qrRes.json();
          currentAssetId = qrAsset.id;
        }
      } catch (e) {
        console.error(e);
      }
    }

    if (!currentAssetId && !qrToken) {
      try {
        const allRes = await fetch('/api/v1/assets');
        if (allRes.ok) {
          const all = await allRes.json();
          if (Array.isArray(all) && all.length > 0) currentAssetId = all[0].id;
        }
      } catch (e) {
        console.error(e);
      }
    }

    if (!currentAssetId) {
      document.getElementById('assetHeaderName').textContent = 'No Asset Specified';
      return;
    }

    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}/history`);
      if (!res.ok) {
        document.getElementById('assetHeaderName').textContent = 'Asset Not Found or Access Restricted';
        document.getElementById('assetHeaderTag').textContent = String(res.status);
        const badge = document.getElementById('assetHeaderBadge');
        if (badge) {
          badge.textContent = 'RESTRICTED';
          badge.className = 'pill-badge pill-alert';
        }
        const headerActions = document.getElementById('headerActionButtons');
        if (headerActions) headerActions.innerHTML = '';
        const overview = document.querySelector('.two-column-overview');
        if (overview) {
          overview.innerHTML = `
            <div class="neu-panel" style="grid-column: 1 / -1; padding: 40px; text-align: center;">
              <div style="font-size: 36px; margin-bottom: 12px;">🔒</div>
              <h3 style="font-size: 18px; color: var(--rose-crimson);">Access Denied or Asset Not Found</h3>
              <p style="font-size: 13.5px; color: var(--text-secondary); margin-top: 8px;">
                You do not have authorization to view this asset unit or it does not exist in your authorized assignment history.
              </p>
              <div style="margin-top: 20px;">
                <a href="assets.html" class="pill-btn pill-btn-emerald">Return to My Assets</a>
              </div>
            </div>
          `;
        }
        const tabsNav = document.querySelector('.tabs-nav');
        if (tabsNav) tabsNav.style.display = 'none';
        return;
      }

      currentAssetData = await res.json();
      renderAsset(currentAssetData);
    } catch (e) {
      console.error('Failed to load asset history:', e);
      document.getElementById('assetHeaderName').textContent = 'Error loading asset';
    }
  }

  function renderAsset(data) {
    const asset = data.asset;
    const assignments = data.assignments || [];
    const reservations = data.reservations || [];
    const maintenance = data.maintenance || [];
    const schedules = data.schedules || [];
    const activity = data.activity || [];
    const alerts = data.alerts || [];
    const auditLogs = data.auditLogs || [];

    activeAssignment = assignments.find((a) => !a.returned_at);

    document.getElementById('assetHeaderName').textContent = asset.name;
    document.getElementById('assetHeaderTag').textContent = asset.tag_id;
    const allocState = (asset.allocation_status || asset.status || 'AVAILABLE').toUpperCase();
    const condState = (asset.operational_condition || 'SERVICEABLE').toUpperCase();
    const lifeState = (asset.lifecycle_status || 'ACTIVE').toUpperCase();
    const monState = (asset.monitoring_status || 'NOT_MONITORED').toUpperCase();

    const badge = document.getElementById('assetHeaderBadge');
    badge.textContent = allocState;
    const allocClasses = {
      AVAILABLE: 'pill-ok',
      RESERVED: 'pill-attn',
      ASSIGNED: 'pill-neutral',
      IN_USE: 'pill-neutral',
      IN_TRANSIT: 'pill-attn',
      UNAVAILABLE: 'pill-alert'
    };
    badge.className = `pill-badge ${allocClasses[allocState] || 'pill-neutral'}`;

    const stateBar = document.getElementById('stateBadgesBar');
    if (stateBar) {
      const condCls = condState === 'SERVICEABLE' ? 'pill-ok' : (condState === 'UNSAFE' ? 'pill-alert' : 'pill-attn');
      const lifeCls = lifeState === 'ACTIVE' ? 'pill-ok' : 'pill-neutral';
      stateBar.innerHTML = `
        <span class="pill-badge ${lifeCls}">Lifecycle: ${esc(lifeState)}</span>
        <span class="pill-badge ${condCls}">Condition: ${esc(condState)}</span>
        <span class="pill-badge ${allocClasses[allocState] || 'pill-neutral'}">Allocation: ${esc(allocState)}</span>
        <span class="pill-badge pill-neutral">Monitoring: ${esc(monState)}</span>
      `;
    }

    const role = getRole();
    const isFieldWorker = role === 'FIELD WORKER';
    const canEdit = role === 'ADMIN' || role === 'OPERATIONS MANAGER';
    const canAssign = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(role);
    const canCondition = ['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(role);

    const headerActions = document.getElementById('headerActionButtons');
    const quickCheckinBtn = document.getElementById('quickCheckinBtn');
    const assignmentsTabBtn = document.getElementById('assignmentsTabBtn');
    const maintenanceTabBtn = document.getElementById('maintenanceTabBtn');
    const alertsTabBtn = document.getElementById('alertsTabBtn');
    const auditTabBtn = document.getElementById('auditTabBtn');

    if (auditTabBtn) auditTabBtn.style.display = canEdit ? '' : 'none';

    if (isFieldWorker) {
      if (headerActions) {
        headerActions.innerHTML = '<button type="button" class="pill-btn pill-btn-light" id="showQrLabelBtn">🏷️ QR Label</button><span class="pill-badge pill-neutral" style="padding: 6px 14px; font-size: 12px; font-weight: 600;">🔒 Personal Record (Read-Only)</span>';
        document.getElementById('showQrLabelBtn')?.addEventListener('click', openQrLabelModal);
      }
      if (quickCheckinBtn) quickCheckinBtn.style.display = 'none';
      if (assignmentsTabBtn) assignmentsTabBtn.textContent = 'My Assignment History';
      if (maintenanceTabBtn) maintenanceTabBtn.style.display = 'none';
      if (alertsTabBtn) alertsTabBtn.style.display = 'none';
    } else {
      const editBtn = document.getElementById('editDetailsBtn');
      const checkoutBtn = document.getElementById('checkoutBtn');
      const checkinBtn = document.getElementById('checkinBtn');
      const reserveBtn = document.getElementById('openReserveModalBtn');
      const condBtn = document.getElementById('openConditionModalBtn');
      const lifeBtn = document.getElementById('openLifecycleModalBtn');

      if (editBtn) editBtn.style.display = canEdit ? '' : 'none';
      if (lifeBtn) lifeBtn.style.display = canEdit ? '' : 'none';
      if (condBtn) condBtn.style.display = canCondition ? '' : 'none';
      if (reserveBtn) reserveBtn.style.display = (canAssign && lifeState === 'ACTIVE' && condState === 'SERVICEABLE') ? '' : 'none';

      if (canAssign && asset.status === 'AVAILABLE' && lifeState === 'ACTIVE' && condState === 'SERVICEABLE') {
        if (checkoutBtn) checkoutBtn.style.display = '';
        if (checkinBtn) checkinBtn.style.display = 'none';
        if (quickCheckinBtn) quickCheckinBtn.style.display = 'none';
      } else if (canAssign && activeAssignment) {
        if (checkoutBtn) checkoutBtn.style.display = 'none';
        if (checkinBtn) checkinBtn.style.display = '';
        if (quickCheckinBtn) quickCheckinBtn.style.display = '';
      } else {
        if (checkoutBtn) checkoutBtn.style.display = 'none';
        if (checkinBtn) checkinBtn.style.display = 'none';
        if (quickCheckinBtn) quickCheckinBtn.style.display = 'none';
      }
    }

    document.getElementById('cardAssetName').textContent = asset.name;
    document.getElementById('cardAssetSub').textContent = asset.description
      ? `${asset.type_name || 'General'} · ${asset.description}`
      : `${asset.type_name || 'General'} · S/N: ${asset.serial_number || 'N/A'}`;
    document.getElementById('metaCategory').textContent = asset.type_name || '—';
    document.getElementById('metaLocation').textContent = asset.zone_name ? `${asset.zone_name} (${asset.location_name || 'Site'})` : '—';
    document.getElementById('metaPersonnel').textContent = activeAssignment ? activeAssignment.employee_name : (asset.assigned_to_name || '—');
    document.getElementById('metaCondition').textContent = condState;
    document.getElementById('metaSerial').textContent = asset.serial_number || '—';
    document.getElementById('metaMfgModel').textContent = [asset.manufacturer, asset.model].filter(Boolean).join(' · ') || '—';
    document.getElementById('metaPurchase').textContent = [
      asset.purchase_date ? new Date(asset.purchase_date).toLocaleDateString() : null,
      asset.purchase_value != null ? `$${Number(asset.purchase_value).toFixed(2)}` : null
    ].filter(Boolean).join(' · ') || '—';
    document.getElementById('metaCreated').textContent = asset.created_at ? new Date(asset.created_at).toLocaleDateString() : '—';

    if (asset.customValues && asset.customValues.length > 0) {
      document.getElementById('customFieldsSection').style.display = 'block';
      document.getElementById('customFieldsGrid').innerHTML = asset.customValues.map((cv) => `
        <div>
          <div class="meta-item-label">${esc(cv.name)}</div>
          <div class="meta-item-value">${esc(cv.value || '—')}</div>
        </div>
      `).join('');
    } else {
      document.getElementById('customFieldsSection').style.display = 'none';
    }

    document.getElementById('statAssignment').textContent = activeAssignment
      ? `Assigned to ${activeAssignment.employee_name} (since ${new Date(activeAssignment.assigned_at).toLocaleDateString()})`
      : 'Currently Unassigned (Available in Pool)';
    document.getElementById('statLocation').textContent = asset.zone_name || 'Not Assigned to Site';

    const openSchedules = schedules.filter((s) => s.status !== 'COMPLETED');
    if (openSchedules.length > 0) {
      const nextDue = openSchedules[0];
      document.getElementById('statMaintenance').textContent = `${nextDue.title || nextDue.maintenance_type || 'Service'} Due ${new Date(nextDue.due_date).toLocaleDateString()}`;
      document.getElementById('maintStatusBox').style.background = 'var(--status-attn-bg)';
      document.getElementById('statMaintenance').style.color = 'var(--status-attn-text)';
    } else {
      document.getElementById('statMaintenance').textContent = 'Up to Date · No open service requests';
      document.getElementById('maintStatusBox').style.background = 'var(--status-ok-bg)';
      document.getElementById('statMaintenance').style.color = 'var(--status-ok-text)';
    }

    const activityList = document.getElementById('activityTimelineList');
    if (activity.length === 0) {
      activityList.innerHTML = '<div style="color: var(--text-tertiary); font-size: 13px;">No recorded activity yet for this asset.</div>';
    } else {
      activityList.innerHTML = activity.map((act) => `
        <div style="display: flex; gap: 12px; align-items: center; border-bottom: 1px solid var(--status-neutral-bg); padding-bottom: 10px;">
          <div style="width: 32px; height: 32px; border-radius: 50%; background: #E0E7FF; color: #3730A3; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 11px;">
            ${esc(act.employee_name ? act.employee_name.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase() : 'SYS')}
          </div>
          <div>
            <div style="font-size: 13.5px; font-weight: 700;">${esc(act.details || act.action)}</div>
            <div style="font-size: 12px; color: var(--text-secondary);">${esc(act.employee_name || 'System User')} · ${esc(new Date(act.created_at).toLocaleString())}</div>
          </div>
        </div>
      `).join('');
    }

    const asnBody = document.getElementById('assignmentsTableBody');
    if (assignments.length === 0) {
      asnBody.innerHTML = '<tr><td colspan="6" style="padding: 24px; text-align: center; color: var(--text-tertiary);">No assignment history records found.</td></tr>';
    } else {
      asnBody.innerHTML = assignments.map((a) => `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 12px 18px;"><strong>${esc(a.employee_name)}</strong></td>
          <td style="padding: 12px 18px;">${esc(new Date(a.assigned_at).toLocaleString())}</td>
          <td style="padding: 12px 18px;">${a.expected_return ? esc(new Date(a.expected_return).toLocaleDateString()) : '—'}</td>
          <td style="padding: 12px 18px;">${a.returned_at ? esc(new Date(a.returned_at).toLocaleString()) : '<span class="pill-badge pill-ok">Active</span>'}</td>
          <td style="padding: 12px 18px;">${a.returned_at ? `<span class="pill-badge pill-neutral">Returned (${esc(a.condition_at_return || 'N/A')})</span>` : '<span class="pill-badge pill-ok">Checked Out</span>'}</td>
          <td style="padding: 12px 18px; color: var(--text-secondary);">${esc(a.discrepancy_reported ? `[DISCREPANCY] ${a.discrepancy_notes || ''} ` : '')}${esc(a.return_notes || a.notes || '—')}</td>
        </tr>
      `).join('');
    }

    const resvBody = document.getElementById('reservationsTableBody');
    if (resvBody) {
      if (reservations.length === 0) {
        resvBody.innerHTML = '<tr><td colspan="5" style="padding: 20px; text-align: center; color: var(--text-tertiary);">No reservations found for this asset.</td></tr>';
      } else {
        resvBody.innerHTML = reservations.map((r) => `
          <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
            <td style="padding: 12px 18px;"><strong>${esc(r.requested_by_name || r.requested_by_email)}</strong></td>
            <td style="padding: 12px 18px;">${esc(new Date(r.starts_at).toLocaleString())} → ${esc(new Date(r.ends_at).toLocaleString())}</td>
            <td style="padding: 12px 18px;">${esc(r.work_reference || r.purpose || '—')}</td>
            <td style="padding: 12px 18px;"><span class="pill-badge ${r.status === 'ACTIVE' ? 'pill-attn' : (r.status === 'FULFILLED' ? 'pill-ok' : 'pill-neutral')}">${esc(r.status)}</span></td>
            <td style="padding: 12px 18px;">${r.status === 'ACTIVE' && canAssign ? `<button type="button" class="pill-btn pill-btn-light" style="padding:3px 10px; font-size:11px;" data-cancel-reservation="${Number(r.id)}">Cancel</button>` : '—'}</td>
          </tr>
        `).join('');
      }
    }

    const auditContainer = document.getElementById('auditLogsContainer');
    if (auditContainer) {
      if (auditLogs.length === 0) {
        auditContainer.innerHTML = '<div style="font-size:13px; color:var(--text-tertiary);">No audit records found.</div>';
      } else {
        auditContainer.innerHTML = auditLogs.map((al) => `
          <div style="padding:10px 12px; background:var(--status-neutral-bg); border-radius:10px; font-size:12.5px;">
            <strong>${esc(al.action)}</strong> by ${esc(al.actor_email || 'System')} · ${esc(new Date(al.created_at).toLocaleString())}
          </div>
        `).join('');
      }
    }

    const maintBody = document.getElementById('maintenanceRecordsBody');
    if (maintenance.length === 0) {
      maintBody.innerHTML = '<tr><td colspan="5" style="padding: 20px; text-align: center; color: var(--text-tertiary);">No completed maintenance work records found.</td></tr>';
    } else {
      maintBody.innerHTML = maintenance.map((m) => `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 12px 18px;"><strong>${esc(m.title || m.maintenance_type || 'Service')}</strong></td>
          <td style="padding: 12px 18px;">${esc(new Date(m.completed_at).toLocaleDateString())}</td>
          <td style="padding: 12px 18px;">${esc(m.technician_name || 'Staff')}</td>
          <td style="padding: 12px 18px;">${m.cost ? '$' + Number(m.cost).toFixed(2) : '—'}</td>
          <td style="padding: 12px 18px; color: var(--text-secondary);">${esc(m.notes || m.description || '—')}</td>
        </tr>
      `).join('');
    }

    const schedBody = document.getElementById('maintenanceSchedulesBody');
    if (schedules.length === 0) {
      schedBody.innerHTML = '<tr><td colspan="5" style="padding: 20px; text-align: center; color: var(--text-tertiary);">No scheduled maintenance routines found.</td></tr>';
    } else {
      schedBody.innerHTML = schedules.map((s) => `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 12px 18px;"><strong>${esc(s.title || s.maintenance_type || 'Scheduled Service')}</strong></td>
          <td style="padding: 12px 18px;">${esc(new Date(s.due_date).toLocaleDateString())}</td>
          <td style="padding: 12px 18px;">${s.frequency_days ? `Every ${Number(s.frequency_days)} Days` : 'One-time'}</td>
          <td style="padding: 12px 18px;">${esc(s.priority || 'NORMAL')}</td>
          <td style="padding: 12px 18px;"><span class="pill-badge ${s.status === 'COMPLETED' ? 'pill-ok' : 'pill-attn'}">${esc(s.status || 'UPCOMING')}</span></td>
        </tr>
      `).join('');
    }

    const locContainer = document.getElementById('locationHistoryList');
    const movements = activity.filter((a) => (a.action || '').includes('LOCATION') || (a.action || '').includes('ASSIGN') || a.zone_name);
    if (movements.length === 0) {
      locContainer.innerHTML = `<div>Current primary zone: <strong>${esc(asset.zone_name || 'Unassigned')}</strong></div>`;
    } else {
      locContainer.innerHTML = movements.map((m) => `
        <div>• <strong>${esc(m.zone_name || asset.zone_name || 'Site')}</strong> — ${esc(m.details || m.action)} (${esc(new Date(m.created_at).toLocaleString())})</div>
      `).join('');
    }

    const alertsContainer = document.getElementById('alertsContainer');
    if (alerts.length === 0) {
      alertsContainer.innerHTML = `
        <div style="background: var(--status-ok-bg); padding: 12px; border-radius: 12px; font-size: 13px; color: var(--status-ok-text);">
          ✔ No active alerts or telemetry issues for this asset.
        </div>
      `;
    } else {
      alertsContainer.innerHTML = alerts.map((al) => {
        const isResolved = Boolean(al.is_resolved);
        return `
          <div style="background: ${isResolved ? 'var(--status-neutral-bg)' : 'var(--status-alert-bg)'}; padding: 12px; border-radius: 12px; font-size: 13px; color: ${isResolved ? 'var(--text-secondary)' : 'var(--status-alert-text)'};">
            <strong>${esc(al.severity || 'ALERT')}:</strong> ${esc(al.message)} (${esc(new Date(al.created_at).toLocaleString())})
            <span class="pill-badge ${isResolved ? 'pill-neutral' : 'pill-alert'}" style="margin-left: 8px;">${isResolved ? 'RESOLVED' : 'OPEN'}</span>
          </div>
        `;
      }).join('');
    }
  }

  async function openCheckoutModal() {
    const select = document.getElementById('checkoutEmployeeSelect');
    select.innerHTML = '<option value="">Loading employees...</option>';
    document.getElementById('checkoutModal').classList.add('open');

    try {
      const res = await fetch('/api/v1/employees');
      if (res.ok) {
        const raw = await res.json();
        const emps = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        select.innerHTML = '<option value="">Select Employee...</option>';
        emps.forEach((emp) => {
          const opt = document.createElement('option');
          opt.value = emp.id;
          opt.textContent = `${emp.first_name} ${emp.last_name} (${emp.job_title || 'Staff'})`;
          select.appendChild(opt);
        });
      }
    } catch (e) {
      console.error(e);
      select.innerHTML = '<option value="">Failed to load employees</option>';
    }
  }

  function closeCheckoutModal() {
    document.getElementById('checkoutModal').classList.remove('open');
  }

  async function handleCheckout(e) {
    e.preventDefault();
    const employee_id = Number(document.getElementById('checkoutEmployeeSelect').value);
    const expected_return = document.getElementById('checkoutExpectedDate').value || null;
    const notes = document.getElementById('checkoutNotes').value.trim();

    try {
      const res = await fetch('/api/v1/assignments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: Number(currentAssetId),
          employee_id,
          expected_return,
          notes
        })
      });

      if (res.ok) {
        window.showToast?.('Asset successfully checked out', 'success');
        closeCheckoutModal();
        await loadAssetDetails();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to check out asset', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Error checking out asset', 'error');
    }
  }

  async function recordCheckIn() {
    if (!activeAssignment) {
      window.showToast?.('No active checkout assignment to return', 'info');
      return;
    }
    if (!confirm('Confirm return and check-in for this asset?')) return;

    try {
      const res = await fetch(`/api/v1/assignments/${encodeURIComponent(activeAssignment.id)}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Returned via asset details screen' })
      });

      if (res.ok) {
        window.showToast?.('Asset successfully checked in and returned to available inventory', 'success');
        await loadAssetDetails();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Return failed', 'error');
      }
    } catch (e) {
      console.error(e);
      window.showToast?.('Error returning asset', 'error');
    }
  }

  async function openEditModal() {
    if (!currentAssetData) return;
    const asset = currentAssetData.asset;
    document.getElementById('editName').value = asset.name || '';
    document.getElementById('editCondition').value = asset.condition || 'GOOD';
    document.getElementById('editStatus').value = asset.status || 'AVAILABLE';
    document.getElementById('editNotes').value = asset.notes || '';

    const zoneSelect = document.getElementById('editZone');
    try {
      const res = await fetch('/api/v1/zones');
      if (res.ok) {
        const raw = await res.json();
        const zones = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        zoneSelect.innerHTML = '<option value="">— Unassigned —</option>';
        zones.forEach((z) => {
          const opt = document.createElement('option');
          opt.value = z.id;
          opt.textContent = z.name;
          if (Number(z.id) === Number(asset.zone_id)) opt.selected = true;
          zoneSelect.appendChild(opt);
        });
      }
    } catch (e) {
      console.error(e);
    }

    document.getElementById('editModal').classList.add('open');
  }

  function closeEditModal() {
    document.getElementById('editModal').classList.remove('open');
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    const payload = {
      name: document.getElementById('editName').value.trim(),
      condition: document.getElementById('editCondition').value,
      status: document.getElementById('editStatus').value,
      zone_id: document.getElementById('editZone').value ? Number(document.getElementById('editZone').value) : null,
      notes: document.getElementById('editNotes').value.trim()
    };

    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        window.showToast?.('Asset updated successfully', 'success');
        closeEditModal();
        await loadAssetDetails();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Update failed', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Error updating asset', 'error');
    }
  }

  async function openQrLabelModal() {
    if (!currentAssetId) return;
    document.getElementById('qrLabelModal')?.classList.add('open');
    const container = document.getElementById('qrSvgContainer');
    container.textContent = 'Generating QR...';
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}/qr`);
      if (!res.ok) {
        container.textContent = 'Failed to generate QR';
        return;
      }
      const data = await res.json();
      const doc = new DOMParser().parseFromString(data.svg, 'image/svg+xml');
      container.innerHTML = '';
      container.appendChild(document.importNode(doc.documentElement, true));
      document.getElementById('qrLabelTitle').textContent = data.name || '';
      document.getElementById('qrLabelTag').textContent = data.tag_id || '';
    } catch (_) {
      container.textContent = 'Error loading QR';
    }
  }

  function toLocalDatetimeInput(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function openReserveModal() {
    const now = new Date();
    const in1h = new Date(now.getTime() + 3600000);
    const in4h = new Date(now.getTime() + 4 * 3600000);
    document.getElementById('reserveStartsAt').value = toLocalDatetimeInput(in1h);
    document.getElementById('reserveEndsAt').value = toLocalDatetimeInput(in4h);
    document.getElementById('reserveWorkRef').value = '';
    document.getElementById('reservePurpose').value = '';
    document.getElementById('reserveModal')?.classList.add('open');
  }

  async function handleReserveSubmit(e) {
    e.preventDefault();
    const starts_at = new Date(document.getElementById('reserveStartsAt').value).toISOString();
    const ends_at = new Date(document.getElementById('reserveEndsAt').value).toISOString();
    const work_reference = document.getElementById('reserveWorkRef').value.trim() || null;
    const purpose = document.getElementById('reservePurpose').value.trim() || null;
    const res = await fetch('/api/v1/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asset_id: Number(currentAssetId),
        zone_id: currentAssetData?.asset?.zone_id || null,
        starts_at,
        ends_at,
        work_reference,
        purpose
      })
    });
    if (res.ok) {
      window.showToast?.('Asset reserved successfully', 'success');
      document.getElementById('reserveModal')?.classList.remove('open');
      await loadAssetDetails();
    } else {
      const d = await res.json().catch(() => ({}));
      window.showToast?.(d.error || 'Reservation failed', 'error');
    }
  }

  function openLifecycleModal() {
    if (!currentAssetData?.asset) return;
    document.getElementById('targetLifecycleSelect').value = currentAssetData.asset.lifecycle_status || 'ACTIVE';
    document.getElementById('lifecycleReasonInput').value = '';
    document.getElementById('lifecycleModal')?.classList.add('open');
  }

  async function handleLifecycleSubmit(e) {
    e.preventDefault();
    const lifecycle_status = document.getElementById('targetLifecycleSelect').value;
    const reason = document.getElementById('lifecycleReasonInput').value.trim();
    const res = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}/lifecycle`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lifecycle_status, reason })
    });
    if (res.ok) {
      window.showToast?.(`Lifecycle updated to ${lifecycle_status}`, 'success');
      document.getElementById('lifecycleModal')?.classList.remove('open');
      await loadAssetDetails();
    } else {
      const d = await res.json().catch(() => ({}));
      window.showToast?.(d.error || 'Lifecycle transition failed', 'error');
    }
  }

  function openConditionModal() {
    if (!currentAssetData?.asset) return;
    document.getElementById('targetConditionSelect').value = currentAssetData.asset.operational_condition || 'SERVICEABLE';
    document.getElementById('conditionReasonInput').value = '';
    document.getElementById('conditionModal')?.classList.add('open');
  }

  async function handleConditionSubmit(e) {
    e.preventDefault();
    const operational_condition = document.getElementById('targetConditionSelect').value;
    const reason = document.getElementById('conditionReasonInput').value.trim();
    const res = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}/condition`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operational_condition, reason })
    });
    if (res.ok) {
      window.showToast?.(`Condition updated to ${operational_condition}`, 'success');
      document.getElementById('conditionModal')?.classList.remove('open');
      if (getRole() === 'MAINTENANCE STAFF' && operational_condition === 'SERVICEABLE') {
        const probe = await fetch(`/api/v1/assets/${encodeURIComponent(currentAssetId)}/history`);
        if (probe.status === 404) {
          window.location.href = 'maintenance.html';
          return;
        }
      }
      await loadAssetDetails();
    } else {
      const d = await res.json().catch(() => ({}));
      window.showToast?.(d.error || 'Condition update failed', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('editDetailsBtn')?.addEventListener('click', openEditModal);
    document.getElementById('showQrLabelBtn')?.addEventListener('click', openQrLabelModal);
    document.getElementById('printQrLabelBtn')?.addEventListener('click', () => window.print());
    document.getElementById('openReserveModalBtn')?.addEventListener('click', openReserveModal);
    document.getElementById('openLifecycleModalBtn')?.addEventListener('click', openLifecycleModal);
    document.getElementById('openConditionModalBtn')?.addEventListener('click', openConditionModal);
    document.getElementById('checkoutBtn')?.addEventListener('click', openCheckoutModal);
    document.getElementById('checkinBtn')?.addEventListener('click', recordCheckIn);
    document.getElementById('quickCheckinBtn')?.addEventListener('click', recordCheckIn);
    document.querySelectorAll('[data-close-checkout]').forEach((el) => el.addEventListener('click', closeCheckoutModal));
    document.querySelectorAll('[data-close-edit]').forEach((el) => el.addEventListener('click', closeEditModal));
    document.querySelectorAll('[data-close-qr]').forEach((el) => el.addEventListener('click', () => document.getElementById('qrLabelModal')?.classList.remove('open')));
    document.querySelectorAll('[data-close-reserve]').forEach((el) => el.addEventListener('click', () => document.getElementById('reserveModal')?.classList.remove('open')));
    document.querySelectorAll('[data-close-lifecycle]').forEach((el) => el.addEventListener('click', () => document.getElementById('lifecycleModal')?.classList.remove('open')));
    document.querySelectorAll('[data-close-condition]').forEach((el) => el.addEventListener('click', () => document.getElementById('conditionModal')?.classList.remove('open')));
    document.getElementById('checkoutForm')?.addEventListener('submit', handleCheckout);
    document.getElementById('editAssetForm')?.addEventListener('submit', handleEditSubmit);
    document.getElementById('reserveForm')?.addEventListener('submit', handleReserveSubmit);
    document.getElementById('lifecycleForm')?.addEventListener('submit', handleLifecycleSubmit);
    document.getElementById('conditionForm')?.addEventListener('submit', handleConditionSubmit);

    document.getElementById('reservationsTableBody')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-cancel-reservation]');
      if (!btn) return;
      const rid = btn.getAttribute('data-cancel-reservation');
      if (!confirm('Cancel this reservation?')) return;
      const r = await fetch(`/api/v1/reservations/${encodeURIComponent(rid)}/cancel`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled from asset details' })
      });
      if (r.ok) {
        window.showToast?.('Reservation cancelled', 'success');
        await loadAssetDetails();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to cancel reservation', 'error');
      }
    });

    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabId = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        document.getElementById(`tab-${tabId}`)?.classList.add('active');
      });
    });
  });

  window.addEventListener('shell-ready', loadAssetDetails);
  if (window.currentUser) loadAssetDetails();
})();
