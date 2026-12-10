(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allRequests = [];

  function canManageRequests() {
    const role = (window.currentUser && (window.currentUser.role_name || window.currentUser.role) || '').toUpperCase();
    return ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF'].includes(role);
  }

  async function loadRequests() {
    const tbody = document.getElementById('requestsTableBody');
    try {
      const res = await fetch('/api/v1/maintenance/requests');
      if (res.ok) {
        const data = await res.json();
        allRequests = Array.isArray(data) ? data : (data && Array.isArray(data.data) ? data.data : []);
        renderRequests(allRequests);
      } else {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Failed to load requests</td></tr>';
      }
    } catch (e) {
      console.error(e);
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Error connecting to database.</td></tr>';
    }
  }

  function renderRequests(requests) {
    const tbody = document.getElementById('requestsTableBody');
    if (!requests || requests.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 30px; color: var(--text-tertiary);">No maintenance requests found. Click "+ Submit Request" to create one.</td></tr>';
      return;
    }

    const manager = canManageRequests();

    tbody.innerHTML = requests.map((req) => {
      const status = (req.status || 'OPEN').toUpperCase();
      const isOpen = status === 'OPEN' || status === 'PENDING';
      const isInProgress = status === 'IN PROGRESS';
      const statusBadge = status === 'COMPLETED' || status === 'APPROVED'
        ? 'pill-ok'
        : (isInProgress ? 'pill-neutral' : (status === 'REJECTED' || status === 'CANCELLED' ? 'pill-alert' : 'pill-attn'));
      const reporter = req.reporter_name || req.requester_name || req.assignee_name || 'Staff';

      let actionsHtml = '<span style="font-size:11px; color:var(--text-tertiary);">Processed</span>';
      if (manager) {
        if (isOpen) {
          actionsHtml = `
            <div style="display: flex; gap: 6px; justify-content: center;">
              <button type="button" class="pill-btn pill-btn-emerald" style="padding: 4px 10px; font-size: 11.5px;" data-req-id="${Number(req.id)}" data-next-status="IN PROGRESS">Start</button>
              <button type="button" class="pill-btn pill-btn-light" style="padding: 4px 10px; font-size: 11.5px;" data-req-id="${Number(req.id)}" data-next-status="COMPLETED">Complete</button>
            </div>
          `;
        } else if (isInProgress) {
          actionsHtml = `<button type="button" class="pill-btn pill-btn-emerald" style="padding: 4px 10px; font-size: 11.5px;" data-req-id="${Number(req.id)}" data-next-status="COMPLETED">Complete</button>`;
        }
      } else if (isOpen || isInProgress) {
        actionsHtml = '<span style="font-size:11px; color:var(--text-tertiary);">Pending Review</span>';
      }

      return `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 14px 18px;"><strong>${esc(reporter)}</strong></td>
          <td style="padding: 14px 18px;">
            <a href="asset-details.html?id=${encodeURIComponent(req.asset_id)}" style="color:var(--text-primary); text-decoration:none; font-weight:700;">${esc(req.asset_name || 'Asset')}</a>
            ${req.asset_tag ? `<br><span class="mono" style="font-size:11px; color:var(--emerald-deep);">${esc(req.asset_tag)}</span>` : ''}
          </td>
          <td style="padding: 14px 18px;">${esc(req.description || 'General Service')}</td>
          <td style="padding: 14px 18px;">${esc(new Date(req.created_at).toLocaleDateString())}</td>
          <td style="padding: 14px 18px;"><span class="pill-badge pill-neutral">${esc(req.priority || 'MEDIUM')}</span></td>
          <td style="padding: 14px 18px;"><span class="pill-badge ${statusBadge}">${esc(status)}</span></td>
          <td style="padding: 14px 18px; text-align: center;">${actionsHtml}</td>
        </tr>
      `;
    }).join('');
  }

  function filterRequests() {
    const q = (document.getElementById('reqSearchInput')?.value || '').toLowerCase();
    const filtered = allRequests.filter((r) => {
      const text = `${r.asset_name || ''} ${r.reporter_name || ''} ${r.requester_name || ''} ${r.description || ''} ${r.status || ''}`.toLowerCase();
      return !q || text.includes(q);
    });
    renderRequests(filtered);
  }

  async function openRequestModal() {
    document.getElementById('requestModal').classList.add('open');
    const select = document.getElementById('reqAssetSelect');
    select.innerHTML = '<option value="">Loading assets...</option>';

    try {
      const res = await fetch('/api/v1/assets');
      if (res.ok) {
        const data = await res.json();
        const assets = Array.isArray(data) ? data : [];
        if (assets.length === 0) {
          select.innerHTML = '<option value="">No assets registered</option>';
        } else {
          select.innerHTML = '<option value="">Select Asset...</option>';
          assets.forEach((a) => {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = `${a.name} (${a.tag_id || 'NO-TAG'})`;
            select.appendChild(opt);
          });
        }
      }
    } catch (e) {
      console.error(e);
      select.innerHTML = '<option value="">Failed to load assets</option>';
    }
  }

  function closeRequestModal() {
    document.getElementById('requestModal').classList.remove('open');
  }

  async function handleSubmitRequest(e) {
    e.preventDefault();
    const asset_id = Number(document.getElementById('reqAssetSelect').value);
    const priority = document.getElementById('reqPriority').value;
    const description = document.getElementById('reqDescription').value.trim();

    if (!asset_id || !description) {
      window.showToast?.('Please fill out all required fields', 'error');
      return;
    }

    try {
      const res = await fetch('/api/v1/maintenance/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id, priority, description })
      });

      if (res.ok) {
        window.showToast?.('Request submitted successfully', 'success');
        closeRequestModal();
        document.getElementById('reqDescription').value = '';
        await loadRequests();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to submit request', 'error');
      }
    } catch (err) {
      console.error(err);
      window.showToast?.('Network error submitting request', 'error');
    }
  }

  async function updateStatus(id, newStatus) {
    try {
      const res = await fetch(`/api/v1/maintenance/requests/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });

      if (res.ok) {
        window.showToast?.(`Request marked as ${newStatus}`, 'success');
        await loadRequests();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to update request', 'error');
      }
    } catch (e) {
      console.error(e);
      window.showToast?.('Error updating request status', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('reqSearchInput')?.addEventListener('input', filterRequests);
    document.querySelectorAll('[data-open-request]').forEach((el) => el.addEventListener('click', openRequestModal));
    document.querySelectorAll('[data-close-request]').forEach((el) => el.addEventListener('click', closeRequestModal));
    document.getElementById('requestForm')?.addEventListener('submit', handleSubmitRequest);

    document.getElementById('requestsTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-req-id]');
      if (btn) {
        updateStatus(btn.getAttribute('data-req-id'), btn.getAttribute('data-next-status'));
      }
    });
  });

  window.addEventListener('shell-ready', loadRequests);
  if (window.currentUser) loadRequests();
})();
