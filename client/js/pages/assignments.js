(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allAssignments = [];
  let currentFilter = 'all';

  function getRole() {
    return ((window.currentUser && (window.currentUser.role_name || window.currentUser.role)) || '').toUpperCase();
  }

  function checkRolePermissions() {
    const role = getRole();
    const canCheckout = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(role);
    const appBtn = document.getElementById('appCheckoutBtn');
    const pageBtn = document.getElementById('pageCheckoutBtn');
    if (appBtn) appBtn.style.display = canCheckout ? '' : 'none';
    if (pageBtn) pageBtn.style.display = canCheckout ? '' : 'none';
  }

  async function loadData() {
    checkRolePermissions();
    await Promise.all([loadStats(), loadAssignments()]);
  }

  async function loadStats() {
    try {
      const res = await fetch('/api/v1/assignments/stats');
      if (res.ok) {
        const stats = await res.json();
        document.getElementById('kpiCheckedOut').textContent = stats.checked_out || 0;
        document.getElementById('kpiOverdue').textContent = stats.overdue || 0;
        document.getElementById('kpiDueToday').textContent = stats.due_today || 0;
        document.getElementById('kpiReturnedToday').textContent = stats.returned_today || 0;
      }
    } catch (e) {
      console.error('Failed to load stats:', e);
    }
  }

  async function loadAssignments() {
    const tbody = document.getElementById('assignmentsTableBody');
    try {
      const res = await fetch('/api/v1/assignments');
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      allAssignments = Array.isArray(data) ? data : [];

      const activeCount = allAssignments.filter((a) => !a.returned_at).length;
      const returnedCount = allAssignments.filter((a) => a.returned_at).length;
      document.getElementById('countAll').textContent = allAssignments.length;
      document.getElementById('countActive').textContent = activeCount;
      document.getElementById('countReturned').textContent = returnedCount;

      renderAssignments();
    } catch (e) {
      console.error(e);
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Error connecting to database.</td></tr>';
    }
  }

  function renderAssignments() {
    const q = (document.getElementById('searchInput')?.value || '').toLowerCase();
    const tbody = document.getElementById('assignmentsTableBody');
    const canReturn = getRole() !== 'MAINTENANCE STAFF';

    const filtered = allAssignments.filter((a) => {
      const matchesFilter = currentFilter === 'all' ||
        (currentFilter === 'active' && !a.returned_at) ||
        (currentFilter === 'returned' && a.returned_at);

      const tag = a.asset_tag || a.tag_id || '';
      const text = `${a.asset_name || ''} ${tag} ${a.employee_name || ''} ${a.zone_name || ''} ${a.notes || ''}`.toLowerCase();
      return matchesFilter && (!q || text.includes(q));
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 30px; color: var(--text-tertiary);">No assignment records found.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map((a) => {
      const isActive = !a.returned_at;
      const isOverdue = isActive && a.expected_return && new Date(a.expected_return) < new Date();
      let statusBadge = '<span class="pill-badge pill-ok">Active</span>';
      if (!isActive) statusBadge = '<span class="pill-badge pill-neutral">Returned</span>';
      else if (isOverdue) statusBadge = '<span class="pill-badge pill-alert">Overdue</span>';

      const tag = a.asset_tag || a.tag_id || '';

      return `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 14px 18px;">
            <a href="asset-details.html?id=${encodeURIComponent(a.asset_id)}" style="color:var(--text-primary); text-decoration:none; font-weight:700;">${esc(a.asset_name)}</a>
            <br><span class="mono" style="font-size:11.5px; color:var(--emerald-deep);">${esc(tag)}</span>
          </td>
          <td style="padding: 14px 18px; font-weight:600;">${esc(a.employee_name)}</td>
          <td style="padding: 14px 18px;">${esc(a.zone_name || '—')}</td>
          <td style="padding: 14px 18px;">${esc(new Date(a.assigned_at).toLocaleString())}</td>
          <td style="padding: 14px 18px;">${a.expected_return ? esc(new Date(a.expected_return).toLocaleDateString()) : '—'}</td>
          <td style="padding: 14px 18px;">${statusBadge}</td>
          <td style="padding: 14px 18px; text-align: center;">
            ${isActive && canReturn
              ? `<button type="button" class="pill-btn pill-btn-emerald" style="padding: 5px 12px; font-size: 11.5px;" data-return-id="${Number(a.id)}" data-asset-name="${esc(a.asset_name)}">Return</button>`
              : (isActive ? '<span style="font-size:11px; color:var(--text-tertiary);">In Use</span>' : `<span style="font-size:11px; color:var(--text-tertiary);">${esc(new Date(a.returned_at).toLocaleDateString())}</span>`)}
          </td>
        </tr>
      `;
    }).join('');
  }

  async function openCheckoutModal() {
    document.getElementById('checkoutModal').classList.add('open');
    const assetSelect = document.getElementById('assetSelect');
    const employeeSelect = document.getElementById('employeeSelect');

    assetSelect.innerHTML = '<option value="">Loading available assets...</option>';
    employeeSelect.innerHTML = '<option value="">Loading employees...</option>';

    try {
      const [assetsRes, empsRes] = await Promise.all([
        fetch('/api/v1/assets?status=AVAILABLE'),
        fetch('/api/v1/employees')
      ]);

      if (assetsRes.ok && empsRes.ok) {
        const rawAssets = await assetsRes.json();
        const rawEmps = await empsRes.json();
        const assets = Array.isArray(rawAssets) ? rawAssets : [];
        const emps = Array.isArray(rawEmps) ? rawEmps : [];

        if (assets.length === 0) {
          assetSelect.innerHTML = '<option value="">No assets currently available for checkout</option>';
        } else {
          assetSelect.innerHTML = '<option value="">Select Asset...</option>';
          assets.forEach((a) => {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = `${a.name} (${a.tag_id || 'NO-TAG'})`;
            assetSelect.appendChild(opt);
          });
        }

        if (emps.length === 0) {
          employeeSelect.innerHTML = '<option value="">No personnel registered</option>';
        } else {
          employeeSelect.innerHTML = '<option value="">Select Personnel...</option>';
          emps.forEach((emp) => {
            const opt = document.createElement('option');
            opt.value = emp.id;
            opt.textContent = `${emp.first_name} ${emp.last_name} (${emp.role_name || emp.job_title || 'Staff'})`;
            employeeSelect.appendChild(opt);
          });
        }
      }
    } catch (e) {
      console.error(e);
      window.showToast?.('Error loading selection data', 'error');
    }
  }

  function closeCheckoutModal() {
    document.getElementById('checkoutModal').classList.remove('open');
  }

  async function handleCheckoutSubmit(e) {
    e.preventDefault();
    const asset_id = Number(document.getElementById('assetSelect').value);
    const employee_id = Number(document.getElementById('employeeSelect').value);
    const expected_return = document.getElementById('expectedReturnDate').value || null;
    const notes = document.getElementById('assignmentNotes').value.trim();

    if (!asset_id || !employee_id) {
      window.showToast?.('Please select both an asset and an employee', 'error');
      return;
    }

    try {
      const res = await fetch('/api/v1/assignments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id, employee_id, expected_return, notes })
      });

      if (res.ok) {
        window.showToast?.('Equipment successfully checked out', 'success');
        closeCheckoutModal();
        await loadData();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to checkout asset', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Error checking out asset', 'error');
    }
  }

  async function returnAssignment(assignmentId, assetName) {
    if (!confirm(`Confirm check-in and return for "${assetName}"?`)) return;

    try {
      const res = await fetch(`/api/v1/assignments/${encodeURIComponent(assignmentId)}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Returned via assignments list' })
      });

      if (res.ok) {
        window.showToast?.(`"${assetName}" returned and inventory updated`, 'success');
        await loadData();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Return failed', 'error');
      }
    } catch (e) {
      console.error(e);
      window.showToast?.('Error returning assignment', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('searchInput')?.addEventListener('input', renderAssignments);
    document.getElementById('appCheckoutBtn')?.addEventListener('click', openCheckoutModal);
    document.getElementById('pageCheckoutBtn')?.addEventListener('click', openCheckoutModal);
    document.querySelectorAll('[data-close-checkout]').forEach((el) => el.addEventListener('click', closeCheckoutModal));
    document.getElementById('checkoutForm')?.addEventListener('submit', handleCheckoutSubmit);

    document.querySelectorAll('.filter-chip[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        currentFilter = chip.getAttribute('data-filter');
        document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        renderAssignments();
      });
    });

    document.getElementById('assignmentsTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-return-id]');
      if (btn) {
        returnAssignment(btn.getAttribute('data-return-id'), btn.getAttribute('data-asset-name') || 'Asset');
      }
    });
  });

  window.addEventListener('shell-ready', loadData);
  if (window.currentUser) loadData();
})();
