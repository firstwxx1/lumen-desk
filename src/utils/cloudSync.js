/**
 * Lightweight Frontend <-> VPS Cloud Persistence Sync Coordinator
 * Keeps Quota Accounts, AI Lab Profiles, and Workbench Atelier synced across devices
 * via /api/state with debounced atomic writes and zero hydration loops.
 */

let hydrating = false;
let syncTimer = null;
let pendingPatch = {};
let lastSyncedAt = 0;
let cachedApiToken = '';
let cachedScheduler = null;

export function getCachedApiToken() {
  return cachedApiToken;
}

export function setCachedApiToken(token) {
  cachedApiToken = String(token || '');
}

export function getCachedScheduler() {
  return cachedScheduler;
}

export function setCachedScheduler(sch) {
  cachedScheduler = sch;
  window.dispatchEvent(new CustomEvent('lumen-scheduler-updated', { detail: sch }));
}

export function getLastSyncedAt() {
  return lastSyncedAt;
}

export function isHydratingCloud() {
  return hydrating;
}

function emitStatus(status, extra = {}) {
  window.dispatchEvent(
    new CustomEvent('lumen-cloud-status', {
      detail: { status, updatedAt: lastSyncedAt, ...extra },
    })
  );
}

export async function pullCloudState({ seedIfEmpty = true } = {}) {
  try {
    const resp = await fetch('/api/state', { credentials: 'same-origin' });
    if (resp.status === 401) {
      emitStatus('locked');
      return { ok: false, authRequired: true };
    }
    if (!resp.ok) {
      emitStatus('offline');
      return { ok: false };
    }
    const data = await resp.json();
    if (!data?.ok) {
      emitStatus('offline');
      return { ok: false };
    }

    if (data.apiToken) cachedApiToken = data.apiToken;
    if (data.scheduler) setCachedScheduler(data.scheduler);

    const serverHasData = Boolean(data.updatedAt && data.updatedAt > 0);
    if (serverHasData) {
      hydrating = true;
      try {
        if (data.quota) {
          if (Array.isArray(data.quota.accounts) && data.quota.accounts.length > 0) {
            localStorage.setItem('lumen_quota_accounts_v2', JSON.stringify(data.quota.accounts));
          }
          if (data.quota.prefs && typeof data.quota.prefs === 'object') {
            localStorage.setItem('lumen_quota_prefs_v2', JSON.stringify(data.quota.prefs));
          }
          if (Array.isArray(data.quota.events) && data.quota.events.length > 0) {
            localStorage.setItem('lumen_quota_events_v1', JSON.stringify(data.quota.events));
          }
        }
        if (Array.isArray(data.aiProfiles) && data.aiProfiles.length > 0) {
          localStorage.setItem('lumen_ai_profiles_v1', JSON.stringify(data.aiProfiles));
        }
        if (Array.isArray(data.aiSessions) && data.aiSessions.length > 0) {
          localStorage.setItem('lumen_ai_sessions_v1', JSON.stringify(data.aiSessions));
        }
        if (data.atelier && typeof data.atelier === 'object') {
          localStorage.setItem('lumen_atelier_state_v3', JSON.stringify(data.atelier));
        }
        lastSyncedAt = data.updatedAt;
      } finally {
        setTimeout(() => {
          hydrating = false;
        }, 120);
      }
      window.dispatchEvent(new CustomEvent('lumen-cloud-hydrated', { detail: data }));
      emitStatus('synced');
      return { ok: true, hydrated: true, data };
    }

    // Server has no state yet -> seed it from current browser localStorage if available
    if (seedIfEmpty) {
      const seedPayload = {};
      try {
        const qa = JSON.parse(localStorage.getItem('lumen_quota_accounts_v2') || 'null');
        const qp = JSON.parse(localStorage.getItem('lumen_quota_prefs_v2') || 'null');
        const qe = JSON.parse(localStorage.getItem('lumen_quota_events_v1') || 'null');
        if (Array.isArray(qa) && qa.length > 0) {
          seedPayload.quota = {
            accounts: qa,
            ...(qp ? { prefs: qp } : {}),
            ...(Array.isArray(qe) ? { events: qe } : {}),
          };
        }
        const aip = JSON.parse(localStorage.getItem('lumen_ai_profiles_v1') || 'null');
        if (Array.isArray(aip) && aip.length > 0) seedPayload.aiProfiles = aip;
        const ais = JSON.parse(localStorage.getItem('lumen_ai_sessions_v1') || 'null');
        if (Array.isArray(ais) && ais.length > 0) seedPayload.aiSessions = ais;
        const atl = JSON.parse(localStorage.getItem('lumen_atelier_state_v3') || 'null');
        if (atl && typeof atl === 'object') seedPayload.atelier = atl;
      } catch {
        // ignore parse errors
      }
      if (Object.keys(seedPayload).length > 0) {
        await pushCloudNow(seedPayload);
      } else {
        emitStatus('synced');
      }
    } else {
      emitStatus('synced');
    }
    return { ok: true, hydrated: false, data };
  } catch {
    emitStatus('offline');
    return { ok: false };
  }
}

export async function pushCloudNow(patch) {
  if (!patch || typeof patch !== 'object') return { ok: false };
  emitStatus('syncing');
  try {
    const resp = await fetch('/api/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (resp.status === 401) {
      emitStatus('locked');
      return { ok: false, authRequired: true };
    }
    const json = await resp.json();
    if (json?.ok) {
      lastSyncedAt = json.updatedAt || Date.now();
      emitStatus('synced');
      return { ok: true, updatedAt: lastSyncedAt };
    }
    emitStatus('error');
    return { ok: false };
  } catch {
    emitStatus('offline');
    return { ok: false };
  }
}

export function queueCloudPush(patch, delayMs = 900) {
  if (hydrating) return;
  pendingPatch = {
    ...pendingPatch,
    ...patch,
    ...(patch.quota || pendingPatch.quota
      ? { quota: { ...(pendingPatch.quota || {}), ...(patch.quota || {}) } }
      : {}),
  };
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const toSend = pendingPatch;
    pendingPatch = {};
    syncTimer = null;
    pushCloudNow(toSend);
  }, delayMs);
}
