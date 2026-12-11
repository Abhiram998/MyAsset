(function () {
  'use strict';

  const DB_NAME = 'myasset_offline_work';
  const DB_VERSION = 1;
  const STORE_NAME = 'work_events';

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
          store.createIndex('user_id', 'user_id', { unique: false });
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
    return 'wo-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  async function enqueueEvent(ev) {
    const db = await openDb();
    const record = {
      idempotency_key: ev.idempotency_key || uuid(),
      user_id: Number(ev.user_id),
      employee_id: ev.employee_id ? Number(ev.employee_id) : null,
      task_id: Number(ev.task_id),
      event_type: ev.event_type,
      checklist_item_id: ev.checklist_item_id || null,
      is_completed: ev.is_completed !== undefined ? Boolean(ev.is_completed) : undefined,
      note: ev.note || null,
      payload: ev.payload || {},
      client_timestamp: ev.client_timestamp || new Date().toISOString(),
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

  async function listEvents(userId) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).index('user_id').getAll(Number(userId));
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

  async function syncPending(userId) {
    const all = await listEvents(userId);
    const pending = all.filter(r => r.sync_status === 'PENDING');
    if (pending.length === 0) return { synced: 0, rejected: 0 };

    const res = await fetch('/api/v1/tasks/offline-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: pending })
    });
    if (!res.ok) throw new Error('Offline work sync failed: HTTP ' + res.status);
    const data = await res.json();
    const byKey = new Map((data.results || []).map(r => [r.idempotency_key, r]));

    let synced = 0;
    let rejected = 0;
    let conflicted = 0;
    for (const item of pending) {
      const r = byKey.get(item.idempotency_key);
      if (!r) continue;
      if (r.status === 'SYNCED' || r.status === 'DUPLICATE') {
        item.sync_status = 'SYNCED';
        item.error = null;
        synced++;
      } else if (r.status === 'CONFLICTED') {
        item.sync_status = 'CONFLICTED';
        item.error = r.error || 'Conflict with current server task state';
        conflicted++;
      } else {
        item.sync_status = 'REJECTED';
        item.error = r.error || 'Rejected by server validation';
        rejected++;
      }
      await updateRecord(item);
    }
    return { synced, rejected, conflicted };
  }

  window.MyAssetOfflineWork = {
    enqueueEvent,
    listEvents,
    syncPending,
    uuid
  };
})();
