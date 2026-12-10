(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allActivities = [];

  async function loadActivity() {
    const tbody = document.getElementById('activityTableBody');
    try {
      const res = await fetch('/api/v1/activity');
      if (res.ok) {
        const json = await res.json();
        allActivities = Array.isArray(json) ? json : (json.data || []);

        const actions = [...new Set(allActivities.map((a) => a.action))].filter(Boolean);
        const sel = document.getElementById('actionFilterSelect');
        if (sel) {
          sel.innerHTML = '<option value="all">All Actions</option>';
          actions.forEach((act) => {
            const opt = document.createElement('option');
            opt.value = act;
            opt.textContent = act;
            sel.appendChild(opt);
          });
        }

        renderActivity(allActivities);
      } else {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Failed to load activity logs</td></tr>';
      }
    } catch (e) {
      console.error(e);
      tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--rose-crimson);">Error connecting to database.</td></tr>';
    }
  }

  function renderActivity(activities) {
    const tbody = document.getElementById('activityTableBody');
    if (!activities || activities.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 30px; color: var(--text-tertiary);">No activity events recorded yet.</td></tr>';
      return;
    }

    tbody.innerHTML = activities.map((a) => {
      const actorName = a.employee_name || a.user_email || 'System';
      const initials = actorName.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase() || 'SYS';
      const tag = a.asset_tag || a.tag_id || '';
      const assetCell = a.asset_name
        ? `<a href="asset-details.html?id=${encodeURIComponent(a.asset_id)}" style="color:var(--text-primary); text-decoration:none; font-weight:600;">${esc(a.asset_name)}</a>${tag ? ` <span class="mono" style="font-size:11px; color:var(--emerald-deep);">(${esc(tag)})</span>` : ''}`
        : '<span style="color:var(--text-tertiary);">—</span>';

      return `
        <tr style="border-bottom: 1px solid var(--status-neutral-bg);">
          <td style="padding: 14px 18px;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="width: 26px; height: 26px; border-radius: 50%; background: #E0E7FF; color: #3730A3; font-size: 10px; font-weight: 700; display: flex; align-items: center; justify-content: center;">${esc(initials)}</div>
              <strong>${esc(actorName)}</strong>
            </div>
          </td>
          <td style="padding: 14px 18px;"><span class="pill-badge pill-neutral">${esc(a.action)}</span></td>
          <td style="padding: 14px 18px;">${assetCell}</td>
          <td style="padding: 14px 18px;">${esc(a.zone_name || '—')}</td>
          <td style="padding: 14px 18px; color: var(--text-secondary);">${esc(a.details || '—')}</td>
          <td style="padding: 14px 18px;" class="mono">${esc(new Date(a.created_at).toLocaleString())}</td>
        </tr>
      `;
    }).join('');
  }

  function filterActivity() {
    const q = (document.getElementById('activitySearchInput')?.value || '').toLowerCase();
    const actionVal = document.getElementById('actionFilterSelect')?.value || 'all';

    const filtered = allActivities.filter((a) => {
      const text = `${a.employee_name || ''} ${a.user_email || ''} ${a.action || ''} ${a.asset_name || ''} ${a.asset_tag || ''} ${a.tag_id || ''} ${a.details || ''} ${a.zone_name || ''}`.toLowerCase();
      const matchesSearch = !q || text.includes(q);
      const matchesAction = actionVal === 'all' || a.action === actionVal;
      return matchesSearch && matchesAction;
    });

    renderActivity(filtered);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('activitySearchInput')?.addEventListener('input', filterActivity);
    document.getElementById('actionFilterSelect')?.addEventListener('change', filterActivity);
  });

  window.addEventListener('shell-ready', loadActivity);
  if (window.currentUser) loadActivity();
})();
