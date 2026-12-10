(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allAlerts = [];
  let currentTab = 'all';

  async function loadAlerts() {
    const container = document.getElementById('alertsContainer');
    try {
      const [alertsRes, statsRes] = await Promise.all([
        fetch('/api/v1/alerts'),
        fetch('/api/v1/alerts/stats')
      ]);

      if (statsRes.ok) {
        const stats = await statsRes.json();
        document.getElementById('allCount').textContent = stats.total || 0;
        document.getElementById('unresolvedCount').textContent = stats.unresolved || 0;
        document.getElementById('resolvedCount').textContent = stats.resolved || 0;
      }

      if (alertsRes.ok) {
        const raw = await alertsRes.json();
        allAlerts = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
        renderAlerts();
      } else {
        container.innerHTML = '<div style="text-align: center; color: var(--rose-crimson); padding: 20px;">Failed to load alerts</div>';
      }
    } catch (e) {
      console.error(e);
      container.innerHTML = '<div style="text-align: center; color: var(--rose-crimson); padding: 20px;">Error connecting to database</div>';
    }
  }

  function renderAlerts() {
    const q = (document.getElementById('alertSearchInput')?.value || '').toLowerCase();
    const container = document.getElementById('alertsContainer');

    const filtered = allAlerts.filter((a) => {
      const isResolved = Boolean(a.is_resolved);
      const matchesTab = currentTab === 'all' ||
        (currentTab === 'unresolved' && !isResolved) ||
        (currentTab === 'resolved' && isResolved);

      const tag = a.asset_tag || a.tag_id || '';
      const text = `${a.message || ''} ${a.severity || ''} ${a.asset_name || ''} ${tag}`.toLowerCase();
      return matchesTab && (!q || text.includes(q));
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div class="neu-panel" style="text-align: center; padding: 40px; color: var(--text-tertiary);">No alerts found for this filter. All operational systems normal.</div>';
      return;
    }

    container.innerHTML = filtered.map((a) => {
      const isResolved = Boolean(a.is_resolved);
      const severity = (a.severity || 'INFO').toUpperCase();
      const isHigh = severity === 'HIGH' || severity === 'CRITICAL';
      const isMed = severity === 'MEDIUM' || severity === 'WARNING';

      const borderColor = isResolved ? 'var(--status-ok-text)' : (isHigh ? 'var(--status-alert-text)' : (isMed ? 'var(--status-attn-text)' : 'var(--text-tertiary)'));
      const badgeClass = isResolved ? 'pill-ok' : (isHigh ? 'pill-alert' : (isMed ? 'pill-attn' : 'pill-neutral'));
      const tag = a.asset_tag || a.tag_id || '';
      const entityId = a.asset_id || a.related_entity_id;

      return `
        <div class="alert-card" style="border-left: 5px solid ${borderColor};">
          <div>
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 4px; flex-wrap: wrap;">
              <span class="pill-badge ${badgeClass}">${esc(severity)}</span>
              <strong style="font-size: 15px; color: ${isResolved ? 'var(--text-primary)' : borderColor};">${esc(a.message)}</strong>
              <span class="mono" style="font-size: 11.5px; color: var(--text-tertiary);">${esc(new Date(a.created_at).toLocaleString())}</span>
            </div>
            ${a.asset_name ? `
              <div style="font-size: 13px; color: var(--text-primary); font-weight: 600; margin-top: 4px;">
                Asset: ${esc(a.asset_name)}${tag ? ` <span class="mono" style="color:var(--emerald-deep); font-size:12px;">(${esc(tag)})</span>` : ''}
              </div>
            ` : ''}
            <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">Status: <strong>${isResolved ? 'Resolved' : 'Open'}</strong></div>
          </div>
          <div style="display: flex; gap: 8px;">
            ${!isResolved ? `
              <button type="button" class="pill-btn pill-btn-emerald" style="padding: 6px 14px; font-size: 12px;" data-resolve-id="${Number(a.id)}">Mark Resolved</button>
            ` : '<span class="pill-badge pill-ok">Resolved</span>'}
            ${entityId ? `
              <a class="pill-btn pill-btn-light" style="padding: 6px 14px; font-size: 12px; text-decoration: none;" href="asset-details.html?id=${encodeURIComponent(entityId)}">View Asset</a>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  async function resolveAlert(id) {
    try {
      const res = await fetch(`/api/v1/alerts/${encodeURIComponent(id)}/resolve`, { method: 'PATCH' });
      if (res.ok) {
        window.showToast?.('Alert marked as resolved', 'success');
        await loadAlerts();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to resolve alert', 'error');
      }
    } catch (e) {
      console.error(e);
      window.showToast?.('Error resolving alert', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('alertSearchInput')?.addEventListener('input', renderAlerts);

    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentTab = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderAlerts();
      });
    });

    document.getElementById('alertsContainer')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-resolve-id]');
      if (btn) resolveAlert(btn.getAttribute('data-resolve-id'));
    });
  });

  window.addEventListener('shell-ready', loadAlerts);
  if (window.currentUser) loadAlerts();
})();
