(function () {
  'use strict';

  const DB_NAME = 'myasset_offline_attendance';
  const DB_VERSION = 1;
  const STORE_NAME = 'queued_events';

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'idempotency_key' });
          store.createIndex('employee_id', 'employee_id', { unique: false });
          store.createIndex('sync_status', 'sync_status', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'off-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  async function enqueueEvent(ev) {
    const db = await openDb();
    const record = {
      idempotency_key: ev.idempotency_key || uuid(),
      employee_id: Number(ev.employee_id),
      event_type: ev.event_type,
      client_timestamp: ev.client_timestamp || new Date().toISOString(),
      latitude: ev.latitude ?? null,
      longitude: ev.longitude ?? null,
      accuracy_m: ev.accuracy_m ?? null,
      zone_id: ev.zone_id ?? null,
      notes: ev.notes ?? null,
      sync_status: 'PENDING',
      error: null
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listEvents(employeeId) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).index('employee_id').getAll(Number(employeeId));
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function updateRecord(record) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function syncPending(employeeId) {
    const all = await listEvents(employeeId);
    const pending = all.filter(r => r.sync_status === 'PENDING');
    if (pending.length === 0) return { synced: 0, rejected: 0, results: [] };

    const res = await fetch('/api/v1/attendance/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: pending })
    });
    if (!res.ok) {
      throw new Error('Sync request failed with HTTP ' + res.status);
    }
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    const byKey = new Map(results.map(r => [r.idempotency_key, r]));

    let synced = 0;
    let rejected = 0;
    for (const item of pending) {
      const r = byKey.get(item.idempotency_key);
      if (!r) continue;
      if (r.status === 'SYNCED' || r.status === 'DUPLICATE') {
        item.sync_status = r.verification_outcome === 'PENDING_REVIEW' ? 'REVIEW_REQUIRED' : 'SYNCED';
        item.error = null;
        synced++;
      } else {
        item.sync_status = 'REJECTED';
        item.error = r.error || 'Rejected by server policy';
        rejected++;
      }
      await updateRecord(item);
    }
    return { synced, rejected, results };
  }

  window.MyAssetOfflineAttendance = {
    enqueueEvent,
    listEvents,
    syncPending,
    uuid
  };
})();
