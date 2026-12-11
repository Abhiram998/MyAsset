(function () {
  'use strict';

  const esc = window.escapeHtml;
  let currentUser = null;

  function updateClock() {
    const now = new Date();
    const el = document.getElementById('currentTimeDisplay');
    if (el) el.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  async function loadFieldData() {
    updateClock();
    try {
      const authRes = await fetch('/api/v1/auth/session');
      if (!authRes.ok) {
        window.location.href = '/pages/login.html';
        return;
      }
      const sess = await authRes.json();
      currentUser = sess.user;
      window.currentUser = currentUser;
      const fullName = ((currentUser.first_name || '') + ' ' + (currentUser.last_name || '')).trim() || currentUser.email || 'Field Worker';
      const roleLabel = (window.MyAsset && window.MyAsset.getRoleLabel) ? window.MyAsset.getRoleLabel(currentUser.role_name) : (currentUser.role_name || 'FIELD WORKER');
      document.getElementById('workerFullName').textContent = fullName;
      const initials = fullName.split(/\s+/).map(function (n) { return n[0]; }).join('').substring(0, 2).toUpperCase() || 'FW';
      document.getElementById('workerInitials').textContent = initials;
      document.getElementById('workerRoleSite').innerHTML = esc(roleLabel) + ' · <span class="site-pill">Active Scope</span>';

      const profileCard = document.getElementById('workerProfileCard');
      if (profileCard) {
        profileCard.innerHTML =
          '<div class="field-card-header"><div><h3 class="field-card-title">' + esc(fullName) + '</h3>' +
          '<p class="field-card-sub">' + esc(currentUser.email) + '</p></div>' +
          '<span class="status-chip in-progress">' + esc(roleLabel) + '</span></div>';
      }

      const results = await Promise.all([
        fetch('/api/v1/assignments'),
        fetch('/api/v1/tasks'),
        fetch('/api/v1/schedules'),
        fetch('/api/v1/attendance/sessions')
      ]);

      if (results[0].ok) {
        const allAsn = await results[0].json();
        const myAssignments = (Array.isArray(allAsn) ? allAsn : []).filter(function (a) { return !a.returned_at; });
        document.getElementById('assetCountBadge').textContent = myAssignments.length + ' Active';
        renderFieldAssets(myAssignments);
      }

      if (results[1].ok) {
        const myTasks = await results[1].json();
        const list = Array.isArray(myTasks) ? myTasks : [];
        document.getElementById('taskCountBadge').textContent = list.length + ' Tasks';
        renderFieldTasks(list);
      }

      if (results[2].ok) {
        const myScheds = await results[2].json();
        renderScheduleSummary(Array.isArray(myScheds) ? myScheds : []);
      }

      if (results[3].ok) {
        const mySessions = await results[3].json();
        renderAttendanceState(Array.isArray(mySessions) ? mySessions : []);
      }
      await refreshOfflineQueueUI();
    } catch (e) {
      console.error(e);
      document.getElementById('assetsContainer').innerHTML = '<div style="color: var(--accent-danger); font-size: 13px; text-align: center; padding: 20px;">Error connecting to database</div>';
      document.getElementById('tasksContainer').innerHTML = '<div style="color: var(--accent-danger); font-size: 13px; text-align: center; padding: 20px;">Error connecting to database</div>';
    }
  }

  function renderFieldAssets(assignments) {
    const container = document.getElementById('assetsContainer');
    if (!assignments || assignments.length === 0) {
      container.innerHTML = '<div style="color: var(--text-secondary); font-size: 13px; text-align: center; padding: 24px; background: var(--panel-bg); border-radius: 14px;">No equipment currently checked out to your profile.</div>';
      return;
    }
    container.innerHTML = assignments.map(function (a) {
      return '<div class="field-card">' +
        '<div class="field-card-header"><div>' +
        '<h3 class="field-card-title">' + esc(a.asset_name) + '</h3>' +
        '<p class="field-card-sub">Deployed since ' + esc(new Date(a.assigned_at).toLocaleDateString()) + '</p>' +
        '</div><span class="status-chip checked-out">Checked Out</span></div>' +
        '<div class="field-card-footer">' +
        '<span class="field-card-meta">' + esc(a.asset_tag || 'TAG') + ' · ' + esc(a.zone_name || 'Assigned') + '</span>' +
        '<button type="button" class="btn-field-action btn-checkin-asset" data-assignment-id="' + esc(a.id) + '" data-asset-name="' + esc(a.asset_name) + '">Check In</button>' +
        '</div></div>';
    }).join('');
  }

  function renderFieldTasks(tasks) {
    const container = document.getElementById('tasksContainer');
    if (!tasks || tasks.length === 0) {
      container.innerHTML = '<div style="color: var(--text-secondary); font-size: 13px; text-align: center; padding: 24px; background: var(--panel-bg); border-radius: 14px;">No pending work orders or tasks.</div>';
      return;
    }
    container.innerHTML = tasks.map(function (task) {
      let statusClass = 'upcoming';
      if (task.status === 'IN_PROGRESS' || task.status === 'IN PROGRESS' || task.status === 'CORRECTION_REQUESTED') statusClass = 'in-progress';
      else if (task.status === 'COMPLETED' || task.status === 'VERIFIED') statusClass = 'completed';

      const canStart = task.status === 'ASSIGNED' || task.status === 'CREATED';
      const canOpen = ['IN_PROGRESS', 'IN PROGRESS', 'CORRECTION_REQUESTED'].includes(task.status);
      const isSubmitted = task.status === 'SUBMITTED' || task.status === 'VERIFICATION';

      let actionHtml = '<span style="font-size:11px; color:var(--status-ok-text); font-weight:700;">✓ Verified</span>';
      if (canStart) {
        actionHtml = '<button type="button" class="btn-field-secondary btn-advance-task" data-task-id="' + esc(task.id) + '" data-task-status="' + esc(task.status) + '">Start Task →</button>';
      } else if (canOpen) {
        actionHtml = '<button type="button" class="btn-field-action btn-open-task" data-task-id="' + esc(task.id) + '">' + (task.status === 'CORRECTION_REQUESTED' ? 'Fix &amp; Resubmit' : 'Evidence &amp; Submit') + '</button>';
      } else if (isSubmitted) {
        actionHtml = '<span style="font-size:11px; color:var(--brand-accent); font-weight:700;">⏳ Awaiting Verification</span>';
      }

      return '<div class="field-card">' +
        '<div class="field-card-header"><div>' +
        '<h3 class="field-card-title">' + esc(task.title) + '</h3>' +
        '<p class="field-card-sub">' + esc(task.description || 'Standard task instructions') + '</p>' +
        '</div><span class="status-chip ' + statusClass + '">' + esc(task.status) + '</span></div>' +
        '<div class="field-card-footer">' +
        '<span class="field-card-meta">' + (task.due_date ? 'DUE ' + esc(new Date(task.due_date).toLocaleDateString()) : 'ACTIVE') + '</span>' +
        actionHtml +
        '</div></div>';
    }).join('');
  }

  async function returnFieldAsset(assignmentId, assetName) {
    if (!confirm('Confirm check-in and return for "' + assetName + '"?')) return;
    try {
      const res = await fetch('/api/v1/assignments/' + encodeURIComponent(assignmentId) + '/return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Returned via Field Mobile View' })
      });
      if (res.ok) {
        window.showToast('"' + assetName + '" returned successfully.', 'success');
        await loadFieldData();
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to check in asset', 'error');
      }
    } catch (_) {
      window.showToast('Error returning asset', 'error');
    }
  }

  async function advanceTaskStatus(taskId) {
    try {
      const res = await fetch('/api/v1/tasks/' + encodeURIComponent(taskId) + '/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'IN_PROGRESS' })
      });
      if (res.ok) {
        window.showToast('Task started', 'success');
        await loadFieldData();
      } else {
        const err = await res.json();
        window.showToast(err.error || 'Failed to start task', 'error');
      }
    } catch (_) {
      if (window.MyAssetOfflineWork && currentUser) {
        await window.MyAssetOfflineWork.enqueueEvent({
          user_id: currentUser.id,
          employee_id: currentUser.employee_id,
          task_id: taskId,
          event_type: 'TASK_START'
        });
        window.showToast('Offline: Task start queued for sync', 'info');
        await refreshOfflineWorkUI();
      }
    }
  }

  async function openFieldTaskModal(taskId) {
    const res = await fetch('/api/v1/tasks/' + encodeURIComponent(taskId));
    if (!res.ok) return;
    const t = await res.json();
    document.getElementById('fieldTaskSubmitId').value = t.id;
    document.getElementById('fieldTaskModalTitle').textContent = t.title;
    document.getElementById('fieldTaskModalDesc').textContent = t.description || 'Complete required checks and submit evidence.';
    document.getElementById('fieldTaskNotes').value = '';
    document.getElementById('fieldTaskQrToken').value = '';

    const corrBanner = document.getElementById('fieldTaskCorrectionBanner');
    const latestHist = (t.verification_history || [])[0];
    if (t.status === 'CORRECTION_REQUESTED' && latestHist) {
      corrBanner.style.display = 'block';
      corrBanner.innerHTML = '<strong>Correction Requested:</strong> ' + esc(latestHist.notes);
    } else {
      corrBanner.style.display = 'none';
    }

    const chkBox = document.getElementById('fieldTaskChecklists');
    chkBox.innerHTML = (t.checklists || []).map(function (c) {
      return '<label style="display:flex; align-items:center; gap:8px; font-size:12.5px; margin-bottom:6px;">' +
        '<input type="checkbox" class="field-chk-item" data-chk-id="' + esc(c.id) + '" ' + (c.is_completed ? 'checked' : '') + '>' +
        '<span>' + esc(c.item_text) + '</span></label>';
    }).join('') || '';

    const evBox = document.getElementById('fieldTaskEvidenceList');
    evBox.innerHTML = (t.evidence || []).map(function (ev) {
      const label = esc(ev.original_filename || ev.file_path) + ' (' + esc(ev.evidence_type || 'PHOTO') + ')';
      if (ev.storage_key) {
        return '<div>📎 <a href="/api/v1/tasks/evidence/' + encodeURIComponent(ev.id) + '/download" target="_blank" rel="noopener">' + label + '</a></div>';
      }
      return '<div>📎 ' + label + '</div>';
    }).join('') || '<span style="color:var(--text-secondary);">No files uploaded yet.</span>';

    document.getElementById('fieldTaskModal').style.display = 'flex';
  }

  async function refreshOfflineWorkUI() {
    const bar = document.getElementById('offlineWorkQueueBar');
    const txt = document.getElementById('offlineWorkQueueText');
    if (!bar || !txt || !window.MyAssetOfflineWork || !currentUser) return;
    const all = await window.MyAssetOfflineWork.listEvents(currentUser.id);
    const pending = all.filter(function (e) { return e.sync_status === 'PENDING'; });
    if (pending.length === 0) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    txt.textContent = 'Pending Work Sync: ' + pending.length;
  }

  document.getElementById('reportIssueQuickBtn')?.addEventListener('click', function () {
    window.location.href = 'requests.html';
  });
  document.getElementById('scanCardBtn')?.addEventListener('click', function () {
    const code = prompt('Enter Asset Tag ID to lookup (e.g. AST-0001):');
    if (code) window.location.href = 'assets.html?search=' + encodeURIComponent(code.trim());
  });
  document.getElementById('fieldLogoutBtn')?.addEventListener('click', async function () {
    try { await fetch('/api/v1/auth/logout', { method: 'POST' }); } catch (_) {}
    window.location.href = '/pages/login.html';
  });
  document.querySelectorAll('.nav-item[data-field-tab]').forEach(function (item) {
    item.addEventListener('click', function () {
      const tab = item.dataset.fieldTab;
      document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.remove('active'); });
      item.classList.add('active');
      const secAtt = document.getElementById('secAttendance');
      const secTasks = document.getElementById('secTasks');
      const secEquip = document.getElementById('secEquipment');
      const secProf = document.getElementById('secProfile');
      if (tab === 'home') {
        if (secAtt) secAtt.style.display = '';
        if (secTasks) secTasks.style.display = '';
        if (secEquip) secEquip.style.display = '';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'tasks') {
        if (secAtt) secAtt.style.display = 'none';
        if (secTasks) secTasks.style.display = '';
        if (secEquip) secEquip.style.display = 'none';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'equipment') {
        if (secAtt) secAtt.style.display = 'none';
        if (secTasks) secTasks.style.display = 'none';
        if (secEquip) secEquip.style.display = '';
        if (secProf) secProf.style.display = 'none';
      } else if (tab === 'profile') {
        if (secAtt) secAtt.style.display = 'none';
        if (secTasks) secTasks.style.display = 'none';
        if (secEquip) secEquip.style.display = 'none';
        if (secProf) secProf.style.display = '';
      }
    });
  });
  document.getElementById('assetsContainer')?.addEventListener('click', function (e) {
    const btn = e.target.closest('.btn-checkin-asset');
    if (btn) returnFieldAsset(btn.dataset.assignmentId, btn.dataset.assetName);
  });
  document.getElementById('tasksContainer')?.addEventListener('click', function (e) {
    const btnAdv = e.target.closest('.btn-advance-task');
    if (btnAdv) { advanceTaskStatus(btnAdv.dataset.taskId); return; }
    const btnOpen = e.target.closest('.btn-open-task');
    if (btnOpen) { openFieldTaskModal(btnOpen.dataset.taskId); }
  });

  document.getElementById('closeFieldTaskModalBtn')?.addEventListener('click', function () {
    document.getElementById('fieldTaskModal').style.display = 'none';
  });

  document.getElementById('fieldTaskChecklists')?.addEventListener('change', async function (e) {
    const chk = e.target.closest('.field-chk-item');
    if (!chk) return;
    const itemId = chk.dataset.chkId;
    try {
      await fetch('/api/v1/tasks/checklists/' + encodeURIComponent(itemId), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_completed: chk.checked })
      });
    } catch (_) {
      if (window.MyAssetOfflineWork && currentUser) {
        await window.MyAssetOfflineWork.enqueueEvent({
          user_id: currentUser.id,
          employee_id: currentUser.employee_id,
          task_id: document.getElementById('fieldTaskSubmitId').value,
          event_type: 'CHECKLIST_TOGGLE',
          checklist_item_id: Number(itemId),
          is_completed: chk.checked
        });
        await refreshOfflineWorkUI();
      }
    }
  });

  document.getElementById('btnUploadEvidence')?.addEventListener('click', async function () {
    const taskId = document.getElementById('fieldTaskSubmitId').value;
    const fileInput = document.getElementById('fieldEvidenceFile');
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) { window.showToast?.('Select a file first', 'error'); return; }
    const form = new FormData();
    form.append('evidence_type', document.getElementById('fieldEvidenceType').value);
    form.append('file', file);
    const res = await fetch('/api/v1/tasks/' + encodeURIComponent(taskId) + '/evidence/upload', {
      method: 'POST',
      body: form
    });
    if (res.ok) {
      window.showToast?.('Evidence uploaded', 'success');
      fileInput.value = '';
      await openFieldTaskModal(taskId);
    } else {
      const d = await res.json().catch(function () { return {}; });
      window.showToast?.(d.error || 'Upload failed', 'error');
    }
  });

  document.getElementById('fieldTaskSubmitForm')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    const taskId = document.getElementById('fieldTaskSubmitId').value;
    const payload = {
      completion_notes: document.getElementById('fieldTaskNotes').value.trim(),
      qr_token: document.getElementById('fieldTaskQrToken').value.trim() || undefined
    };
    try {
      const res = await fetch('/api/v1/tasks/' + encodeURIComponent(taskId) + '/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (res.ok) {
        window.showToast?.('Task submitted for verification', 'success');
        document.getElementById('fieldTaskModal').style.display = 'none';
        await loadFieldData();
      } else {
        const d = await res.json().catch(function () { return {}; });
        window.showToast?.(d.error || 'Submission failed', 'error');
      }
    } catch (_) {
      if (window.MyAssetOfflineWork && currentUser) {
        await window.MyAssetOfflineWork.enqueueEvent({
          user_id: currentUser.id,
          employee_id: currentUser.employee_id,
          task_id: Number(taskId),
          event_type: 'TASK_SUBMIT',
          payload
        });
        document.getElementById('fieldTaskModal').style.display = 'none';
        window.showToast?.('Offline: Submission queued for sync', 'info');
        await refreshOfflineWorkUI();
      }
    }
  });

  document.getElementById('btnSyncOfflineWork')?.addEventListener('click', async function () {
    if (!window.MyAssetOfflineWork || !currentUser) return;
    const r = await window.MyAssetOfflineWork.syncPending(currentUser.id);
    window.showToast?.('Synced ' + r.synced + ' work event(s), ' + r.rejected + ' rejected', 'info');
    await refreshOfflineWorkUI();
    await loadFieldData();
  });

  function renderScheduleSummary(schedules) {
    const el = document.getElementById('myScheduleSummary');
    if (!el) return;
    if (!schedules.length) {
      el.textContent = 'No active shift assigned today.';
      return;
    }
    const s = schedules[0];
    el.innerHTML = '<strong>Shift:</strong> ' + esc(s.name) + ' (' + esc(s.start_time) + '–' + esc(s.end_time) + ' ' + esc(s.timezone || 'UTC') + ')' +
      (s.zone_name ? ' · <strong>Site:</strong> ' + esc(s.zone_name) : '');
  }

  function renderAttendanceState(sessions) {
    const active = sessions.find(function (s) { return s.status === 'CHECKED_IN' || s.status === 'ON_BREAK'; });
    const badge = document.getElementById('attendanceStatusBadge');
    const btnIn = document.getElementById('btnCheckIn');
    const btnBs = document.getElementById('btnBreakStart');
    const btnBe = document.getElementById('btnBreakEnd');
    const btnOut = document.getElementById('btnCheckOut');

    if (!active) {
      if (badge) badge.textContent = 'NOT CHECKED IN';
      if (btnIn) btnIn.style.display = '';
      if (btnBs) btnBs.style.display = 'none';
      if (btnBe) btnBe.style.display = 'none';
      if (btnOut) btnOut.style.display = 'none';
    } else if (active.status === 'ON_BREAK') {
      if (badge) badge.textContent = 'ON BREAK';
      if (btnIn) btnIn.style.display = 'none';
      if (btnBs) btnBs.style.display = 'none';
      if (btnBe) btnBe.style.display = '';
      if (btnOut) btnOut.style.display = '';
    } else {
      if (badge) badge.textContent = 'CHECKED IN · ' + (active.verification_status || 'MANUAL');
      if (btnIn) btnIn.style.display = 'none';
      if (btnBs) btnBs.style.display = '';
      if (btnBe) btnBe.style.display = 'none';
      if (btnOut) btnOut.style.display = '';
    }

    const histCount = document.getElementById('attendanceHistoryCount');
    const histContainer = document.getElementById('attendanceHistoryContainer');
    if (histCount) histCount.textContent = String(sessions.length);
    if (histContainer) {
      if (!sessions.length) {
        histContainer.innerHTML = '<div class="field-card" style="font-size:12.5px; color:var(--text-secondary);">No attendance sessions recorded yet.</div>';
      } else {
        histContainer.innerHTML = sessions.slice(0, 15).map(function (s) {
          return '<div class="field-card">' +
            '<div class="field-card-header"><div>' +
            '<h4 class="field-card-title" style="font-size:13.5px;">' + esc(s.work_date) + (s.zone_name ? ' · ' + esc(s.zone_name) : '') + '</h4>' +
            '<p class="field-card-sub">In: ' + esc(new Date(s.check_in_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) +
            (s.check_out_at ? ' · Out: ' + esc(new Date(s.check_out_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : '') +
            ' · Hours: ' + esc((Number(s.recorded_minutes || 0) / 60).toFixed(2)) + 'h</p>' +
            '</div><span class="status-chip in-progress">' + esc(s.verification_status || s.status) + '</span></div>' +
            '<div class="field-card-footer">' +
            '<span class="field-card-meta">' + esc(s.status) + (s.is_late ? ' · LATE' : '') + '</span>' +
            '<button type="button" class="btn-field-secondary btn-req-corr" data-session-id="' + esc(s.id) + '" style="padding:4px 10px; font-size:11px;">Request Correction</button>' +
            '</div></div>';
        }).join('');
      }
    }
  }

  function getBrowserPosition() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) {
        resolve({ latitude: null, longitude: null, accuracy_m: null, note: 'Geolocation API unavailable' });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy_m: pos.coords.accuracy,
            note: 'GPS captured (±' + Math.round(pos.coords.accuracy || 0) + 'm)'
          });
        },
        function (err) {
          resolve({ latitude: null, longitude: null, accuracy_m: null, note: 'GPS unavailable (' + err.message + ')' });
        },
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
      );
    });
  }

  async function submitAttendanceEvent(eventType) {
    const fb = document.getElementById('attendanceGeoFeedback');
    if (fb) {
      fb.style.display = 'block';
      fb.style.background = 'rgba(0,91,79,0.08)';
      fb.textContent = 'Requesting location for ' + eventType + '...';
    }
    const geo = await getBrowserPosition();
    const payload = {
      event_type: eventType,
      idempotency_key: window.MyAssetOfflineAttendance ? window.MyAssetOfflineAttendance.uuid() : undefined,
      client_timestamp: new Date().toISOString(),
      latitude: geo.latitude,
      longitude: geo.longitude,
      accuracy_m: geo.accuracy_m
    };

    try {
      const res = await fetch('/api/v1/attendance/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(function () { return {}; });
      if (res.ok) {
        if (fb) {
          fb.style.display = 'block';
          fb.style.background = 'rgba(16,185,129,0.12)';
          fb.textContent = eventType + ': ' + (data.verification?.outcome || 'RECORDED') + ' — ' + (data.verification?.reason || geo.note);
        }
        window.showToast?.(eventType + ' recorded (' + (data.verification?.outcome || 'OK') + ')', 'success');
        await loadFieldData();
      } else {
        if (fb) {
          fb.style.display = 'block';
          fb.style.background = 'rgba(220,38,38,0.12)';
          fb.textContent = data.error || 'Attendance action rejected';
        }
        window.showToast?.(data.error || 'Attendance action rejected', 'error');
      }
    } catch (_) {
      if (window.MyAssetOfflineAttendance && currentUser && currentUser.employee_id) {
        payload.employee_id = currentUser.employee_id;
        await window.MyAssetOfflineAttendance.enqueueEvent(payload);
        if (fb) {
          fb.style.display = 'block';
          fb.style.background = 'rgba(230,162,26,0.15)';
          fb.textContent = 'Offline: ' + eventType + ' queued in IndexedDB for sync when connection returns.';
        }
        await refreshOfflineQueueUI();
      }
    }
  }

  async function refreshOfflineQueueUI() {
    const bar = document.getElementById('offlineQueueBar');
    const txt = document.getElementById('offlineQueueText');
    if (!bar || !txt || !window.MyAssetOfflineAttendance || !currentUser || !currentUser.employee_id) return;
    const all = await window.MyAssetOfflineAttendance.listEvents(currentUser.employee_id);
    const pending = all.filter(function (e) { return e.sync_status === 'PENDING'; });
    const review = all.filter(function (e) { return e.sync_status === 'REVIEW_REQUIRED'; });
    if (pending.length === 0 && review.length === 0) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    txt.textContent = 'Pending Sync: ' + pending.length + (review.length ? ' · Review Required: ' + review.length : '');
  }

  document.getElementById('btnCheckIn')?.addEventListener('click', function () { submitAttendanceEvent('CHECK_IN'); });
  document.getElementById('btnBreakStart')?.addEventListener('click', function () { submitAttendanceEvent('BREAK_START'); });
  document.getElementById('btnBreakEnd')?.addEventListener('click', function () { submitAttendanceEvent('BREAK_END'); });
  document.getElementById('btnCheckOut')?.addEventListener('click', function () { submitAttendanceEvent('CHECK_OUT'); });
  document.getElementById('btnSyncOffline')?.addEventListener('click', async function () {
    if (!window.MyAssetOfflineAttendance || !currentUser || !currentUser.employee_id) return;
    try {
      const r = await window.MyAssetOfflineAttendance.syncPending(currentUser.employee_id);
      window.showToast?.('Synced ' + r.synced + ' event(s), ' + r.rejected + ' rejected', 'info');
      await loadFieldData();
    } catch (_) {
      window.showToast?.('Sync failed; will retry when online', 'error');
    }
  });
  window.addEventListener('online', async function () {
    if (window.MyAssetOfflineAttendance && currentUser && currentUser.employee_id) {
      try {
        await window.MyAssetOfflineAttendance.syncPending(currentUser.employee_id);
        await loadFieldData();
      } catch (_) {}
    }
  });

  document.getElementById('attendanceHistoryContainer')?.addEventListener('click', function (e) {
    const btn = e.target.closest('.btn-req-corr');
    if (!btn) return;
    document.getElementById('corrSessionId').value = btn.dataset.sessionId;
    document.getElementById('corrReasonInput').value = '';
    document.getElementById('corrBreakInput').value = '';
    document.getElementById('correctionRequestModal').style.display = 'flex';
  });
  document.getElementById('closeCorrModalBtn')?.addEventListener('click', function () {
    document.getElementById('correctionRequestModal').style.display = 'none';
  });
  document.getElementById('cancelCorrModalBtn')?.addEventListener('click', function () {
    document.getElementById('correctionRequestModal').style.display = 'none';
  });
  document.getElementById('fieldCorrectionForm')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    const session_id = Number(document.getElementById('corrSessionId').value);
    const reason = document.getElementById('corrReasonInput').value.trim();
    const brkRaw = document.getElementById('corrBreakInput').value;
    const requested_break_minutes = brkRaw !== '' ? Number(brkRaw) : null;
    const res = await fetch('/api/v1/attendance/corrections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id, reason, requested_break_minutes })
    });
    if (res.ok) {
      window.showToast?.('Correction request submitted', 'success');
      document.getElementById('correctionRequestModal').style.display = 'none';
    } else {
      const d = await res.json().catch(function () { return {}; });
      window.showToast?.(d.error || 'Failed to submit correction', 'error');
    }
  });

  window.addEventListener('DOMContentLoaded', loadFieldData);
})();
