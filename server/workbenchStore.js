import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { handleQuotaProbe, smartFetch } from './quotaProbe.js';
import { getClientIp, lockAllVaultSessions } from './secretVault.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const STATE_FILE = path.join(DATA_DIR, 'workbench-state.json');
const AI_LOGS_FILE = path.join(DATA_DIR, 'ai-requests.json');

const SESSION_COOKIE_NAME = 'lumen_sid';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/* ================= DEFAULT STATE & PERSISTENCE ================= */
function defaultState() {
  return {
    version: 1,
    updatedAt: 0,
    auth: {
      enabled: false,
      salt: '',
      passwordHash: '',
      sessionSecret: crypto.randomBytes(32).toString('hex'),
      apiToken: `lmn_${crypto.randomBytes(20).toString('hex')}`,
    },
    scheduler: {
      enabled: false,
      intervalMin: 15,
      autoCheckin: false,
      checkinHour: 8,
      lastPollAt: 0,
      lastPollSummary: '',
      lastCheckinDate: '',
      lastCheckinSummary: '',
      lastAlertMap: {},
      webhooks: {
        telegramBotToken: '',
        telegramChatId: '',
        feishuUrl: '',
        dingtalkUrl: '',
        wecomUrl: '',
        barkUrl: '',
        customUrl: '',
        cooldownMin: 60,
        notifyProtected: true,
        notifyLow: true,
        notifyError: true,
        notifyExpiring: true,
      },
    },
    quota: {
      accounts: [],
      prefs: null,
      events: [],
    },
    aiProfiles: [],
    aiSessions: [],
    aiRequestLogs: [],
    atelier: null,
    claudeBridge: {
      url: '',
      token: '',
      mirrorToTg: true,
    },
    geminiBridge: {
      url: '',
      token: '',
    },
  };
}

let stateCache = null;
let schedulerTimer = null;
let pollInProgress = false;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(DATA_DIR, 0o700);
      } catch {
        // ignore
      }
    }
  }
}

export function loadStore() {
  if (stateCache) return stateCache;
  const base = defaultState();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      stateCache = {
        ...base,
        ...parsed,
        auth: { ...base.auth, ...(parsed.auth || {}) },
        scheduler: {
          ...base.scheduler,
          ...(parsed.scheduler || {}),
          webhooks: {
            ...base.scheduler.webhooks,
            ...(parsed.scheduler?.webhooks || {}),
          },
        },
        quota: {
          ...base.quota,
          ...(parsed.quota || {}),
        },
        aiProfiles: Array.isArray(parsed.aiProfiles) ? parsed.aiProfiles : [],
        aiSessions: Array.isArray(parsed.aiSessions) ? parsed.aiSessions : [],
        aiRequestLogs: Array.isArray(parsed.aiRequestLogs) ? parsed.aiRequestLogs : [],
        atelier: parsed.atelier || null,
        claudeBridge: {
          ...base.claudeBridge,
          ...(parsed.claudeBridge && typeof parsed.claudeBridge === 'object' ? parsed.claudeBridge : {}),
        },
        geminiBridge: {
          ...base.geminiBridge,
          ...(parsed.geminiBridge && typeof parsed.geminiBridge === 'object' ? parsed.geminiBridge : {}),
        },
      };
      if (!stateCache.auth.sessionSecret) {
        stateCache.auth.sessionSecret = crypto.randomBytes(32).toString('hex');
      }
      if (!stateCache.auth.apiToken) {
        stateCache.auth.apiToken = `lmn_${crypto.randomBytes(20).toString('hex')}`;
      }
      return stateCache;
    }
  } catch (err) {
    console.warn('[workbenchStore] Failed to load state file, starting fresh:', err?.message);
  }
  stateCache = base;
  return stateCache;
}

let logSaveTimer = null;
let aiLogsCache = null;
const MAX_STORED_AI_LOGS = 3500;
const MAX_REQ_PREVIEW_CHARS = 1500;
const MAX_RESP_PREVIEW_CHARS = 2500;

function parseLogTs(t) {
  if (typeof t === 'number' && Number.isFinite(t)) return t;
  const p = Date.parse(String(t || ''));
  return Number.isFinite(p) ? p : 0;
}

const KNOWN_AI_LOG_SOURCES = new Set([
  'antigravity',
  'gemini-oauth',
  'gemini-cli',
  'claude-cli',
  'proxy',
]);

function normalizeAiLogSource(rawSource) {
  const s = String(rawSource || '').trim().toLowerCase();
  if (s === 'plugin' || s === 'antigravity') return 'antigravity';
  if (KNOWN_AI_LOG_SOURCES.has(s)) return s;
  return 'proxy';
}

function scrubSecretsInPreview(text) {
  if (!text) return '';
  return String(text)
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\b(ya29\.[A-Za-z0-9._-]{20,})\b/g, '[REDACTED_OAUTH_AT]')
    .replace(/\b(1\/\/0[A-Za-z0-9._-]{20,})\b/g, '[REDACTED_OAUTH_RT]')
    .replace(/\b(GOCSPX-[A-Za-z0-9._-]{16,})\b/g, '[REDACTED_GOOGLE_SECRET]')
    .replace(/\b(sk-[A-Za-z0-9._-]{20,})\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(cfat_[A-Za-z0-9._-]{20,})\b/g, '[REDACTED_CF_TOKEN]')
    .replace(/\b(nhk_[A-Za-z0-9._-]{16,})\b/g, '[REDACTED_NH_KEY]')
    .replace(/\b(lmn_[A-Za-z0-9]{20,})\b/g, '[REDACTED_LUMEN_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED_BEARER]');
}

function sanitizeAiLogEntry(raw = {}) {
  const source = normalizeAiLogSource(raw.source);
  const tsMs = parseLogTs(raw.t) || Date.now();
  const iso = new Date(tsMs).toISOString();
  const url = String(
    raw.url ||
      (source === 'antigravity'
        ? 'antigravity://direct'
        : source === 'gemini-oauth'
        ? 'gemini-oauth://pool'
        : source === 'gemini-cli'
        ? 'gemini-cli://agy'
        : source === 'claude-cli'
        ? 'claude-cli://remote'
        : '')
  ).slice(0, 500);
  let host = String(raw.host || '').trim();
  if (!host) {
    if (source === 'antigravity') {
      host = 'Antigravity 直连';
    } else if (source === 'gemini-oauth') {
      host = 'Gemini 额度池';
    } else if (source === 'gemini-cli') {
      host = 'Gemini CLI (agy)';
    } else if (source === 'claude-cli') {
      host = 'Claude CLI';
    } else {
      try {
        host = new URL(url).host;
      } catch {
        host = 'direct';
      }
    }
  }
  const defaultMethod =
    source === 'antigravity'
      ? 'AGENT'
      : source === 'gemini-cli' || source === 'claude-cli'
      ? 'CLI'
      : 'POST';
  const clean = {
    id: String(
      raw.id ||
        `${source === 'antigravity' ? 'ag' : source === 'proxy' ? 'loc' : source.replace(/[^a-z0-9]/g, '')}-${tsMs}-${Math.random().toString(36).slice(2, 7)}`
    ).slice(0, 120),
    source,
    t: iso,
    method: String(raw.method || defaultMethod).toUpperCase().slice(0, 16),
    url,
    host: host.slice(0, 120),
    model: String(raw.model || (source === 'antigravity' ? 'antigravity-default' : '(unknown)')).slice(0, 140),
    status: Number.isFinite(Number(raw.status)) ? Number(raw.status) : 200,
    ok: raw.ok !== undefined ? Boolean(raw.ok) : true,
    isStream: raw.isStream !== undefined ? Boolean(raw.isStream) : source !== 'proxy',
    ttftMs: Math.max(0, Math.round(Number(raw.ttftMs || 0))),
    ms: Math.max(0, Math.round(Number(raw.ms || 0))),
    decodeMs: Math.max(0, Math.round(Number(raw.decodeMs || 0))),
    inputTokens: Math.max(0, Math.round(Number(raw.inputTokens || 0))),
    outputTokens: Math.max(0, Math.round(Number(raw.outputTokens || 0))),
    cacheReadTokens: Math.max(0, Math.round(Number(raw.cacheReadTokens || 0))),
    reqBytes: Math.max(0, Math.round(Number(raw.reqBytes || 0))),
    respBytes: Math.max(0, Math.round(Number(raw.respBytes || 0))),
  };
  if (raw.ttfbMs !== undefined && Number(raw.ttfbMs) > 0) {
    clean.ttfbMs = Math.round(Number(raw.ttfbMs));
  }
  if (raw.session) clean.session = String(raw.session).slice(0, 100);
  if (raw.stepIndex !== undefined && Number.isFinite(Number(raw.stepIndex))) {
    clean.stepIndex = Number(raw.stepIndex);
  }
  if (raw.workspace) clean.workspace = String(raw.workspace).slice(0, 120);
  if (Array.isArray(raw.tools) && raw.tools.length > 0) {
    clean.tools = raw.tools
      .map((x) => String(x || '').trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  if (raw.terminationReason) clean.terminationReason = String(raw.terminationReason).slice(0, 64);
  if (raw.reqId) clean.reqId = String(raw.reqId).slice(0, 120);

  if (source !== 'antigravity') {
    if (raw.reqPreview) clean.reqPreview = scrubSecretsInPreview(String(raw.reqPreview).slice(0, MAX_REQ_PREVIEW_CHARS));
    if (raw.respPreview) clean.respPreview = scrubSecretsInPreview(String(raw.respPreview).slice(0, MAX_RESP_PREVIEW_CHARS));
  }
  return clean;
}

function loadAiLogs() {
  if (aiLogsCache) return aiLogsCache;
  let loaded = [];
  try {
    if (fs.existsSync(AI_LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AI_LOGS_FILE, 'utf8'));
      if (Array.isArray(parsed)) loaded = parsed;
    } else {
      const st = loadStore();
      if (Array.isArray(st.aiRequestLogs) && st.aiRequestLogs.length > 0) {
        loaded = st.aiRequestLogs.map((r) => sanitizeAiLogEntry(r));
        st.aiRequestLogs = [];
      }
    }
  } catch (err) {
    console.warn('[workbenchStore] Failed to load ai-requests.json:', err?.message);
  }
  const hadExcess =
    loaded.length > MAX_STORED_AI_LOGS ||
    loaded.some(
      (r) =>
        (r?.reqPreview && String(r.reqPreview).length > MAX_REQ_PREVIEW_CHARS) ||
        (r?.respPreview && String(r.respPreview).length > MAX_RESP_PREVIEW_CHARS)
    );
  aiLogsCache = loaded
    .map((r) => (r && typeof r === 'object' ? sanitizeAiLogEntry(r) : null))
    .filter(Boolean)
    .sort((a, b) => parseLogTs(b.t) - parseLogTs(a.t))
    .slice(0, MAX_STORED_AI_LOGS);
  if (hadExcess) {
    scheduleSaveAiLogs();
  }
  return aiLogsCache;
}

function saveAiLogsNow() {
  const logs = loadAiLogs();
  ensureDataDir();
  const tmpFile = `${AI_LOGS_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(logs), 'utf8');
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpFile, 0o600);
    } catch {
      // ignore
    }
  }
  fs.renameSync(tmpFile, AI_LOGS_FILE);
}

function scheduleSaveAiLogs() {
  if (logSaveTimer) clearTimeout(logSaveTimer);
  logSaveTimer = setTimeout(() => {
    logSaveTimer = null;
    try {
      saveAiLogsNow();
    } catch {
      // ignore
    }
  }, 5000);
}

export function flushPendingAiLogs() {
  if (!logSaveTimer) return false;
  clearTimeout(logSaveTimer);
  logSaveTimer = null;
  try {
    saveAiLogsNow();
    return true;
  } catch {
    return false;
  }
}

export function getStoredAiLogs() {
  return loadAiLogs();
}

export function ingestStoredAiLogs(rawEntries = [], { immediate = false } = {}) {
  const logs = loadAiLogs();
  const list = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
  if (list.length === 0) {
    return { inserted: 0, updated: 0, total: logs.length };
  }
  const indexById = new Map();
  for (let i = 0; i < logs.length; i += 1) {
    if (logs[i]?.id) indexById.set(logs[i].id, i);
  }
  let inserted = 0;
  let updated = 0;
  for (const raw of list.slice(0, 3000)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = sanitizeAiLogEntry(raw);
    const existingIdx = indexById.get(entry.id);
    if (existingIdx !== undefined) {
      const prev = logs[existingIdx];
      logs[existingIdx] = {
        ...prev,
        ...entry,
        ms: entry.ms > 0 ? entry.ms : prev.ms,
        ttftMs: entry.ttftMs > 0 ? entry.ttftMs : prev.ttftMs,
        decodeMs: entry.decodeMs > 0 ? entry.decodeMs : prev.decodeMs,
        model:
          entry.model && entry.model !== 'antigravity-default'
            ? entry.model
            : prev.model || entry.model,
        workspace: entry.workspace || prev.workspace,
        tools: entry.tools?.length ? entry.tools : prev.tools,
      };
      updated += 1;
    } else {
      indexById.set(entry.id, logs.length);
      logs.push(entry);
      inserted += 1;
    }
  }
  logs.sort((a, b) => parseLogTs(b.t) - parseLogTs(a.t));
  if (logs.length > MAX_STORED_AI_LOGS) {
    logs.length = MAX_STORED_AI_LOGS;
  }
  if (immediate) {
    if (logSaveTimer) {
      clearTimeout(logSaveTimer);
      logSaveTimer = null;
    }
    try {
      saveAiLogsNow();
    } catch {
      // ignore
    }
  } else {
    scheduleSaveAiLogs();
  }
  return { inserted, updated, total: logs.length };
}

export function appendStoredAiLog(entry) {
  return ingestStoredAiLogs([{ ...entry, source: entry?.source || 'proxy' }], {
    immediate: false,
  });
}

export function clearStoredAiLogs(sourceFilter = '') {
  const logs = loadAiLogs();
  const sf = String(sourceFilter || '').trim().toLowerCase();
  if (sf === 'gemini') {
    aiLogsCache = logs.filter((r) => !['gemini-oauth', 'gemini-cli'].includes(r.source || 'proxy'));
  } else if (sf === 'ailab') {
    aiLogsCache = logs.filter((r) => (r.source || 'proxy') === 'antigravity');
  } else if (KNOWN_AI_LOG_SOURCES.has(sf)) {
    aiLogsCache = logs.filter((r) => (r.source || 'proxy') !== sf);
  } else {
    aiLogsCache = [];
  }
  try {
    saveAiLogsNow();
  } catch {
    // ignore
  }
}

export function getGeminiOAuthAccountsRaw() {
  const st = loadStore();
  const accounts = Array.isArray(st.quota?.accounts) ? st.quota.accounts : [];
  const globalWarn = Number(st.quota?.prefs?.warnThreshold || 20);
  const globalProxy = String(st.quota?.prefs?.globalProxy || '').trim();
  const nowMs = Date.now();
  const list = accounts
    .filter((a) => a && a.provider === 'gemini-oauth')
    .map((a) => {
      const scored = scoreAccountForRelay(a, globalWarn, nowMs);
      return {
        account: a,
        score: scored.score,
        eligible: scored.eligible,
        status: scored.status,
      };
    });
  return { list, globalProxy };
}

export function updateGeminiOAuthAccountConfig(accountId, patch = {}) {
  if (!accountId || !patch || typeof patch !== 'object') return false;
  const st = loadStore();
  const accounts = Array.isArray(st.quota?.accounts) ? st.quota.accounts : [];
  const target = accounts.find((a) => a && a.id === accountId && a.provider === 'gemini-oauth');
  if (!target) return false;
  target.config = { ...(target.config || {}), ...patch };
  st.updatedAt = Date.now();
  try {
    saveStore();
  } catch {
    // ignore
  }
  return true;
}

export function saveStore() {
  const st = loadStore();
  ensureDataDir();
  const tmpFile = `${STATE_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(st, null, 2), 'utf8');
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpFile, 0o600);
    } catch {
      // ignore
    }
  }
  fs.renameSync(tmpFile, STATE_FILE);
}

export function getClaudeBridgeSettings() {
  const st = loadStore();
  if (!st.claudeBridge || typeof st.claudeBridge !== 'object') {
    st.claudeBridge = { url: '', token: '', mirrorToTg: true };
  }
  const envUrl = String(process.env.CLAUDE_BRIDGE_URL || '').trim().replace(/\/+$/, '');
  const envToken = String(process.env.CLAUDE_BRIDGE_TOKEN || '').trim();
  const envMirrorRaw = String(process.env.CLAUDE_BRIDGE_MIRROR_TG ?? '').trim();
  const envMirror = envMirrorRaw === '' ? true : envMirrorRaw !== '0' && envMirrorRaw.toLowerCase() !== 'false';

  const storedUrl = String(st.claudeBridge.url || '').trim().replace(/\/+$/, '');
  const storedToken = String(st.claudeBridge.token || '').trim();
  const storedMirror =
    typeof st.claudeBridge.mirrorToTg === 'boolean' ? st.claudeBridge.mirrorToTg : undefined;

  return {
    url: storedUrl || envUrl,
    token: storedToken || envToken,
    mirrorToTg: storedMirror !== undefined ? storedMirror : envMirror,
    urlSource: storedUrl ? 'store' : envUrl ? 'env' : 'none',
    tokenSource: storedToken ? 'store' : envToken ? 'env' : 'none',
  };
}

export function updateClaudeBridgeSettings({ url, token, clearToken = false, mirrorToTg } = {}) {
  const st = loadStore();
  if (!st.claudeBridge || typeof st.claudeBridge !== 'object') {
    st.claudeBridge = { url: '', token: '', mirrorToTg: true };
  }
  if (typeof url === 'string') {
    st.claudeBridge.url = url.trim().replace(/\/+$/, '');
  }
  if (clearToken) {
    st.claudeBridge.token = '';
  } else if (typeof token === 'string' && token.trim()) {
    st.claudeBridge.token = token.trim();
  }
  if (typeof mirrorToTg === 'boolean') {
    st.claudeBridge.mirrorToTg = mirrorToTg;
  }
  st.updatedAt = Date.now();
  saveStore();
  return getClaudeBridgeSettings();
}

export function getGeminiBridgeSettings() {
  const st = loadStore();
  if (!st.geminiBridge || typeof st.geminiBridge !== 'object') {
    st.geminiBridge = { url: '', token: '' };
  }
  const envUrl = String(process.env.GEMINI_BRIDGE_URL || '').trim().replace(/\/+$/, '');
  const envToken = String(process.env.GEMINI_BRIDGE_TOKEN || '').trim();

  const storedUrl = String(st.geminiBridge.url || '').trim().replace(/\/+$/, '');
  const storedToken = String(st.geminiBridge.token || '').trim();

  return {
    url: storedUrl || envUrl,
    token: storedToken || envToken,
    urlSource: storedUrl ? 'store' : envUrl ? 'env' : 'none',
    tokenSource: storedToken ? 'store' : envToken ? 'env' : 'none',
  };
}

export function updateGeminiBridgeSettings({ url, token, clearToken = false } = {}) {
  const st = loadStore();
  if (!st.geminiBridge || typeof st.geminiBridge !== 'object') {
    st.geminiBridge = { url: '', token: '' };
  }
  if (typeof url === 'string') {
    st.geminiBridge.url = url.trim().replace(/\/+$/, '');
  }
  if (clearToken) {
    st.geminiBridge.token = '';
  } else if (typeof token === 'string' && token.trim()) {
    st.geminiBridge.token = token.trim();
  }
  st.updatedAt = Date.now();
  saveStore();
  return getGeminiBridgeSettings();
}

/* ================= CRYPTO & SESSION AUTH ================= */
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), String(salt), 32).toString('hex');
}

function safeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(req) {
  const map = {};
  const raw = String(req.headers?.cookie || '');
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function signSessionToken(secret, expiresAt) {
  const payload = `v1.${expiresAt}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifySessionToken(token, secret) {
  if (!token || !secret) return false;
  const parts = String(token).split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = signSessionToken(secret, expiresAt);
  return safeEqualStr(token, expected);
}

export function isAuthLocked() {
  const st = loadStore();
  const envPass = String(process.env.WORKBENCH_PASS || '').trim();
  return Boolean(envPass || (st.auth.enabled && st.auth.passwordHash));
}

function verifyPasswordCandidate(candidate) {
  const st = loadStore();
  const envPass = String(process.env.WORKBENCH_PASS || '').trim();
  if (envPass && safeEqualStr(candidate, envPass)) return true;
  if (st.auth.enabled && st.auth.passwordHash && st.auth.salt) {
    const computed = hashPassword(candidate, st.auth.salt);
    return safeEqualStr(computed, st.auth.passwordHash);
  }
  return false;
}

export function isRequestAuthenticated(req) {
  if (!isAuthLocked()) return true;
  const st = loadStore();
  const cookies = parseCookies(req);
  if (verifySessionToken(cookies[SESSION_COOKIE_NAME], st.auth.sessionSecret)) {
    return true;
  }
  // Support Basic Auth fallback for curl / scripts when WORKBENCH_PASS or password is set
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Basic ')) {
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    const pass = idx >= 0 ? decoded.slice(idx + 1) : decoded;
    if (verifyPasswordCandidate(pass)) return true;
  }
  return false;
}

function isApiTokenValid(req, _parsedUrl) {
  const st = loadStore();
  const expected = st.auth.apiToken;
  if (!expected) return false;
  // [SECURITY-HARDENED] Only accept Authorization: Bearer header; URL ?token= query param is disabled to prevent access log leakage.
  const authHeader = String(req.headers?.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (safeEqualStr(token, expected)) return true;
  }
  return false;
}

// [SECURITY-HARDENED] Sliding-window brute-force rate limiter for /api/auth/login
const loginFailMap = new Map();
const LOGIN_MAX_FAILS = 8;
const LOGIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginFailMap.get(ip);
  if (!rec) return { blocked: false, retryAfterSec: 0 };
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  rec.fails = rec.fails.filter((t) => now - t < LOGIN_FAIL_WINDOW_MS);
  if (rec.fails.length === 0) loginFailMap.delete(ip);
  return { blocked: false, retryAfterSec: 0 };
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const rec = loginFailMap.get(ip) || { fails: [], lockedUntil: 0 };
  rec.fails = rec.fails.filter((t) => now - t < LOGIN_FAIL_WINDOW_MS);
  rec.fails.push(now);
  if (rec.fails.length >= LOGIN_MAX_FAILS) {
    rec.lockedUntil = now + LOGIN_LOCKOUT_MS;
  }
  loginFailMap.set(ip, rec);
  return {
    remaining: Math.max(0, LOGIN_MAX_FAILS - rec.fails.length),
    lockedUntil: rec.lockedUntil,
  };
}

function clearLoginFailures(ip) {
  loginFailMap.delete(ip);
}

function isHttpsRequest(req) {
  const xfp = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  if (xfp.split(',')[0].trim() === 'https') return true;
  return Boolean(req?.socket?.encrypted);
}

function setSessionCookie(req, res, token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      token
    )}; HttpOnly; SameSite=Lax${securePart}; Path=/; Max-Age=${maxAge}`
  );
}

function clearSessionCookie(req, res) {
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax${securePart}; Path=/; Max-Age=0`
  );
}

/* ================= SHARED ACCOUNT SCORING & CREDENTIALS CHECK ================= */
function hasAccountCredentials(acct) {
  const c = acct?.config || {};
  if (acct.provider === 'magpie' || acct.provider === 'wb-panel') return Boolean(c.baseUrl);
  if (acct.provider === 'workbuddy') return Boolean(c.accessToken || c.refreshToken);
  if (acct.provider === 'gemini-oauth') {
    return Boolean(c.accessToken || (c.refreshToken && (c.clientId || process.env.GEMINI_OAUTH_CLIENT_ID)));
  }
  if (acct.provider === 'gemini-apikey') return Boolean(c.apiKey);
  if (['claude-oauth', 'codex-oauth', 'copilot'].includes(acct.provider)) {
    return Boolean(c.accessToken || c.apiKey);
  }
  if (acct.provider === 'gateway-balance') return Boolean(c.apiKey || c.baseUrl);
  return false;
}

function evaluateAccountStatus(acct, globalWarn = 20) {
  if (acct.enabled === false) return { code: 'paused', label: '已暂停' };
  const res = acct.lastResult;
  if (!res) return { code: 'idle', label: '未探测' };
  if (!res.ok) {
    if (res.statusKind === 'auth_error') return { code: 'auth_error', label: '凭证失效' };
    if (res.statusKind === 'rate_limited') return { code: 'rate_limited', label: '429 限流' };
    return { code: 'error', label: '连接异常' };
  }
  const pct = res.summary?.minRemainingPct ?? res.summary?.remainingPct ?? 100;
  if (res.statusKind === 'exhausted' || (pct <= 0 && !res.summary?.partialExhausted)) {
    return { code: 'exhausted', label: '已耗尽' };
  }
  if (res.summary?.partialExhausted) {
    return { code: 'low', label: '部分耗尽' };
  }
  const customProtect = Number(acct.protectThreshold);
  if (Number.isFinite(customProtect) && customProtect > 0 && pct <= customProtect) {
    return { code: 'protected', label: `触发保护 ≤${customProtect}%` };
  }
  if (pct <= globalWarn) return { code: 'low', label: '低额预警' };
  return { code: 'ok', label: '正常' };
}

function scoreAccountForRelay(acct, globalWarn = 20, nowMs = Date.now()) {
  const st = evaluateAccountStatus(acct, globalWarn);
  const res = acct.lastResult;
  if (
    acct.enabled === false ||
    !res?.ok ||
    ['exhausted', 'auth_error', 'rate_limited', 'error', 'protected', 'paused', 'idle'].includes(
      st.code
    )
  ) {
    return { score: 0, eligible: false, status: st };
  }
  const summary = res.summary || {};
  const minPct = Math.max(
    0,
    Math.min(100, Number(summary.minRemainingPct ?? summary.remainingPct ?? 100))
  );
  if (minPct <= 5) return { score: 0, eligible: false, status: st };

  let score = minPct * 0.68;
  const tone = summary.subscription?.tone || '';
  if (tone === 'ultra') score += 14;
  else if (tone === 'pro') score += 8;
  else score += 3;

  if (Number(summary.expiringValue || 0) > 0) score += 12;
  const resetMs = summary.nextResetAt ? new Date(summary.nextResetAt).getTime() : null;
  if (resetMs && !Number.isNaN(resetMs)) {
    const hrs = (resetMs - nowMs) / 3600_000;
    if (hrs > 0 && hrs <= 6 && minPct >= 30) score += 6;
  }
  return { score: Math.max(1, Math.min(100, Math.round(score))), eligible: true, status: st };
}

function formatRelayEntry(acct, globalWarn, nowMs, masked = false) {
  if (!acct) return null;
  const scored = scoreAccountForRelay(acct, globalWarn, nowMs);
  const cfg = acct.config || {};
  const safeConfig = masked
    ? {
        realm: cfg.realm || undefined,
        uid: cfg.uid || undefined,
        projectId: cfg.projectId || undefined,
        baseUrl: cfg.baseUrl || undefined,
        subtype: cfg.subtype || undefined,
        expiresAt: cfg.expiresAt || undefined,
        hasAccessToken: Boolean(cfg.accessToken),
        hasRefreshToken: Boolean(cfg.refreshToken),
        hasApiKey: Boolean(cfg.apiKey),
      }
    : { ...cfg };

  return {
    id: acct.id,
    name: acct.name,
    provider: acct.provider,
    tags: Array.isArray(acct.tags) ? acct.tags : [],
    protectThreshold: Number(acct.protectThreshold || 0),
    subscription: acct.lastResult?.summary?.subscription || {
      label: acct.lastResult?.summary?.tier || cfg.tier || acct.provider,
    },
    status: scored.status,
    score: scored.score,
    remainingPct: acct.lastResult?.summary?.remainingPct ?? null,
    minRemainingPct: acct.lastResult?.summary?.minRemainingPct ?? null,
    nextResetAt: acct.lastResult?.summary?.nextResetAt || null,
    checkedAt: acct.lastResult?.checkedAt || null,
    config: safeConfig,
  };
}

function shanghaiNowParts() {
  // Always evaluate daily check-in against Asia/Shanghai (UTC+8)
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  return { dateStr, hour: d.getUTCHours() };
}

/* ================= MULTI-CHANNEL WEBHOOK NOTIFIER ================= */
export async function sendWebhookNotification(
  { title, body, level = 'warn' },
  webhooks = {},
  globalProxy = ''
) {
  const results = [];
  const fullText = `${title}\n${body}`;

  // 1. Telegram Bot
  if (webhooks.telegramBotToken && webhooks.telegramChatId) {
    try {
      const url = `https://api.telegram.org/bot${encodeURIComponent(
        String(webhooks.telegramBotToken).trim()
      )}/sendMessage`;
      const resp = await smartFetch(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: String(webhooks.telegramChatId).trim(),
            text: fullText,
            disable_web_page_preview: true,
          }),
          timeoutMs: 12000,
        },
        globalProxy
      );
      results.push({
        channel: 'Telegram',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({ channel: 'Telegram', ok: false, message: err?.message || String(err) });
    }
  }

  // 2. Feishu (飞书)
  if (webhooks.feishuUrl) {
    try {
      const resp = await smartFetch(
        String(webhooks.feishuUrl).trim(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msg_type: 'text',
            content: { text: fullText },
          }),
          timeoutMs: 12000,
        },
        globalProxy
      );
      results.push({
        channel: '飞书',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({ channel: '飞书', ok: false, message: err?.message || String(err) });
    }
  }

  // 3. DingTalk (钉钉)
  if (webhooks.dingtalkUrl) {
    try {
      const resp = await smartFetch(
        String(webhooks.dingtalkUrl).trim(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msgtype: 'text',
            text: { content: fullText },
          }),
          timeoutMs: 12000,
        },
        globalProxy
      );
      results.push({
        channel: '钉钉',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({ channel: '钉钉', ok: false, message: err?.message || String(err) });
    }
  }

  // 4. WeCom (企业微信)
  if (webhooks.wecomUrl) {
    try {
      const resp = await smartFetch(
        String(webhooks.wecomUrl).trim(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msgtype: 'text',
            text: { content: fullText },
          }),
          timeoutMs: 12000,
        },
        globalProxy
      );
      results.push({
        channel: '企业微信',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({ channel: '企业微信', ok: false, message: err?.message || String(err) });
    }
  }

  // 5. Bark (iOS)
  if (webhooks.barkUrl) {
    try {
      const base = String(webhooks.barkUrl).trim().replace(/\/+$/, '');
      const url = `${base}/${encodeURIComponent(title)}/${encodeURIComponent(body)}?group=LumenWorkbench`;
      const resp = await smartFetch(url, { method: 'GET', timeoutMs: 12000 }, globalProxy);
      results.push({
        channel: 'Bark',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({ channel: 'Bark', ok: false, message: err?.message || String(err) });
    }
  }

  // 6. Custom Generic Webhook
  if (webhooks.customUrl) {
    try {
      const resp = await smartFetch(
        String(webhooks.customUrl).trim(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'Lumen Workbench',
            level,
            title,
            body,
            timestamp: new Date().toISOString(),
          }),
          timeoutMs: 12000,
        },
        globalProxy
      );
      results.push({
        channel: '自定义 Webhook',
        ok: resp.ok,
        message: resp.ok ? '推送成功' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      results.push({
        channel: '自定义 Webhook',
        ok: false,
        message: err?.message || String(err),
      });
    }
  }

  return results;
}

/* ================= 24x7 BACKGROUND POLL & AUTO CHECK-IN ================= */
function pushServerEvent(st, level, title, detail = '') {
  if (!Array.isArray(st.quota.events)) st.quota.events = [];
  st.quota.events.unshift({
    id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    level,
    title,
    detail,
  });
  if (st.quota.events.length > 80) st.quota.events.length = 80;
}

function isValidProjectId(val) {
  const s = String(val || '').trim();
  if (!s || s.length > 64) return false;
  if (/[/?&#=\s]/.test(s) || s.startsWith('4/')) return false;
  return /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(s);
}

export async function runServerQuotaPoll({ trigger = 'auto' } = {}) {
  if (pollInProgress) {
    return { ok: false, busy: true, message: '后台巡检正在进行中' };
  }
  pollInProgress = true;
  const st = loadStore();
  const accounts = Array.isArray(st.quota.accounts) ? st.quota.accounts : [];
  const globalProxy = st.quota.prefs?.globalProxy || '';
  const globalWarn = Number(st.quota.prefs?.warnThreshold || 20);
  const webhooks = st.scheduler.webhooks || {};
  const cooldownMs = Math.max(5, Number(webhooks.cooldownMin || 60)) * 60_000;
  if (!st.scheduler.lastAlertMap || typeof st.scheduler.lastAlertMap !== 'object') {
    st.scheduler.lastAlertMap = {};
  }

  const targets = accounts.filter((a) => a.enabled !== false && hasAccountCredentials(a));
  let okCount = 0;
  let failCount = 0;
  const alertLines = [];

  try {
    const queue = [...targets];
    const concurrency = Math.min(3, Math.max(1, queue.length));
    const worker = async () => {
      while (queue.length > 0) {
        const acct = queue.shift();
        if (!acct) break;
        const result = await handleQuotaProbe({
          provider: acct.provider,
          action: 'quota',
          config: acct.config,
          globalProxy,
        });

        // Merge refreshed tokens / metadata / history back onto the stored account
        if (result.refreshedToken?.accessToken) {
          acct.config = {
            ...acct.config,
            accessToken: result.refreshedToken.accessToken,
            ...(result.refreshedToken.expiresAt ? { expiresAt: result.refreshedToken.expiresAt } : {}),
          };
        }
        if (result.refreshedWb?.accessToken) {
          acct.config = {
            ...acct.config,
            ...result.refreshedWb,
          };
        }
        if (result.discoveredProjectId && !isValidProjectId(acct.config?.projectId)) {
          acct.config = { ...acct.config, projectId: result.discoveredProjectId };
        }
        if (result.summary?.subscription?.label) {
          acct.config = { ...acct.config, tier: result.summary.subscription.label };
        }

        acct.lastResult = result;
        if (result.ok) {
          okCount += 1;
          const pct = result.summary?.remainingPct;
          if (typeof pct === 'number') {
            if (!Array.isArray(acct.history)) acct.history = [];
            const val = result.summary?.remainingValue ?? pct;
            const nowTs = Date.now();
            const lastPt = acct.history[acct.history.length - 1];
            if (
              lastPt &&
              nowTs - Number(lastPt.ts || 0) < 180_000 &&
              lastPt.pct === pct &&
              lastPt.value === val
            ) {
              lastPt.ts = nowTs;
              lastPt.resetsAt = result.summary?.nextResetAt || null;
            } else {
              acct.history.push({
                ts: nowTs,
                pct,
                value: val,
                resetsAt: result.summary?.nextResetAt || null,
              });
              if (acct.history.length > 200) {
                acct.history = acct.history.slice(-200);
              }
            }
          }
        } else {
          failCount += 1;
        }

        // Check alert rules with cooldown deduplication
        const effSt = evaluateAccountStatus(acct, globalWarn);
        const now = Date.now();
        let shouldAlert = false;
        let alertReason = '';
        if (effSt.code === 'protected' && webhooks.notifyProtected !== false) {
          shouldAlert = true;
          alertReason = `🛡️ ${acct.name} 触发独立保护线 (${effSt.label})`;
        } else if (effSt.code === 'low' && webhooks.notifyLow !== false) {
          shouldAlert = true;
          alertReason = `⚠️ ${acct.name} 低于预警线 (${result.summary?.remainingPct ?? 0}%)`;
        } else if (
          ['exhausted', 'rate_limited', 'auth_error', 'error'].includes(effSt.code) &&
          webhooks.notifyError !== false
        ) {
          shouldAlert = true;
          alertReason = `🚨 ${acct.name} · ${effSt.label}：${result.message || ''}`;
        }

        if (shouldAlert) {
          const alertKey = `${acct.id}:${effSt.code}`;
          const lastSent = Number(st.scheduler.lastAlertMap[alertKey] || 0);
          if (now - lastSent >= cooldownMs) {
            st.scheduler.lastAlertMap[alertKey] = now;
            alertLines.push(alertReason);
            pushServerEvent(
              st,
              effSt.code === 'protected' || effSt.code === 'low' ? 'warn' : 'error',
              `[服务端巡检] ${acct.name} · ${effSt.label}`,
              result.message || ''
            );
          }
        }

        if (
          result.ok &&
          Number(result.summary?.expiringValue || 0) > 0 &&
          webhooks.notifyExpiring !== false
        ) {
          const expKey = `${acct.id}:expiring`;
          const lastSent = Number(st.scheduler.lastAlertMap[expKey] || 0);
          if (now - lastSent >= Math.max(cooldownMs, 12 * 3600_000)) {
            st.scheduler.lastAlertMap[expKey] = now;
            alertLines.push(
              `🔥 ${acct.name} 有 ${Number(result.summary.expiringValue).toLocaleString()} 临期积分待消耗`
            );
          }
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, worker));

    st.scheduler.lastPollAt = Date.now();
    st.scheduler.lastPollSummary =
      targets.length > 0
        ? `巡检 ${targets.length} 个账号：${okCount} 正常${failCount > 0 ? `，${failCount} 异常` : ''}`
        : '账号池暂无已配置凭证的启用账号';
    st.updatedAt = Date.now();

    let notifyResults = [];
    if (alertLines.length > 0) {
      notifyResults = await sendWebhookNotification(
        {
          title: `Lumen Workbench 额度告警 (${alertLines.length} 项)`,
          body: alertLines.join('\n'),
          level: 'warn',
        },
        webhooks,
        globalProxy
      );
    }

    if (trigger === 'manual') {
      pushServerEvent(st, 'info', '手动触发服务端巡检完成', st.scheduler.lastPollSummary);
    }
    saveStore();
    return {
      ok: true,
      polled: targets.length,
      okCount,
      failCount,
      alerts: alertLines,
      notifyResults,
      summary: st.scheduler.lastPollSummary,
      updatedAt: st.updatedAt,
    };
  } finally {
    pollInProgress = false;
  }
}

export async function runServerAutoCheckin({ trigger = 'auto' } = {}) {
  const st = loadStore();
  const { dateStr } = shanghaiNowParts();
  const accounts = Array.isArray(st.quota.accounts) ? st.quota.accounts : [];
  const globalProxy = st.quota.prefs?.globalProxy || '';
  const targets = accounts.filter(
    (a) =>
      a.provider === 'workbuddy' &&
      a.enabled !== false &&
      a.config?.realm !== 'global' &&
      hasAccountCredentials(a) &&
      (trigger === 'manual' || a.checkedInDate !== dateStr)
  );

  let okCount = 0;
  const details = [];
  for (const acct of targets) {
    const res = await handleQuotaProbe({
      provider: 'workbuddy',
      action: 'checkin',
      config: acct.config,
      globalProxy,
    });
    if (res.ok) {
      okCount += 1;
      acct.checkedInDate = dateStr;
      details.push(`✅ ${acct.name}：${res.message || '签到成功'}`);
    } else {
      details.push(`⚠️ ${acct.name}：${res.message || '签到失败'}`);
    }
  }

  st.scheduler.lastCheckinDate = dateStr;
  st.scheduler.lastCheckinSummary =
    targets.length > 0
      ? `${dateStr} 自动签到 ${okCount}/${targets.length} 成功`
      : `${dateStr} 无待签到 WorkBuddy 国内版账号`;
  st.updatedAt = Date.now();

  if (targets.length > 0) {
    pushServerEvent(st, 'info', `[服务端签到] ${st.scheduler.lastCheckinSummary}`, details.join('；'));
    await sendWebhookNotification(
      {
        title: `Lumen Workbench WorkBuddy 自动签到 (${okCount}/${targets.length})`,
        body: details.join('\n'),
        level: 'info',
      },
      st.scheduler.webhooks || {},
      globalProxy
    );
  }
  saveStore();
  return {
    ok: true,
    total: targets.length,
    okCount,
    summary: st.scheduler.lastCheckinSummary,
    details,
  };
}

export function startBackgroundScheduler() {
  if (schedulerTimer) return;
  loadStore();
  schedulerTimer = setInterval(async () => {
    try {
      const st = loadStore();
      const sch = st.scheduler || {};
      if (sch.enabled && Number(sch.intervalMin) > 0) {
        const intervalMs = Math.max(1, Number(sch.intervalMin)) * 60_000;
        if (Date.now() - Number(sch.lastPollAt || 0) >= intervalMs) {
          await runServerQuotaPoll({ trigger: 'auto' });
        }
      }
      if (sch.autoCheckin) {
        const { dateStr, hour } = shanghaiNowParts();
        const targetHour = Number.isFinite(Number(sch.checkinHour)) ? Number(sch.checkinHour) : 8;
        if (sch.lastCheckinDate !== dateStr && hour >= targetHour) {
          await runServerAutoCheckin({ trigger: 'auto' });
        }
      }
    } catch (err) {
      console.warn('[workbenchStore] Scheduler tick error:', err?.message);
    }
  }, 60_000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
}

/* ================= UNIFIED HTTP ROUTE DISPATCHER ================= */
async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const raw = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

function sendJsonGzip(req, res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const acceptEnc = String(req.headers?.['accept-encoding'] || '');
  if (buf.length >= 4096 && acceptEnc.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.end(zlib.gzipSync(buf));
    return;
  }
  res.end(buf);
}

function mergeAccountHistory(incomingAccounts = [], existingAccounts = []) {
  const existingMap = new Map(existingAccounts.map((a) => [a.id, a]));
  return incomingAccounts.map((acct) => {
    const prev = existingMap.get(acct.id);
    if (!prev) return acct;
    const prevHist = Array.isArray(prev.history) ? prev.history : [];
    const nextHist = Array.isArray(acct.history) ? acct.history : [];
    // Merge history points by timestamp so 24x7 server points are never lost on client sync
    const mergedMap = new Map();
    prevHist.forEach((p) => {
      if (p?.ts) mergedMap.set(p.ts, p);
    });
    nextHist.forEach((p) => {
      if (p?.ts) mergedMap.set(p.ts, p);
    });
    const mergedHist = Array.from(mergedMap.values())
      .sort((a, b) => a.ts - b.ts)
      .slice(-200);
    // Keep fresher lastResult if server polled more recently than client snapshot,
    // and never let a stale tab's "missing token" error overwrite a valid result when server holds real tokens
    const prevChecked = prev.lastResult?.checkedAt || 0;
    const nextChecked = acct.lastResult?.checkedAt || 0;
    const acctHasRealToken = Boolean(
      (acct.config?.accessToken && !isSecretSentinel(acct.config.accessToken)) ||
      (acct.config?.refreshToken && !isSecretSentinel(acct.config.refreshToken)) ||
      (acct.config?.apiKey && !isSecretSentinel(acct.config.apiKey))
    );
    const nextIsStaleMissingToken =
      acctHasRealToken &&
      acct.lastResult &&
      acct.lastResult.ok === false &&
      Number(acct.lastResult.status || 0) === 0 &&
      /缺少.*(Access Token|Refresh Token|Token|凭证|Cookie|API Key)|未配置.*(Token|凭证)/i.test(String(acct.lastResult.message || ''));
    const bestLastResult =
      nextIsStaleMissingToken && prev.lastResult
        ? prev.lastResult
        : prevChecked > nextChecked
          ? prev.lastResult
          : acct.lastResult;
    return {
      ...acct,
      lastResult: bestLastResult,
      history: mergedHist,
    };
  });
}

/**
 * Handles all /api/auth/*, /api/state, /api/scheduler/*, /api/relay/* routes.
 * Returns true if the request was handled, false if caller should proceed to other routes.
 */

// [SECURITY-HARDENED] Transparent secret redaction & server-side sentinel hydration
export const SECRET_SENTINEL_PREFIX = '__LUMEN_SECRET__:';
const ACCOUNT_SECRET_KEYS = new Set([
  'accessToken',
  'refreshToken',
  'clientSecret',
  'apiKey',
  'cookie',
  'password',
  'secret',
  'token',
  'sessionKey',
]);
const WEBHOOK_SECRET_KEYS = new Set([
  'telegramBotToken',
  'feishuUrl',
  'dingtalkUrl',
  'wecomUrl',
  'barkUrl',
  'customUrl',
]);

export function isSecretSentinel(val) {
  return typeof val === 'string' && val.startsWith(SECRET_SENTINEL_PREFIX);
}

export function resolveSecretSentinel(val, storeOverride = null) {
  if (!isSecretSentinel(val)) return val;
  const st = storeOverride || loadStore();
  const rest = val.slice(SECRET_SENTINEL_PREFIX.length);
  const parts = rest.split(':');
  const kind = parts[0];
  if (kind === 'acct' && parts.length >= 3) {
    const field = parts[parts.length - 1];
    const acctId = parts.slice(1, -1).join(':');
    const acct = (st?.quota?.accounts || []).find((a) => String(a?.id || '') === acctId);
    if (acct && acct.config && typeof acct.config[field] === 'string') {
      return acct.config[field];
    }
    return '';
  }
  if (kind === 'prof' && parts.length >= 3) {
    const field = parts[parts.length - 1];
    const profId = parts.slice(1, -1).join(':');
    const prof = (st?.aiProfiles || []).find((p) => String(p?.id || '') === profId);
    if (prof && typeof prof[field] === 'string') {
      return prof[field];
    }
    return '';
  }
  if (kind === 'pref' && parts.length >= 2) {
    const field = parts.slice(1).join(':');
    const v = st?.quota?.prefs?.[field];
    return typeof v === 'string' ? v : '';
  }
  if (kind === 'wh' && parts.length >= 2) {
    const field = parts.slice(1).join(':');
    const v = st?.scheduler?.webhooks?.[field];
    return typeof v === 'string' ? v : '';
  }
  return '';
}

export function extractSentinelAccountId(obj) {
  if (!obj || typeof obj !== 'object') return '';
  for (const v of Object.values(obj)) {
    if (isSecretSentinel(v) && v.startsWith(`${SECRET_SENTINEL_PREFIX}acct:`)) {
      const rest = v.slice(`${SECRET_SENTINEL_PREFIX}acct:`.length);
      const lastColon = rest.lastIndexOf(':');
      if (lastColon > 0) return rest.slice(0, lastColon);
    }
  }
  return '';
}

export function hydrateSentinelsInHeaderValue(headerVal) {
  if (typeof headerVal !== 'string' || !headerVal.includes(SECRET_SENTINEL_PREFIX)) {
    return headerVal;
  }
  const st = loadStore();
  return headerVal.replace(/__LUMEN_SECRET__:[A-Za-z0-9._:@-]+/g, (tok) => {
    const real = resolveSecretSentinel(tok, st);
    return real || tok;
  });
}

export function hydrateQuotaProbeConfig(cfg = {}) {
  if (!cfg || typeof cfg !== 'object') return { cfg, accountId: '' };
  const st = loadStore();
  const accountId = extractSentinelAccountId(cfg);
  const out = { ...cfg };
  for (const [k, v] of Object.entries(out)) {
    if (isSecretSentinel(v)) {
      out[k] = resolveSecretSentinel(v, st);
    }
  }
  return { cfg: out, accountId };
}

export function persistAndRedactProbeResult(result, accountId) {
  if (!result || typeof result !== 'object' || !accountId) return result;
  const st = loadStore();
  const idx = (st?.quota?.accounts || []).findIndex((a) => String(a?.id || '') === accountId);
  if (idx < 0) return result;
  const acct = st.quota.accounts[idx];
  let dirty = false;
  const cloned = { ...result };

  if (cloned.refreshedToken && typeof cloned.refreshedToken === 'object') {
    const rt = { ...cloned.refreshedToken };
    if (rt.accessToken && !isSecretSentinel(rt.accessToken)) {
      acct.config = { ...(acct.config || {}), accessToken: rt.accessToken };
      if (rt.expiresAt) acct.config.expiresAt = rt.expiresAt;
      dirty = true;
      rt.accessToken = `${SECRET_SENTINEL_PREFIX}acct:${accountId}:accessToken`;
    }
    if (rt.refreshToken && !isSecretSentinel(rt.refreshToken)) {
      acct.config = { ...(acct.config || {}), refreshToken: rt.refreshToken };
      dirty = true;
      rt.refreshToken = `${SECRET_SENTINEL_PREFIX}acct:${accountId}:refreshToken`;
    }
    cloned.refreshedToken = rt;
  }

  if (cloned.refreshedWb && typeof cloned.refreshedWb === 'object') {
    const rw = { ...cloned.refreshedWb };
    if (rw.accessToken && !isSecretSentinel(rw.accessToken)) {
      acct.config = { ...(acct.config || {}), accessToken: rw.accessToken };
      if (rw.expiresAt) acct.config.expiresAt = rw.expiresAt;
      dirty = true;
      rw.accessToken = `${SECRET_SENTINEL_PREFIX}acct:${accountId}:accessToken`;
    }
    if (rw.refreshToken && !isSecretSentinel(rw.refreshToken)) {
      acct.config = { ...(acct.config || {}), refreshToken: rw.refreshToken };
      dirty = true;
      rw.refreshToken = `${SECRET_SENTINEL_PREFIX}acct:${accountId}:refreshToken`;
    }
    cloned.refreshedWb = rw;
  }

  if (dirty) {
    st.updatedAt = Date.now();
    saveStore();
  }
  return cloned;
}

export function redactQuotaForClient(quota) {
  if (!quota || typeof quota !== 'object') return quota;
  const accounts = Array.isArray(quota.accounts)
    ? quota.accounts.map((a) => {
        if (!a || typeof a !== 'object') return a;
        const id = String(a.id || 'unknown');
        const cfg = a.config && typeof a.config === 'object' ? { ...a.config } : {};
        for (const k of Object.keys(cfg)) {
          if (ACCOUNT_SECRET_KEYS.has(k) && typeof cfg[k] === 'string' && cfg[k].trim()) {
            cfg[k] = `${SECRET_SENTINEL_PREFIX}acct:${id}:${k}`;
          }
        }
        return { ...a, config: cfg };
      })
    : [];
  const prefs = quota.prefs && typeof quota.prefs === 'object' ? { ...quota.prefs } : {};
  if (typeof prefs.googleClientSecret === 'string' && prefs.googleClientSecret.trim()) {
    prefs.googleClientSecret = `${SECRET_SENTINEL_PREFIX}pref:googleClientSecret`;
  }
  return { ...quota, accounts, prefs };
}

export function redactAiProfilesForClient(profiles) {
  if (!Array.isArray(profiles)) return [];
  return profiles.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const id = String(p.id || 'unknown');
    const out = { ...p };
    if (typeof out.apiKey === 'string' && out.apiKey.trim()) {
      out.apiKey = `${SECRET_SENTINEL_PREFIX}prof:${id}:apiKey`;
    }
    return out;
  });
}

export function redactSchedulerForClient(scheduler) {
  if (!scheduler || typeof scheduler !== 'object') return scheduler;
  const wh = scheduler.webhooks && typeof scheduler.webhooks === 'object' ? { ...scheduler.webhooks } : {};
  for (const k of Object.keys(wh)) {
    if (WEBHOOK_SECRET_KEYS.has(k) && typeof wh[k] === 'string' && wh[k].trim()) {
      wh[k] = `${SECRET_SENTINEL_PREFIX}wh:${k}`;
    }
  }
  return { ...scheduler, webhooks: wh };
}

function preserveSecretsInAccounts(incomingAccounts, existingAccounts, storeSnapshot) {
  const oldById = new Map((existingAccounts || []).map((a) => [String(a?.id || ''), a]));
  return incomingAccounts.map((a) => {
    if (!a || typeof a !== 'object') return a;
    const oldAcct = oldById.get(String(a.id || ''));
    const oldCfg = oldAcct?.config && typeof oldAcct.config === 'object' ? oldAcct.config : {};
    const cfg = a.config && typeof a.config === 'object' ? { ...a.config } : {};

    // Check whether incoming carries brand-new real credentials (non-empty, non-sentinel)
    const inHasNewRealCred = ['refreshToken', 'accessToken', 'apiKey', 'cookie', 'token', 'sessionKey'].some(
      (k) => typeof cfg[k] === 'string' && cfg[k].trim() && !isSecretSentinel(cfg[k])
    );

    // 1. Hydrate explicit __LUMEN_SECRET__ sentinels
    for (const [k, v] of Object.entries(cfg)) {
      if (isSecretSentinel(v)) {
        const resolved = resolveSecretSentinel(v, storeSnapshot);
        const fallback = oldCfg[k] ?? '';
        cfg[k] = (!isSecretSentinel(resolved) && resolved) ? resolved : (!isSecretSentinel(fallback) ? fallback : '');
      }
    }

    // 2. [STALE-TAB GUARD] Prevent an out-of-date browser tab (e.g. Chrome/Edge open concurrently)
    //    holding empty strings or stale expiresAt from wiping freshly authorized/refreshed server tokens!
    if (!inHasNewRealCred && oldAcct) {
      let restoredFromOld = false;
      for (const k of ACCOUNT_SECRET_KEYS) {
        const curVal = typeof cfg[k] === 'string' ? cfg[k].trim() : '';
        const oldVal = typeof oldCfg[k] === 'string' ? oldCfg[k].trim() : '';
        if (!curVal && oldVal && !isSecretSentinel(oldVal)) {
          cfg[k] = oldVal;
          restoredFromOld = true;
        }
      }
      // Keep newer server expiresAt whenever the resulting accessToken is the server's token (sentinel or restored)
      if (cfg.accessToken && cfg.accessToken === oldCfg.accessToken) {
        if ((Number(oldCfg.expiresAt) || 0) > (Number(cfg.expiresAt) || 0)) {
          cfg.expiresAt = oldCfg.expiresAt;
        }
      }
      if (restoredFromOld) {
        if (!cfg.projectId && oldCfg.projectId) cfg.projectId = oldCfg.projectId;
        if (!cfg.clientId && oldCfg.clientId) cfg.clientId = oldCfg.clientId;
        if (!cfg.uid && oldCfg.uid) cfg.uid = oldCfg.uid;
        if (!cfg.enterpriseId && oldCfg.enterpriseId) cfg.enterpriseId = oldCfg.enterpriseId;
      }
    }
    return { ...a, config: cfg };
  });
}

function preserveSecretsInAiProfiles(incomingProfiles, existingProfiles, storeSnapshot) {
  const oldById = new Map((existingProfiles || []).map((p) => [String(p?.id || ''), p]));
  return incomingProfiles.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const oldProf = oldById.get(String(p.id || ''));
    const out = { ...p };
    if (isSecretSentinel(out.apiKey)) {
      const resolved = resolveSecretSentinel(out.apiKey, storeSnapshot);
      const fallback = oldProf?.apiKey ?? ''; out.apiKey = (!isSecretSentinel(resolved) && resolved) ? resolved : (!isSecretSentinel(fallback) ? fallback : '');
    }
    return out;
  });
}

function preserveSecretsInWebhooks(incomingWh, existingWh, storeSnapshot) {
  const out = { ...(existingWh || {}), ...(incomingWh || {}) };
  for (const [k, v] of Object.entries(out)) {
    if (isSecretSentinel(v)) {
      const resolved = resolveSecretSentinel(v, storeSnapshot);
      const fallback = existingWh?.[k] ?? ''; out[k] = (!isSecretSentinel(resolved) && resolved) ? resolved : (!isSecretSentinel(fallback) ? fallback : '');
    }
  }
  return out;
}

export async function handleWorkbenchApi(req, res, pathname, parsedUrl) {
  const method = (req.method || 'GET').toUpperCase();
  const st = loadStore();

  // 1. Auth Status (always public)
  if (pathname === '/api/auth/status' && method === 'GET') {
    const locked = isAuthLocked();
    const authenticated = isRequestAuthenticated(req);
    sendJson(res, 200, {
      ok: true,
      locked,
      authenticated,
      hasPassword: Boolean(st.auth.enabled && st.auth.passwordHash),
      hasEnvPassword: Boolean(String(process.env.WORKBENCH_PASS || '').trim()),
      updatedAt: st.updatedAt || 0,
    });
    return true;
  }

  // 2. Auth Login (always public, brute-force rate limited)
  if (pathname === '/api/auth/login' && method === 'POST') {
    const ip = getClientIp(req);
    const rl = checkLoginRateLimit(ip);
    if (rl.blocked) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        message: `密码尝试过于频繁，请 ${Math.ceil(rl.retryAfterSec / 60)} 分钟后再试`,
        retryAfterSec: rl.retryAfterSec,
      });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const password = String(body?.password || '');
      if (!isAuthLocked()) {
        sendJson(res, 200, { ok: true, authenticated: true });
        return true;
      }
      if (!verifyPasswordCandidate(password)) {
        const failInfo = recordLoginFailure(ip);
        await new Promise((r) => setTimeout(r, 350));
        sendJson(res, 401, {
          ok: false,
          message:
            failInfo.remaining > 0
              ? `访问密码不正确（剩余尝试 ${failInfo.remaining} 次）`
              : '连续输错次数过多，已触发 15 分钟防爆破锁定',
        });
        return true;
      }
      clearLoginFailures(ip);
      const token = signSessionToken(st.auth.sessionSecret, Date.now() + SESSION_TTL_MS);
      setSessionCookie(req, res, token);
      sendJson(res, 200, { ok: true, authenticated: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || 'Bad request' });
    }
    return true;
  }

  // 3. Auth Logout (also clears vault cookie)
  if (pathname === '/api/auth/logout' && method === 'POST') {
    const securePart = isHttpsRequest(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax${securePart}; Path=/; Max-Age=0`,
      `lumen_vault_sid=; HttpOnly; SameSite=Strict${securePart}; Path=/api/vault; Max-Age=0`,
    ]);
    sendJson(res, 200, { ok: true });
    return true;
  }

  // 4. Programmatic Active Relay API (accepts Session Cookie OR Bearer apiToken; masked by default!)
  if (pathname === '/api/relay/active' && method === 'GET') {
    const bearerAuthed = isApiTokenValid(req, parsedUrl);
    const cookieAuthed = isRequestAuthenticated(req);
    if (!bearerAuthed && !cookieAuthed) {
      sendJson(res, 401, { ok: false, message: 'Unauthorized: provide session cookie or Bearer token' });
      return true;
    }
    const accounts = Array.isArray(st.quota.accounts) ? st.quota.accounts : [];
    const globalWarn = Number(st.quota.prefs?.warnThreshold || 20);
    const nowMs = Date.now();
    // [SECURITY-HARDENED] Always masked by default; only Bearer apiToken + explicit ?masked=0 can retrieve raw credentials
    const wantUnmasked = bearerAuthed && parsedUrl?.searchParams?.get('masked') === '0';
    const masked = !wantUnmasked;
    const providerFilter = String(parsedUrl?.searchParams?.get('provider') || '').trim();
    const filtered = providerFilter
      ? accounts.filter((a) => a.provider === providerFilter)
      : accounts;

    const ranked = filtered
      .map((a) => ({ acct: a, scored: scoreAccountForRelay(a, globalWarn, nowMs) }))
      .filter((x) => x.scored.eligible)
      .sort((a, b) => {
        if (b.scored.score !== a.scored.score) return b.scored.score - a.scored.score;
        return String(a.acct.id || '').localeCompare(String(b.acct.id || ''));
      });

    const pinnedId = st.quota.prefs?.activeAccountId || '';
    const pinned = pinnedId ? filtered.find((a) => a.id === pinnedId) || null : null;
    const active = pinned || ranked[0]?.acct || filtered[0] || null;
    const bestRelay = ranked.find((x) => x.acct.id !== active?.id)?.acct || null;

    sendJson(res, 200, {
      ok: true,
      updatedAt: st.updatedAt,
      active: formatRelayEntry(active, globalWarn, nowMs, masked),
      bestRelay: formatRelayEntry(bestRelay, globalWarn, nowMs, masked),
      eligibleCount: ranked.length,
    });
    return true;
  }

  // 4B. Telemetry Ingest Endpoint for Antigravity Plugin Hooks (accepts Bearer apiToken OR Session Cookie)
  if (pathname === '/api/ai-requests/ingest' && method === 'POST') {
    const authed = isApiTokenValid(req, parsedUrl) || isRequestAuthenticated(req);
    if (!authed) {
      sendJson(res, 401, { ok: false, message: 'Unauthorized: invalid or missing Bearer token' });
      return true;
    }
    try {
      const body = await readJsonBody(req, 12 * 1024 * 1024);
      const rawEntries = Array.isArray(body?.entries)
        ? body.entries
        : body?.entry
        ? [body.entry]
        : Array.isArray(body)
        ? body
        : body && typeof body === 'object' && (body.id || body.model || body.inputTokens !== undefined)
        ? [body]
        : [];
      const result = ingestStoredAiLogs(rawEntries, {
        immediate: rawEntries.length > 5 || Boolean(body?.immediate),
      });
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || 'Invalid telemetry payload' });
    }
    return true;
  }

  // 4C. Unified AI Request Logs Endpoint (GET with optional filter/pagination/compact + DELETE)
  if (pathname === '/api/ai-requests') {
    if (method === 'DELETE') {
      if (!isRequestAuthenticated(req)) {
        sendJson(res, 401, { ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' });
        return true;
      }
      const sourceFilter = String(parsedUrl?.searchParams?.get('source') || '').trim();
      clearStoredAiLogs(sourceFilter);
      const remaining = getStoredAiLogs();
      sendJson(res, 200, { ok: true, total: remaining.length, rows: [] });
      return true;
    }
    if (method === 'GET') {
      const authed = isRequestAuthenticated(req) || isApiTokenValid(req, parsedUrl);
      if (!authed) {
        sendJson(res, 401, { ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' });
        return true;
      }
      const allRows = getStoredAiLogs();
      let antigravityCount = 0;
      let geminiOAuthCount = 0;
      let geminiCliCount = 0;
      let claudeCliCount = 0;
      let proxyCount = 0;
      for (const r of allRows) {
        const src = r.source || 'proxy';
        if (src === 'antigravity') antigravityCount += 1;
        else if (src === 'gemini-oauth') geminiOAuthCount += 1;
        else if (src === 'gemini-cli') geminiCliCount += 1;
        else if (src === 'claude-cli') claudeCliCount += 1;
        else proxyCount += 1;
      }
      const sourceParam = String(parsedUrl?.searchParams?.get('source') || '').trim().toLowerCase();
      const failedOnly =
        parsedUrl?.searchParams?.get('failed') === '1' ||
        parsedUrl?.searchParams?.get('failed') === 'true';
      const q = String(parsedUrl?.searchParams?.get('q') || '').trim().toLowerCase();
      const compact = parsedUrl?.searchParams?.get('compact') === '1';
      const limitParam = Number(parsedUrl?.searchParams?.get('limit') || 0);
      const offsetParam = Math.max(0, Number(parsedUrl?.searchParams?.get('offset') || 0));

      let filtered = allRows;
      if (sourceParam === 'gemini') {
        filtered = filtered.filter((r) => ['gemini-oauth', 'gemini-cli'].includes(r.source || 'proxy'));
      } else if (sourceParam === 'ailab') {
        filtered = filtered.filter((r) => (r.source || 'proxy') !== 'antigravity');
      } else if (KNOWN_AI_LOG_SOURCES.has(sourceParam)) {
        filtered = filtered.filter((r) => (r.source || 'proxy') === sourceParam);
      }
      if (failedOnly) {
        filtered = filtered.filter((r) => !r.ok);
      }
      if (q) {
        filtered = filtered.filter(
          (r) =>
            String(r.model || '').toLowerCase().includes(q) ||
            String(r.url || '').toLowerCase().includes(q) ||
            String(r.host || '').toLowerCase().includes(q) ||
            String(r.session || '').toLowerCase().includes(q) ||
            String(r.workspace || '').toLowerCase().includes(q) ||
            (Array.isArray(r.tools) && r.tools.some((t) => String(t).toLowerCase().includes(q)))
        );
      }

      const totalFiltered = filtered.length;
      const sliced =
        limitParam > 0 ? filtered.slice(offsetParam, offsetParam + limitParam) : filtered;
      const outputRows = compact
        ? sliced.map((row) => {
            if (!row || (!('reqPreview' in row) && !('respPreview' in row))) return row;
            const { reqPreview, respPreview, ...rest } = row;
            return rest;
          })
        : sliced;

      sendJsonGzip(req, res, 200, {
        ok: true,
        total: totalFiltered,
        allTotal: allRows.length,
        antigravityCount,
        geminiOAuthCount,
        geminiCliCount,
        claudeCliCount,
        proxyCount,
        geminiCount: geminiOAuthCount + geminiCliCount,
        aiLabCount: geminiOAuthCount + geminiCliCount + claudeCliCount + proxyCount,
        rows: outputRows,
      });
      return true;
    }
  }

  // All remaining workbench API routes require authentication when locked
  const isWorkbenchEndpoint =
    pathname === '/api/auth/setup' ||
    pathname === '/api/auth/revoke-all' ||
    pathname === '/api/security/posture' ||
    pathname === '/api/state' ||
    pathname === '/api/scheduler' ||
    pathname === '/api/scheduler/run-now' ||
    pathname === '/api/scheduler/test-notify';

  if (!isWorkbenchEndpoint) return false;

  if (!isRequestAuthenticated(req)) {
    sendJson(res, 401, { ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' });
    return true;
  }

  // 5A. Revoke all active workbench & vault sessions across all devices
  if (pathname === '/api/auth/revoke-all' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      st.auth.sessionSecret = crypto.randomBytes(32).toString('hex');
      saveStore();
      lockAllVaultSessions();
      const securePart = isHttpsRequest(req) ? '; Secure' : '';
      if (body?.keepCurrent) {
        const token = signSessionToken(st.auth.sessionSecret, Date.now() + SESSION_TTL_MS);
        const maxAge = Math.floor(SESSION_TTL_MS / 1000);
        res.setHeader('Set-Cookie', [
          `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax${securePart}; Path=/; Max-Age=${maxAge}`,
          `lumen_vault_sid=; HttpOnly; SameSite=Strict${securePart}; Path=/api/vault; Max-Age=0`,
        ]);
      } else {
        res.setHeader('Set-Cookie', [
          `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax${securePart}; Path=/; Max-Age=0`,
          `lumen_vault_sid=; HttpOnly; SameSite=Strict${securePart}; Path=/api/vault; Max-Age=0`,
        ]);
      }
      sendJson(res, 200, { ok: true, message: '已踢出所有其他已登录会话并锁死全部保险库内存密钥' });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '操作失败' });
    }
    return true;
  }

  // 5B. Live Security Hardening Posture Summary
  if (pathname === '/api/security/posture' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      posture: {
        authLocked: isAuthLocked(),
        defaultDenyApi: true,
        csrfOriginGuard: true,
        loginRateLimit: `${LOGIN_MAX_FAILS} 次 / 10 分钟 (锁定 15 分钟)`,
        vaultRateLimit: '5 次 / 15 分钟 (锁定 30 分钟)',
        vaultCipher: 'AES-256-GCM + scrypt(N=32768)',
        secretRedaction: true,
        urlQueryTokenDisabled: true,
        relayMaskedByDefault: true,
        ssrfGuard: true,
        cspEnabled: true,
        noStoreApiHeaders: true,
      },
    });
    return true;
  }

  // 5. Auth Setup / Change / Disable / Rotate API Token
  if (pathname === '/api/auth/setup' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (body.action === 'rotate_token') {
        st.auth.apiToken = `lmn_${crypto.randomBytes(20).toString('hex')}`;
        saveStore();
        sendJson(res, 200, { ok: true, apiToken: st.auth.apiToken, message: '接力 API Token 已重新生成' });
        return true;
      }
      if (body.action === 'disable') {
        if (String(process.env.WORKBENCH_PASS || '').trim()) {
          sendJson(res, 400, {
            ok: false,
            message: '当前服务器环境变量 WORKBENCH_PASS 已强制启用密码，请先修改服务器 .env',
          });
          return true;
        }
        if (!verifyPasswordCandidate(String(body?.currentPassword || ''))) {
          sendJson(res, 403, { ok: false, message: '关闭密码锁前必须重新验证当前访问密码' });
          return true;
        }
        st.auth.enabled = false;
        st.auth.passwordHash = '';
        st.auth.salt = '';
        saveStore();
        clearSessionCookie(req, res);
        sendJson(res, 200, { ok: true, locked: false, message: '已关闭登录密码锁' });
        return true;
      }
      const newPassword = String(body?.password || '').trim();
      if (newPassword.length < 12) {
        sendJson(res, 400, { ok: false, message: '为保障保险库与工作台安全，访问密码至少需要 12 位字符' });
        return true;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      st.auth.salt = salt;
      st.auth.passwordHash = hashPassword(newPassword, salt);
      st.auth.enabled = true;
      st.auth.sessionSecret = crypto.randomBytes(32).toString('hex');
      saveStore();
      lockAllVaultSessions();
      const token = signSessionToken(st.auth.sessionSecret, Date.now() + SESSION_TTL_MS);
      setSessionCookie(req, res, token);
      sendJson(res, 200, { ok: true, locked: true, message: '访问密码锁已更新并强制失效全部旧会话' });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || 'Bad request' });
    }
    return true;
  }

  // 6. Cloud State Sync (GET / PUT /api/state)
  if (pathname === '/api/state') {
    if (method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        updatedAt: st.updatedAt || 0,
        quota: redactQuotaForClient(st.quota),
        aiProfiles: redactAiProfilesForClient(st.aiProfiles),
        aiSessions: st.aiSessions || [],
        atelier: st.atelier,
        scheduler: {
          ...redactSchedulerForClient(st.scheduler),
          running: pollInProgress,
        },
        apiToken: st.auth.apiToken,
      });
      return true;
    }
    if (method === 'PUT' || method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.quota && typeof body.quota === 'object') {
          if (Array.isArray(body.quota.accounts)) {
            const hydratedAccts = preserveSecretsInAccounts(body.quota.accounts, st.quota.accounts || [], st);
            st.quota.accounts = body.quota.replaceAll
              ? hydratedAccts
              : mergeAccountHistory(hydratedAccts, st.quota.accounts || []);
          }
          if (body.quota.prefs && typeof body.quota.prefs === 'object') {
            const nextPrefs = { ...(st.quota.prefs || {}), ...body.quota.prefs };
            if (isSecretSentinel(nextPrefs.googleClientSecret)) {
              const resSec = resolveSecretSentinel(nextPrefs.googleClientSecret, st);
              nextPrefs.googleClientSecret = (!isSecretSentinel(resSec) && resSec) ? resSec : (!isSecretSentinel(st.quota.prefs?.googleClientSecret) ? (st.quota.prefs?.googleClientSecret || '') : '');
            }
            st.quota.prefs = nextPrefs;
          }
          if (Array.isArray(body.quota.events)) {
            st.quota.events = body.quota.events.slice(0, 80);
          }
        }
        if (Array.isArray(body.aiProfiles)) {
          st.aiProfiles = preserveSecretsInAiProfiles(body.aiProfiles, st.aiProfiles || [], st);
        }
        if (Array.isArray(body.aiSessions)) {
          st.aiSessions = body.aiSessions.slice(0, 30);
        }
        if (body.atelier && typeof body.atelier === 'object') {
          st.atelier = body.atelier;
        }
        st.updatedAt = Date.now();
        saveStore();
        sendJson(res, 200, { ok: true, updatedAt: st.updatedAt });
      } catch (err) {
        sendJson(res, 400, { ok: false, message: err?.message || 'Invalid JSON' });
      }
      return true;
    }
  }

  // 7. Scheduler Config (GET / PUT /api/scheduler)
  if (pathname === '/api/scheduler') {
    if (method === 'GET') {
      const intervalMs = Math.max(1, Number(st.scheduler.intervalMin || 15)) * 60_000;
      const nextPollInSec =
        st.scheduler.enabled && st.scheduler.lastPollAt
          ? Math.max(0, Math.round((st.scheduler.lastPollAt + intervalMs - Date.now()) / 1000))
          : null;
      sendJson(res, 200, {
        ok: true,
        scheduler: {
          ...redactSchedulerForClient(st.scheduler),
          running: pollInProgress,
          nextPollInSec,
        },
      });
      return true;
    }
    if (method === 'PUT' || method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const next = body.scheduler || body;
        st.scheduler = {
          ...st.scheduler,
          enabled: Boolean(next.enabled),
          intervalMin: Math.max(5, Math.min(1440, Number(next.intervalMin || 15))),
          autoCheckin: Boolean(next.autoCheckin),
          checkinHour: Math.max(0, Math.min(23, Number(next.checkinHour ?? 8))),
          webhooks: preserveSecretsInWebhooks(next.webhooks, st.scheduler.webhooks, st),
        };
        saveStore();
        sendJson(res, 200, {
          ok: true,
          scheduler: { ...redactSchedulerForClient(st.scheduler), running: pollInProgress },
          message: '后台巡检与告警推送配置已保存',
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, message: err?.message || 'Bad request' });
      }
      return true;
    }
  }

  // 8. Run Server Poll or Auto Check-in Now
  if (pathname === '/api/scheduler/run-now' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (body?.action === 'checkin') {
        const result = await runServerAutoCheckin({ trigger: 'manual' });
        sendJson(res, 200, { ...result, quota: redactQuotaForClient(st.quota), scheduler: redactSchedulerForClient(st.scheduler) });
        return true;
      }
      const result = await runServerQuotaPoll({ trigger: 'manual' });
      sendJson(res, 200, { ...result, quota: redactQuotaForClient(st.quota), scheduler: redactSchedulerForClient(st.scheduler) });
    } catch (err) {
      sendJson(res, 500, { ok: false, message: err?.message || String(err) });
    }
    return true;
  }

  // 9. Test Webhook Notification
  if (pathname === '/api/scheduler/test-notify' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const webhooks = body?.webhooks
        ? preserveSecretsInWebhooks(body.webhooks, st.scheduler.webhooks, st)
        : st.scheduler.webhooks || {};
      const globalProxy = body?.globalProxy || st.quota.prefs?.globalProxy || '';
      const results = await sendWebhookNotification(
        {
          title: 'Lumen Workbench · 告警通道测试',
          body: `来自 VPS 后台巡检引擎的测试推送（${new Date().toLocaleString('zh-CN')}）。\n当账号跌破保护线、触发 429 或存在 7 日临期积分时，将会通过此通道及时通知你。`,
          level: 'info',
        },
        webhooks,
        globalProxy
      );
      if (results.length === 0) {
        sendJson(res, 200, {
          ok: false,
          results: [],
          message: '请至少填写一个推送渠道（Telegram / 飞书 / 钉钉 / 企业微信 / Bark / 自定义 Webhook）',
        });
        return true;
      }
      const okCnt = results.filter((r) => r.ok).length;
      sendJson(res, 200, {
        ok: okCnt > 0,
        results,
        message: `测试推送完成：${okCnt}/${results.length} 个通道发送成功`,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, message: err?.message || String(err) });
    }
    return true;
  }

  return false;
}
