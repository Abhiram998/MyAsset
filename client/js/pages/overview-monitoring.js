(function () {
  'use strict';

  const POLL_MS = 60000;
  let lastSuccessMs = 0;
  let pollTimer = null;

  function esc(s) {
    return window.escapeHtml ? window.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s);
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function showWarning(msg) {
    const el = document.getElementById('monWarningBanner');
    if (!el) return;
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  }

  function updateStaleBadge() {
    const badge = document.getElementById('monFreshnessBadge');
    if (!badge || !lastSuccessMs) return;
    const ageSec = Math.round((Date.now() - lastSuccessMs) / 1000);
    if (ageSec > 120) {
      badge.textContent = `Stale (${Math.round(ageSec / 60)}m old)`;
      badge.className = 'pill-badge pill-alert';
    } else {
      badge.textContent = 'Periodic (60s)';
      badge.className = 'pill-badge pill-ok';
    }
  }

  async function loadZones() {
    const sel = document.getElementById('monZoneFilter');
    if (!sel) return;
    try {
      const res = await fetch('/api/v1/zones');
      if (!res.ok) return;
      const zones = await res.json();
      if (!Array.isArray(zones)) return;
      const prev = sel.value;
      sel.innerHTML = '<option value="">All Authorized Zones</option>' +
        zones.map(z => `<option value="${Number(z.id)}">${esc(z.name)}</option>`).join('');
      if (prev) sel.value = prev;
    } catch (_) {}
  }

  async function loadMonitoring() {
    const sel = document.getElementById('monZoneFilter');
    const qs = sel && sel.value ? `?zone_id=${encodeURIComponent(sel.value)}` : '';
    const refreshBtn = document.getElementById('monRefreshBtn');
    if (refreshBtn) refreshBtn.disabled = true;

    try {
      const [sumRes, excRes] = await Promise.all([
        fetch(`/api/v1/monitoring/summary${qs}`),
        fetch(`/api/v1/monitoring/exceptions${qs}`)
      ]);
      if (!sumRes.ok || !excRes.ok) {
        throw new Error(`Refresh failed (HTTP ${sumRes.status}/${excRes.status})`);
      }
      const sum = await sumRes.json();
      const exc = await excRes.json();
      lastSuccessMs = Date.now();
      showWarning('');

      const dt = new Date(sum.generated_at || Date.now());
      setText('monLastRefreshed', dt.toLocaleTimeString());
      updateStaleBadge();

      const ble = sum.ble_monitoring || {};
      setText('monBleBadge', `BLE: ${ble.status || 'NOT_MONITORED'} (Phase 8)`);

      const wf = sum.workforce || {};
      setText('monWorkforce', `${wf.checked_in || 0} / ${wf.active_employees || 0}`);
      setText('monWorkforceSub', `Checked in · ${wf.incomplete_sessions || 0} incomplete · ${wf.pending_corrections || 0} corrections`);

      const wo = sum.work_orders || {};
      setText('monWorkOrders', `${wo.active || 0} active`);
      setText('monWorkOrdersSub', `${wo.overdue || 0} overdue · ${wo.completed || 0} completed · ${wo.total || 0} total`);

      const tk = sum.tasks || {};
      setText('monTasks', `${tk.verified_completed || 0} verified`);
      setText('monTasksSub', `${tk.submitted || 0} awaiting review · ${tk.overdue || 0} overdue · ${tk.cancelled || 0} cancelled`);

      const m = sum.maintenance || {};
      setText('monMaint', `${m.unsafe_assets_awaiting_clearance || 0} unsafe`);
      setText('monMaintSub', `${m.awaiting_inspection || 0} awaiting insp. · ${m.overdue_schedules || 0} overdue`);

      const tr = sum.transfers || {};
      setText('monTransfers', `${tr.in_transit || 0} in transit`);
      setText('monTransfersSub', `${tr.requested || 0} requested · ${tr.disputed || 0} disputed · ${tr.overdue || 0} overdue`);

      const items = exc.exceptions || [];
      setText('monExcCount', String(items.length));
      const listEl = document.getElementById('monExceptionsList');
      if (listEl) {
        if (items.length === 0) {
          listEl.innerHTML = '<span style="color:var(--text-secondary);">No open operational exceptions in scope.</span>';
        } else {
          listEl.innerHTML = items.map(it => {
            const cls = it.severity === 'HIGH' ? 'pill-alert' : (it.severity === 'MEDIUM' ? 'pill-attn' : 'pill-neutral');
            return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; background:rgba(0,0,0,0.03); border-radius:8px;">
              <span><span class="pill-badge ${cls}" style="font-size:10px; margin-right:6px;">${esc(it.severity)}</span>${esc(it.title)}</span>
              <a href="${esc(it.drill_down_url || 'overview.html')}" class="link-more" style="font-size:11.5px;">Open →</a>
            </div>`;
          }).join('');
        }
      }
    } catch (err) {
      showWarning(`Data refresh warning: ${err.message}. Showing last loaded snapshot.`);
      updateStaleBadge();
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadMonitoring();
      } else {
        updateStaleBadge();
      }
    }, POLL_MS);
  }

  function init() {
    const role = (window.currentUser && window.currentUser.role_name) || '';
    const evalBtn = document.getElementById('monEvaluateBtn');
    if (evalBtn && (role === 'ADMIN' || role === 'OPERATIONS MANAGER')) {
      evalBtn.style.display = '';
      evalBtn.addEventListener('click', async () => {
        evalBtn.disabled = true;
        try {
          const res = await fetch('/api/v1/monitoring/evaluate', { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Evaluator failed');
          window.showToast?.(`Evaluator ran: ${data.alerts_created || 0} new alert(s), ${data.expired_reservations || 0} reservation(s) expired`, 'success');
          await loadMonitoring();
        } catch (err) {
          window.showToast?.(err.message, 'error');
        } finally {
          evalBtn.disabled = false;
        }
      });
    }
    document.getElementById('monRefreshBtn')?.addEventListener('click', loadMonitoring);
    document.getElementById('monZoneFilter')?.addEventListener('change', loadMonitoring);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') updateStaleBadge();
    });

    loadZones().then(loadMonitoring);
    startPolling();
  }

  window.addEventListener('shell-ready', init);
  if (window.currentUser) init();
})();
