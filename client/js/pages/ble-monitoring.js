(function () {
  'use strict';

  let role = '';

  function esc(s) {
    return window.escapeHtml ? window.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s);
  }

  function toast(msg, type) {
    if (window.showToast) window.showToast(msg, type || 'info');
  }

  function formatTime(iso) {
    if (!iso) return 'Never';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Never';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function healthBadgeClass(status) {
    if (status === 'ONLINE') return 'pill-ok';
    if (status === 'STALE') return 'pill-attn';
    if (status === 'SCANNER_ERROR' || status === 'REVOKED') return 'pill-alert';
    return 'pill-neutral';
  }

  function detectionBadgeClass(status) {
    if (status === 'DETECTED') return 'pill-ok';
    if (status === 'NOT_RECENTLY_DETECTED') return 'pill-attn';
    return 'pill-neutral';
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
    document.getElementById('openEnrollGwBtn').style.display = role === 'ADMIN' ? '' : 'none';
    document.getElementById('openRegTagBtn').style.display = ['ADMIN', 'OPERATIONS MANAGER'].includes(role) ? '' : 'none';

    const [gws, tags, excs] = await Promise.all([
      api('/api/v1/ble/gateways').catch(() => []),
      api('/api/v1/ble/tags').catch(() => []),
      api('/api/v1/ble/exceptions').catch(() => [])
    ]);

    // Populate KPI cards from live API responses
    const activeTags = tags.filter(t => t.enrollment_status === 'ACTIVE');
    const detectedTags = activeTags.filter(t => t.detection_status === 'DETECTED');
    const enabledGws = gws.filter(g => g.status === 'ENABLED');
    const onlineGws = enabledGws.filter(g => g.health_status === 'ONLINE');
    const openExcs = excs.filter(e => e.status === 'OPEN');

    document.getElementById('kpiTotalTags').textContent = String(activeTags.length);
    document.getElementById('kpiTagsSub').textContent = `${tags.length} total registered`;
    document.getElementById('kpiDetectedTags').textContent = String(detectedTags.length);
    document.getElementById('kpiActiveGateways').textContent = String(enabledGws.length);
    document.getElementById('kpiGatewaysSub').textContent = `${onlineGws.length} online now`;
    document.getElementById('kpiOpenExceptions').textContent = String(openExcs.length);

    // Gateways section
    document.getElementById('gwSectionCount').textContent = `${gws.length} gateway${gws.length === 1 ? '' : 's'}`;
    const gwBox = document.getElementById('bleGatewaysList');
    gwBox.innerHTML = gws.length ? gws.map(g => `
      <div class="ble-item-card">
        <div class="ble-item-top">
          <div>
            <div class="ble-item-title">${esc(g.gateway_code)} — ${esc(g.name)}</div>
            <div class="ble-item-sub">Credential prefix: <code>${esc(g.credential_prefix)}</code></div>
          </div>
          <span class="pill-badge ${healthBadgeClass(g.health_status)}">${esc(g.health_status)}</span>
        </div>
        <div class="ble-meta-grid">
          <div><span class="ble-meta-label">Assigned Zone</span><span class="ble-meta-val">${esc(g.zone_name || 'N/A')}</span></div>
          <div><span class="ble-meta-label">Scanner</span><span class="ble-meta-val">${esc(g.scanner_status || 'UNKNOWN')}</span></div>
          <div><span class="ble-meta-label">Last Heartbeat</span><span class="ble-meta-val">${esc(formatTime(g.last_heartbeat_at))}</span></div>
          <div><span class="ble-meta-label">Status</span><span class="ble-meta-val">${esc(g.status)}</span></div>
        </div>
        ${role === 'ADMIN' && g.status !== 'REVOKED' ? `<div style="display:flex; justify-content:flex-end;"><button type="button" class="app-btn gw-revoke-btn" data-id="${g.id}">Revoke</button></div>` : ''}
      </div>`).join('') : '<p style="color:var(--text-secondary);">No BLE gateways enrolled yet.</p>';

    // BLE Tags section
    document.getElementById('tagSectionCount').textContent = `${tags.length} tag${tags.length === 1 ? '' : 's'}`;
    const tagBox = document.getElementById('bleTagsList');
    tagBox.innerHTML = tags.length ? tags.map(t => `
      <div class="ble-item-card">
        <div class="ble-item-top">
          <div>
            <div class="ble-item-title">${esc(t.asset_name || 'Unlinked Asset')}</div>
            <div class="ble-item-sub"><code>${esc(t.tag_identifier)}</code> · ${esc(t.tag_profile)}</div>
          </div>
          <span class="pill-badge ${detectionBadgeClass(t.detection_status)}">${esc(t.detection_status)}</span>
        </div>
        <div class="ble-meta-grid">
          <div><span class="ble-meta-label">Signal Quality</span><span class="ble-meta-val">${esc(t.signal_quality)}${t.last_rssi != null ? ` (${esc(t.last_rssi)} dBm)` : ''}</span></div>
          <div><span class="ble-meta-label">Last Observed Zone</span><span class="ble-meta-val">${esc(t.last_zone_name || 'None')}</span></div>
          <div><span class="ble-meta-label">Last Observation</span><span class="ble-meta-val">${esc(formatTime(t.last_seen_at))}</span></div>
          <div><span class="ble-meta-label">Enrollment</span><span class="ble-meta-val">${esc(t.enrollment_status)}</span></div>
        </div>
        ${['ADMIN', 'OPERATIONS MANAGER'].includes(role) && t.enrollment_status === 'ACTIVE' ? `<div style="display:flex; justify-content:flex-end;"><button type="button" class="app-btn tag-deact-btn" data-id="${t.id}">Deactivate</button></div>` : ''}
      </div>`).join('') : '<p style="color:var(--text-secondary);">No BLE tags registered yet.</p>';

    // Movement Exceptions section
    document.getElementById('excSectionCount').textContent = `${openExcs.length} open · ${excs.length} total`;
    const excBox = document.getElementById('bleExceptionsList');
    excBox.innerHTML = excs.length ? excs.map(e => {
      const isOpen = e.status === 'OPEN';
      return `
      <div class="ble-exc-card ${isOpen ? 'is-open' : 'is-resolved'}">
        <div style="flex:1; min-width:240px;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
            <span class="pill-badge ${isOpen ? 'pill-alert' : 'pill-ok'}" style="font-size:10px;">${esc(e.status)}</span>
            <strong>${esc(e.exception_type)}</strong>
            ${e.asset_name ? `<span style="font-size:12px; color:var(--text-secondary);">· Asset: <strong>${esc(e.asset_name)}</strong></span>` : ''}
          </div>
          <div style="font-size:12.5px; color:var(--text-primary);">${esc(e.message)}</div>
          <div class="ble-exc-zones">
            <span>Expected Zone: <strong>${esc(e.expected_zone_name || 'N/A')}</strong></span>
            <span>Observed Zone: <strong>${esc(e.observed_zone_name || 'N/A')}</strong></span>
            <span>Detected: <strong>${esc(formatTime(e.detected_at))}</strong></span>
            ${e.resolved_at ? `<span>Resolved: <strong>${esc(formatTime(e.resolved_at))}</strong></span>` : ''}
          </div>
        </div>
        <div>
          ${['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(role) && isOpen ? `<button type="button" class="app-btn primary exc-res-btn" data-id="${e.id}">Resolve</button>` : ''}
        </div>
      </div>`;
    }).join('') : '<p style="color:var(--text-secondary);">No movement exceptions recorded.</p>';

    // Staging-only Simulator Panel
    const simPanel = document.getElementById('bleSimulatorPanel');
    if (simPanel) {
      let simEnabled = false;
      if (role === 'ADMIN') {
        const simStatus = await api('/api/v1/ble/simulator/status').catch(() => ({ enabled: false }));
        simEnabled = Boolean(simStatus && simStatus.enabled);
      }
      simPanel.style.display = simEnabled ? '' : 'none';
      if (simEnabled) {
        document.getElementById('simTagSelect').innerHTML = activeTags.length
          ? activeTags.map(t => `<option value="${esc(t.tag_identifier)}">${esc(t.tag_identifier)}${t.asset_name ? ' (' + esc(t.asset_name) + ')' : ''}</option>`).join('')
          : '<option value="">No active BLE tags</option>';
        const gwOptions = enabledGws.length
          ? enabledGws.map(g => `<option value="${g.id}">${esc(g.gateway_code)} — ${esc(g.name)} (${esc(g.zone_name || 'N/A')})</option>`).join('')
          : '<option value="">No enabled gateways</option>';
        const gwASel = document.getElementById('simGwASelect');
        const gwBSel = document.getElementById('simGwBSelect');
        gwASel.innerHTML = gwOptions;
        gwBSel.innerHTML = gwOptions;
        const zoneAGw = enabledGws.find(g => /zone\s*a/i.test(g.zone_name || '') || /zone\s*a/i.test(g.name || ''));
        const zoneBGw = enabledGws.find(g => /zone\s*b/i.test(g.zone_name || '') || /zone\s*b/i.test(g.name || ''));
        if (zoneAGw) gwASel.value = String(zoneAGw.id);
        if (zoneBGw) gwBSel.value = String(zoneBGw.id);
        else if (enabledGws.length > 1) gwBSel.value = String(enabledGws[1].id);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('refreshBleBtn')?.addEventListener('click', () => {
      loadAll().then(() => toast('Monitoring data refreshed', 'info')).catch(err => toast(err.message, 'error'));
    });

    document.getElementById('openEnrollGwBtn')?.addEventListener('click', async () => {
      const zones = await api('/api/v1/zones');
      document.getElementById('gwZoneSelect').innerHTML = zones.map(z => `<option value="${z.id}">${esc(z.name)}</option>`).join('');
      document.getElementById('enrollGwModal').classList.add('open');
    });
    document.getElementById('closeEnrollGwBtn')?.addEventListener('click', () => document.getElementById('enrollGwModal').classList.remove('open'));
    document.getElementById('enrollGwForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/v1/ble/gateways', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: document.getElementById('gwNameInput').value.trim(), zone_id: Number(document.getElementById('gwZoneSelect').value) })
        });
        document.getElementById('enrollGwModal').classList.remove('open');
        document.getElementById('issuedTokenDisplay').value = res.credential_token || '';
        document.getElementById('tokenModal').classList.add('open');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('closeTokenModalBtn')?.addEventListener('click', () => {
      document.getElementById('issuedTokenDisplay').value = '';
      document.getElementById('tokenModal').classList.remove('open');
    });

    document.getElementById('openRegTagBtn')?.addEventListener('click', async () => {
      const assets = await api('/api/v1/assets');
      document.getElementById('tagAssetSelect').innerHTML = '<option value="">— Unlinked —</option>' + assets.map(a => `<option value="${a.id}">${esc(a.name)} (${esc(a.tag_id || '')})</option>`).join('');
      document.getElementById('regTagModal').classList.add('open');
    });
    document.getElementById('closeRegTagBtn')?.addEventListener('click', () => document.getElementById('regTagModal').classList.remove('open'));
    document.getElementById('regTagForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/ble/tags', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag_identifier: document.getElementById('tagIdentInput').value.trim(),
            tag_profile: document.getElementById('tagProfileSelect').value,
            asset_id: document.getElementById('tagAssetSelect').value ? Number(document.getElementById('tagAssetSelect').value) : null
          })
        });
        document.getElementById('regTagModal').classList.remove('open');
        toast('BLE tag registered', 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });

    document.getElementById('bleGatewaysList')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('.gw-revoke-btn');
      if (!btn) return;
      try {
        await api(`/api/v1/ble/gateways/${btn.dataset.id}/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Revoked via UI' }) });
        toast('Gateway revoked', 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('bleTagsList')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('.tag-deact-btn');
      if (!btn) return;
      try {
        await api(`/api/v1/ble/tags/${btn.dataset.id}/deactivate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
        toast('Tag deactivated', 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });
    document.getElementById('bleExceptionsList')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('.exc-res-btn');
      if (!btn) return;
      try {
        await api(`/api/v1/ble/exceptions/${btn.dataset.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: 'Reviewed and resolved via UI' }) });
        toast('Exception resolved', 'success');
        await loadAll();
      } catch (err) { toast(err.message, 'error'); }
    });

    async function runSim(selectId, rssi, label) {
      const gwId = Number(document.getElementById(selectId)?.value);
      const tagIdent = document.getElementById('simTagSelect')?.value;
      const statusEl = document.getElementById('simStatusText');
      const btnA = document.getElementById('simZoneABtn');
      const btnB = document.getElementById('simZoneBBtn');
      if (!gwId || !tagIdent) {
        toast('Select an active BLE tag and enabled gateway first.', 'error');
        return;
      }
      if (btnA) btnA.disabled = true;
      if (btnB) btnB.disabled = true;
      if (statusEl) {
        statusEl.className = 'ble-sim-feedback attn';
        statusEl.textContent = `Sending SIMULATED ${label} observation...`;
      }
      try {
        const res = await api('/api/v1/ble/simulator/observe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gateway_id: gwId, tag_identifier: tagIdent, rssi })
        });
        const msg = `SIMULATED ${label}: accepted=${res.accepted}, exceptions_raised=${res.exceptions_raised}`;
        if (statusEl) {
          statusEl.className = res.exceptions_raised > 0 ? 'ble-sim-feedback attn' : 'ble-sim-feedback ok';
          statusEl.textContent = msg;
        }
        toast(msg, res.exceptions_raised > 0 ? 'warning' : 'success');
        await loadAll();
      } catch (err) {
        if (statusEl) {
          statusEl.className = 'ble-sim-feedback err';
          statusEl.textContent = err.message;
        }
        toast(err.message, 'error');
      } finally {
        if (btnA) btnA.disabled = false;
        if (btnB) btnB.disabled = false;
      }
    }
    document.getElementById('simZoneABtn')?.addEventListener('click', () => runSim('simGwASelect', -48, 'Zone A'));
    document.getElementById('simZoneBBtn')?.addEventListener('click', () => runSim('simGwBSelect', -58, 'Zone B'));

    loadAll().catch(err => toast(err.message, 'error'));
  });
})();
