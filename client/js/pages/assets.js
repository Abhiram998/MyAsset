(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allAssets = [];
  let assetTypes = [];
  let allZones = [];
  let currentStatusFilter = 'all';
  let currentFieldWorkerScope = 'current';

  function getRole() {
    return ((window.currentUser && (window.currentUser.role_name || window.currentUser.role)) || '').toUpperCase();
  }

  function switchFieldWorkerScope(scope) {
    currentFieldWorkerScope = scope;
    const btnCurrent = document.getElementById('scopeBtnCurrent');
    const btnHistory = document.getElementById('scopeBtnHistory');
    if (scope === 'current') {
      btnCurrent?.classList.add('active');
      btnHistory?.classList.remove('active');
      document.getElementById('pageTitle').textContent = 'My Assigned Assets';
      document.getElementById('pageSubtitle').textContent = 'Viewing equipment currently active and assigned to your account.';
    } else {
      btnCurrent?.classList.remove('active');
      btnHistory?.classList.add('active');
      document.getElementById('pageTitle').textContent = 'My Asset History';
      document.getElementById('pageSubtitle').textContent = 'Viewing your personal past assignments and returned equipment records (Read-Only).';
    }
    loadAssets();
  }

  function checkRolePermissions() {
    const role = getRole();
    const isFieldWorker = role === 'FIELD WORKER';
    const canManage = role === 'ADMIN' || role === 'OPERATIONS MANAGER';
    const appBtn = document.getElementById('appAddAssetBtn');
    const pageBtn = document.getElementById('pageAddAssetBtn');
    const catBtn = document.getElementById('manageCategoriesBtn');
    if (appBtn) appBtn.style.display = canManage ? '' : 'none';
    if (pageBtn) pageBtn.style.display = canManage ? '' : 'none';
    if (catBtn) catBtn.style.display = canManage ? '' : 'none';

    const fwTabs = document.getElementById('fieldWorkerTabs');
    if (fwTabs) fwTabs.style.display = isFieldWorker ? 'block' : 'none';

    if (isFieldWorker) {
      document.getElementById('pageTitle').textContent = currentFieldWorkerScope === 'history' ? 'My Asset History' : 'My Assigned Assets';
      document.getElementById('pageSubtitle').textContent = currentFieldWorkerScope === 'history'
        ? 'Viewing your personal past assignments and returned equipment records (Read-Only).'
        : 'Viewing equipment currently active and assigned to your account.';
      const statusFiltersRow = document.querySelector('.filters-row');
      if (statusFiltersRow) statusFiltersRow.style.display = 'none';
      const bulkBar = document.getElementById('bulkActionsBar');
      if (bulkBar) bulkBar.style.display = 'none';
    }
  }

  async function init() {
    checkRolePermissions();
    const params = new URLSearchParams(window.location.search);
    const initialSearch = params.get('search');
    if (initialSearch) {
      const input = document.getElementById('tableSearchInput');
      if (input) input.value = initialSearch;
    }
    await Promise.all([loadAssetTypes(), loadZones()]);
    await loadAssets();
    if (initialSearch) filterTable();
  }

  async function loadAssetTypes() {
    const catSelect = document.getElementById('inputCategory');
    try {
      const res = await fetch('/api/v1/categories');
      if (res.ok) {
        const data = await res.json();
        assetTypes = Array.isArray(data) ? data : [];
        const activeCats = assetTypes.filter(t => t.is_active !== 0 && t.is_active !== false);
        if (activeCats.length === 0) {
          catSelect.innerHTML = '<option value="">No categories configured</option>';
        } else {
          catSelect.innerHTML = '';
          activeCats.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.name;
            catSelect.appendChild(opt);
          });
        }
        renderDynamicCustomFields(catSelect.value);
      } else {
        const fallback = await fetch('/api/v1/assets/types');
        if (fallback.ok) {
          assetTypes = await fallback.json();
          catSelect.innerHTML = '';
          assetTypes.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.name;
            catSelect.appendChild(opt);
          });
        } else {
          catSelect.innerHTML = '<option value="">Failed to load categories</option>';
        }
      }
    } catch (err) {
      console.error('Failed to load asset types:', err);
      catSelect.innerHTML = '<option value="">Error connecting to server</option>';
    }
  }

  async function renderDynamicCustomFields(typeId, existingValues = []) {
    const section = document.getElementById('customAttributesSection');
    const container = document.getElementById('dynamicCustomFieldsContainer');
    if (!section || !container) return;
    if (!typeId) {
      section.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    let fields = [];
    const cat = assetTypes.find(c => Number(c.id) === Number(typeId));
    if (cat && Array.isArray(cat.attributes)) {
      fields = cat.attributes;
    } else {
      try {
        const r = await fetch(`/api/v1/assets/types/${encodeURIComponent(typeId)}/fields`);
        if (r.ok) fields = await r.json();
      } catch (_) {}
    }

    if (!fields || fields.length === 0) {
      section.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    const valMap = new Map((existingValues || []).map(v => [Number(v.field_id), v.value]));
    section.style.display = 'block';
    container.innerHTML = fields.map(f => {
      const fId = Number(f.id);
      const reqAttr = f.is_required ? 'required' : '';
      const reqMark = f.is_required ? ' *' : '';
      const currentVal = valMap.has(fId) ? String(valMap.get(fId) ?? '') : '';
      const fType = String(f.field_type || 'TEXT').toUpperCase();

      if (fType === 'SELECT') {
        let opts = [];
        try { opts = f.options_json ? JSON.parse(f.options_json) : (Array.isArray(f.options) ? f.options : []); } catch (_) {}
        const optsHtml = `<option value="">— Select —</option>` + opts.map(o =>
          `<option value="${esc(o)}" ${currentVal === String(o) ? 'selected' : ''}>${esc(o)}</option>`
        ).join('');
        return `
          <div>
            <label style="font-size: 12px; font-weight: 600; color: var(--text-secondary);">${esc(f.name)}${reqMark}</label>
            <select class="filter-select dynamic-custom-field" data-field-id="${fId}" ${reqAttr} style="width: 100%; margin-top: 4px;">${optsHtml}</select>
          </div>`;
      }
      if (fType === 'BOOLEAN') {
        return `
          <div>
            <label style="font-size: 12px; font-weight: 600; color: var(--text-secondary);">${esc(f.name)}${reqMark}</label>
            <select class="filter-select dynamic-custom-field" data-field-id="${fId}" ${reqAttr} style="width: 100%; margin-top: 4px;">
              <option value="">— Select —</option>
              <option value="true" ${currentVal === 'true' || currentVal === '1' ? 'selected' : ''}>Yes</option>
              <option value="false" ${currentVal === 'false' || currentVal === '0' ? 'selected' : ''}>No</option>
            </select>
          </div>`;
      }
      const inputType = fType === 'NUMBER' ? 'number' : (fType === 'DATE' ? 'date' : 'text');
      const stepAttr = fType === 'NUMBER' ? 'step="any"' : '';
      return `
        <div>
          <label style="font-size: 12px; font-weight: 600; color: var(--text-secondary);">${esc(f.name)}${reqMark}</label>
          <div class="neu-inset" style="padding: 10px 16px; margin-top: 4px;">
            <input type="${inputType}" ${stepAttr} class="dynamic-custom-field" data-field-id="${fId}" value="${esc(currentVal)}" ${reqAttr} style="border:none; background:transparent; outline:none; width:100%;">
          </div>
        </div>`;
    }).join('');
  }

  async function loadZones() {
    const locSelect = document.getElementById('inputLocation');
    const locFilter = document.getElementById('locationFilter');
    try {
      const res = await fetch('/api/v1/zones');
      if (res.ok) {
        const data = await res.json();
        allZones = Array.isArray(data) ? data : [];
        locSelect.innerHTML = '<option value="">— Unassigned —</option>';
        allZones.forEach((z) => {
          const opt = document.createElement('option');
          opt.value = z.id;
          opt.textContent = z.name + (z.location_name ? ` (${z.location_name})` : '');
          locSelect.appendChild(opt);
        });

        if (locFilter) {
          locFilter.innerHTML = '<option value="all">All Locations</option>';
          allZones.forEach((z) => {
            const opt = document.createElement('option');
            opt.value = z.name;
            opt.textContent = z.name;
            locFilter.appendChild(opt);
          });
        }
      } else {
        locSelect.innerHTML = '<option value="">— Unassigned —</option>';
      }
    } catch (err) {
      console.error('Failed to load zones:', err);
      locSelect.innerHTML = '<option value="">— Unassigned —</option>';
    }
  }

  async function loadAssets() {
    try {
      const isFieldWorker = getRole() === 'FIELD WORKER';
      const url = isFieldWorker ? `/api/v1/assets?scope=${encodeURIComponent(currentFieldWorkerScope)}` : '/api/v1/assets';
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        allAssets = Array.isArray(data) ? data : [];
        renderAssetsTable(allAssets);
        if (!isFieldWorker) updateStatusFilterCounts();
      } else {
        document.getElementById('tableBody').innerHTML = '<tr><td colspan="9" style="text-align: center; color: var(--rose-crimson); padding: 24px;">Failed to load assets from server.</td></tr>';
      }
    } catch (error) {
      console.error('Error fetching assets:', error);
      document.getElementById('tableBody').innerHTML = '<tr><td colspan="9" style="text-align: center; color: var(--rose-crimson); padding: 24px;">Error connecting to API.</td></tr>';
    }
  }

  function renderAssetsTable(assets) {
    const tableBody = document.getElementById('tableBody');
    tableBody.innerHTML = '';
    const role = getRole();
    const isFieldWorker = role === 'FIELD WORKER';
    const canManage = role === 'ADMIN' || role === 'OPERATIONS MANAGER';

    if (!assets || assets.length === 0) {
      let emptyMsg = 'No assets found matching the criteria. Click "+ Add Asset" to register one.';
      if (isFieldWorker) {
        emptyMsg = currentFieldWorkerScope === 'history'
          ? 'No past asset history or returned equipment found on your account.'
          : 'No equipment currently assigned to your account.';
      } else if (role === 'SITE / CREW SUPERVISOR') {
        emptyMsg = 'No assets currently registered or stationed in your authorized site zones.';
      } else if (role === 'MAINTENANCE STAFF') {
        emptyMsg = 'No assets currently assigned to maintenance queue.';
      }
      tableBody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 40px; color: var(--text-tertiary);">${esc(emptyMsg)}</td></tr>`;
      document.getElementById('paginationSummary').innerHTML = isFieldWorker
        ? 'Showing <strong>0</strong> assigned items'
        : 'Showing <strong>0</strong> registered assets';
      return;
    }

    const allocBadgeClass = {
      AVAILABLE: 'pill-ok',
      RESERVED: 'pill-attn',
      ASSIGNED: 'pill-neutral',
      IN_USE: 'pill-neutral',
      IN_TRANSIT: 'pill-attn',
      UNAVAILABLE: 'pill-alert'
    };
    const condBadgeClass = {
      SERVICEABLE: 'pill-ok',
      FAULTY: 'pill-attn',
      UNDER_MAINTENANCE: 'pill-attn',
      UNSAFE: 'pill-alert'
    };

    assets.forEach((asset, idx) => {
      const row = document.createElement('tr');
      row.dataset.id = asset.id;
      row.dataset.status = (asset.status || 'AVAILABLE').toUpperCase();
      row.dataset.location = asset.zone_name || 'Unassigned';
      const allocState = (asset.allocation_status || asset.status || 'AVAILABLE').toUpperCase();
      const condState = (asset.operational_condition || 'SERVICEABLE').toUpperCase();
      const lifeState = (asset.lifecycle_status || 'ACTIVE').toUpperCase();

      const firstCell = isFieldWorker
        ? `<td style="text-align: center; color: var(--text-tertiary); font-size: 11px;">${idx + 1}</td>`
        : `<td style="text-align: center;"><input type="checkbox" class="row-checkbox" value="${Number(asset.id)}" style="cursor:pointer;"></td>`;

      let statusCellHtml = `<div style="display:flex; flex-wrap:wrap; gap:4px;">
        <span class="pill-badge ${allocBadgeClass[allocState] || 'pill-neutral'}">${esc(allocState)}</span>
        ${condState !== 'SERVICEABLE' ? `<span class="pill-badge ${condBadgeClass[condState] || 'pill-attn'}">${esc(condState)}</span>` : ''}
        ${lifeState !== 'ACTIVE' ? `<span class="pill-badge pill-neutral">${esc(lifeState)}</span>` : ''}
      </div>`;
      if (isFieldWorker && currentFieldWorkerScope === 'history') {
        statusCellHtml = '<span class="pill-badge pill-neutral">Past (Read-Only)</span>';
      }

      let actionsCellHtml = `<button type="button" class="pill-btn pill-btn-light" style="padding: 4px 10px; font-size: 11.5px;" data-view-id="${Number(asset.id)}">View</button>`;
      if (canManage) {
        actionsCellHtml = `
          <div class="dropdown-wrapper">
            <button type="button" class="action-menu-btn" data-toggle-menu>•••</button>
            <div class="dropdown-menu">
              <div class="dropdown-item" data-view-id="${Number(asset.id)}">👁️ View Details</div>
              <div class="dropdown-item" data-edit-id="${Number(asset.id)}">✏️ Edit Asset</div>
              <div class="dropdown-item" data-archive-id="${Number(asset.id)}" data-archive-name="${esc(asset.name)}">🗑️ Archive Asset</div>
            </div>
          </div>
        `;
      }

      const assignee = asset.assigned_to_name || asset.assigned_employee || '';

      row.innerHTML = `
        ${firstCell}
        <td>
          <div style="display: flex; align-items: center; gap: 12px; cursor: pointer;" data-view-id="${Number(asset.id)}">
            <div class="asset-icon-box">📦</div>
            <div>
              <div style="font-weight: 700; font-size: 13.5px; color: var(--text-primary);"><strong style="font-weight:700;">${esc(asset.name)}</strong></div>
              <div style="font-size: 11.5px; color: var(--text-secondary);">${esc(asset.type_name || 'General')}</div>
            </div>
          </div>
        </td>
        <td><span class="mono" style="font-weight: 700; color: var(--emerald-deep); cursor: pointer;" data-view-id="${Number(asset.id)}">${esc(asset.tag_id)}</span></td>
        <td>${esc(asset.type_name || '—')}</td>
        <td>${esc(asset.zone_name || '—')}</td>
        <td>${assignee ? esc(assignee) : '<span style="color:var(--text-tertiary);">—</span>'}</td>
        <td>
          <div>${asset.updated_at ? esc(new Date(asset.updated_at).toLocaleDateString()) : (asset.created_at ? esc(new Date(asset.created_at).toLocaleDateString()) : '—')}</div>
          <div style="font-size: 11px; color: var(--text-tertiary);">${esc(asset.condition || 'Operational')}</div>
        </td>
        <td>${statusCellHtml}</td>
        <td style="text-align: center;">${actionsCellHtml}</td>
      `;
      tableBody.appendChild(row);
    });

    document.getElementById('paginationSummary').innerHTML = isFieldWorker
      ? `Showing <strong>${assets.length}</strong> items in personal record`
      : `Showing <strong>${assets.length}</strong> of <strong>${allAssets.length}</strong> registered assets`;
  }

  function updateStatusFilterCounts() {
    const total = allAssets.length;
    const filterRow = document.querySelector('.filters-row');
    if (!filterRow) return;

    const statuses = [
      { key: 'all', label: `All (${total})` },
      { key: 'AVAILABLE', label: `Available (${allAssets.filter((a) => a.status === 'AVAILABLE').length})` },
      { key: 'ASSIGNED', label: `Assigned (${allAssets.filter((a) => a.status === 'ASSIGNED').length})` },
      { key: 'IN_MAINTENANCE', label: `Maintenance (${allAssets.filter((a) => a.status === 'IN_MAINTENANCE').length})` },
      { key: 'RETIRED', label: `Retired (${allAssets.filter((a) => a.status === 'RETIRED').length})` },
      { key: 'MISSING', label: `Missing (${allAssets.filter((a) => a.status === 'MISSING').length})` }
    ];

    filterRow.innerHTML = '<span style="font-size: 12px; font-weight: 700; color: var(--text-tertiary); text-transform: uppercase;">Status Filter:</span>' +
      statuses.map((s) => `<div class="filter-chip ${currentStatusFilter === s.key ? 'active' : ''}" data-status-filter="${s.key}">${esc(s.label)}</div>`).join('');
  }

  function viewAssetDetails(id) {
    window.location.href = `asset-details.html?id=${encodeURIComponent(id)}`;
  }

  function openAddDrawer() {
    document.getElementById('editingAssetId').value = '';
    document.getElementById('drawerTitle').textContent = 'Register New Asset Unit';
    document.getElementById('saveAssetBtn').textContent = 'Save & Register Asset';
    document.getElementById('assetCreationForm').reset();
    document.getElementById('inputTag').value = 'AST-' + Math.floor(1000 + Math.random() * 9000);
    document.getElementById('inputCondition').disabled = false;
    renderDynamicCustomFields(document.getElementById('inputCategory').value);
    document.getElementById('addAssetDrawer').classList.add('open');
  }

  async function openEditDrawer(id) {
    let asset = allAssets.find((a) => Number(a.id) === Number(id));
    if (!asset) return;
    try {
      const detailRes = await fetch(`/api/v1/assets/${encodeURIComponent(id)}`);
      if (detailRes.ok) asset = await detailRes.json();
    } catch (_) {}

    document.getElementById('editingAssetId').value = asset.id;
    document.getElementById('drawerTitle').textContent = `Edit Asset (${asset.tag_id})`;
    document.getElementById('saveAssetBtn').textContent = 'Update Asset Details';
    document.getElementById('inputName').value = asset.name || '';
    document.getElementById('inputTag').value = asset.tag_id || '';
    document.getElementById('inputCategory').value = asset.asset_type_id || '';
    document.getElementById('inputManufacturer').value = asset.manufacturer || '';
    document.getElementById('inputModel').value = asset.model || '';
    document.getElementById('inputSerial').value = asset.serial_number || '';
    document.getElementById('inputPurchaseDate').value = asset.purchase_date ? String(asset.purchase_date).slice(0, 10) : '';
    document.getElementById('inputPurchaseValue').value = asset.purchase_value != null ? asset.purchase_value : '';
    document.getElementById('inputDescription').value = asset.description || '';
    document.getElementById('inputLocation').value = asset.zone_id || '';
    document.getElementById('inputCondition').value = asset.operational_condition || 'SERVICEABLE';
    document.getElementById('inputCondition').disabled = true; // Condition transitions happen on Asset Details
    document.getElementById('inputNotes').value = asset.notes || '';
    await renderDynamicCustomFields(asset.asset_type_id, asset.customValues || []);
    document.getElementById('addAssetDrawer').classList.add('open');
  }

  function closeAddDrawer() {
    document.getElementById('addAssetDrawer').classList.remove('open');
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    const editingId = document.getElementById('editingAssetId').value;
    const catVal = document.getElementById('inputCategory').value;
    const customValues = [];
    document.querySelectorAll('.dynamic-custom-field').forEach((el) => {
      const fid = Number(el.getAttribute('data-field-id'));
      const val = el.value != null ? String(el.value).trim() : '';
      if (val !== '') {
        customValues.push({ field_id: fid, value: val });
      }
    });

    const purchaseValRaw = document.getElementById('inputPurchaseValue').value;
    const payload = {
      name: document.getElementById('inputName').value.trim(),
      description: document.getElementById('inputDescription').value.trim() || null,
      asset_type_id: catVal ? Number(catVal) : null,
      tag_id: document.getElementById('inputTag').value.trim(),
      manufacturer: document.getElementById('inputManufacturer').value.trim() || null,
      model: document.getElementById('inputModel').value.trim() || null,
      serial_number: document.getElementById('inputSerial').value.trim() || null,
      purchase_date: document.getElementById('inputPurchaseDate').value || null,
      purchase_value: purchaseValRaw !== '' ? Number(purchaseValRaw) : null,
      zone_id: document.getElementById('inputLocation').value ? Number(document.getElementById('inputLocation').value) : null,
      notes: document.getElementById('inputNotes').value.trim() || null,
      custom_values: customValues
    };
    if (!editingId) {
      payload.operational_condition = document.getElementById('inputCondition').value;
    }

    if (!payload.name) {
      window.showToast?.('Please enter an equipment name', 'error');
      return;
    }
    if (!payload.asset_type_id || Number.isNaN(payload.asset_type_id)) {
      window.showToast?.('Please select an asset Category / Type', 'error');
      return;
    }

    try {
      const url = editingId ? `/api/v1/assets/${encodeURIComponent(editingId)}` : '/api/v1/assets';
      const method = editingId ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to save asset', 'error');
        return;
      }

      window.showToast?.(editingId ? 'Asset updated successfully' : 'Asset registered successfully', 'success');
      closeAddDrawer();
      await loadAssets();
    } catch (err) {
      console.error('Error saving asset:', err);
      window.showToast?.('Network error saving asset', 'error');
    }
  }

  async function archiveAsset(id, name) {
    if (!confirm(`Are you sure you want to archive asset "${name}"? Historical records will be safely preserved.`)) {
      return;
    }
    try {
      const res = await fetch(`/api/v1/assets/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        window.showToast?.(`Asset "${name}" archived`, 'success');
        await loadAssets();
      } else {
        const err = await res.json().catch(() => ({}));
        window.showToast?.(err.error || 'Failed to archive asset', 'error');
      }
    } catch (err) {
      console.error('Error archiving asset:', err);
      window.showToast?.('Error archiving asset', 'error');
    }
  }

  function filterTable() {
    const q = (document.getElementById('tableSearchInput')?.value || '').toLowerCase();
    const loc = (document.getElementById('locationFilter')?.value || 'all').toLowerCase();

    const filtered = allAssets.filter((asset) => {
      const text = `${asset.name} ${asset.tag_id} ${asset.serial_number || ''} ${asset.type_name || ''}`.toLowerCase();
      const matchesSearch = !q || text.includes(q);
      const matchesStatus = currentStatusFilter === 'all' || asset.status === currentStatusFilter;
      const matchesLoc = loc === 'all' || (asset.zone_name || '').toLowerCase().includes(loc);
      return matchesSearch && matchesStatus && matchesLoc;
    });

    renderAssetsTable(filtered);
  }

  function sortTable() {
    const val = document.getElementById('sortSelect').value;
    const sorted = [...allAssets];
    if (val === 'name') sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    else if (val === 'id') sorted.sort((a, b) => (a.tag_id || '').localeCompare(b.tag_id || ''));
    else sorted.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
    allAssets = sorted;
    filterTable();
  }

  function exportCSV() {
    window.location.href = '/api/v1/reports/asset-register?format=csv';
  }

  function updateBulkBar() {
    const checked = document.querySelectorAll('.row-checkbox:checked');
    const bulkBar = document.getElementById('bulkActionsBar');
    const countSpan = document.getElementById('selectedCount');
    checked.forEach((cb) => cb.closest('tr')?.classList.add('selected'));
    document.querySelectorAll('.row-checkbox:not(:checked)').forEach((cb) => cb.closest('tr')?.classList.remove('selected'));

    if (checked.length > 0) {
      countSpan.textContent = checked.length;
      bulkBar.classList.add('active');
    } else {
      bulkBar.classList.remove('active');
    }
  }

  function clearSelection() {
    document.querySelectorAll('.row-checkbox').forEach((cb) => { cb.checked = false; });
    const selectAll = document.getElementById('selectAllCheckbox');
    if (selectAll) selectAll.checked = false;
    updateBulkBar();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('appAddAssetBtn')?.addEventListener('click', openAddDrawer);
    document.getElementById('pageAddAssetBtn')?.addEventListener('click', openAddDrawer);
    document.getElementById('inputCategory')?.addEventListener('change', (e) => renderDynamicCustomFields(e.target.value));
    document.querySelectorAll('[data-close-drawer]').forEach((el) => el.addEventListener('click', closeAddDrawer));
    document.getElementById('assetCreationForm')?.addEventListener('submit', handleFormSubmit);

    // Categories modal wiring
    document.getElementById('manageCategoriesBtn')?.addEventListener('click', openCategoriesModal);
    document.getElementById('closeCategoriesModalBtn')?.addEventListener('click', () => {
      document.getElementById('manageCategoriesModal')?.classList.remove('open');
    });
    document.getElementById('createCategoryForm')?.addEventListener('submit', handleCreateCategory);

    // QR scanner & lookup wiring
    document.getElementById('openQrScannerBtn')?.addEventListener('click', openQrModal);
    document.getElementById('closeQrModalBtn')?.addEventListener('click', closeQrModal);
    document.getElementById('startQrCameraBtn')?.addEventListener('click', startQrCamera);
    document.getElementById('stopQrCameraBtn')?.addEventListener('click', stopQrCamera);
    document.getElementById('manualQrLookupForm')?.addEventListener('submit', handleManualQrLookup);

    document.getElementById('scopeBtnCurrent')?.addEventListener('click', () => switchFieldWorkerScope('current'));
    document.getElementById('scopeBtnHistory')?.addEventListener('click', () => switchFieldWorkerScope('history'));

    document.getElementById('tableSearchInput')?.addEventListener('input', filterTable);
    document.getElementById('sortSelect')?.addEventListener('change', sortTable);
    document.getElementById('locationFilter')?.addEventListener('change', filterTable);
    document.getElementById('maintFilter')?.addEventListener('change', filterTable);

    document.getElementById('exportCsvBtn')?.addEventListener('click', exportCSV);
    document.getElementById('bulkExportBtn')?.addEventListener('click', exportCSV);
    document.getElementById('clearSelectionBtn')?.addEventListener('click', clearSelection);

    document.getElementById('selectAllCheckbox')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      document.querySelectorAll('.row-checkbox').forEach((cb) => { cb.checked = checked; });
      updateBulkBar();
    });

    document.querySelector('.filters-row')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-status-filter]');
      if (!chip) return;
      currentStatusFilter = chip.getAttribute('data-status-filter');
      document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      filterTable();
    });

    const tbody = document.getElementById('tableBody');
    tbody?.addEventListener('change', (e) => {
      if (e.target.classList.contains('row-checkbox')) updateBulkBar();
    });

    tbody?.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-toggle-menu]');
      if (toggleBtn) {
        e.stopPropagation();
        const menu = toggleBtn.nextElementSibling;
        document.querySelectorAll('.dropdown-menu').forEach((m) => { if (m !== menu) m.classList.remove('open'); });
        menu?.classList.toggle('open');
        return;
      }
      const editEl = e.target.closest('[data-edit-id]');
      if (editEl) { openEditDrawer(editEl.getAttribute('data-edit-id')); return; }

      const archEl = e.target.closest('[data-archive-id]');
      if (archEl) {
        archiveAsset(archEl.getAttribute('data-archive-id'), archEl.getAttribute('data-archive-name') || 'Asset');
        return;
      }
      const viewEl = e.target.closest('[data-view-id]');
      if (viewEl) { viewAssetDetails(viewEl.getAttribute('data-view-id')); }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.action-menu-btn')) {
        document.querySelectorAll('.dropdown-menu').forEach((m) => m.classList.remove('open'));
      }
    });

    document.getElementById('categoriesListContainer')?.addEventListener('click', async (e) => {
      const delCatBtn = e.target.closest('[data-delete-cat-id]');
      if (delCatBtn) {
        const cid = delCatBtn.getAttribute('data-delete-cat-id');
        if (!confirm('Delete this empty category?')) return;
        const r = await fetch(`/api/v1/categories/${encodeURIComponent(cid)}`, { method: 'DELETE' });
        if (r.ok) {
          window.showToast?.('Category deleted', 'success');
          await refreshCategoriesModal();
        } else {
          const d = await r.json().catch(() => ({}));
          window.showToast?.(d.error || 'Failed to delete category', 'error');
        }
        return;
      }

      const delAttrBtn = e.target.closest('[data-delete-attr-id]');
      if (delAttrBtn) {
        const cid = delAttrBtn.getAttribute('data-cat-id');
        const aid = delAttrBtn.getAttribute('data-delete-attr-id');
        const r = await fetch(`/api/v1/categories/${encodeURIComponent(cid)}/attributes/${encodeURIComponent(aid)}`, { method: 'DELETE' });
        if (r.ok) {
          window.showToast?.('Attribute removed', 'success');
          await refreshCategoriesModal();
        } else {
          const d = await r.json().catch(() => ({}));
          window.showToast?.(d.error || 'Failed to remove attribute', 'error');
        }
      }
    });

    document.getElementById('categoriesListContainer')?.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-add-attr-form]');
      if (!form) return;
      e.preventDefault();
      const cid = form.getAttribute('data-add-attr-form');
      const name = form.querySelector('[name="attr_name"]').value.trim();
      const field_type = form.querySelector('[name="attr_type"]').value;
      const is_required = form.querySelector('[name="attr_required"]').checked;
      const optsRaw = form.querySelector('[name="attr_options"]').value.trim();
      const options = field_type === 'SELECT' && optsRaw ? optsRaw.split(',').map(s => s.trim()).filter(Boolean) : null;

      const r = await fetch(`/api/v1/categories/${encodeURIComponent(cid)}/attributes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, field_type, is_required, options })
      });
      if (r.ok) {
        window.showToast?.('Attribute added', 'success');
        await refreshCategoriesModal();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to add attribute', 'error');
      }
    });
  });

  async function refreshCategoriesModal() {
    await loadAssetTypes();
    const list = document.getElementById('categoriesListContainer');
    if (!list) return;
    if (!assetTypes.length) {
      list.innerHTML = '<p style="font-size:13px; color:var(--text-tertiary);">No categories defined yet.</p>';
      return;
    }
    list.innerHTML = assetTypes.map(cat => {
      const attrs = Array.isArray(cat.attributes) ? cat.attributes : [];
      const attrsHtml = attrs.length
        ? attrs.map(a => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 10px; background:rgba(255,255,255,0.6); border-radius:8px; font-size:12px;">
              <span><strong>${esc(a.name)}</strong> <span class="pill-badge pill-neutral" style="font-size:10px;">${esc(a.field_type)}</span> ${a.is_required ? '<span style="color:var(--rose-crimson);">*required</span>' : ''}</span>
              <button type="button" class="pill-btn pill-btn-light" style="padding:2px 8px; font-size:11px;" data-cat-id="${Number(cat.id)}" data-delete-attr-id="${Number(a.id)}">Remove</button>
            </div>`).join('')
        : '<div style="font-size:12px; color:var(--text-tertiary);">No custom attributes</div>';

      return `
        <div class="neu-inset" style="padding:14px; border-radius:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div>
              <strong style="font-size:14px;">${esc(cat.name)}</strong>
              <span style="font-size:12px; color:var(--text-secondary); margin-left:8px;">${esc(cat.description || '')}</span>
            </div>
            <button type="button" class="pill-btn pill-btn-light" style="padding:4px 10px; font-size:11.5px;" data-delete-cat-id="${Number(cat.id)}">Delete</button>
          </div>
          <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:10px;">${attrsHtml}</div>
          <form data-add-attr-form="${Number(cat.id)}" style="display:grid; grid-template-columns:1.2fr 1fr 1.2fr auto auto; gap:6px; align-items:center;">
            <input type="text" name="attr_name" required placeholder="Attribute name" style="padding:6px 8px; border-radius:8px; border:1px solid #ccc; font-size:12px;">
            <select name="attr_type" style="padding:6px 8px; border-radius:8px; border:1px solid #ccc; font-size:12px;">
              <option value="TEXT">TEXT</option>
              <option value="NUMBER">NUMBER</option>
              <option value="DATE">DATE</option>
              <option value="BOOLEAN">BOOLEAN</option>
              <option value="SELECT">SELECT</option>
            </select>
            <input type="text" name="attr_options" placeholder="SELECT opts (a,b)" style="padding:6px 8px; border-radius:8px; border:1px solid #ccc; font-size:12px;">
            <label style="font-size:11px; display:flex; align-items:center; gap:4px;"><input type="checkbox" name="attr_required"> Req</label>
            <button type="submit" class="pill-btn pill-btn-emerald" style="padding:5px 10px; font-size:11.5px;">+ Attr</button>
          </form>
        </div>`;
    }).join('');
  }

  async function openCategoriesModal() {
    document.getElementById('manageCategoriesModal')?.classList.add('open');
    await refreshCategoriesModal();
  }

  async function handleCreateCategory(e) {
    e.preventDefault();
    const name = document.getElementById('newCatName').value.trim();
    const description = document.getElementById('newCatDesc').value.trim();
    if (!name) return;
    const res = await fetch('/api/v1/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: description || null })
    });
    if (res.ok) {
      document.getElementById('createCategoryForm').reset();
      window.showToast?.('Category created', 'success');
      await refreshCategoriesModal();
    } else {
      const d = await res.json().catch(() => ({}));
      window.showToast?.(d.error || 'Failed to create category', 'error');
    }
  }

  let qrStream = null;
  let qrScanTimer = null;

  function openQrModal() {
    document.getElementById('qrLookupError').style.display = 'none';
    document.getElementById('manualQrInput').value = '';
    document.getElementById('qrScannerModal')?.classList.add('open');
  }

  function closeQrModal() {
    stopQrCamera();
    document.getElementById('qrScannerModal')?.classList.remove('open');
  }

  function stopQrCamera() {
    if (qrScanTimer) { clearInterval(qrScanTimer); qrScanTimer = null; }
    if (qrStream) {
      qrStream.getTracks().forEach(t => t.stop());
      qrStream = null;
    }
    const video = document.getElementById('qrVideoPreview');
    const status = document.getElementById('qrCameraStatus');
    if (video) { video.srcObject = null; video.style.display = 'none'; }
    if (status) { status.style.display = ''; status.textContent = 'Camera inactive. Click Start Camera or use manual lookup.'; }
    document.getElementById('startQrCameraBtn').style.display = '';
    document.getElementById('stopQrCameraBtn').style.display = 'none';
  }

  async function startQrCamera() {
    const status = document.getElementById('qrCameraStatus');
    const video = document.getElementById('qrVideoPreview');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (status) status.textContent = 'Camera API unavailable in this browser. Use manual lookup below.';
      return;
    }
    try {
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = qrStream;
      await video.play();
      video.style.display = 'block';
      if (status) status.style.display = 'none';
      document.getElementById('startQrCameraBtn').style.display = 'none';
      document.getElementById('stopQrCameraBtn').style.display = '';

      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        qrScanTimer = setInterval(async () => {
          try {
            const codes = await detector.detect(video);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              stopQrCamera();
              await resolveQrInput(codes[0].rawValue);
            }
          } catch (_) {}
        }, 450);
      } else if (status) {
        status.style.display = 'block';
        status.textContent = 'Live camera active, but BarcodeDetector is unsupported here — paste token below.';
      }
    } catch (err) {
      if (status) status.textContent = 'Camera permission denied or unavailable. Use manual lookup below.';
    }
  }

  async function resolveQrInput(raw) {
    const errBox = document.getElementById('qrLookupError');
    errBox.style.display = 'none';
    let token = String(raw || '').trim();
    const match = token.match(/[?&]qr=([a-zA-Z0-9_-]+)/);
    if (match) token = match[1];
    if (!token) {
      errBox.textContent = 'Please enter a valid QR token or URL.';
      errBox.style.display = 'block';
      return;
    }
    try {
      const res = await fetch(`/api/v1/assets/qr/${encodeURIComponent(token)}`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        errBox.textContent = d.error || 'Asset not found or access denied.';
        errBox.style.display = 'block';
        return;
      }
      const asset = await res.json();
      closeQrModal();
      window.location.href = `asset-details.html?id=${encodeURIComponent(asset.id)}`;
    } catch (_) {
      errBox.textContent = 'Network error resolving QR token.';
      errBox.style.display = 'block';
    }
  }

  async function handleManualQrLookup(e) {
    e.preventDefault();
    await resolveQrInput(document.getElementById('manualQrInput').value);
  }

  window.addEventListener('shell-ready', init);
  if (window.currentUser) init();
})();
