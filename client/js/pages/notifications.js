(function () {
  'use strict';

  let role = '';

  function esc(s) {
    return window.escapeHtml ? window.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s);
  }
  function toast(msg, type) {
    if (window.showToast) window.showToast(msg, type || 'info');
  }
  async function api(url, opts) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  async function loadAll() {
    const sess = await api('/api/v1/auth/session');
    role = sess.user?.role_name || '';
    const isOpsOrAdmin = ['ADMIN', 'OPERATIONS MANAGER'].includes(role);
    document.getElementById('runWorkerNowBtn').style.display = isOpsOrAdmin ? '' : 'none';
    document.getElementById('workerRunsSection').hidden = !isOpsOrAdmin;
    document.getElementById('scheduledReportsSection').hidden = !isOpsOrAdmin;

    const [items, unread, pref] = await Promise.all([
      api('/api/v1/notifications'),
      api('/api/v1/notifications/unread-count'),
      api('/api/v1/notifications/preferences')
    ]);
    document.getElementById('unreadCountBadge').textContent = unread.unread || 0;
    document.getElementById('prefMinSev').value = pref.min_severity || 'LOW';
    document.getElementById('prefQuietStart').value = pref.quiet_hours_start || '';
    document.getElementById('prefQuietEnd').value = pref.quiet_hours_end || '';
    document.getElementById('prefTz').value = pref.timezone || 'UTC';

    const inbox = document.getElementById('notifInboxList');
    inbox.innerHTML = items.length ? items.map(n => `
      <div style="border:1px solid rgba(0,0,0,0.08); border-radius:10px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:${n.read_at ? 'transparent' : 'rgba(16,185,129,0.06)'};">
        <div>
          <span class="pill-badge ${n.severity === 'HIGH' ? 'pill-alert' : 'pill-attn'}" style="font-size:10px; margin-right:6px;">${esc(n.severity)}</span>
          <strong>${esc(n.title)}</strong>
          ${n.acknowledged_at ? '<span class="pill-badge pill-ok" style="font-size:10px; margin-left:6px;">ACKNOWLEDGED</span>' : ''}
          <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">${esc(n.message)} · Delivery: ${esc(n.delivery_status)}</div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${n.drill_down_url ? `<a href="${esc(n.drill_down_url)}" class="app-btn">Open →</a>` : ''}
          ${!n.read_at ? `<button type="button" class="app-btn notif-read-btn" data-id="${n.id}">Mark Read</button>` : ''}
          ${!n.acknowledged_at ? `<button type="button" class="app-btn primary notif-ack-btn" data-id="${n.id}">Acknowledge</button>` : ''}
        </div>
      </div>`).join('') : '<p style="color:var(--text-secondary);">No notifications yet.</p>';

    if (isOpsOrAdmin) {
      const [runs, srs] = await Promise.all([
        api('/api/v1/notifications/worker/runs'),
        api('/api/v1/notifications/scheduled-reports')
      ]);
      document.getElementById('workerRunsList').innerHTML = runs.length
        ? runs.map(r => `<div><strong>${esc(r.status)}</strong> · ${esc(r.job_name)} · Owner: ${esc(r.lease_owner || '')} · ${esc(r.started_at || '')} ${r.summary_json ? '· ' + esc(r.summary_json) : ''}</div>`).join('')
        : '<span style="color:var(--text-secondary);">No worker runs recorded yet.</span>';
      document.getElementById('schedReportsList').innerHTML = srs.length
        ? srs.map(s => `<div><strong>${esc(s.name)}</strong> (${esc(s.report_type)}, ${esc(s.cadence)}, ${esc(s.delivery_channel)}) — Status: <strong>${esc(s.delivery_status)}</strong></div>`).join('')
        : '<span style="color:var(--text-secondary);">No scheduled reports configured.</span>';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('runWorkerNowBtn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/v1/notifications/worker/run', { method: 'POST' });
        toast(`Worker completed: ${res.summary?.notifications_created || 0} notification(s) created`, 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('prefsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/notifications/preferences', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            min_severity: document.getElementById('prefMinSev').value,
            quiet_hours_start: document.getElementById('prefQuietStart').value || null,
            quiet_hours_end: document.getElementById('prefQuietEnd').value || null,
            timezone: document.getElementById('prefTz').value || 'UTC'
          })
        });
        toast('Preferences saved', 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('schedReportForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/notifications/scheduled-reports', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: document.getElementById('srName').value.trim(),
            report_type: document.getElementById('srType').value,
            cadence: document.getElementById('srCadence').value,
            delivery_channel: document.getElementById('srChannel').value
          })
        });
        document.getElementById('srName').value = '';
        toast('Scheduled report saved', 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('notifInboxList')?.addEventListener('click', async (e) => {
      const readBtn = e.target.closest('.notif-read-btn');
      const ackBtn = e.target.closest('.notif-ack-btn');
      try {
        if (readBtn) {
          await api(`/api/v1/notifications/${readBtn.dataset.id}/read`, { method: 'POST' });
          await loadAll();
        } else if (ackBtn) {
          await api(`/api/v1/notifications/${ackBtn.dataset.id}/acknowledge`, { method: 'POST' });
          toast('Acknowledged (source issue remains open until resolved)', 'success');
          await loadAll();
        }
      } catch (err) { toast(err.message, 'error'); }
    });
    loadAll().catch(err => toast(err.message, 'error'));
  });
})();
