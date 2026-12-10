(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);

  async function loadReportsData() {
    try {
      const [statsRes, analyticsRes] = await Promise.all([
        fetch('/api/v1/reports/stats'),
        fetch('/api/v1/reports/analytics')
      ]);

      if (statsRes.ok) {
        const stats = await statsRes.json();
        document.getElementById('kpiTotalAssets').textContent = stats.total_assets || 0;
        document.getElementById('kpiUtilization').textContent = `${stats.fleet_utilization || 0}%`;
        const costEl = document.getElementById('kpiMaintCost');
        if (stats.maintenance_cost !== null && stats.maintenance_cost !== undefined) {
          costEl.textContent = `$${Number(stats.maintenance_cost).toLocaleString()}`;
        } else {
          costEl.textContent = 'N/A (Phase 6)';
          costEl.style.fontSize = '18px';
        }
        document.getElementById('kpiActiveAssignments').textContent = stats.active_assignments || 0;
        document.getElementById('kpiAlerts').textContent = stats.security_alerts || 0;
      }

      if (analyticsRes.ok) {
        const analytics = await analyticsRes.json();
        renderBreakdown(analytics.status_breakdown || []);
        renderZones(analytics.zone_distribution || []);
      }
    } catch (e) {
      console.error('Failed to load reports data:', e);
    }
  }

  function renderBreakdown(statuses) {
    const container = document.getElementById('statusBreakdownContainer');
    if (!Array.isArray(statuses) || statuses.length === 0) {
      container.innerHTML = '<div style="color:var(--text-tertiary);">No assets registered.</div>';
      return;
    }

    const total = statuses.reduce((sum, s) => sum + Number(s.count || 0), 0) || 1;
    container.innerHTML = statuses.map((s) => {
      const count = Number(s.count || 0);
      const pct = Math.round((count / total) * 100);
      return `
        <div>
          <div style="display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 600; margin-bottom: 4px;">
            <span>${esc(s.status)}</span>
            <span>${count} units (${pct}%)</span>
          </div>
          <div style="width: 100%; height: 8px; background: rgba(200,192,175,0.3); border-radius: 4px; overflow: hidden;">
            <div style="width: ${pct}%; height: 100%; background: var(--emerald-deep); border-radius: 4px;"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderZones(zones) {
    const container = document.getElementById('zoneDistributionContainer');
    if (!Array.isArray(zones) || zones.length === 0) {
      container.innerHTML = '<div style="color:var(--text-tertiary);">No zones configured.</div>';
      return;
    }

    const total = zones.reduce((sum, z) => sum + Number(z.count || 0), 0) || 1;
    container.innerHTML = zones.map((z) => {
      const count = Number(z.count || 0);
      const pct = Math.round((count / total) * 100);
      return `
        <div>
          <div style="display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 600; margin-bottom: 4px;">
            <span>📍 ${esc(z.zone_name)}</span>
            <span>${count} assets (${pct}%)</span>
          </div>
          <div style="width: 100%; height: 8px; background: rgba(200,192,175,0.3); border-radius: 4px; overflow: hidden;">
            <div style="width: ${pct}%; height: 100%; background: var(--brand-accent); border-radius: 4px;"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const exportBtn = document.getElementById('exportMenuBtn');
    const exportMenu = document.getElementById('exportMenu');
    exportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      exportMenu?.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.export-dropdown')) {
        exportMenu?.classList.remove('open');
      }
    });
  });

  window.addEventListener('shell-ready', loadReportsData);
  if (window.currentUser) loadReportsData();
})();
