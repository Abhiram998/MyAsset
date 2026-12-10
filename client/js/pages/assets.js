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
    if (appBtn) appBtn.style.display = canManage ? '' : 'none';
    if (pageBtn) pageBtn.style.display = canManage ? '' : 'none';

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
      const res = await fetch('/api/v1/assets/types');
      if (res.ok) {
        const data = await res.json();
        assetTypes = Array.isArray(data) ? data : [];
        if (assetTypes.length === 0) {
          catSelect.innerHTML = '<option value="">No categories configured</option>';
        } else {
          catSelect.innerHTML = '';
          assetTypes.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.name;
            catSelect.appendChild(opt);
          });
        }
      } else {
        catSelect.innerHTML = '<option value="">Failed to load categories</option>';
      }
    } catch (err) {
      console.error('Failed to load asset types:', err);
      catSelect.innerHTML = '<option value="">Error connecting to server</option>';
    }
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

    const statusBadgeClass = {
      AVAILABLE: 'pill-ok',
      ASSIGNED: 'pill-neutral',
      IN_MAINTENANCE: 'pill-attn',
      RETIRED: 'pill-neutral',
      MISSING: 'pill-alert'
    };

    assets.forEach((asset, idx) => {
      const row = document.createElement('tr');
      row.dataset.id = asset.id;
      row.dataset.status = (asset.status || 'AVAILABLE').toUpperCase();
      row.dataset.location = asset.zone_name || 'Unassigned';
      const badgeClass = statusBadgeClass[asset.status] || 'pill-neutral';

      const firstCell = isFieldWorker
        ? `<td style="text-align: center; color: var(--text-tertiary); font-size: 11px;">${idx + 1}</td>`
        : `<td style="text-align: center;"><input type="checkbox" class="row-checkbox" value="${Number(asset.id)}" style="cursor:pointer;"></td>`;

      let statusCellHtml = `<span class="pill-badge ${badgeClass}">${esc(asset.status || 'AVAILABLE')}</span>`;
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
    document.getElementById('addAssetDrawer').classList.add('open');
  }

  function openEditDrawer(id) {
    const asset = allAssets.find((a) => Number(a.id) === Number(id));
    if (!asset) return;
    document.getElementById('editingAssetId').value = asset.id;
    document.getElementById('drawerTitle').textContent = `Edit Asset (${asset.tag_id})`;
    document.getElementById('saveAssetBtn').textContent = 'Update Asset Details';
    document.getElementById('inputName').value = asset.name || '';
    document.getElementById('inputTag').value = asset.tag_id || '';
    document.getElementById('inputCategory').value = asset.asset_type_id || '';
    document.getElementById('inputSerial').value = asset.serial_number || '';
    document.getElementById('inputLocation').value = asset.zone_id || '';
    document.getElementById('inputStatus').value = asset.status || 'AVAILABLE';
    document.getElementById('inputCondition').value = asset.condition || 'GOOD';
    document.getElementById('inputNotes').value = asset.notes || '';
    document.getElementById('addAssetDrawer').classList.add('open');
  }

  function closeAddDrawer() {
    document.getElementById('addAssetDrawer').classList.remove('open');
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    const editingId = document.getElementById('editingAssetId').value;
    const catVal = document.getElementById('inputCategory').value;
    const payload = {
      name: document.getElementById('inputName').value.trim(),
      asset_type_id: catVal ? Number(catVal) : null,
      tag_id: document.getElementById('inputTag').value.trim(),
      serial_number: document.getElementById('inputSerial').value.trim(),
      zone_id: document.getElementById('inputLocation').value ? Number(document.getElementById('inputLocation').value) : null,
      status: document.getElementById('inputStatus').value,
      condition: document.getElementById('inputCondition').value,
      notes: document.getElementById('inputNotes').value.trim()
    };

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
    document.querySelectorAll('[data-close-drawer]').forEach((el) => el.addEventListener('click', closeAddDrawer));
    document.getElementById('assetCreationForm')?.addEventListener('submit', handleFormSubmit);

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
  });

  window.addEventListener('shell-ready', init);
  if (window.currentUser) init();
})();
