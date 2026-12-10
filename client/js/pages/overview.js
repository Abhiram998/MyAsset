(function () {
  'use strict';

  const $ = function (id) { return document.getElementById(id); };
  const esc = window.escapeHtml;
  const plural = function (n, one, many) { return n === 1 ? one : many; };

  const STATUS = {
    AVAILABLE: { label: 'Available', pill: 'pill-ok', color: 'var(--emerald-deep)' },
    ASSIGNED: { label: 'Checked Out', pill: 'pill-neutral', color: 'var(--orange-start)' },
    IN_MAINTENANCE: { label: 'Maintenance', pill: 'pill-attn', color: 'var(--brand-accent)' },
    MISSING: { label: 'Missing', pill: 'pill-alert', color: 'var(--accent-danger)' }
  };

  function parseDate(s) {
    if (!s) return null;
    const d = new Date(String(s).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'));
    return isNaN(d) ? null : d;
  }

  function timeAgo(d) {
    if (!d) return '';
    const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' ' + plural(h, 'hour', 'hours') + ' ago';
    const days = Math.round(h / 24);
    return days + ' ' + plural(days, 'day', 'days') + ' ago';
  }

  function byNewest(a, b) {
    const da = parseDate(a.created_at), db = parseDate(b.created_at);
    return ((db ? db.getTime() : 0) - (da ? da.getTime() : 0)) || (b.id - a.id);
  }

  function renderGreeting() {
    const h = new Date().getHours();
    const part = h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
    const firstName = window.currentUser && window.currentUser.first_name ? window.currentUser.first_name : '';
    $('greeting').textContent = 'Good ' + part + (firstName ? ', ' + firstName : '');

    // Role-appropriate CTA visibility
    const role = (window.currentUser && window.currentUser.role_name) || '';
    const canAddAsset = role === 'ADMIN' || role === 'OPERATIONS MANAGER';
    const topAddBtn = $('topAddAssetBtn');
    if (topAddBtn) topAddBtn.style.display = canAddAsset ? '' : 'none';
  }

  function setKpi(id, value, sub, alertWhenPositive) {
    const el = $(id);
    el.textContent = value;
    el.classList.toggle('is-alert', !!alertWhenPositive && value > 0);
    if (sub != null) $(id + 'Sub').textContent = sub;
  }

  function render(assets) {
    const total = assets.length;
    const by = { AVAILABLE: [], ASSIGNED: [], IN_MAINTENANCE: [], MISSING: [], OTHER: [] };
    assets.forEach(function (a) { (by[a.status] ? by[a.status] : by.OTHER).push(a); });
    const pct = function (n) { return total ? Math.round((n / total) * 100) : 0; };
    const of = function (n) { return total ? pct(n) + '% of total fleet' : 'No assets yet'; };

    setKpi('kpiTotal', total, total ? plural(total, 'registered asset', 'registered assets') : 'No assets registered yet');
    setKpi('kpiAvailable', by.AVAILABLE.length, of(by.AVAILABLE.length));
    setKpi('kpiAssigned', by.ASSIGNED.length, of(by.ASSIGNED.length));
    setKpi('kpiMaintenance', by.IN_MAINTENANCE.length, of(by.IN_MAINTENANCE.length));
    setKpi('kpiMissing', by.MISSING.length, by.MISSING.length ? 'Needs investigation' : (total ? 'None reported' : 'No assets yet'), true);

    const out = by.ASSIGNED.length;
    $('checkoutHeadline').textContent = out + ' Equipment ' + plural(out, 'Item', 'Items');
    $('checkoutText').textContent = out ? 'Currently checked out to personnel.' : 'No equipment is checked out right now.';

    const types = new Set(assets.map(function (a) { return a.type_name; }).filter(Boolean));
    const zones = new Set(assets.map(function (a) { return a.zone_name; }).filter(Boolean));
    const newest = assets.slice().sort(byNewest)[0];
    $('registryCount').textContent = total ? total + ' total' : '';
    if (total) {
      $('registryHeadline').textContent = types.size + ' ' + plural(types.size, 'category', 'categories') +
        (zones.size ? ' · ' + zones.size + ' ' + plural(zones.size, 'zone', 'zones') : '');
      $('registryText').textContent = 'Every registered asset, grouped by type and location.';
      const when = timeAgo(parseDate(newest.created_at));
      $('registryLatest').textContent = newest.name + (newest.tag_id ? ' (' + newest.tag_id + ')' : '') + (when ? ' · ' + when : '');
    } else {
      $('registryHeadline').textContent = 'No assets yet';
      $('registryText').textContent = 'Register your first asset to start tracking equipment.';
      $('registryLatest').textContent = '—';
    }

    const segments = ['AVAILABLE', 'ASSIGNED', 'IN_MAINTENANCE', 'MISSING'].map(function (k) {
      return { label: STATUS[k].label, color: STATUS[k].color, n: by[k].length };
    });
    if (by.OTHER.length) segments.push({ label: 'Other', color: 'var(--text-tertiary)', n: by.OTHER.length });
    let acc = 0;
    const stops = [];
    segments.forEach(function (s) {
      if (!s.n) return;
      const start = (acc / total) * 100;
      acc += s.n;
      stops.push(s.color + ' ' + start + '% ' + (acc / total) * 100 + '%');
    });
    $('statusDonut').style.background = total ? 'conic-gradient(' + stops.join(', ') + ')' : 'var(--status-neutral-bg)';
    $('donutTotal').textContent = total;
    $('statusLegend').innerHTML = segments.map(function (s) {
      return '<div class="legend-row"><span class="legend-label"><span class="dot" style="background:' + s.color + '"></span>' +
        esc(s.label) + '</span><span><strong>' + s.n + '</strong> (' + pct(s.n) + '%)</span></div>';
    }).join('');

    const attn = by.MISSING.concat(by.IN_MAINTENANCE);
    const cnt = $('attnCount');
    cnt.textContent = attn.length ? attn.length + ' ' + plural(attn.length, 'Item', 'Items') : 'All clear';
    cnt.className = 'pill-badge ' + (attn.length ? 'pill-alert' : 'pill-ok');
    $('attnList').innerHTML = attn.length
      ? attn.slice(0, 5).map(function (a) {
          const missing = a.status === 'MISSING';
          return '<div class="attn-item' + (missing ? ' is-alert' : '') + '"><div><strong>' + esc(a.name) + '</strong>' +
            '<div class="attn-sub">' + (missing ? 'Missing' : 'In maintenance') + ' · ' + esc(a.zone_name || 'No zone assigned') + '</div></div>' +
            '<a class="pill-btn ' + (missing ? 'pill-btn-emerald' : 'pill-btn-light') + ' btn-sm"' +
            (missing ? ' style="background: var(--status-alert-text);"' : '') +
            ' href="' + (missing ? 'alerts.html' : 'maintenance.html') + '">' + (missing ? 'Review' : 'Open') + '</a></div>';
        }).join('') + (attn.length > 5 ? '<div class="attn-more">+ ' + (attn.length - 5) + ' more</div>' : '')
      : '<div class="empty-state"><strong>Nothing needs attention</strong>No missing assets or equipment in maintenance.</div>';

    const cats = {};
    assets.forEach(function (a) {
      const k = a.type_name || 'Uncategorised';
      (cats[k] = cats[k] || { total: 0, out: 0 }).total++;
      if (a.status === 'ASSIGNED') cats[k].out++;
    });
    const rows = Object.keys(cats).map(function (k) { return { name: k, total: cats[k].total, out: cats[k].out }; })
      .sort(function (a, b) { return b.total - a.total; }).slice(0, 6);
    $('utilOverall').textContent = total ? pct(out) + '% checked out' : '—';
    $('utilList').innerHTML = rows.length
      ? rows.map(function (r) {
          return '<div><div class="util-row-head"><span class="name">' + esc(r.name) + '</span><span class="meta">' +
            r.out + ' of ' + r.total + ' checked out</span></div><div class="util-track"><div class="util-fill" style="width:' +
            Math.round((r.out / r.total) * 100) + '%"></div></div></div>';
        }).join('')
      : '<div class="empty-state"><strong>No utilization data yet</strong>Utilization appears once assets are registered.</div>';

    const recent = assets.slice().sort(byNewest).slice(0, 6);
    $('recentBody').innerHTML = recent.length
      ? recent.map(function (a) {
          const st = STATUS[a.status] || { label: a.status || 'Unknown', pill: 'pill-neutral' };
          return '<tr><td><strong>' + esc(a.name) + '</strong></td><td class="mono nowrap">' + esc(a.tag_id || '—') +
            '</td><td class="col-hide-sm">' + esc(a.type_name || '—') + '</td><td class="col-hide-sm">' + esc(a.zone_name || '—') +
            '</td><td class="nowrap"><span class="pill-badge ' + st.pill + '">' + esc(st.label) + '</span></td></tr>';
        }).join('')
      : '<tr><td colspan="5"><div class="empty-state"><strong>No assets registered yet</strong>Use <a href="assets.html">Add Asset</a> to register your first piece of equipment.</div></td></tr>';
  }

  function renderRecentActivity(acts) {
    const container = $('recentActivityList');
    if (!acts || acts.length === 0) {
      container.innerHTML = '<div class="empty-state"><strong>No recorded activity yet</strong>Actions and checkouts will appear here.</div>';
      return;
    }
    container.innerHTML = acts.map(function (a) {
      const initials = esc((a.employee_name || a.user_email || 'SYS').substring(0, 2).toUpperCase());
      return '<div style="display: flex; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--status-neutral-bg); font-size: 12.5px;">' +
        '<div style="width: 28px; height: 28px; border-radius: 50%; background: #E0E7FF; color: #3730A3; font-weight: 700; font-size: 10px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">' + initials + '</div>' +
        '<div style="flex: 1; min-width: 0;">' +
        '<div style="font-weight: 600; color: var(--text-primary); text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">' + esc(a.details || a.action) + '</div>' +
        '<div style="font-size: 11px; color: var(--text-secondary);">' + esc(a.employee_name || 'System') + ' · ' + esc(timeAgo(parseDate(a.created_at)) || 'Recent') + '</div>' +
        '</div></div>';
    }).join('');
  }

  function renderError() {
    ['kpiTotal', 'kpiAvailable', 'kpiAssigned', 'kpiMaintenance', 'kpiMissing'].forEach(function (id) { setKpi(id, '—', ' '); });
    const msg = '<div class="empty-state"><strong>Couldn\'t load asset data</strong>Check your connection and use Refresh to try again.</div>';
    $('attnList').innerHTML = msg;
    $('utilList').innerHTML = msg;
    $('recentBody').innerHTML = '<tr><td colspan="5">' + msg + '</td></tr>';
  }

  let loading = false;
  async function load() {
    if (loading || !window.currentUser) return;
    loading = true;
    const btn = $('refreshBtn');
    if (btn) btn.disabled = true;
    try {
      const results = await Promise.all([
        fetch('/api/v1/assets'),
        fetch('/api/v1/activity')
      ]);
      const assetRes = results[0];
      const actRes = results[1];
      if (!assetRes.ok) throw new Error('HTTP ' + assetRes.status);
      const assets = await assetRes.json();
      if (!Array.isArray(assets)) throw new Error('Unexpected response');
      render(assets);

      if (actRes.ok) {
        const actJson = await actRes.json();
        const activities = Array.isArray(actJson) ? actJson : (actJson.data || []);
        renderRecentActivity(activities.slice(0, 5));
      }
      $('updatedAt').textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } catch (err) {
      console.error('Overview: failed to load assets', err);
      renderError();
      $('updatedAt').textContent = '';
    } finally {
      loading = false;
      if (btn) btn.disabled = false;
    }
  }

  function openSearchModal() {
    $('searchModal').classList.add('open');
    $('modalSearchInput').focus();
  }
  function closeSearchModal() {
    $('searchModal').classList.remove('open');
  }

  $('refreshBtn')?.addEventListener('click', load);
  $('topAddAssetBtn')?.addEventListener('click', function () { window.location.href = 'assets.html'; });
  $('appSearchTrigger')?.addEventListener('click', openSearchModal);
  $('closeSearchBtn')?.addEventListener('click', closeSearchModal);
  $('searchModal')?.addEventListener('click', function (e) { if (e.target === this) closeSearchModal(); });

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearchModal();
    }
    if (e.key === 'Escape') closeSearchModal();
  });

  $('modalSearchInput')?.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      const val = this.value.trim();
      if (val) window.location.href = 'assets.html?search=' + encodeURIComponent(val);
    }
  });

  window.addEventListener('shell-ready', function () {
    renderGreeting();
    load();
  });
})();
