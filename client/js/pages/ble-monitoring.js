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
    document.getElementById('openEnrollGwBtn').style.display = role === 'ADMIN' ? '' : 'none';
    document.getElementById('openRegTagBtn').style.display = ['ADMIN', 'OPERATIONS MANAGER'].includes(role) ? '' : 'none';

    const [gws, tags, excs] = await Promise.all([
      api('/api/v1/ble/gateways').catch(() => []),
      api('/api/v1/ble/tags').catch(() => []),
      api('/api/v1/ble/exceptions').catch(() => [])
    ]);

    const gwBox = document.getElementById('bleGatewaysList');
    gwBox.innerHTML = gws.length ? gws.map(g => `
      <div style="border:1px solid rgba(0,0,0,0.08); border-radius:10px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><strong>${esc(g.gateway_code)} — ${esc(g.name)}</strong><div style="font-size:12px; color:var(--text-secondary);">Zone: ${esc(g.zone_name || 'N/A')} · Health: <strong>${esc(g.health_status)}</strong> · Scanner: ${esc(g.scanner_status)} · Prefix: <code>${esc(g.credential_prefix)}</code></div></div>
        <div style="display:flex; gap:6px;">
          ${role === 'ADMIN' && g.status !== 'REVOKED' ? `<button type="button" class="app-btn gw-revoke-btn" data-id="${g.id}">Revoke</button>` : ''}
        </div>
      </div>`).join('') : '<p style="color:var(--text-secondary);">No BLE gateways enrolled yet (monitoring unavailable).</p>';

    const tagBox = document.getElementById('bleTagsList');
    tagBox.innerHTML = tags.length ? tags.map(t => `
      <div style="border:1px solid rgba(0,0,0,0.08); border-radius:10px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><strong>${esc(t.tag_identifier)}</strong> (${esc(t.tag_profile)}) → ${esc(t.asset_name || 'Unlinked')}<div style="font-size:12px; color:var(--text-secondary);">Detection: <strong>${esc(t.detection_status)}</strong> · Signal Quality: ${esc(t.signal_quality)} ${t.last_zone_name ? '· Last Zone: ' + esc(t.last_zone_name) : ''}</div></div>
        <div>${['ADMIN', 'OPERATIONS MANAGER'].includes(role) && t.enrollment_status === 'ACTIVE' ? `<button type="button" class="app-btn tag-deact-btn" data-id="${t.id}">Deactivate</button>` : ''}</div>
      </div>`).join('') : '<p style="color:var(--text-secondary);">No BLE tags registered yet.</p>';

    const excBox = document.getElementById('bleExceptionsList');
    excBox.innerHTML = excs.length ? excs.map(e => `
      <div style="border:1px solid rgba(0,0,0,0.08); border-radius:10px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><span class="pill-badge ${e.severity === 'HIGH' ? 'pill-alert' : 'pill-attn'}" style="font-size:10px; margin-right:6px;">${esc(e.status)}</span><strong>${esc(e.exception_type)}</strong><div style="font-size:12px; color:var(--text-secondary);">${esc(e.message)}</div></div>
        <div>${['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(role) && e.status === 'OPEN' ? `<button type="button" class="app-btn primary exc-res-btn" data-id="${e.id}">Resolve</button>` : ''}</div>
      </div>`).join('') : '<p style="color:var(--text-secondary);">No movement exceptions recorded.</p>';

    const simPanel = document.getElementById('bleSimulatorPanel');
    if (simPanel) {
      let simEnabled = false;
      if (role === 'ADMIN') {
        const simStatus = await api('/api/v1/ble/simulator/status').catch(() => ({ enabled: false }));
        simEnabled = Boolean(simStatus && simStatus.enabled);
      }
      simPanel.style.display = simEnabled ? '' : 'none';
      if (simEnabled) {
        const activeTags = tags.filter(t => t.enrollment_status === 'ACTIVE');
        const activeGws = gws.filter(g => g.status === 'ENABLED');
        document.getElementById('simTagSelect').innerHTML = activeTags.length
          ? activeTags.map(t => `<option value="${esc(t.tag_identifier)}">${esc(t.tag_identifier)}${t.asset_name ? ' (' + esc(t.asset_name) + ')' : ''}</option>`).join('')
          : '<option value="">No active BLE tags</option>';
        const gwOptions = activeGws.length
          ? activeGws.map(g => `<option value="${g.id}">${esc(g.gateway_code)} — ${esc(g.name)} (${esc(g.zone_name || 'N/A')})</option>`).join('')
          : '<option value="">No enabled gateways</option>';
        const gwASel = document.getElementById('simGwASelect');
        const gwBSel = document.getElementById('simGwBSelect');
        gwASel.innerHTML = gwOptions;
        gwBSel.innerHTML = gwOptions;
        const zoneAGw = activeGws.find(g => /zone\s*a/i.test(g.zone_name || '') || /zone\s*a/i.test(g.name || ''));
        const zoneBGw = activeGws.find(g => /zone\s*b/i.test(g.zone_name || '') || /zone\s*b/i.test(g.name || ''));
        if (zoneAGw) gwASel.value = String(zoneAGw.id);
        if (zoneBGw) gwBSel.value = String(zoneBGw.id);
        else if (activeGws.length > 1) gwBSel.value = String(activeGws[1].id);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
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
      if (!gwId || !tagIdent) {
        toast('Select an active BLE tag and enabled gateway first.', 'error');
        return;
      }
      const statusEl = document.getElementById('simStatusText');
      if (statusEl) statusEl.textContent = `Sending SIMULATED ${label} observation...`;
      try {
        const res = await api('/api/v1/ble/simulator/observe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gateway_id: gwId, tag_identifier: tagIdent, rssi })
        });
        const msg = `SIMULATED ${label}: accepted=${res.accepted}, exceptions_raised=${res.exceptions_raised}`;
        if (statusEl) statusEl.textContent = msg;
        toast(msg, res.exceptions_raised > 0 ? 'warning' : 'success');
        await loadAll();
      } catch (err) {
        if (statusEl) statusEl.textContent = err.message;
        toast(err.message, 'error');
      }
    }
    document.getElementById('simZoneABtn')?.addEventListener('click', () => runSim('simGwASelect', -48, 'Zone A'));
    document.getElementById('simZoneBBtn')?.addEventListener('click', () => runSim('simGwBSelect', -58, 'Zone B'));

    loadAll().catch(err => toast(err.message, 'error'));
  });
})();
