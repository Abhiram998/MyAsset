(function () {
  'use strict';

  let currentUser = null;
  let allTransfers = [];

  function esc(s) {
    return window.MyAssetCore ? window.MyAssetCore.escapeHtml(String(s || '')) : String(s || '');
  }

  function toast(msg, type) {
    if (window.MyAssetCore && window.MyAssetCore.toast) window.MyAssetCore.toast(msg, type || 'info');
  }

  function statusBadge(st, overdue) {
    const color = st === 'COMPLETED' ? '#1b7a4a' : st === 'DISPUTED' || st === 'REJECTED' ? '#b91c1c' : st === 'IN_TRANSIT' ? '#1d4ed8' : '#4b5563';
    const extra = overdue ? ' <span style="background:#fee2e2;color:#b91c1c;padding:2px 6px;border-radius:99px;font-size:11px;font-weight:700;">OVERDUE</span>' : '';
    return `<span style="background:rgba(0,0,0,0.06);color:${color};padding:3px 8px;border-radius:99px;font-size:11px;font-weight:700;">${esc(st)}</span>${extra}`;
  }

  async function api(url, opts) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function renderTransfers() {
    const box = document.getElementById('transfersList');
    const q = (document.getElementById('trSearchInput').value || '').toLowerCase();
    const rows = allTransfers.filter(t => !q || `${t.code} ${t.asset_name} ${t.destination_zone_name} ${t.status}`.toLowerCase().includes(q));
    if (rows.length === 0) {
      box.innerHTML = '<p style="color:var(--text-secondary);">No asset transfers found.</p>';
      return;
    }

    const canApprove = currentUser && ['ADMIN', 'OPERATIONS MANAGER'].includes(currentUser.role_name);
    box.innerHTML = rows.map(t => {
      const actions = [];
      if (t.status === 'REQUESTED' && canApprove) {
        actions.push(`<button type="button" class="app-btn primary tr-action-btn" data-id="${t.id}" data-act="approve">Approve</button>`);
        actions.push(`<button type="button" class="app-btn tr-action-btn" data-id="${t.id}" data-act="reject">Reject</button>`);
      }
      if (t.status === 'APPROVED' || t.status === 'READY_FOR_DISPATCH') {
        actions.push(`<button type="button" class="app-btn primary tr-action-btn" data-id="${t.id}" data-act="dispatch">Confirm Dispatch</button>`);
      }
      if (t.status === 'IN_TRANSIT') {
        actions.push(`<button type="button" class="app-btn primary tr-action-btn" data-id="${t.id}" data-act="receive">Confirm Receipt</button>`);
        actions.push(`<button type="button" class="app-btn tr-action-btn" data-id="${t.id}" data-act="dispute">Report Damaged</button>`);
      }
      if (['REQUESTED', 'APPROVED', 'READY_FOR_DISPATCH'].includes(t.status)) {
        actions.push(`<button type="button" class="app-btn tr-action-btn" data-id="${t.id}" data-act="cancel">Cancel</button>`);
      }

      return `
        <div style="border:1px solid rgba(0,0,0,0.08); border-radius:12px; padding:14px; display:flex; flex-direction:column; gap:6px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <strong>${esc(t.code)} — ${esc(t.asset_name)} (${esc(t.asset_tag || '')})</strong>
            <div>${statusBadge(t.status, t.is_overdue)}</div>
          </div>
          <div style="font-size:13px; color:var(--text-secondary);">
            From: <strong>${esc(t.source_zone_name || 'Unassigned')}</strong> → To: <strong>${esc(t.destination_zone_name || 'N/A')}</strong>
            ${t.reason ? ' · ' + esc(t.reason) : ''}
          </div>
          ${t.exception_notes ? `<div style="font-size:12px; color:#b91c1c;">Exception: ${esc(t.exception_notes)}</div>` : ''}
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:4px;">${actions.join('')}</div>
        </div>
      `;
    }).join('');
  }

  async function loadAll() {
    const sess = await api('/api/v1/auth/session');
    currentUser = sess.user;
    allTransfers = await api('/api/v1/transfers');
    renderTransfers();
  }

  async function openNewModal() {
    const [assets, zones, emps] = await Promise.all([
      api('/api/v1/assets'),
      api('/api/v1/transfers/destination-zones'),
      api('/api/v1/employees').catch(() => [])
    ]);
    document.getElementById('trAssetSelect').innerHTML = assets.map(a => `<option value="${a.id}">${esc(a.name)} (${esc(a.tag_id || '')})</option>`).join('');
    document.getElementById('trDestZoneSelect').innerHTML = zones.map(z => `<option value="${z.id}">${esc(z.location_name ? z.location_name + ' — ' + z.name : z.name)}</option>`).join('');
    document.getElementById('trDestCustodianSelect').innerHTML = '<option value="">— None —</option>' + (emps || []).map(e => `<option value="${e.id}">${esc(e.first_name)} ${esc(e.last_name)}</option>`).join('');
    document.getElementById('newTransferModal').classList.add('open');
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('openNewTransferBtn').addEventListener('click', openNewModal);
    document.getElementById('closeNewTransferBtn').addEventListener('click', () => document.getElementById('newTransferModal').classList.remove('open'));
    document.getElementById('trSearchInput').addEventListener('input', renderTransfers);

    document.getElementById('newTransferForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/transfers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset_id: Number(document.getElementById('trAssetSelect').value),
            destination_zone_id: Number(document.getElementById('trDestZoneSelect').value),
            destination_custodian_id: document.getElementById('trDestCustodianSelect').value ? Number(document.getElementById('trDestCustodianSelect').value) : null,
            expected_arrival_at: document.getElementById('trExpectedArrival').value || null,
            reason: document.getElementById('trReason').value || ''
          })
        });
        document.getElementById('newTransferModal').classList.remove('open');
        toast('Transfer requested', 'success');
        await loadAll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('transfersList').addEventListener('click', async (e) => {
      const btn = e.target.closest('.tr-action-btn');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      try {
        if (act === 'approve') {
          await api(`/api/v1/transfers/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: 'Approved via Transfers UI' }) });
        } else if (act === 'dispatch') {
          await api(`/api/v1/transfers/${id}/dispatch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ condition_at_departure: 'SERVICEABLE', notes: 'Dispatched' }) });
        } else if (act === 'receive') {
          await api(`/api/v1/transfers/${id}/receive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE', discrepancy: false, notes: 'Received in serviceable condition' }) });
        } else if (act === 'dispute') {
          await api(`/api/v1/transfers/${id}/receive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ condition_at_arrival: 'UNSAFE', discrepancy: true, notes: 'Damaged on arrival — flagged for inspection' }) });
        } else if (act === 'reject' || act === 'cancel') {
          await api(`/api/v1/transfers/${id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: act === 'reject' ? 'REJECTED' : 'CANCELLED', reason: `${act} via Transfers UI` }) });
        }
        toast('Transfer updated', 'success');
        await loadAll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    loadAll().catch(err => toast(err.message, 'error'));
  });
})();
