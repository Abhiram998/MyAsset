(function () {
  'use strict';

  const esc = (v) => window.MyAsset ? window.MyAsset.escapeHtml(v) : String(v == null ? '' : v);
  let allOrders = [];
  let allTasks = [];
  let allExceptions = [];

  function getRole() {
    return ((window.currentUser && (window.currentUser.role_name || window.currentUser.role)) || '').toUpperCase();
  }

  async function init() {
    const role = getRole();
    const canPlan = role === 'ADMIN' || role === 'OPERATIONS MANAGER';
    document.getElementById('topCreateWoBtn').style.display = canPlan ? '' : 'none';
    document.getElementById('pageCreateWoBtn').style.display = canPlan ? '' : 'none';
    await loadAll();
  }

  async function loadAll() {
    const [sumRes, woRes, tRes, exRes] = await Promise.all([
      fetch('/api/v1/work-orders/progress/summary'),
      fetch('/api/v1/work-orders'),
      fetch('/api/v1/tasks'),
      fetch('/api/v1/work-orders/exceptions')
    ]);
    if (sumRes.ok) renderKpis(await sumRes.json());
    if (woRes.ok) {
      allOrders = await woRes.json();
      renderOrders();
    }
    if (tRes.ok) {
      allTasks = await tRes.json();
      renderTasks();
    }
    if (exRes.ok) {
      allExceptions = await exRes.json();
      renderExceptions();
    }
  }

  function renderKpis(s) {
    const box = document.getElementById('woProgressKpis');
    if (!box) return;
    const cards = [
      ['Work Orders', s.total_work_orders || 0],
      ['Active', s.active || 0],
      ['Submitted (Review)', s.submitted_for_review || 0],
      ['Corrections', s.correction_requested || 0],
      ['Verified Done', s.verified_completed || 0],
      ['Overdue Tasks', s.overdue || 0]
    ];
    box.innerHTML = cards.map(([label, val]) => `
      <div class="neu-panel" style="padding:14px;">
        <div style="font-size:11px; color:var(--text-secondary); text-transform:uppercase;">${esc(label)}</div>
        <div style="font-size:22px; font-weight:800; margin-top:4px;">${Number(val)}</div>
      </div>
    `).join('');
  }

  function renderOrders() {
    const q = (document.getElementById('woSearchInput')?.value || '').toLowerCase();
    const box = document.getElementById('wo-panel-orders');
    const role = getRole();
    const canDist = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(role);
    const canPlan = role === 'ADMIN' || role === 'OPERATIONS MANAGER';

    const list = allOrders.filter(o => !q || `${o.code} ${o.title} ${o.zone_name || ''}`.toLowerCase().includes(q));
    if (!list.length) {
      box.innerHTML = '<div class="neu-panel" style="text-align:center; color:var(--text-tertiary); padding:28px;">No work orders found.</div>';
      return;
    }

    box.innerHTML = list.map(wo => {
      const p = wo.progress || {};
      return `
        <div class="neu-panel">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px;">
            <div>
              <span class="mono" style="font-weight:700; color:var(--emerald-deep);">${esc(wo.code)}</span>
              <strong style="font-size:16px; margin-left:8px;">${esc(wo.title)}</strong>
              <div style="font-size:12.5px; color:var(--text-secondary); margin-top:4px;">
                ${esc(wo.work_type_name || 'General')} · ${esc(wo.zone_name || 'Org-Wide')} · Priority: <strong>${esc(wo.priority)}</strong>
              </div>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <span class="pill-badge ${wo.status === 'COMPLETED' ? 'pill-ok' : (wo.status === 'ON_HOLD' || wo.status === 'CANCELLED' ? 'pill-alert' : 'pill-attn')}">${esc(wo.status)}</span>
              ${canDist && !['COMPLETED', 'CANCELLED'].includes(wo.status) ? `<button type="button" class="pill-btn pill-btn-emerald" style="padding:5px 12px; font-size:12px;" data-dist-wo="${Number(wo.id)}">+ Distribute Task</button>` : ''}
              ${canPlan && !['COMPLETED', 'CANCELLED', 'ON_HOLD'].includes(wo.status) ? `<button type="button" class="pill-btn pill-btn-light" style="padding:5px 10px; font-size:12px;" data-hold-wo="${Number(wo.id)}">Hold</button>` : ''}
            </div>
          </div>
          <div style="margin-top:12px; font-size:12px; color:var(--text-secondary);">
            Verified Progress: <strong>${Number(p.verified_completed || 0)} / ${Number(p.total_tasks || 0)}</strong> tasks (${Number(p.percent_verified || 0)}%)
            <div class="progress-track"><div class="progress-fill" style="width:${Number(p.percent_verified || 0)}%;"></div></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderTasks() {
    const tbody = document.getElementById('woTasksTableBody');
    const canVerify = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(getRole());
    if (!allTasks.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="padding:24px; text-align:center; color:var(--text-tertiary);">No tasks found.</td></tr>';
      return;
    }
    tbody.innerHTML = allTasks.map(t => `
      <tr style="border-bottom:1px solid var(--status-neutral-bg);">
        <td style="padding:12px 16px;"><strong>${esc(t.title)}</strong><div style="font-size:11.5px; color:var(--text-secondary);">${esc(t.description || '')}</div></td>
        <td style="padding:12px 16px;">${esc(t.assigned_name || 'Unassigned')}</td>
        <td style="padding:12px 16px;">${esc(t.zone_name || '—')} ${t.asset_tag ? `· ${esc(t.asset_tag)}` : ''}</td>
        <td style="padding:12px 16px;"><span class="pill-badge ${t.status === 'COMPLETED' ? 'pill-ok' : (t.status === 'CORRECTION_REQUESTED' ? 'pill-alert' : 'pill-attn')}">${esc(t.status)}</span></td>
        <td style="padding:12px 16px;">
          ${canVerify && (t.status === 'SUBMITTED' || t.status === 'VERIFICATION')
            ? `<button type="button" class="pill-btn pill-btn-emerald" style="padding:4px 12px; font-size:11.5px;" data-verify-task="${Number(t.id)}">Review &amp; Verify</button>`
            : `<button type="button" class="pill-btn pill-btn-light" style="padding:4px 10px; font-size:11.5px;" data-verify-task="${Number(t.id)}">Inspect</button>`}
        </td>
      </tr>
    `).join('');
  }

  function renderExceptions() {
    const tbody = document.getElementById('woExceptionsTableBody');
    const canReview = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(getRole());
    if (!allExceptions.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="padding:24px; text-align:center; color:var(--text-tertiary);">No exception requests.</td></tr>';
      return;
    }
    tbody.innerHTML = allExceptions.map(ex => `
      <tr style="border-bottom:1px solid var(--status-neutral-bg);">
        <td style="padding:12px 16px;"><strong>${esc(ex.exception_type)}</strong></td>
        <td style="padding:12px 16px;">${esc(ex.work_order_code || '')} ${esc(ex.task_title || '')}</td>
        <td style="padding:12px 16px;">${esc(ex.reason)}</td>
        <td style="padding:12px 16px;"><span class="pill-badge ${ex.status === 'APPROVED' ? 'pill-ok' : (ex.status === 'REJECTED' ? 'pill-alert' : 'pill-attn')}">${esc(ex.status)}</span></td>
        <td style="padding:12px 16px;">
          ${canReview && ex.status === 'PENDING' ? `
            <button type="button" class="pill-btn pill-btn-emerald" style="padding:3px 10px; font-size:11px;" data-ex-id="${Number(ex.id)}" data-ex-dec="APPROVED">Approve</button>
            <button type="button" class="pill-btn pill-btn-light" style="padding:3px 10px; font-size:11px;" data-ex-id="${Number(ex.id)}" data-ex-dec="REJECTED">Reject</button>
          ` : esc(ex.review_notes || '—')}
        </td>
      </tr>
    `).join('');
  }

  async function openCreateWoModal() {
    document.getElementById('createWoForm').reset();
    const [zRes, wtRes] = await Promise.all([fetch('/api/v1/zones'), fetch('/api/v1/config/work-types')]);
    const zSel = document.getElementById('woZoneSelect');
    const wtSel = document.getElementById('woTypeSelect');
    if (zRes.ok) {
      const zs = await zRes.json();
      zSel.innerHTML = '<option value="">— Any —</option>' + zs.map(z => `<option value="${Number(z.id)}">${esc(z.name)}</option>`).join('');
    }
    if (wtRes.ok) {
      const wts = await wtRes.json();
      wtSel.innerHTML = '<option value="">— General —</option>' + wts.map(w => `<option value="${Number(w.id)}">${esc(w.name)}</option>`).join('');
    }
    document.getElementById('createWoModal').classList.add('open');
  }

  async function openDistModal(woId) {
    document.getElementById('distributeTaskForm').reset();
    document.getElementById('distWoId').value = woId;
    const [eRes, aRes] = await Promise.all([fetch('/api/v1/employees'), fetch('/api/v1/assets')]);
    const empSel = document.getElementById('distEmpSelect');
    const astSel = document.getElementById('distAssetSelect');
    if (eRes.ok) {
      const emps = await eRes.json();
      empSel.innerHTML = '<option value="">Select Employee...</option>' + emps.map(e => `<option value="${Number(e.id)}">${esc(e.first_name)} ${esc(e.last_name)}</option>`).join('');
    }
    if (aRes.ok) {
      const asts = await aRes.json();
      astSel.innerHTML = '<option value="">— None —</option>' + asts.filter(a => (a.operational_condition || 'SERVICEABLE') === 'SERVICEABLE' && (a.lifecycle_status || 'ACTIVE') === 'ACTIVE').map(a => `<option value="${Number(a.id)}">${esc(a.name)} (${esc(a.tag_id)})</option>`).join('');
    }
    document.getElementById('distributeTaskModal').classList.add('open');
  }

  async function openVerifyModal(taskId) {
    const res = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
    if (!res.ok) return;
    const t = await res.json();
    document.getElementById('verifyTaskId').value = t.id;
    document.getElementById('verifyTaskTitle').textContent = `${t.title} (${t.status})`;
    const latestSub = (t.submissions || [])[0];
    const evLinks = (t.evidence || []).map(ev =>
      `<div>📎 <a href="${esc(ev.file_path)}" target="_blank" rel="noopener">${esc(ev.original_filename || ev.file_path)}</a> (${esc(ev.evidence_type || 'PHOTO')})</div>`
    ).join('') || '<div>No evidence files uploaded.</div>';
    document.getElementById('verifyTaskDetails').innerHTML = `
      <div style="margin-bottom:8px;"><strong>Assignee:</strong> ${esc(t.assigned_name || 'Unassigned')}</div>
      ${latestSub ? `<div style="margin-bottom:8px; padding:10px; background:var(--status-neutral-bg); border-radius:8px;"><strong>Submission #${Number(latestSub.attempt_number)}:</strong> ${esc(latestSub.completion_notes || 'No notes')}</div>` : ''}
      <div style="margin-bottom:8px;"><strong>Evidence:</strong>${evLinks}</div>
    `;
    const canVerify = ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(getRole()) && (t.status === 'SUBMITTED' || t.status === 'VERIFICATION');
    document.getElementById('verifyTaskForm').style.display = canVerify ? '' : 'none';
    document.getElementById('verifyTaskModal').classList.add('open');
  }

  async function submitVerification(decision) {
    const taskId = document.getElementById('verifyTaskId').value;
    const notes = document.getElementById('verifyNotesInput').value.trim();
    if (!notes) {
      window.showToast?.('Verification or correction notes are required', 'error');
      return;
    }
    const r = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}/verify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, notes })
    });
    if (r.ok) {
      window.showToast?.(`Task ${decision}`, 'success');
      document.getElementById('verifyTaskModal').classList.remove('open');
      await loadAll();
    } else {
      const d = await r.json().catch(() => ({}));
      window.showToast?.(d.error || 'Verification failed', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('woSearchInput')?.addEventListener('input', renderOrders);
    document.getElementById('topCreateWoBtn')?.addEventListener('click', openCreateWoModal);
    document.getElementById('pageCreateWoBtn')?.addEventListener('click', openCreateWoModal);
    document.querySelectorAll('[data-close-wo]').forEach(el => el.addEventListener('click', () => document.getElementById('createWoModal').classList.remove('open')));
    document.querySelectorAll('[data-close-dist]').forEach(el => el.addEventListener('click', () => document.getElementById('distributeTaskModal').classList.remove('open')));
    document.querySelectorAll('[data-close-verify]').forEach(el => el.addEventListener('click', () => document.getElementById('verifyTaskModal').classList.remove('open')));

    document.querySelectorAll('.wo-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-wo-tab');
        document.querySelectorAll('.wo-tab-btn').forEach(b => {
          b.classList.remove('pill-btn-emerald');
          b.classList.add('pill-btn-light');
        });
        btn.classList.remove('pill-btn-light');
        btn.classList.add('pill-btn-emerald');
        ['orders', 'tasks', 'exceptions'].forEach(p => {
          document.getElementById(`wo-panel-${p}`).style.display = p === tab ? (p === 'orders' ? 'flex' : '') : 'none';
        });
      });
    });

    document.getElementById('createWoForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dueRaw = document.getElementById('woDueInput').value;
      const payload = {
        title: document.getElementById('woTitleInput').value.trim(),
        description: document.getElementById('woDescInput').value.trim() || null,
        zone_id: document.getElementById('woZoneSelect').value ? Number(document.getElementById('woZoneSelect').value) : null,
        priority: document.getElementById('woPrioritySelect').value,
        work_type_id: document.getElementById('woTypeSelect').value ? Number(document.getElementById('woTypeSelect').value) : null,
        due_date: dueRaw ? new Date(dueRaw).toISOString() : null,
        verification_requirements: {
          notes: document.getElementById('reqNotes').checked,
          checklist: document.getElementById('reqChecklist').checked,
          photo: document.getElementById('reqPhoto').checked,
          qr_confirm: document.getElementById('reqQr').checked
        }
      };
      const r = await fetch('/api/v1/work-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (r.ok) {
        window.showToast?.('Work order created', 'success');
        document.getElementById('createWoModal').classList.remove('open');
        await loadAll();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to create work order', 'error');
      }
    });

    document.getElementById('distributeTaskForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const woId = document.getElementById('distWoId').value;
      const chkRaw = document.getElementById('distChecklistInput').value.trim();
      const checklists = chkRaw ? chkRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
      const r = await fetch(`/api/v1/work-orders/${encodeURIComponent(woId)}/tasks`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: document.getElementById('distTitleInput').value.trim(),
          description: document.getElementById('distDescInput').value.trim() || null,
          assignee_id: Number(document.getElementById('distEmpSelect').value),
          asset_id: document.getElementById('distAssetSelect').value ? Number(document.getElementById('distAssetSelect').value) : null,
          checklists
        })
      });
      if (r.ok) {
        window.showToast?.('Task distributed', 'success');
        document.getElementById('distributeTaskModal').classList.remove('open');
        await loadAll();
      } else {
        const d = await r.json().catch(() => ({}));
        window.showToast?.(d.error || 'Failed to distribute task', 'error');
      }
    });

    document.getElementById('wo-panel-orders')?.addEventListener('click', async (e) => {
      const distBtn = e.target.closest('[data-dist-wo]');
      if (distBtn) { await openDistModal(distBtn.getAttribute('data-dist-wo')); return; }
      const holdBtn = e.target.closest('[data-hold-wo]');
      if (holdBtn) {
        const reason = prompt('Enter reason for placing work order on hold:');
        if (!reason || !reason.trim()) return;
        const r = await fetch(`/api/v1/work-orders/${encodeURIComponent(holdBtn.getAttribute('data-hold-wo'))}/status`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'ON_HOLD', reason: reason.trim() })
        });
        if (r.ok) { window.showToast?.('Work order placed on hold', 'info'); await loadAll(); }
      }
    });

    document.getElementById('woTasksTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-verify-task]');
      if (btn) openVerifyModal(btn.getAttribute('data-verify-task'));
    });

    document.getElementById('woExceptionsTableBody')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-ex-id]');
      if (!btn) return;
      const notes = prompt('Enter review notes:');
      if (!notes || !notes.trim()) return;
      const r = await fetch(`/api/v1/work-orders/exceptions/${encodeURIComponent(btn.getAttribute('data-ex-id'))}/review`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: btn.getAttribute('data-ex-dec'), review_notes: notes.trim() })
      });
      if (r.ok) { window.showToast?.('Exception reviewed', 'success'); await loadAll(); }
    });

    document.getElementById('btnApproveTask')?.addEventListener('click', () => submitVerification('VERIFIED'));
    document.getElementById('btnRejectTask')?.addEventListener('click', () => submitVerification('CORRECTION_REQUESTED'));
  });

  window.addEventListener('shell-ready', init);
  if (window.currentUser) init();
})();
