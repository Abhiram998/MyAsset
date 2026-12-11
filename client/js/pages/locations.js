(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allZones = [];
  let availableLocations = [];

  async function loadLocationsForSelect() {
    const select = document.getElementById('locationSelect');
    if (!select) return;

    try {
      const res = await fetch('/api/v1/locations');
      availableLocations = res.ok ? (await res.json() || []) : [];
      if (!Array.isArray(availableLocations)) availableLocations = [];
    } catch (e) {
      console.warn('Could not load locations:', e);
      availableLocations = [];
    }

    select.innerHTML = '';
    availableLocations.forEach((loc) => {
      const opt = document.createElement('option');
      opt.value = loc.id;
      opt.textContent = loc.name + (loc.address ? ` (${loc.address})` : '');
      select.appendChild(opt);
    });
    const newOpt = document.createElement('option');
    newOpt.value = '__NEW__';
    newOpt.textContent = '+ Create New Facility / Location...';
    select.appendChild(newOpt);

    handleLocationSelectChange();
  }

  function handleLocationSelectChange() {
    const select = document.getElementById('locationSelect');
    const fields = document.getElementById('newLocationFields');
    const locNameInput = document.getElementById('newLocationName');
    if (!select || !fields) return;

    if (select.value === '__NEW__') {
      fields.style.display = 'block';
      if (locNameInput) locNameInput.required = true;
    } else {
      fields.style.display = 'none';
      if (locNameInput) locNameInput.required = false;
    }
  }

  async function loadZones() {
    try {
      const res = await fetch('/api/v1/zones');
      if (res.status === 401) {
        window.location.href = '/pages/login.html';
        return;
      }

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errorMsg = (data && data.error) ? data.error : `Failed to load job sites (HTTP ${res.status})`;
        allZones = [];
        renderZoneError(errorMsg);
        return;
      }

      if (!Array.isArray(data)) {
        allZones = [];
        renderZoneError((data && data.error) || 'Unexpected response format from server');
        return;
      }

      allZones = data;
      renderZones(allZones);
    } catch (e) {
      console.error('Error loading zones:', e);
      allZones = [];
      renderZoneError('Network error loading job sites. Please check your connection.');
    }
  }

  function renderZoneError(message) {
    const container = document.getElementById('zonesContainer');
    if (!container) return;
    container.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px;">
        <div style="color: var(--rose-crimson); font-weight: 700; margin-bottom: 8px;">⚠️ ${esc(message)}</div>
        <button type="button" class="pill-btn pill-btn-light" id="retryZonesBtn" style="margin-top: 10px;">Retry</button>
      </div>
    `;
  }

  function renderZones(zones) {
    const container = document.getElementById('zonesContainer');
    if (!container) return;

    if (!Array.isArray(zones)) {
      renderZoneError((zones && zones.error) || 'Invalid data received');
      return;
    }

    if (zones.length === 0) {
      const userRole = window.currentUser ? (window.currentUser.role_name || window.currentUser.role || '').toUpperCase() : '';
      let emptyMsg = 'No job sites registered yet. Click "+ Add Site" to create one.';
      if (userRole === 'SITE / CREW SUPERVISOR' || userRole === 'FIELD WORKER') {
        emptyMsg = 'No job sites or zones have been assigned to your crew profile yet. Please contact an Operations Manager or Administrator.';
      } else if (userRole === 'MAINTENANCE STAFF') {
        emptyMsg = 'No job sites currently associated with scheduled maintenance.';
      }
      container.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; color: var(--text-tertiary); padding: 30px;">${esc(emptyMsg)}</div>`;
      return;
    }

    container.innerHTML = zones.map((zone) => {
      const zoneName = zone.name || 'Unnamed Site';
      const locName = zone.location_name || 'Primary Facility';
      const coords = zone.location_address || zone.coordinates || 'Configured';
      return `
        <div class="neu-panel site-card" data-name="${esc(zoneName.toLowerCase())}" style="display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
              <div>
                <h3 style="font-size: 18px; font-family: 'Outfit', sans-serif;">${esc(zoneName)}</h3>
                <div style="font-size: 11.5px; color: var(--text-tertiary);">${esc(locName)}</div>
              </div>
              <span class="pill-badge pill-ok">Active</span>
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px;">
              <div class="stat-badge"><span>📦 Asset Units</span><span><strong>${Number(zone.asset_count || 0)} Assets</strong></span></div>
              <div class="stat-badge"><span>👥 Assigned Crew</span><span><strong>${Number(zone.employee_count || 0)} Members</strong></span></div>
              <div class="stat-badge"><span>📍 Facility / Address</span><span style="font-size:11px; color:var(--text-secondary); max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${esc(coords)}">${esc(coords)}</span></div>
            </div>
          </div>
          <button type="button" class="pill-btn pill-btn-light" style="width: 100%; justify-content: center;" data-zone-id="${Number(zone.id)}" data-zone-name="${esc(zoneName)}">View Site Inventory →</button>
        </div>
      `;
    }).join('');
  }

  function filterZones() {
    if (!Array.isArray(allZones)) return;
    const q = (document.getElementById('siteSearchInput')?.value || '').toLowerCase();
    const filtered = allZones.filter((z) => (z.name || '').toLowerCase().includes(q) || (z.location_name || '').toLowerCase().includes(q));
    renderZones(filtered);
  }

  async function openAddSiteModal() {
    const errorBanner = document.getElementById('addSiteError');
    if (errorBanner) errorBanner.style.display = 'none';

    document.getElementById('newZoneName').value = '';
    const locNameEl = document.getElementById('newLocationName');
    if (locNameEl) locNameEl.value = '';
    const addrEl = document.getElementById('newAddress');
    if (addrEl) addrEl.value = '';
    const descEl = document.getElementById('newDescription');
    if (descEl) descEl.value = '';

    await loadLocationsForSelect();
    document.getElementById('addSiteModal').classList.add('open');
  }

  function closeAddSiteModal() {
    const errorBanner = document.getElementById('addSiteError');
    if (errorBanner) errorBanner.style.display = 'none';
    document.getElementById('addSiteModal').classList.remove('open');
  }

  function showAddSiteError(msg) {
    const errorBanner = document.getElementById('addSiteError');
    if (errorBanner) {
      errorBanner.textContent = msg;
      errorBanner.style.display = 'block';
    }
  }

  async function handleAddSiteSubmit(e) {
    e.preventDefault();
    const errorBanner = document.getElementById('addSiteError');
    if (errorBanner) errorBanner.style.display = 'none';

    const name = document.getElementById('newZoneName').value.trim();
    const select = document.getElementById('locationSelect');
    const isNewLocation = !select || select.value === '__NEW__';
    const locationName = document.getElementById('newLocationName')?.value.trim();
    const address = document.getElementById('newAddress')?.value.trim();
    const description = document.getElementById('newDescription')?.value.trim();

    if (!name) {
      showAddSiteError('Zone / Site name is required');
      return;
    }

    const payload = { name, description };
    if (isNewLocation) {
      if (!locationName) {
        showAddSiteError('Please enter a facility name for the new location');
        return;
      }
      payload.location_name = locationName;
      if (address) payload.address = address;
    } else {
      payload.location_id = Number(select.value);
    }

    const submitBtn = document.getElementById('submitSiteBtn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';
    }

    try {
      const zoneRes = await fetch('/api/v1/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const zoneData = await zoneRes.json().catch(() => ({}));
      if (zoneRes.ok) {
        window.showToast?.('Site & Zone created successfully', 'success');
        closeAddSiteModal();
        await Promise.all([loadZones(), loadLocationsForSelect()]);
      } else {
        const errorMsg = zoneData.error || `Failed to create site (HTTP ${zoneRes.status})`;
        showAddSiteError(errorMsg);
        window.showToast?.(errorMsg, 'error');
      }
    } catch (err) {
      console.error('Error registering site:', err);
      const msg = 'Network error registering site. Please check your connection.';
      showAddSiteError(msg);
      window.showToast?.(msg, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save Site';
      }
    }
  }

  async function viewZoneDetails(zoneId, zoneName) {
    document.getElementById('modalSiteTitle').textContent = `Site Inventory: ${zoneName}`;
    const modalContent = document.getElementById('modalSiteContent');
    modalContent.innerHTML = '<div style="text-align: center; padding: 20px;">Loading site details...</div>';
    document.getElementById('siteDetailsModal').classList.add('open');

    try {
      const [res, respRes] = await Promise.all([
        fetch(`/api/v1/zones/${encodeURIComponent(zoneId)}`),
        fetch(`/api/v1/responsibilities/resolve?zone_id=${encodeURIComponent(zoneId)}`)
      ]);
      if (res.ok) {
        const data = await res.json();
        const assets = data.assets || [];
        const crew = data.crew || [];
        const resolved = respRes.ok ? await respRes.json() : null;

        let respBanner = '';
        if (resolved) {
          if (resolved.resolved && resolved.user) {
            const u = resolved.user;
            const uName = ((u.first_name || '') + ' ' + (u.last_name || '')).trim() || u.email;
            const srcLabel = resolved.source === 'DELEGATION' ? 'Temporary Delegation'
              : (resolved.source === 'ASSIGNED_SUPERVISOR' ? 'Assigned Supervisor' : 'Operations Manager Fallback');
            respBanner = `<div style="margin-bottom:14px; padding:10px 12px; border-radius:10px; background:rgba(0,77,64,0.08); font-size:12.5px;">
              <strong>Responsible Lead:</strong> ${esc(uName)} <span class="pill-badge pill-neutral" style="margin-left:6px;">${esc(srcLabel)}</span>
            </div>`;
          } else if (resolved.alertAdmin) {
            respBanner = `<div style="margin-bottom:14px; padding:10px 12px; border-radius:10px; background:var(--status-alert-bg); color:var(--status-alert-text); font-size:12.5px;">
              ⚠️ No eligible Supervisor or Operations Manager assigned to this location.
            </div>`;
          }
        }

        modalContent.innerHTML = `
          ${respBanner}
          <div style="margin-bottom: 16px;">
            <h4 style="font-size: 14px; font-weight: 700; margin-bottom: 8px;">Stationed Assets (${assets.length})</h4>
            <div style="max-height: 180px; overflow-y: auto; background: rgba(234,230,220,0.3); border-radius: 8px; padding: 8px;">
              ${assets.length === 0 ? '<div style="color:var(--text-tertiary); font-size:12.5px;">No assets stationed here.</div>' :
                assets.map((a) => `
                  <div style="display:flex; justify-content:space-between; padding: 6px 8px; border-bottom: 1px solid var(--status-neutral-bg); font-size:12.5px;">
                    <span><strong>${esc(a.name)}</strong> (${esc(a.tag_id)})</span>
                    <span class="pill-badge ${a.status === 'AVAILABLE' ? 'pill-ok' : 'pill-neutral'}">${esc(a.status)}</span>
                  </div>
                `).join('')}
            </div>
          </div>
          <div>
            <h4 style="font-size: 14px; font-weight: 700; margin-bottom: 8px;">Assigned Personnel (${crew.length})</h4>
            <div style="max-height: 140px; overflow-y: auto; background: rgba(234,230,220,0.3); border-radius: 8px; padding: 8px;">
              ${crew.length === 0 ? '<div style="color:var(--text-tertiary); font-size:12.5px;">No crew assigned to this site.</div>' :
                crew.map((c) => `
                  <div style="display:flex; justify-content:space-between; padding: 6px 8px; border-bottom: 1px solid var(--status-neutral-bg); font-size:12.5px;">
                    <span><strong>${esc(c.first_name)} ${esc(c.last_name)}</strong></span>
                    <span style="color:var(--text-secondary);">${esc(c.role_name || c.job_title || 'Staff')}</span>
                  </div>
                `).join('')}
            </div>
          </div>
        `;
      } else {
        modalContent.innerHTML = '<div style="color:var(--rose-crimson); padding: 20px;">Failed to load site details.</div>';
      }
    } catch (e) {
      console.error(e);
      modalContent.innerHTML = '<div style="color:var(--rose-crimson); padding: 20px;">Network error loading site details.</div>';
    }
  }

  function closeSiteDetailsModal() {
    document.getElementById('siteDetailsModal').classList.remove('open');
  }

  function checkRolePermissions() {
    const canManage = window.currentUser && (window.currentUser.role_name === 'ADMIN' || window.currentUser.role_name === 'OPERATIONS MANAGER');
    const appBtn = document.getElementById('appAddSiteBtn');
    const pageBtn = document.getElementById('pageAddSiteBtn');
    if (appBtn) appBtn.style.display = canManage ? '' : 'none';
    if (pageBtn) pageBtn.style.display = canManage ? '' : 'none';
  }

  function init() {
    checkRolePermissions();
    loadZones();
    loadLocationsForSelect();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('siteSearchInput')?.addEventListener('input', filterZones);
    document.getElementById('appAddSiteBtn')?.addEventListener('click', openAddSiteModal);
    document.getElementById('pageAddSiteBtn')?.addEventListener('click', openAddSiteModal);
    document.querySelectorAll('[data-close-add-site]').forEach((el) => el.addEventListener('click', closeAddSiteModal));
    document.querySelectorAll('[data-close-site-details]').forEach((el) => el.addEventListener('click', closeSiteDetailsModal));
    document.getElementById('locationSelect')?.addEventListener('change', handleLocationSelectChange);
    document.getElementById('addSiteForm')?.addEventListener('submit', handleAddSiteSubmit);

    document.getElementById('zonesContainer')?.addEventListener('click', (e) => {
      if (e.target.closest('#retryZonesBtn')) {
        loadZones();
        return;
      }
      const btn = e.target.closest('[data-zone-id]');
      if (btn) {
        viewZoneDetails(btn.getAttribute('data-zone-id'), btn.getAttribute('data-zone-name') || 'Site');
      }
    });
  });

  window.addEventListener('shell-ready', init);
  if (window.currentUser) init();
})();
