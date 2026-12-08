import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

/**
 * Multi-Provider AI Account Quota & Usage Probe Engine v2.0 (Node 24+)
 * Supports:
 *  1. workbuddy     : CN(codebuddy.cn) & Global(workbuddy.ai) quota, 7d expiring credits,
 *                     daily check-in, token auto-refresh, and browser/QR OAuth login!
 *  2. gemini-oauth  : Google Cloud Code / Gemini CLI / Antigravity retrieveUserQuota + loadCodeAssist + OAuth refresh
 *  3. gemini-apikey : Google AI Studio API Key liveness + model count + 429 rate-limit check
 *  4. claude-oauth  : Claude Code / Claude Pro & Max (/api/oauth/usage: 5h, 7d, sonnet/opus, extra_usage)
 *  5. codex-oauth   : ChatGPT Plus/Pro & Codex CLI (/backend-api/wham/usage: 5h, 7d, credits)
 *  6. copilot       : GitHub Copilot (/copilot_internal/user: premium_interactions, reset_date)
 *  7. magpie        : yetone/magpie local/remote gateway (/v1/magpie/quotas + subAccounts)
 *  8. wb-panel      : WorkBuddy-Manager (/api/login + /api/accounts) or workbuddy2api (/status) pool sync
 *  9. gateway-balance: DeepSeek, OpenRouter, Moonshot(Kimi), SiliconFlow, OneAPI/NewAPI, Custom JSON
 *
 * Includes zero-dependency HTTP/HTTPS CONNECT Proxy tunneling (per-account proxy or globalProxy).
 */

const WORKBUDDY_BILLING_UA = 'WorkBuddy/5.5.4';
const WORKBUDDY_CLI_UA_CN = 'WorkBuddy/5.5.4 WorkBuddy/5.5.4 CLI/2.137.1';
const WORKBUDDY_CLI_UA_GLOBAL = 'WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// In-memory state cache for interactive OAuth logins (TTL 10-15 min)
const wbLoginStates = new Map();
const geminiOAuthStates = new Map();

/* ================= ZERO-DEPENDENCY HTTP/HTTPS PROXY FETCH ================= */
function resolveEffectiveProxy(cfg = {}, globalProxy = '') {
  const explicit = String(cfg.proxy || globalProxy || '').trim();
  if (explicit) return explicit;
  return String(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '').trim();
}

function proxiedRequest(targetUrlStr, opts = {}, proxyUrlStr = '') {
  return new Promise((resolve, reject) => {
    let targetUrl;
    let proxyUrl;
    try {
      targetUrl = new URL(targetUrlStr);
      proxyUrl = new URL(proxyUrlStr);
    } catch (err) {
      reject(err);
      return;
    }

    const timeoutMs = opts.timeoutMs || 15000;
    const method = (opts.method || 'GET').toUpperCase();
    const reqHeaders = { ...(opts.headers || {}) };
    const bodyBuf =
      opts.body !== undefined && opts.body !== null
        ? Buffer.isBuffer(opts.body)
          ? opts.body
          : Buffer.from(String(opts.body), 'utf8')
        : null;

    if (bodyBuf && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = String(bodyBuf.length);
    }

    const proxyAuth =
      proxyUrl.username || proxyUrl.password
        ? `Basic ${Buffer.from(
            `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(
              proxyUrl.password
            )}`
          ).toString('base64')}`
        : '';

    const collectResponse = (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const rawBuf = Buffer.concat(chunks);
        const textVal = rawBuf.toString('utf8');
        resolve({
          status: res.statusCode || 0,
          ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
          headers: {
            get: (k) => {
              const v = res.headers[String(k).toLowerCase()];
              return Array.isArray(v) ? v.join('; ') : v || null;
            },
            raw: res.headers,
          },
          text: async () => textVal,
          json: async () => JSON.parse(textVal),
        });
      });
      res.on('error', reject);
    };

    if (targetUrl.protocol === 'http:') {
      if (proxyAuth) reqHeaders['Proxy-Authorization'] = proxyAuth;
      const req = http.request(
        {
          host: proxyUrl.hostname,
          port: Number(proxyUrl.port) || 80,
          method,
          path: targetUrl.href,
          headers: { ...reqHeaders, Host: targetUrl.host },
          timeout: timeoutMs,
        },
        collectResponse
      );
      req.on('timeout', () => req.destroy(new Error('Proxy request timeout')));
      req.on('error', reject);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
      return;
    }

    // HTTPS over HTTP CONNECT tunnel
    const targetPort = Number(targetUrl.port) || 443;
    const connectHeaders = { Host: `${targetUrl.hostname}:${targetPort}` };
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

    const connectReq = http.request({
      host: proxyUrl.hostname,
      port: Number(proxyUrl.port) || 8080,
      method: 'CONNECT',
      path: `${targetUrl.hostname}:${targetPort}`,
      headers: connectHeaders,
      timeout: timeoutMs,
    });

    connectReq.on('connect', (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`Proxy CONNECT HTTP ${connectRes.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({
        socket,
        servername: targetUrl.hostname,
      });
      tlsSocket.on('error', reject);

      const httpsReq = https.request(
        {
          hostname: targetUrl.hostname,
          port: targetPort,
          method,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          headers: reqHeaders,
          createConnection: () => tlsSocket,
          timeout: timeoutMs,
        },
        collectResponse
      );
      httpsReq.on('timeout', () =>
        httpsReq.destroy(new Error('Upstream TLS request timeout'))
      );
      httpsReq.on('error', reject);
      if (bodyBuf) httpsReq.write(bodyBuf);
      httpsReq.end();
    });

    connectReq.on('timeout', () =>
      connectReq.destroy(new Error('Proxy CONNECT timeout'))
    );
    connectReq.on('error', reject);
    connectReq.end();
  });
}

export async function smartFetch(url, opts = {}, proxyUrl = '') {
  const timeoutMs = opts.timeoutMs || 15000;
  // Bypass proxy for localhost / 127.0.0.1
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url);
  if (proxyUrl && !isLocal && /^https?:\/\//i.test(proxyUrl)) {
    return proxiedRequest(url, { ...opts, timeoutMs }, proxyUrl);
  }
  const resp = await fetch(url, {
    method: opts.method || 'GET',
    headers: opts.headers,
    body: opts.body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const textVal = await resp.text();
  return {
    status: resp.status,
    ok: resp.ok,
    headers: {
      get: (k) => resp.headers.get(k),
      raw: Object.fromEntries(resp.headers.entries()),
    },
    text: async () => textVal,
    json: async () => JSON.parse(textVal),
  };
}

/* ================= HELPERS & PACE CALCULATOR ================= */
function formatUtc8DateTime(date) {
  const utc8 = new Date(date.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${utc8.getUTCFullYear()}-${pad(utc8.getUTCMonth() + 1)}-${pad(
    utc8.getUTCDate()
  )} ${pad(utc8.getUTCHours())}:${pad(utc8.getUTCMinutes())}:${pad(
    utc8.getUTCSeconds()
  )}`;
}

function parseFlexibleDate(val) {
  if (!val) return null;
  if (typeof val === 'number') {
    const ms = val < 1e11 ? val * 1000 : val;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    const d = new Date(num < 1e11 ? num * 1000 : num);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (/T.*(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+08:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Magpie Pace Advisor: compares remaining quota % vs remaining window time %
 * windowHours: e.g. 5 for 5h window, 168 for 7d window
 */
function computePaceTag(remainingPct, resetIso, explicitWindowHours = null) {
  if (typeof remainingPct !== 'number' || !resetIso) return null;
  const resetMs = new Date(resetIso).getTime();
  const now = Date.now();
  const leftMs = resetMs - now;
  if (Number.isNaN(resetMs) || leftMs <= 0) return null;

  const leftHours = leftMs / 3600_000;
  const winHours =
    explicitWindowHours ||
    (leftHours <= 5.5 ? 5 : leftHours <= 25 ? 24 : 168);
  const timeLeftPct = Math.max(0, Math.min(100, (leftHours / winHours) * 100));

  // Over-pace: burned much faster than time elapsed (e.g. >20% ahead of schedule)
  if (remainingPct + 18 < timeLeftPct) {
    return { kind: 'fast', label: '超速消耗' };
  }
  // Surplus / Use Now: lots of quota left with window resetting soon
  if (remainingPct - timeLeftPct >= 25 && timeLeftPct <= 40 && remainingPct >= 30) {
    return { kind: 'surplus', label: '富余优先用' };
  }
  return { kind: 'balanced', label: '配速均衡' };
}

function safePrettyJson(obj, fallbackText = '') {
  try {
    const s = obj ? JSON.stringify(obj, null, 2) : String(fallbackText || '');
    return s.length > 4500 ? `${s.slice(0, 4500)}\n... (已截断)` : s;
  } catch {
    return String(fallbackText || '').slice(0, 4500);
  }
}

/* ================= 1. WORKBUDDY (CN & GLOBAL + OAUTH + REFRESH) ================= */
function wbOrigin(isGlobal) {
  return isGlobal ? 'https://www.workbuddy.ai' : 'https://www.codebuddy.cn';
}
function wbChatBase(isGlobal) {
  return isGlobal ? 'https://www.workbuddy.ai' : 'https://copilot.tencent.com';
}
function wbCommonHeaders(cfg = {}, tokenOverride = '') {
  const isGlobal = cfg.realm === 'global';
  const origin = wbOrigin(isGlobal);
  const token = (tokenOverride || cfg.accessToken || '').trim();
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Origin: origin,
    Referer: `${origin}/`,
    'Accept-Language': isGlobal ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9',
    'User-Agent': isGlobal ? WORKBUDDY_CLI_UA_GLOBAL : WORKBUDDY_CLI_UA_CN,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cfg.uid) headers['X-User-Id'] = String(cfg.uid).trim();
  if (cfg.enterpriseId) {
    headers['X-Enterprise-Id'] = String(cfg.enterpriseId).trim();
    headers['X-Tenant-Id'] = String(cfg.enterpriseId).trim();
  }
  if (cfg.domain) headers['X-Domain'] = String(cfg.domain).trim();
  return headers;
}

function wbBillingHeaders(cfg = {}, tokenOverride = '') {
  const h = wbCommonHeaders(cfg, tokenOverride);
  h['User-Agent'] = WORKBUDDY_BILLING_UA;
  return h;
}

async function startWorkbuddyLogin(cfg = {}, proxyUrl = '') {
  const realm = cfg.realm === 'global' ? 'global' : 'cn';
  const isGlobal = realm === 'global';
  const url = `${wbChatBase(isGlobal)}/v2/plugin/auth/state?platform=CLI`;
  const resp = await smartFetch(
    url,
    {
      method: 'POST',
      headers: wbCommonHeaders({ realm }),
      body: JSON.stringify({}),
      timeoutMs: 12000,
    },
    proxyUrl
  );
  const raw = await resp.text();
  let env = null;
  try {
    env = JSON.parse(raw);
  } catch {
    // ignore
  }
  const data = env?.data || env;
  const state = data?.state || '';
  const authUrl = data?.authUrl || '';
  if (!resp.ok || !state || !authUrl) {
    return {
      ok: false,
      message: env?.msg || env?.message || `获取 WorkBuddy 授权链接失败 (HTTP ${resp.status})`,
      raw: safePrettyJson(env, raw),
    };
  }
  // Prune expired states
  const now = Date.now();
  for (const [k, v] of wbLoginStates.entries()) {
    if (now - v.createdAt > 15 * 60 * 1000) wbLoginStates.delete(k);
  }
  wbLoginStates.set(state, { createdAt: now, realm });
  return { ok: true, state, authUrl, realm };
}

async function pollWorkbuddyLogin(cfg = {}, proxyUrl = '') {
  const state = String(cfg.state || '').trim();
  const saved = wbLoginStates.get(state);
  const realm = saved?.realm || (cfg.realm === 'global' ? 'global' : 'cn');
  const isGlobal = realm === 'global';
  if (!state) return { ok: false, status: 'invalid', message: '缺少 state 参数' };

  const tokenResp = await smartFetch(
    `${wbChatBase(isGlobal)}/v2/plugin/auth/token?state=${encodeURIComponent(state)}`,
    { method: 'GET', headers: wbCommonHeaders({ realm }), timeoutMs: 10000 },
    proxyUrl
  );
  let tokenEnv = null;
  try {
    tokenEnv = await tokenResp.json();
  } catch {
    return { ok: true, loginStatus: 'waiting' };
  }
  const tData = tokenEnv?.data;
  if (tokenEnv?.code !== 0 || !tData?.accessToken) {
    return { ok: true, loginStatus: 'waiting' };
  }

  const accessToken = tData.accessToken;
  const refreshToken = tData.refreshToken || '';
  const expiresIn = Number(tData.expiresIn || 3600);
  const domain = tData.domain || '';

  const acctResp = await smartFetch(
    `${wbChatBase(isGlobal)}/v2/plugin/login/account?state=${encodeURIComponent(state)}`,
    {
      method: 'GET',
      headers: wbCommonHeaders({ realm }, accessToken),
      timeoutMs: 10000,
    },
    proxyUrl
  );
  let acctEnv = null;
  try {
    acctEnv = await acctResp.json();
  } catch {
    return { ok: true, loginStatus: 'waiting' };
  }
  const aData = acctEnv?.data || {};
  if (!aData.uid) return { ok: true, loginStatus: 'waiting' };

  wbLoginStates.delete(state);
  return {
    ok: true,
    loginStatus: 'ready',
    account: {
      uid: String(aData.uid),
      nickname: aData.nickname || '',
      enterpriseId: aData.enterpriseId || '',
      accessToken,
      refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
      domain,
      realm,
    },
  };
}

async function refreshWorkbuddyToken(cfg = {}, proxyUrl = '') {
  const refresh = String(cfg.refreshToken || '').trim();
  if (!refresh) return null;
  const isGlobal = cfg.realm === 'global';
  const headers = wbCommonHeaders(cfg);
  headers['X-Refresh-Token'] = refresh;
  headers['X-Auth-Refresh-Source'] = 'plugin';

  const resp = await smartFetch(
    `${wbChatBase(isGlobal)}/v2/plugin/auth/token/refresh`,
    { method: 'POST', headers, timeoutMs: 12000 },
    proxyUrl
  );
  if (!resp.ok) {
    throw new Error(`WorkBuddy 续期失败 (HTTP ${resp.status})，登录态可能已失效需重登`);
  }
  const env = await resp.json();
  const body = env?.data && typeof env.data === 'object' ? env.data : env;
  if (!body?.accessToken) {
    throw new Error('续期响应无 accessToken，需重新扫码登录');
  }
  const expiresIn = Number(body.expiresIn || 0);
  return {
    accessToken: body.accessToken,
    refreshToken: body.refreshToken || refresh,
    expiresAt:
      expiresIn > 0 ? Math.floor(Date.now() / 1000) + expiresIn : cfg.expiresAt,
    domain: body.domain || cfg.domain || '',
  };
}

function workbuddyPackageRemainUsed(a) {
  const cycleSize = Number(a.CycleCapacitySize || 0);
  if (cycleSize > 0) {
    let remain = Number(a.CycleCapacityRemain || 0);
    const size = cycleSize;
    if (remain < 0) remain = 0;
    if (remain > size) remain = size;
    let used = size - remain;
    const cycleUsed = Number(a.CycleCapacityUsed || 0);
    if (cycleUsed > used) {
      used = cycleUsed;
      if (size >= used) remain = size - used;
    }
    return { remain, used, size };
  }
  const remain = Math.max(0, Number(a.CapacityRemain || 0));
  const size = Math.max(0, Number(a.CapacitySize || 0));
  let used = Math.max(0, Number(a.CapacityUsed || 0));
  if (used === 0 && size > remain) used = size - remain;
  return { remain, used, size };
}

async function probeWorkbuddy(cfg, action = 'quota', proxyUrl = '') {
  if (action === 'wb_login_start') return startWorkbuddyLogin(cfg, proxyUrl);
  if (action === 'wb_login_poll') return pollWorkbuddyLogin(cfg, proxyUrl);

  const t0 = Date.now();
  let activeCfg = { ...cfg };
  let refreshedWb = null;

  if (action === 'refresh') {
    try {
      refreshedWb = await refreshWorkbuddyToken(activeCfg, proxyUrl);
      if (!refreshedWb) {
        return {
          ok: false,
          status: 400,
          statusKind: 'auth_error',
          ms: Date.now() - t0,
          checkedAt: Date.now(),
          message: '该账号没有 refreshToken，请使用扫码登录或更新 auth.json',
        };
      }
      activeCfg = { ...activeCfg, ...refreshedWb };
      return {
        ok: true,
        status: 200,
        statusKind: 'ok',
        ms: Date.now() - t0,
        checkedAt: Date.now(),
        refreshedWb,
        message: 'WorkBuddy Token 续期成功',
      };
    } catch (err) {
      return {
        ok: false,
        status: 401,
        statusKind: 'auth_error',
        ms: Date.now() - t0,
        checkedAt: Date.now(),
        message: err.message,
      };
    }
  }

  // Proactive auto-refresh if expiresAt (epoch sec) is within 5 minutes
  const expSec = Number(activeCfg.expiresAt || 0);
  if (
    activeCfg.refreshToken &&
    (!activeCfg.accessToken || (expSec > 0 && expSec < Math.floor(Date.now() / 1000) + 300))
  ) {
    try {
      refreshedWb = await refreshWorkbuddyToken(activeCfg, proxyUrl);
      if (refreshedWb) activeCfg = { ...activeCfg, ...refreshedWb };
    } catch {
      // continue with existing token if any
    }
  }

  const token = String(activeCfg.accessToken || '').trim();
  if (!token) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 WorkBuddy Access Token，可点「扫码添加」或粘贴 auth.json',
      buckets: [],
    };
  }

  const isGlobal = activeCfg.realm === 'global';
  const baseUrl = (activeCfg.baseUrl || wbOrigin(isGlobal)).replace(/\/+$/, '');
  const paths =
    action === 'checkin'
      ? isGlobal
        ? ['/billing/meter/daily-checkin', '/v2/billing/meter/daily-checkin']
        : ['/v2/billing/meter/daily-checkin']
      : isGlobal
      ? ['/billing/meter/get-user-resource', '/v2/billing/meter/get-user-resource']
      : ['/v2/billing/meter/get-user-resource'];

  const now = new Date();
  const future = new Date(now.getTime() + 365 * 101 * 24 * 3600 * 1000);
  const body =
    action === 'checkin'
      ? {}
      : {
          PageNumber: 1,
          PageSize: 100,
          ProductCode: 'p_tcaca',
          Status: [0, 3],
          PackageEndTimeRangeBegin: formatUtc8DateTime(now),
          PackageEndTimeRangeEnd: formatUtc8DateTime(future),
        };

  const runAttempt = async (cfgToUse) => {
    let rResp = null;
    let rRaw = '';
    let rJson = null;
    for (let i = 0; i < paths.length; i++) {
      rResp = await smartFetch(
        `${baseUrl}${paths[i]}`,
        {
          method: 'POST',
          headers: wbBillingHeaders(cfgToUse),
          body: JSON.stringify(body),
          timeoutMs: 15000,
        },
        proxyUrl
      );
      rRaw = await rResp.text();
      try {
        rJson = JSON.parse(rRaw);
      } catch {
        rJson = null;
      }
      if (rResp.status === 404 && i < paths.length - 1) continue;
      break;
    }
    return { rResp, rRaw, rJson };
  };

  let { rResp: lastResp, rRaw: lastRaw, rJson: lastJson } = await runAttempt(activeCfg);

  // Auto-refresh once on 401 if refreshToken exists
  if (lastResp?.status === 401 && !refreshedWb && activeCfg.refreshToken) {
    try {
      refreshedWb = await refreshWorkbuddyToken(activeCfg, proxyUrl);
      if (refreshedWb) {
        activeCfg = { ...activeCfg, ...refreshedWb };
        ({ rResp: lastResp, rRaw: lastRaw, rJson: lastJson } =
          await runAttempt(activeCfg));
      }
    } catch {
      // keep 401 result
    }
  }

  const ms = Date.now() - t0;
  const status = lastResp?.status || 0;

  if (action === 'checkin') {
    const bizCode =
      lastJson?.code ?? lastJson?.Code ?? lastJson?.Response?.Error?.Code;
    const bizMsg =
      lastJson?.msg ||
      lastJson?.message ||
      lastJson?.Response?.Error?.Message ||
      '';
    const already = /已签到|10001|already|repeat|duplicate/i.test(
      `${bizCode} ${bizMsg} ${lastRaw}`
    );
    const ok =
      status >= 200 && status < 300 && (!bizCode || bizCode === 0 || already);
    return {
      ok,
      alreadyCheckedIn: already,
      status,
      statusKind: ok ? 'ok' : status === 401 ? 'auth_error' : 'error',
      ms,
      checkedAt: Date.now(),
      refreshedWb,
      message: already
        ? '今日已签到'
        : ok
        ? '每日签到成功'
        : bizMsg || `签到失败 (HTTP ${status})`,
      raw: safePrettyJson(lastJson, lastRaw),
    };
  }

  if (!lastResp?.ok) {
    return {
      ok: false,
      status,
      statusKind:
        status === 401
          ? 'auth_error'
          : status === 402
          ? 'exhausted'
          : status === 429
          ? 'rate_limited'
          : 'error',
      ms,
      checkedAt: Date.now(),
      refreshedWb,
      message:
        lastJson?.msg ||
        lastJson?.message ||
        lastJson?.Response?.Error?.Message ||
        `HTTP ${status}`,
      raw: safePrettyJson(lastJson, lastRaw),
      buckets: [],
    };
  }

  const bizCode = lastJson?.code ?? lastJson?.Code;
  if (bizCode !== undefined && bizCode !== 0 && bizCode !== '0') {
    return {
      ok: false,
      status,
      statusKind: /12153|unauth|token|login|session/i.test(lastRaw)
        ? 'auth_error'
        : 'error',
      ms,
      checkedAt: Date.now(),
      refreshedWb,
      message: lastJson?.msg || lastJson?.message || `业务错误 code=${bizCode}`,
      raw: safePrettyJson(lastJson, lastRaw),
      buckets: [],
    };
  }

  const dataNode =
    lastJson?.Response?.Data ||
    lastJson?.data?.Response?.Data ||
    lastJson?.data ||
    {};
  const accounts = Array.isArray(dataNode.Accounts) ? dataNode.Accounts : [];

  let totalRemain = 0;
  let totalUsed = 0;
  let totalSize = 0;
  let expiring = 0;
  let stable = 0;
  let earliestExpiry = null;

  const buckets = accounts.map((acct, idx) => {
    const { remain, used, size } = workbuddyPackageRemainUsed(acct);
    totalRemain += remain;
    totalUsed += used;
    totalSize += size;

    const endDate = parseFlexibleDate(acct.CycleEndTime);
    const expiringSoon =
      remain > 0 &&
      endDate !== null &&
      endDate.getTime() <= now.getTime() + SEVEN_DAYS_MS;

    if (expiringSoon) expiring += remain;
    else stable += remain;

    if (
      remain > 0 &&
      endDate &&
      (!earliestExpiry || endDate < earliestExpiry)
    ) {
      earliestExpiry = endDate;
    }

    const pct =
      size > 0
        ? Math.round((remain / size) * 1000) / 10
        : remain > 0
        ? 100
        : 0;
    return {
      id: `wb-pack-${idx}`,
      label: acct.PackageName || `积分包 #${idx + 1}`,
      remainingPct: pct,
      remain,
      used,
      total: size,
      resetAt: endDate ? endDate.toISOString() : null,
      expiringSoon,
    };
  });

  const totalDosage = Number(dataNode.TotalDosage || 0);
  if (totalDosage > totalSize) totalSize = totalDosage;
  const remainingPct =
    totalSize > 0
      ? Math.round((totalRemain / totalSize) * 1000) / 10
      : totalRemain > 0
      ? 100
      : 0;

  return {
    ok: true,
    status,
    statusKind: totalRemain <= 0 ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    refreshedWb,
    summary: {
      remainingPct,
      remainingValue: totalRemain,
      usedValue: totalUsed,
      totalValue: totalSize,
      unit: '积分',
      expiringValue: expiring,
      stableValue: stable,
      nextResetAt: earliestExpiry ? earliestExpiry.toISOString() : null,
      tier: isGlobal ? 'Global' : 'CN',
      pace:
        expiring > 0
          ? { kind: 'surplus', label: '含临期优先用' }
          : null,
    },
    buckets,
    message: `剩余 ${totalRemain.toLocaleString()} / ${totalSize.toLocaleString()} 积分 (${buckets.length} 套餐)`,
    raw: safePrettyJson(lastJson, lastRaw),
  };
}

/* ================= 2. GOOGLE GEMINI / ANTIGRAVITY OAUTH ================= */
function closeGeminiOAuthSession(stateKey) {
  const entry = geminiOAuthStates.get(stateKey);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  if (entry.server) {
    try {
      entry.server.close();
    } catch {
      // ignore
    }
    entry.server = null;
  }
}

function escapeHtmlBasic(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildOAuthResultHtml(ok, title, subtitle) {
  const accent = ok ? '#10B981' : '#EF4444';
  const icon = ok ? '✓' : '✕';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtmlBasic(title)}</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background:#0f172a; color:#f8fafc; padding:24px; }
    .card { max-width:440px; width:100%; background:#1e293b; border:1px solid rgba(255,255,255,0.12);
      border-radius:20px; padding:28px; text-align:center; box-shadow:0 24px 60px rgba(0,0,0,0.4); }
    .badge { width:48px; height:48px; border-radius:999px; margin:0 auto 14px; display:flex;
      align-items:center; justify-content:center; font-size:24px; font-weight:700;
      background:${accent}22; color:${accent}; border:1px solid ${accent}55; }
    h1 { font-size:18px; margin:0 0 8px; }
    p { font-size:13px; color:#94a3b8; margin:0; line-height:1.6; word-break:break-word; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${icon}</div>
    <h1>${escapeHtmlBasic(title)}</h1>
    <p>${escapeHtmlBasic(subtitle)}</p>
  </div>
  ${
    ok
      ? '<script>try{if(window.opener){window.opener.postMessage({type:"lumen-gemini-oauth-done"},"*");}}catch(e){} setTimeout(()=>{try{window.close();}catch(e){}},1200);</script>'
      : ''
  }
</body>
</html>`;
}

async function fetchGoogleUserInfo(accessToken, proxyUrl = '') {
  if (!accessToken) return {};
  try {
    const resp = await smartFetch(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        timeoutMs: 10000,
      },
      proxyUrl
    );
    if (!resp.ok) return {};
    const j = await resp.json();
    return {
      email: j?.email || '',
      name: j?.name || '',
    };
  } catch {
    return {};
  }
}

async function exchangeGoogleAuthCode({
  code,
  clientId,
  clientSecret = '',
  redirectUri,
  codeVerifier = '',
  proxyUrl = '',
}) {
  const params = new URLSearchParams({
    code: String(code || '').trim(),
    client_id: String(clientId || '').trim(),
    redirect_uri: String(redirectUri || '').trim(),
    grant_type: 'authorization_code',
  });
  if (clientSecret && String(clientSecret).trim()) {
    params.set('client_secret', String(clientSecret).trim());
  }
  if (codeVerifier && process.env.GEMINI_OAUTH_PKCE === '1') {
    params.set('code_verifier', codeVerifier);
  }

  const resp = await smartFetch(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      timeoutMs: 15000,
    },
    proxyUrl
  );
  const rawText = await resp.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    // ignore
  }
  if (!resp.ok || !data?.access_token) {
    const errMsg =
      data?.error_description ||
      data?.error ||
      `Google Token 换取失败 (HTTP ${resp.status})`;
    throw new Error(errMsg);
  }

  const userInfo = await fetchGoogleUserInfo(data.access_token, proxyUrl);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: data.expires_in
      ? Date.now() + Number(data.expires_in) * 1000
      : undefined,
    clientId: String(clientId || '').trim(),
    clientSecret: String(clientSecret || '').trim(),
    email: userInfo.email || '',
    name: userInfo.name || '',
  };
}

async function processGoogleOAuthCallbackParams({
  returnedState,
  code,
  errParam,
  errDesc,
}) {
  const session = geminiOAuthStates.get(returnedState);
  if (!returnedState || !session) {
    return {
      statusCode: 400,
      html: buildOAuthResultHtml(
        false,
        'OAuth State 校验失败',
        '安全令牌不匹配或该授权会话已过期，请回到工作台重新发起授权。'
      ),
    };
  }

  if (errParam || !code) {
    session.done = true;
    session.ok = false;
    session.error = errDesc || errParam || '未收到 Google 返回的授权码 (code)';
    closeGeminiOAuthSession(returnedState);
    return {
      statusCode: 400,
      html: buildOAuthResultHtml(false, 'Google 授权未完成', session.error),
    };
  }

  try {
    const account = await exchangeGoogleAuthCode({
      code,
      clientId: session.clientId,
      clientSecret: session.clientSecret,
      redirectUri: session.redirectUri,
      codeVerifier: session.codeVerifier,
      proxyUrl: session.proxyUrl,
    });
    if (session.projectId) account.projectId = session.projectId;
    if (session.oauthType) account.oauthType = session.oauthType;
    session.done = true;
    session.ok = true;
    session.account = account;
    closeGeminiOAuthSession(returnedState);
    return {
      statusCode: 200,
      html: buildOAuthResultHtml(
        true,
        'Gemini OAuth 授权成功',
        `已获取 ${account.email || 'Google 账号'} 凭证并自动写入工作台，本窗口将自动关闭。`
      ),
    };
  } catch (exErr) {
    session.done = true;
    session.ok = false;
    session.error = `${exErr?.message || String(exErr)}（若在国内网络环境，请先在右上角设置全局出站代理如 http://127.0.0.1:7890）`;
    closeGeminiOAuthSession(returnedState);
    return {
      statusCode: 500,
      html: buildOAuthResultHtml(false, '换取 Token 失败', session.error),
    };
  }
}

export async function handleGoogleOAuthCallback(urlStr) {
  const reqUrl = new URL(urlStr || '/', 'http://127.0.0.1');
  return processGoogleOAuthCallbackParams({
    returnedState: reqUrl.searchParams.get('state') || '',
    code: reqUrl.searchParams.get('code') || '',
    errParam: reqUrl.searchParams.get('error') || '',
    errDesc: reqUrl.searchParams.get('error_description') || '',
  });
}

async function startGeminiOAuthLogin(cfg = {}, proxyUrl = '') {
  const clientId = String(
    cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID || ''
  ).trim();
  const clientSecret = String(
    cfg.clientSecret || process.env.GEMINI_OAUTH_CLIENT_SECRET || ''
  ).trim();
  const oauthType = cfg.oauthType === 'ai_studio' ? 'ai_studio' : 'code_assist';
  const callbackMode = cfg.callbackMode === 'loopback' ? 'loopback' : 'fixed';
  const projectId = String(cfg.projectId || '').trim();

  if (!clientId) {
    return {
      ok: false,
      status: 400,
      message:
        '请先填写 Google OAuth Client ID（可复用你 Sub2API 的 GEMINI_OAUTH_CLIENT_ID，只需配置一次，之后直接一键跳转）',
    };
  }

  // Clean up any stale sessions older than 10 minutes
  const now = Date.now();
  for (const [k, v] of geminiOAuthStates.entries()) {
    if (now - v.createdAt > 10 * 60_000) {
      closeGeminiOAuthSession(k);
      geminiOAuthStates.delete(k);
    }
  }

  const state = crypto.randomBytes(20).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  const session = {
    state,
    clientId,
    clientSecret,
    oauthType,
    projectId,
    codeVerifier,
    proxyUrl,
    redirectUri: '',
    createdAt: now,
    done: false,
    ok: false,
    account: null,
    error: '',
    server: null,
    timer: null,
  };

  let redirectUri = String(cfg.fixedCallbackUrl || '').trim();
  const redirectOverride = String(process.env.GEMINI_OAUTH_REDIRECT || '').trim();
  if (redirectOverride) redirectUri = redirectOverride;

  if (!redirectOverride && (callbackMode === 'loopback' || !redirectUri)) {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/oauth2callback') {
          res.statusCode = 404;
          res.end('Not Found');
          return;
        }
        const result = await processGoogleOAuthCallbackParams({
          returnedState: reqUrl.searchParams.get('state') || '',
          code: reqUrl.searchParams.get('code') || '',
          errParam: reqUrl.searchParams.get('error') || '',
          errDesc: reqUrl.searchParams.get('error_description') || '',
        });
        res.statusCode = result.statusCode;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(result.html);
      } catch (innerErr) {
        res.statusCode = 500;
        res.end(String(innerErr?.message || innerErr));
      }
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
    session.server = server;
  }

  session.redirectUri = redirectUri;
  session.timer = setTimeout(() => {
    if (!session.done) {
      session.done = true;
      session.ok = false;
      session.error = '授权等待超时（10 分钟），请重新发起';
    }
    closeGeminiOAuthSession(state);
  }, 10 * 60_000);

  geminiOAuthStates.set(state, session);

  const scopes =
    oauthType === 'ai_studio'
      ? [
          'https://www.googleapis.com/auth/generative-language.retriever',
          'https://www.googleapis.com/auth/cloud-platform',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
        ]
      : [
          'openid',
          'https://www.googleapis.com/auth/cloud-platform',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
          'https://www.googleapis.com/auth/cclog',
          'https://www.googleapis.com/auth/experimentsandconfigs',
          'https://www.googleapis.com/auth/aicode',
        ];

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  if (process.env.GEMINI_OAUTH_PKCE === '1') {
    authParams.set('code_challenge', codeChallenge);
    authParams.set('code_challenge_method', 'S256');
  }

  return {
    ok: true,
    state,
    redirectUri,
    callbackMode,
    oauthType,
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`,
  };
}

function pollGeminiOAuthLogin(cfg = {}) {
  const state = String(cfg.state || '').trim();
  const session = geminiOAuthStates.get(state);
  if (!session) {
    return { ok: false, done: true, message: '授权会话不存在或已过期，请重新发起' };
  }
  if (!session.done) {
    return {
      ok: true,
      pending: true,
      redirectUri: session.redirectUri,
    };
  }
  const result = session.ok
    ? { ok: true, done: true, account: session.account }
    : { ok: false, done: true, message: session.error || '授权失败' };
  geminiOAuthStates.delete(state);
  return result;
}

async function exchangeManualGeminiOAuthCode(cfg = {}, proxyUrl = '') {
  const state = String(cfg.state || '').trim();
  const rawInput = String(cfg.codeOrUrl || '').trim();
  const session = geminiOAuthStates.get(state);
  if (!session) {
    return { ok: false, message: '当前授权会话已过期，请先重新点击「浏览器跳转 Google 登录」' };
  }
  if (!rawInput) {
    return { ok: false, message: '请粘贴回调地址栏 URL 或 code 参数' };
  }

  let code = rawInput;
  if (/^https?:\/\//i.test(rawInput) || rawInput.includes('code=')) {
    try {
      const parsed = new URL(
        /^https?:\/\//i.test(rawInput)
          ? rawInput
          : `http://127.0.0.1/?${rawInput.replace(/^\?/, '')}`
      );
      code = parsed.searchParams.get('code') || rawInput;
    } catch {
      // keep raw
    }
  }

  try {
    const account = await exchangeGoogleAuthCode({
      code,
      clientId: session.clientId,
      clientSecret: session.clientSecret,
      redirectUri: session.redirectUri,
      codeVerifier: session.codeVerifier,
      proxyUrl: proxyUrl || session.proxyUrl,
    });
    session.done = true;
    session.ok = true;
    session.account = account;
    closeGeminiOAuthSession(state);
    geminiOAuthStates.delete(state);
    return { ok: true, done: true, account };
  } catch (err) {
    return {
      ok: false,
      message: `${err?.message || String(err)}（请检查代理设置或重新发起授权）`,
    };
  }
}

function cancelGeminiOAuthLogin(cfg = {}) {
  const state = String(cfg.state || '').trim();
  if (state) {
    closeGeminiOAuthSession(state);
    geminiOAuthStates.delete(state);
  }
  return { ok: true };
}

async function importLocalGeminiCliCreds(proxyUrl = '') {
  const credPath = path.join(os.homedir(), '.gemini', 'oauth_creds.json');
  try {
    const raw = await fs.readFile(credPath, 'utf8');
    const json = JSON.parse(raw);
    const accessToken = String(json.access_token || json.accessToken || '').trim();
    const refreshToken = String(json.refresh_token || json.refreshToken || '').trim();
    const expiryRaw = json.expiry_date ?? json.expires_at ?? json.expiresAt;
    const expiresAt =
      typeof expiryRaw === 'number'
        ? expiryRaw < 1e11
          ? expiryRaw * 1000
          : expiryRaw
        : undefined;

    if (!accessToken && !refreshToken) {
      return {
        ok: false,
        message: '已找到 ~/.gemini/oauth_creds.json，但文件内没有有效的 access_token / refresh_token',
      };
    }

    const userInfo = accessToken
      ? await fetchGoogleUserInfo(accessToken, proxyUrl)
      : {};

    return {
      ok: true,
      path: credPath,
      account: {
        accessToken,
        refreshToken,
        expiresAt,
        clientId: String(
          json.client_id || json.clientId || process.env.GEMINI_OAUTH_CLIENT_ID || ''
        ).trim(),
        clientSecret: String(
          json.client_secret ||
            json.clientSecret ||
            process.env.GEMINI_OAUTH_CLIENT_SECRET ||
            ''
        ).trim(),
        email: userInfo.email || '',
        name: userInfo.name || '',
      },
    };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return {
        ok: false,
        message: `本机未发现 ${credPath}（请先运行一次 gemini CLI 登录，或使用上方「浏览器一键 OAuth 登录」）`,
      };
    }
    return {
      ok: false,
      message: `读取 ~/.gemini/oauth_creds.json 失败：${err?.message || String(err)}`,
    };
  }
}

async function refreshGoogleOAuthToken(cfg, proxyUrl = '') {
  const refreshToken = (cfg.refreshToken || '').trim();
  const clientId = String(
    cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID || ''
  ).trim();
  const clientSecret = String(
    cfg.clientSecret || process.env.GEMINI_OAUTH_CLIENT_SECRET || ''
  ).trim();
  if (!refreshToken || !clientId) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (clientSecret) params.set('client_secret', clientSecret);

  const resp = await smartFetch(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      timeoutMs: 12000,
    },
    proxyUrl
  );
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Google OAuth 续期失败 (HTTP ${resp.status}): ${errText.slice(0, 160)}`);
  }
  const data = await resp.json();
  return {
    accessToken: data.access_token,
    expiresAt: data.expires_in
      ? Date.now() + Number(data.expires_in) * 1000
      : undefined,
  };
}

function normalizeGoogleTier(lcaJson, fallbackTier = '') {
  const paid = lcaJson?.paidTier || lcaJson?.paid_tier || null;
  const cur = lcaJson?.currentTier || lcaJson?.current_tier || null;
  const rawId = String(paid?.id || cur?.id || '').trim();
  const rawName = String(paid?.name || cur?.name || fallbackTier || '').trim();
  const combined = `${rawId} ${rawName}`.toLowerCase();

  if (!combined.trim()) {
    return { label: 'Gemini OAuth', tone: 'neutral', rawId: '' };
  }
  if (/ultra|20x|5x/i.test(combined)) {
    return { label: 'Google AI Ultra', tone: 'ultra', rawId: rawId || rawName };
  }
  if (/enterprise/i.test(combined)) {
    return { label: 'Code Assist Enterprise', tone: 'ultra', rawId: rawId || rawName };
  }
  if (/g1-pro|ai[-_\s]?pro|pro[-_\s]?tier|google[-_\s]?one[-_\s]?pro/i.test(combined) || /\bpro\b/i.test(combined)) {
    return { label: 'Google AI Pro', tone: 'pro', rawId: rawId || rawName };
  }
  if (/standard/i.test(combined)) {
    return { label: 'Code Assist Standard', tone: 'pro', rawId: rawId || rawName };
  }
  if (/free|legacy|starter|individual|basic/i.test(combined)) {
    return { label: 'Free 免费版', tone: 'free', rawId: rawId || rawName };
  }
  return { label: rawName || rawId, tone: 'pro', rawId: rawId || rawName };
}

function normalizeGeminiGroupMeta(rawName, rawId = '') {
  const s = `${rawName || ''} ${rawId || ''}`.trim();
  if (/argon/i.test(s)) {
    return { groupKey: 'gemini-argon', groupTitle: 'Gemini 4 Argon', family: 'gemini', order: 2 };
  }
  if (/claude|gpt|3p|sonnet|opus|haiku|codex|openai|\bo[134]\b/i.test(s)) {
    return { groupKey: 'claude-gpt', groupTitle: 'Claude 与 GPT 模型', family: 'claude', order: 3 };
  }
  if (/gemini|flash|pro|neon|hydrogen|imagen|veo/i.test(s)) {
    return { groupKey: 'gemini', groupTitle: 'Gemini 模型', family: 'gemini', order: 1 };
  }
  if (/credit/i.test(s)) {
    return { groupKey: 'ai-credits', groupTitle: 'AI Credits', family: 'default', order: 4 };
  }
  const cleanTitle = String(rawName || rawId || '模型配额').trim();
  return {
    groupKey: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'other',
    groupTitle: cleanTitle,
    family: 'default',
    order: 5,
  };
}

function normalizeGeminiWindowMeta(rawWindow, rawBucketId, rawDisplayName, resetDate, nowMs) {
  const hint = `${rawWindow || ''} ${rawBucketId || ''} ${rawDisplayName || ''}`.toLowerCase();
  if (/weekly|week|7d|7_day|周/i.test(hint)) {
    return { winKey: 'weekly', label: '周限额', order: 1, winHours: 168 };
  }
  if (/5h|five.?hour|5.?hour|5小时/i.test(hint)) {
    return { winKey: '5h', label: '5h limit', order: 2, winHours: 5 };
  }
  if (/daily|24h|1d|per.?day|日/i.test(hint)) {
    return { winKey: 'daily', label: '日限额 (24h)', order: 2, winHours: 24 };
  }
  if (resetDate) {
    const hrs = (resetDate.getTime() - nowMs) / 3600_000;
    if (hrs > 26) return { winKey: 'weekly', label: '周限额', order: 1, winHours: 168 };
    if (hrs > 6.5) return { winKey: 'daily', label: '日限额 (24h)', order: 2, winHours: 24 };
    if (hrs > 0) return { winKey: '5h', label: '5h limit', order: 2, winHours: 5 };
  }
  const fallback = String(rawDisplayName || rawWindow || '').trim();
  return {
    winKey: fallback ? fallback.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'quota',
    label: fallback || '当前配额',
    order: 3,
    winHours: 5,
  };
}

function getGeminiOAuthUserAgent() {
  return (
    process.env.GEMINI_OAUTH_UA ||
    'antigravity/hub/2.33.0 (aidev_client; os_type=windows; arch=amd64; cl=1023160026)'
  );
}

function isValidGcpProjectId(val) {
  const s = String(val || '').trim();
  if (!s || s.length > 64) return false;
  if (/[/?&#=\s]/.test(s) || s.startsWith('4/')) return false;
  return /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(s);
}

/**
 * Parse Google Cloud Code proto3 JSON remaining quota fraction truthfully:
 * - `disabled: true` => 0
 * - explicit numeric `remainingFraction` / `remainingPercentage` / `remainingAmount` => exact value
 * - omitted `remainingFraction` when `resetTime` or exhaustion `description` exists => 0
 *   (Proto3 JSON omits default zero-valued float fields when quota hits 0.0!)
 */
function parseGeminiQuotaFraction(b) {
  if (!b || typeof b !== 'object') return null;
  if (b.disabled === true) return 0;
  if (typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)) {
    return b.remainingFraction;
  }
  if (typeof b.remainingPercentage === 'number' && Number.isFinite(b.remainingPercentage)) {
    return b.remainingPercentage / 100;
  }
  if (typeof b.remainingAmount === 'number' && Number.isFinite(b.remainingAmount)) {
    return b.remainingAmount;
  }
  if (
    b.resetTime ||
    b.resetsAt ||
    b.resetAt ||
    /limit|exhaust|reached|quota|refresh/i.test(String(b.description || ''))
  ) {
    return 0;
  }
  return null;
}

function geminiFractionToPct(frac) {
  if (typeof frac !== 'number' || !Number.isFinite(frac)) return 100;
  if (frac <= 0) return 0;
  if (frac >= 1) return 100;
  const rounded = Math.round(frac * 1000) / 10;
  if (rounded >= 100) return 99.9;
  if (rounded <= 0) return 0.1;
  return rounded;
}

async function probeGeminiOAuth(cfg, proxyUrl = '') {
  const t0 = Date.now();
  let accessToken = (cfg.accessToken || '').trim();
  let refreshedToken = null;

  const isExpired =
    cfg.expiresAt && Number(cfg.expiresAt) < Date.now() + 60_000;
  if ((!accessToken || isExpired) && cfg.refreshToken && (cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID)) {
    try {
      refreshedToken = await refreshGoogleOAuthToken(cfg, proxyUrl);
      if (refreshedToken?.accessToken) accessToken = refreshedToken.accessToken;
    } catch (err) {
      if (!accessToken) {
        return {
          ok: false,
          status: 401,
          statusKind: 'auth_error',
          ms: Date.now() - t0,
          checkedAt: Date.now(),
          message: err.message,
          buckets: [],
        };
      }
    }
  }

  if (!accessToken) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 Google OAuth Access Token（或 Refresh Token + Client ID）',
      buckets: [],
    };
  }

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': getGeminiOAuthUserAgent(),
  };

  const postWithRefresh = async (url, bodyObj, timeoutMs = 15000) => {
    let resp = await smartFetch(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj || {}),
        timeoutMs,
      },
      proxyUrl
    );
    let raw = await resp.text();
    let json = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }

    if (
      resp.status === 401 &&
      !refreshedToken &&
      cfg.refreshToken &&
      (cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID)
    ) {
      try {
        refreshedToken = await refreshGoogleOAuthToken(cfg, proxyUrl);
        if (refreshedToken?.accessToken) {
          headers.Authorization = `Bearer ${refreshedToken.accessToken}`;
          resp = await smartFetch(
            url,
            {
              method: 'POST',
              headers,
              body: JSON.stringify(bodyObj || {}),
              timeoutMs,
            },
            proxyUrl
          );
          raw = await resp.text();
          try {
            json = JSON.parse(raw);
          } catch {
            json = null;
          }
        }
      } catch {
        // keep 401
      }
    }

    return { ok: resp.ok, status: resp.status, raw, json };
  };

  // Step 1: Always call loadCodeAssist (daily host first) to discover live subscription tier & valid projectId
  let projectId = isValidGcpProjectId(cfg.projectId) ? String(cfg.projectId).trim() : '';
  let lcaData = null;
  for (const lcaUrl of [
    'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
    'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  ]) {
    try {
      const r = await postWithRefresh(
        lcaUrl,
        {
          metadata: {
            ideType: 'ANTIGRAVITY',
          },
        },
        12000
      );
      if (r.ok && r.json) {
        lcaData = r.json;
        const discovered =
          typeof r.json.cloudaicompanionProject === 'string'
            ? r.json.cloudaicompanionProject
            : r.json.cloudaicompanionProject?.id || '';
        if (!projectId && isValidGcpProjectId(discovered)) {
          projectId = discovered.trim();
        }
        break;
      }
      if (r.status === 401 || r.status === 403) break;
    } catch {
      // non-fatal
    }
  }

  const subscription = normalizeGoogleTier(lcaData, cfg.tier || '');
  const reqBody = projectId ? { project: projectId } : {};

  // Step 2: Prefer official grouped summary endpoint on daily-cloudcode-pa (tracks live Antigravity usage).
  // Retry daily once on transient 5xx/network error before ever falling back to cloudcode-pa (prod).
  let summaryResp = null;
  let summaryGroups = [];
  let summarySourceHost = '';
  const summaryCandidates = [
    { host: 'daily', url: 'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary' },
    { host: 'daily-retry', url: 'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary' },
    { host: 'prod', url: 'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary' },
  ];
  for (let i = 0; i < summaryCandidates.length; i += 1) {
    const { host, url } = summaryCandidates[i];
    try {
      const r = await postWithRefresh(url, reqBody, 15000);
      summaryResp = r;
      const gList = Array.isArray(r.json?.groups)
        ? r.json.groups
        : Array.isArray(r.json?.quotaGroups)
        ? r.json.quotaGroups
        : [];
      if (r.ok && gList.length > 0) {
        summaryGroups = gList;
        summarySourceHost = host.startsWith('daily') ? 'daily-cloudcode-pa' : 'cloudcode-pa';
        break;
      }
      if (r.status === 401 || r.status === 403) break;
      // If daily returned HTTP 200 with empty groups (not transient error), skip daily-retry
      if (host === 'daily' && r.ok) i += 1;
    } catch {
      // retry / fallback
    }
  }

  const nowMs = Date.now();
  const buckets = [];
  let hasGeminiGroupInSummary = false;

  if (summaryGroups.length > 0) {
    summaryGroups.forEach((g, gIdx) => {
      const gMeta = normalizeGeminiGroupMeta(
        g.displayName || g.name || g.title,
        g.groupId || g.id || ''
      );
      if (gMeta.groupKey === 'gemini' || gMeta.groupKey === 'gemini-argon') {
        hasGeminiGroupInSummary = true;
      }
      const gBuckets = Array.isArray(g.buckets)
        ? g.buckets
        : Array.isArray(g.windows)
        ? g.windows
        : [];
      gBuckets.forEach((b, bIdx) => {
        const frac = parseGeminiQuotaFraction(b);
        const pct = geminiFractionToPct(frac);
        const resetDate = parseFlexibleDate(b.resetTime || b.resetsAt || b.resetAt);
        const resetIso = resetDate ? resetDate.toISOString() : null;
        const wMeta = normalizeGeminiWindowMeta(
          b.window || b.period,
          b.bucketId || b.id,
          b.displayName || b.name,
          resetDate,
          nowMs
        );
        const rawDesc = String(b.description || '').trim();
        const hasActiveUsageDesc = /used|reached|exhaust|refresh in/i.test(rawDesc);
        // Untouched 100% buckets carry Google's rolling placeholder resetTime = serverNow + 5h/7d.
        // Do not treat an untouched 100% window as an active countdown or pace signal.
        const isIdleFull = pct >= 100 && !hasActiveUsageDesc;
        const effectiveResetIso = isIdleFull ? null : resetIso;
        buckets.push({
          id: `${gMeta.groupKey}-${wMeta.winKey}-${gIdx}-${bIdx}`,
          groupKey: gMeta.groupKey,
          groupTitle: gMeta.groupTitle,
          groupOrder: gMeta.order,
          family: gMeta.family,
          windowKey: wMeta.winKey,
          windowOrder: wMeta.order,
          label: wMeta.label,
          remainingPct: pct,
          resetAt: effectiveResetIso,
          isIdleFull,
          ...(rawDesc ? { description: rawDesc } : {}),
          tags: [],
          pace: effectiveResetIso ? computePaceTag(pct, effectiveResetIso, wMeta.winHours) : null,
        });
      });
    });
  }

  // Step 3: Also query `v1internal:retrieveUserQuota` if summary failed OR omitted Gemini group (CLI 24h / fallback)
  let rawQuotaResp = null;
  let modelBuckets = [];
  if (buckets.length === 0 || !hasGeminiGroupInSummary) {
    for (const url of [
      'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
      'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
    ]) {
      try {
        const r = await postWithRefresh(url, reqBody, 15000);
        rawQuotaResp = r;
        const list = Array.isArray(r.json?.buckets) ? r.json.buckets : [];
        if (r.ok && list.length > 0) break;
        if (r.status === 401 || r.status === 403) break;
      } catch {
        // continue
      }
    }

    const rawBuckets = Array.isArray(rawQuotaResp?.json?.buckets)
      ? rawQuotaResp.json.buckets
      : [];

    modelBuckets = rawBuckets.map((b, idx) => {
      const frac = parseGeminiQuotaFraction(b);
      const pct = geminiFractionToPct(frac);
      const resetDate = parseFlexibleDate(b.resetTime);
      const isIdleFull = pct >= 100;
      return {
        id: `raw-${idx}`,
        modelId: b.modelId || b.bucketId || `模型 #${idx + 1}`,
        tokenType: b.tokenType || '',
        remainingPct: pct,
        resetAt: !isIdleFull && resetDate ? resetDate.toISOString() : null,
      };
    });

    const extractEffort = (s) => {
      const m = String(s || '').match(/[-_\s](high|medium|med|low)$/i);
      if (!m) return null;
      const v = m[1].toLowerCase();
      if (v === 'high') return { label: 'High', tone: 'high' };
      if (v.startsWith('med')) return { label: 'Med', tone: 'med' };
      return { label: 'Low', tone: 'low' };
    };

    const existingGroupKeys = new Set(buckets.map((x) => x.groupKey));
    const poolWinMap = new Map();

    rawBuckets.forEach((b) => {
      const frac = parseGeminiQuotaFraction(b);
      const pct = geminiFractionToPct(frac);
      const resetDate = parseFlexibleDate(b.resetTime);
      const resetIso = resetDate ? resetDate.toISOString() : null;
      const gMeta = normalizeGeminiGroupMeta(b.modelId, b.bucketId);
      // Do not duplicate groups already returned cleanly by retrieveUserQuotaSummary
      if (existingGroupKeys.has(gMeta.groupKey)) return;

      const wMeta = normalizeGeminiWindowMeta(
        b.window || b.period,
        b.bucketId,
        b.modelId,
        resetDate,
        nowMs
      );
      const isIdleFull = pct >= 100;
      const effectiveResetIso = isIdleFull ? null : resetIso;
      const effort = extractEffort(b.modelId || b.bucketId);
      const key = `${gMeta.groupKey}::${wMeta.winKey}`;
      const cur = poolWinMap.get(key);
      if (!cur) {
        poolWinMap.set(key, {
          id: `${gMeta.groupKey}-${wMeta.winKey}`,
          groupKey: gMeta.groupKey,
          groupTitle: gMeta.groupTitle,
          groupOrder: gMeta.order,
          family: gMeta.family,
          windowKey: wMeta.winKey,
          windowOrder: wMeta.order,
          label: wMeta.label,
          remainingPct: pct,
          resetAt: effectiveResetIso,
          isIdleFull,
          tags: effort ? [effort] : [],
          modelCount: 1,
          pace: effectiveResetIso ? computePaceTag(pct, effectiveResetIso, wMeta.winHours) : null,
        });
      } else {
        cur.modelCount += 1;
        if (pct < cur.remainingPct) cur.remainingPct = pct;
        if (!isIdleFull) cur.isIdleFull = false;
        if (effectiveResetIso && (!cur.resetAt || new Date(effectiveResetIso) < new Date(cur.resetAt))) {
          cur.resetAt = effectiveResetIso;
        }
        if (effort && !cur.tags.some((t) => t.label === effort.label)) {
          cur.tags.push(effort);
        }
        cur.pace = cur.resetAt ? computePaceTag(cur.remainingPct, cur.resetAt, wMeta.winHours) : null;
      }
    });

    buckets.push(...poolWinMap.values());
  }

  // Optional AI Ultra / paid extra AI Credits if returned by loadCodeAssist or summary
  const creditNode =
    summaryResp?.json?.aiCredits ||
    summaryResp?.json?.credits ||
    lcaData?.aiCredits ||
    lcaData?.credits ||
    null;
  if (creditNode && typeof creditNode === 'object') {
    const rem = Number(
      creditNode.remaining ?? creditNode.balance ?? creditNode.available ?? NaN
    );
    const tot = Number(creditNode.total ?? creditNode.limit ?? creditNode.entitlement ?? 0);
    if (Number.isFinite(rem)) {
      const pct = tot > 0 ? Math.max(0, Math.min(100, Math.round((rem / tot) * 1000) / 10)) : rem > 0 ? 100 : 0;
      buckets.push({
        id: 'gemini-ai-credits',
        groupKey: 'ai-credits',
        groupTitle: 'AI Credits 附加积分',
        groupOrder: 4,
        family: 'default',
        windowKey: 'credits',
        windowOrder: 1,
        label: '可用 Credits',
        remainingPct: pct,
        remain: rem,
        total: tot > 0 ? tot : undefined,
        valueText: `${rem.toLocaleString()} cr`,
        resetAt: parseFlexibleDate(creditNode.resetTime || creditNode.resetsAt)?.toISOString() || null,
        tags: [],
      });
    }
  }

  buckets.sort((a, b) =>
    (a.groupOrder ?? 9) !== (b.groupOrder ?? 9)
      ? (a.groupOrder ?? 9) - (b.groupOrder ?? 9)
      : (a.windowOrder ?? 9) - (b.windowOrder ?? 9)
  );

  const primaryResp = summaryResp?.ok
    ? summaryResp
    : rawQuotaResp?.ok
    ? rawQuotaResp
    : rawQuotaResp || summaryResp;
  const lastStatus = primaryResp?.status || 0;
  const ms = Date.now() - t0;

  if (!primaryResp?.ok && buckets.length === 0) {
    return {
      ok: false,
      status: lastStatus,
      statusKind:
        lastStatus === 401 || lastStatus === 403
          ? 'auth_error'
          : lastStatus === 429
          ? 'rate_limited'
          : 'error',
      ms,
      checkedAt: Date.now(),
      message:
        primaryResp?.json?.error?.message ||
        `Gemini Quota 查询失败 (HTTP ${lastStatus})`,
      raw: safePrettyJson(
        { loadCodeAssist: lcaData, summary: summaryResp?.json, quota: rawQuotaResp?.json },
        primaryResp?.raw || ''
      ),
      buckets: [],
      refreshedToken,
    };
  }

  const coreBuckets = buckets.filter((b) => b.groupKey !== 'ai-credits');
  const effBuckets = coreBuckets.length > 0 ? coreBuckets : buckets;
  const geminiBuckets = effBuckets.filter(
    (b) => b.groupKey === 'gemini' || b.groupKey === 'gemini-argon'
  );
  const claudeBuckets = effBuckets.filter((b) => b.groupKey === 'claude-gpt');

  const minPct =
    effBuckets.length > 0
      ? Math.min(...effBuckets.map((b) => b.remainingPct ?? 100))
      : 100;
  const geminiRemainingPct =
    geminiBuckets.length > 0
      ? Math.min(...geminiBuckets.map((b) => b.remainingPct ?? 100))
      : null;
  const claudeRemainingPct =
    claudeBuckets.length > 0
      ? Math.min(...claudeBuckets.map((b) => b.remainingPct ?? 100))
      : null;

  // True availability check: only mark whole account 'exhausted' when all pools are 0%
  // (or when the primary Gemini pool itself is 0% and no other pool is tracked).
  const poolMins = [geminiRemainingPct, claudeRemainingPct].filter(
    (v) => typeof v === 'number'
  );
  const allPoolsExhausted =
    poolMins.length > 0 ? Math.max(...poolMins) <= 0 : minPct <= 0;
  const partialExhausted = !allPoolsExhausted && minPct <= 0;

  // Only consider active (non-idle) reset times so untouched 100% rolling placeholders never pollute countdowns
  const activeResetBuckets = effBuckets
    .filter((b) => b.resetAt && !b.isIdleFull)
    .sort((a, b) => new Date(a.resetAt) - new Date(b.resetAt));
  const nextResetIso = activeResetBuckets[0]?.resetAt || null;

  // Derive pace from the most constrained active bucket
  const bottleneckActiveBucket = [...activeResetBuckets].sort((a, b) =>
    a.remainingPct !== b.remainingPct
      ? a.remainingPct - b.remainingPct
      : new Date(a.resetAt) - new Date(b.resetAt)
  )[0] || null;

  const summaryMessage =
    geminiRemainingPct !== null &&
    claudeRemainingPct !== null &&
    geminiRemainingPct !== claudeRemainingPct
      ? `${subscription.label} · Gemini ${geminiRemainingPct}% / Claude ${claudeRemainingPct}%`
      : effBuckets.length > 0
      ? `${subscription.label} · 最低余量 ${minPct}%（${effBuckets.length} 项配额）`
      : `${subscription.label} · 连通正常`;

  return {
    ok: true,
    status: lastStatus || 200,
    statusKind: allPoolsExhausted ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: minPct,
      minRemainingPct: minPct,
      ...(geminiRemainingPct !== null ? { geminiRemainingPct } : {}),
      ...(claudeRemainingPct !== null ? { claudeRemainingPct } : {}),
      ...(partialExhausted ? { partialExhausted: true } : {}),
      remainingValue: minPct,
      totalValue: 100,
      unit: '%',
      nextResetAt: nextResetIso,
      tier: subscription.label,
      subscription,
      pace: bottleneckActiveBucket?.pace || null,
    },
    buckets,
    modelBuckets,
    refreshedToken,
    discoveredProjectId: projectId || undefined,
    message: summaryMessage,
    raw: safePrettyJson(
      {
        tier: subscription,
        projectId: projectId || null,
        sourceHost: summarySourceHost || (rawQuotaResp?.ok ? 'daily-cloudcode-pa' : null),
        summary: summaryResp?.json || null,
        quota: rawQuotaResp?.json || null,
      },
      primaryResp?.raw || ''
    ),
  };
}

/* ================= 3. GEMINI AI STUDIO API KEY ================= */
async function probeGeminiApiKey(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const apiKey = (cfg.apiKey || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 Gemini API Key (AIza...)',
      buckets: [],
    };
  }

  const base = (
    cfg.baseUrl || 'https://generativelanguage.googleapis.com'
  ).replace(/\/+$/, '');
  const resp = await smartFetch(
    `${base}/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    { method: 'GET', timeoutMs: 15000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind:
        resp.status === 429
          ? 'rate_limited'
          : [400, 401, 403].includes(resp.status)
          ? 'auth_error'
          : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.error?.message || `HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const models = Array.isArray(json?.models) ? json.models : [];
  const geminiModels = models.filter((m) => /gemini/i.test(m.name || ''));

  let probeStatus = resp.status;
  let quotaLimited = false;
  try {
    const ctResp = await smartFetch(
      `${base}/v1beta/models/gemini-2.5-flash:countTokens?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }] }),
        timeoutMs: 10000,
      },
      proxyUrl
    );
    probeStatus = ctResp.status;
    if (ctResp.status === 429) quotaLimited = true;
  } catch {
    // ignore
  }

  return {
    ok: !quotaLimited,
    status: probeStatus,
    statusKind: quotaLimited ? 'rate_limited' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: quotaLimited ? 0 : 100,
      remainingValue: geminiModels.length,
      totalValue: models.length,
      unit: '模型可用',
      tier: cfg.tier || 'AI Studio Key',
    },
    buckets: [
      {
        id: 'gemini-key-status',
        label: quotaLimited
          ? '已触发 429 配额限流'
          : `API Key 正常 (${geminiModels.length} 个 Gemini 模型)`,
        remainingPct: quotaLimited ? 0 : 100,
      },
    ],
    message: quotaLimited
      ? '当前 Key 已触发 429 RESOURCE_EXHAUSTED 限流'
      : `Key 正常 · ${geminiModels.length} 个 Gemini 模型可用 (${ms}ms)`,
    raw: safePrettyJson(
      {
        totalModels: models.length,
        sampleModels: geminiModels.slice(0, 12).map((m) => m.name),
      },
      rawText
    ),
  };
}

/* ================= 4. CLAUDE CODE / CLAUDE PRO & MAX OAUTH ================= */
async function probeClaudeOAuth(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const token = (cfg.accessToken || '').trim();
  if (!token) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 Claude OAuth Access Token（可粘贴 ~/.claude/.credentials.json）',
      buckets: [],
    };
  }

  const resp = await smartFetch(
    'https://api.anthropic.com/api/oauth/usage',
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'claude-code/2.1.0',
        Accept: 'application/json',
      },
      timeoutMs: 15000,
    },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind:
        resp.status === 401 || resp.status === 403
          ? 'auth_error'
          : resp.status === 429
          ? 'rate_limited'
          : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.error?.message || `Claude Usage HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const windowDefs = [
    { key: 'five_hour', label: '5 小时滚动窗口 (5h)', hours: 5 },
    { key: 'seven_day', label: '7 天全局周窗口 (7d)', hours: 168 },
    { key: 'seven_day_sonnet', label: '7 天 Sonnet 专享', hours: 168 },
    { key: 'seven_day_opus', label: '7 天 Opus 专享', hours: 168 },
  ];

  const buckets = [];
  for (const w of windowDefs) {
    const node = json?.[w.key];
    if (node && typeof node.utilization === 'number') {
      const rem = Math.max(
        0,
        Math.min(100, Math.round((100 - node.utilization) * 10) / 10)
      );
      const resetDate = parseFlexibleDate(node.resets_at);
      const resetIso = resetDate ? resetDate.toISOString() : null;
      buckets.push({
        id: `claude-${w.key}`,
        label: w.label,
        remainingPct: rem,
        resetAt: resetIso,
        pace: computePaceTag(rem, resetIso, w.hours),
      });
    }
  }

  if (json?.extra_usage?.is_enabled && json.extra_usage.monthly_limit) {
    const limit = Number(json.extra_usage.monthly_limit);
    const used = Number(json.extra_usage.used_credits || 0);
    const rem = Math.max(0, limit - used);
    const pct = limit > 0 ? Math.round((rem / limit) * 1000) / 10 : 100;
    buckets.push({
      id: 'claude-extra',
      label: 'Extra Usage 附加额度',
      remainingPct: pct,
      remain: Number(rem.toFixed(2)),
      total: limit,
    });
  }

  const primary = buckets[0];
  const minPct =
    buckets.length > 0
      ? Math.min(...buckets.map((b) => b.remainingPct ?? 100))
      : 100;

  return {
    ok: true,
    status: resp.status,
    statusKind: minPct <= 0 ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: primary ? primary.remainingPct : 100,
      minRemainingPct: minPct,
      remainingValue: primary ? primary.remainingPct : 100,
      totalValue: 100,
      unit: '%',
      nextResetAt: primary?.resetAt || null,
      tier: cfg.tier || 'Claude OAuth',
      pace: primary?.pace || null,
    },
    buckets,
    message: primary
      ? `5h 余量 ${primary.remainingPct}% · 最低桶 ${minPct}%`
      : 'Claude OAuth 连通正常',
    raw: safePrettyJson(json, rawText),
  };
}

/* ================= 5. CHATGPT PLUS/PRO & CODEX OAUTH ================= */
async function probeCodexOAuth(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const token = (cfg.accessToken || '').trim();
  if (!token) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 ChatGPT / Codex Access Token（可粘贴 ~/.codex/auth.json）',
      buckets: [],
    };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'User-Agent': 'codex-cli/0.1.0',
  };
  if (cfg.accountId) headers['ChatGPT-Account-Id'] = String(cfg.accountId).trim();

  const resp = await smartFetch(
    'https://chatgpt.com/backend-api/wham/usage',
    { method: 'GET', headers, timeoutMs: 15000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind:
        resp.status === 401 || resp.status === 403
          ? 'auth_error'
          : resp.status === 429
          ? 'rate_limited'
          : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.detail || `Codex Usage HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const buckets = [];
  const rl = json?.rate_limit || {};
  if (rl.primary_window) {
    const used = Number(rl.primary_window.used_percent ?? 0);
    const rem = Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10));
    const resetDate = parseFlexibleDate(rl.primary_window.reset_at);
    const resetIso = resetDate ? resetDate.toISOString() : null;
    buckets.push({
      id: 'codex-5h',
      label: '5 小时主窗口 (5h)',
      remainingPct: rem,
      resetAt: resetIso,
      pace: computePaceTag(rem, resetIso, 5),
    });
  }
  if (rl.secondary_window) {
    const used = Number(rl.secondary_window.used_percent ?? 0);
    const rem = Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10));
    const resetDate = parseFlexibleDate(rl.secondary_window.reset_at);
    const resetIso = resetDate ? resetDate.toISOString() : null;
    buckets.push({
      id: 'codex-7d',
      label: '7 天周窗口 (7d)',
      remainingPct: rem,
      resetAt: resetIso,
      pace: computePaceTag(rem, resetIso, 168),
    });
  }
  if (json?.credits?.has_credits && json.credits.balance !== undefined) {
    buckets.push({
      id: 'codex-credits',
      label: `附加 Credits ($${Number(json.credits.balance).toFixed(2)})`,
      remainingPct: Number(json.credits.balance) > 0 ? 100 : 0,
    });
  }

  const primary = buckets[0];
  const minPct =
    buckets.length > 0
      ? Math.min(...buckets.map((b) => b.remainingPct ?? 100))
      : 100;

  return {
    ok: true,
    status: resp.status,
    statusKind: rl.limit_reached || minPct <= 0 ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: primary ? primary.remainingPct : 100,
      minRemainingPct: minPct,
      remainingValue: primary ? primary.remainingPct : 100,
      totalValue: 100,
      unit: '%',
      nextResetAt: primary?.resetAt || null,
      tier: json?.plan_type ? `ChatGPT ${json.plan_type}` : 'Codex',
      pace: primary?.pace || null,
    },
    buckets,
    message: primary
      ? `5h 余量 ${primary.remainingPct}% · 计划 ${json?.plan_type || 'Plus/Pro'}`
      : 'Codex 连通正常',
    raw: safePrettyJson(json, rawText),
  };
}

/* ================= 6. GITHUB COPILOT ================= */
async function probeCopilot(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const token = (cfg.accessToken || cfg.apiKey || '').trim();
  if (!token) {
    return {
      ok: false,
      status: 0,
      statusKind: 'auth_error',
      ms: 0,
      checkedAt: Date.now(),
      message: '缺少 GitHub OAuth Token (gho_... / ghu_...)',
      buckets: [],
    };
  }

  const resp = await smartFetch(
    'https://api.github.com/copilot_internal/user',
    {
      method: 'GET',
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/json',
        'Editor-Version': 'vscode/1.98.0',
        'Editor-Plugin-Version': 'copilot-chat/0.25.0',
        'User-Agent': 'GitHubCopilotChat/0.25.0',
      },
      timeoutMs: 12000,
    },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind: resp.status === 401 ? 'auth_error' : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.message || `Copilot HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const resetDate = parseFlexibleDate(json?.quota_reset_date);
  const resetIso = resetDate ? resetDate.toISOString() : null;
  const snaps = json?.quota_snapshots || {};
  const buckets = [];

  for (const [key, title] of [
    ['premium_interactions', 'Premium 高级请求'],
    ['chat', 'Copilot Chat'],
    ['completions', '代码补全'],
  ]) {
    const s = snaps[key];
    if (!s) continue;
    const pct = s.unlimited
      ? 100
      : typeof s.percent_remaining === 'number'
      ? Math.round(s.percent_remaining * 10) / 10
      : 100;
    buckets.push({
      id: `cp-${key}`,
      label: s.unlimited ? `${title} (无限)` : title,
      remainingPct: pct,
      remain: s.unlimited ? undefined : s.remaining,
      total: s.unlimited ? undefined : s.entitlement,
      resetAt: resetIso,
    });
  }

  const primary = buckets[0];
  return {
    ok: true,
    status: resp.status,
    statusKind:
      primary && primary.remainingPct <= 0 ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: primary ? primary.remainingPct : 100,
      remainingValue: primary ? primary.remainingPct : 100,
      totalValue: 100,
      unit: '%',
      nextResetAt: resetIso,
      tier: json?.copilot_plan || 'Copilot',
    },
    buckets,
    message: primary
      ? `高级请求余量 ${primary.remainingPct}%`
      : 'Copilot 状态正常',
    raw: safePrettyJson(json, rawText),
  };
}

/* ================= 7. MAGPIE GATEWAY & WORKBUDDY-MANAGER POOL SYNC ================= */
async function probeMagpie(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const base = (cfg.baseUrl || 'http://127.0.0.1:3425').replace(/\/+$/, '');
  const url = base.endsWith('/quotas') ? base : `${base}/v1/magpie/quotas`;
  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

  const resp = await smartFetch(
    url,
    { method: 'GET', headers, timeoutMs: 12000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind: resp.status === 401 ? 'auth_error' : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.error || `Magpie 查询失败 (HTTP ${resp.status})`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const list = Array.isArray(json)
    ? json
    : Array.isArray(json?.quotas)
    ? json.quotas
    : Array.isArray(json?.data)
    ? json.data
    : [];

  const buckets = [];
  let primaryBalanceStr = '';
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const displayName = item.name
      ? item.provider && item.provider !== item.name
        ? `${item.name} (${item.provider})`
        : item.name
      : item.provider || item.account || `Provider #${i + 1}`;
    const lastBadge = item.last ? ' · 最近路由' : '';
    const windows = Array.isArray(item.windows) ? item.windows : [];
    if (windows.length > 0) {
      windows.forEach((w, wIdx) => {
        const pct =
          typeof w.remaining_percent === 'number'
            ? w.remaining_percent
            : typeof w.remainingPercent === 'number'
            ? w.remainingPercent
            : typeof w.used_percent === 'number'
            ? Math.max(0, 100 - w.used_percent)
            : typeof w.remainingFraction === 'number'
            ? w.remainingFraction * 100
            : 100;
        const rPct = Math.round(pct * 10) / 10;
        const resetIso = w.reset_at || w.resetAt || w.resetTime || null;
        buckets.push({
          id: `mg-${i}-${wIdx}`,
          label: `${displayName} · ${w.name || w.window || `W${wIdx + 1}`}${lastBadge}`,
          remainingPct: rPct,
          resetAt: resetIso,
          pace: computePaceTag(rPct, resetIso),
        });
      });
    } else {
      const balStr =
        item.balance !== undefined && item.balance !== null
          ? String(item.balance)
          : '';
      if (!primaryBalanceStr && balStr) primaryBalanceStr = balStr;
      const pct =
        typeof item.remaining_percent === 'number'
          ? item.remaining_percent
          : typeof item.remainingPercent === 'number'
          ? item.remainingPercent
          : typeof item.remainingFraction === 'number'
          ? item.remainingFraction * 100
          : balStr && /^[-]?\$?0(\.0+)?$/.test(balStr.trim())
          ? 0
          : 100;
      buckets.push({
        id: `mg-${i}`,
        label: balStr
          ? `${displayName}${lastBadge} · 余额 ${balStr}`
          : `${displayName}${lastBadge}`,
        remainingPct: Math.round(pct * 10) / 10,
        valueText: balStr || undefined,
        resetAt: item.reset_at || item.resetAt || item.resetTime || null,
      });
    }
  }

  const validPcts = buckets
    .map((b) => b.remainingPct)
    .filter((v) => typeof v === 'number');
  const avgPct =
    validPcts.length > 0
      ? Math.round(
          (validPcts.reduce((a, b) => a + b, 0) / validPcts.length) * 10
        ) / 10
      : 100;

  return {
    ok: true,
    status: resp.status,
    statusKind: 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: avgPct,
      displayText: primaryBalanceStr && list.length === 1 ? primaryBalanceStr : '',
      remainingValue: list.length,
      totalValue: list.length,
      unit: '子渠道',
      tier: 'Magpie',
    },
    buckets,
    message: `已同步 Magpie ${list.length} 个供应商 / ${buckets.length} 个窗口`,
    raw: safePrettyJson(json, rawText),
  };
}

async function probeMagpieUsage(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const base = (cfg.baseUrl || 'http://127.0.0.1:3425')
    .replace(/\/v1\/magpie\/quotas$/i, '')
    .replace(/\/+$/, '');
  const period = ['today', '7d', '30d', 'all'].includes(cfg.period)
    ? cfg.period
    : '30d';
  const url = `${base}/v1/magpie/usage?period=${encodeURIComponent(period)}`;
  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

  const resp = await smartFetch(
    url,
    { method: 'GET', headers, timeoutMs: 12000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  if (!resp.ok || !json) {
    return {
      ok: false,
      status: resp.status,
      ms,
      message: json?.error?.message || `无法拉取 Magpie Usage (HTTP ${resp.status})`,
    };
  }
  return {
    ok: true,
    status: resp.status,
    ms,
    usage: json,
  };
}

async function probeMagpieRequests(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const base = (cfg.baseUrl || 'http://127.0.0.1:3425')
    .replace(/\/v1\/magpie\/(quotas|usage|usage\/requests)$/i, '')
    .replace(/\/+$/, '');
  const params = new URLSearchParams();
  const period = ['today', '7d', '30d', 'all'].includes(cfg.period)
    ? cfg.period
    : '30d';
  params.set('period', period);
  params.set('limit', String(Math.min(200, Math.max(10, Number(cfg.limit || 50)))));
  params.set('offset', String(Math.max(0, Number(cfg.offset || 0))));
  if (cfg.agent) params.set('agent', String(cfg.agent));
  if (cfg.providerFilter) params.set('provider', String(cfg.providerFilter));
  if (cfg.account) params.set('account', String(cfg.account));
  if (cfg.q) params.set('q', String(cfg.q));
  if (cfg.failed) params.set('failed', '1');
  if (cfg.retried) params.set('retried', '1');

  const url = `${base}/v1/magpie/usage/requests?${params.toString()}`;
  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

  const resp = await smartFetch(
    url,
    { method: 'GET', headers, timeoutMs: 12000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  if (!resp.ok || !json) {
    return {
      ok: false,
      status: resp.status,
      ms,
      message: json?.error?.message || `无法拉取 Magpie 请求日志 (HTTP ${resp.status})`,
    };
  }
  return {
    ok: true,
    status: resp.status,
    ms,
    data: json,
  };
}

async function probeMagpieQuotasHistory(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const base = (cfg.baseUrl || 'http://127.0.0.1:3425')
    .replace(/\/v1\/magpie\/(quotas\/history|quotas|usage|usage\/requests)$/i, '')
    .replace(/\/+$/, '');
  const days = Number(cfg.days || 0);
  const qs = days > 0 ? `?days=${Math.min(365, Math.max(1, Math.round(days)))}` : '';
  const url = `${base}/v1/magpie/quotas/history${qs}`;
  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

  const resp = await smartFetch(
    url,
    { method: 'GET', headers, timeoutMs: 12000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  if (!resp.ok || !json) {
    return {
      ok: false,
      status: resp.status,
      ms,
      message:
        json?.error?.message || `无法拉取 Magpie 历史额度曲线 (HTTP ${resp.status})`,
    };
  }
  return {
    ok: true,
    status: resp.status,
    ms,
    data: Array.isArray(json?.data) ? json.data : [],
  };
}

async function probeWbPanel(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const base = (cfg.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 0,
      statusKind: 'error',
      ms: 0,
      checkedAt: Date.now(),
      message: '请填写 WorkBuddy-Manager 或 workbuddy2api 面板地址',
      buckets: [],
    };
  }

  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;

  // Optional login to workbuddy-manager if username & password provided
  if (cfg.username && cfg.password) {
    const loginResp = await smartFetch(
      `${base}/api/login`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          username: cfg.username.trim(),
          password: cfg.password,
        }),
        timeoutMs: 12000,
      },
      proxyUrl
    );
    if (!loginResp.ok) {
      return {
        ok: false,
        status: loginResp.status,
        statusKind: 'auth_error',
        ms: Date.now() - t0,
        checkedAt: Date.now(),
        message: `WorkBuddy 面板登录失败 (HTTP ${loginResp.status})`,
        buckets: [],
      };
    }
    const setCookie = loginResp.headers.get('set-cookie');
    if (setCookie) {
      headers.Cookie = setCookie
        .split(/,(?=[^;]+=[^;]+)/)
        .map((c) => c.split(';')[0].trim())
        .join('; ');
    }
  }

  // Try /api/accounts (workbuddy-manager) or /status (workbuddy2api)
  const targetUrl = base.endsWith('/status') || base.endsWith('/accounts')
    ? base
    : cfg.username
    ? `${base}/api/accounts`
    : `${base}/status`;

  const resp = await smartFetch(
    targetUrl,
    { method: 'GET', headers, timeoutMs: 15000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind: resp.status === 401 ? 'auth_error' : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.detail || json?.error || `HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  const list = Array.isArray(json?.accounts)
    ? json.accounts
    : Array.isArray(json?.pool)
    ? json.pool
    : Array.isArray(json)
    ? json
    : [];

  let sumRemain = 0;
  const buckets = list.map((a, idx) => {
    const rem = Number(a.credits ?? a.remain ?? a.balance ?? 0);
    const size = Number(a.size ?? a.total ?? 0);
    sumRemain += Math.max(0, rem);
    const pct =
      size > 0
        ? Math.round((rem / size) * 1000) / 10
        : rem > 0
        ? 100
        : 0;
    return {
      id: `wbp-${idx}`,
      label: `${a.nickname || a.note || a.uid || `#${idx + 1}`}${
        a.checked_in_today ? ' · 已签' : ''
      }`,
      remainingPct: pct,
      remain: rem,
      total: size || undefined,
    };
  });

  return {
    ok: true,
    status: resp.status,
    statusKind: list.length > 0 && sumRemain <= 0 ? 'exhausted' : 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: 100,
      remainingValue: sumRemain,
      totalValue: 0,
      unit: '积分',
      tier: `账号池 (${list.length})`,
    },
    buckets,
    message: `已同步面板 ${list.length} 个账号 · 合计 ${sumRemain.toLocaleString()} 积分`,
    raw: safePrettyJson(json, rawText),
  };
}

/* ================= 8. API BALANCE PLATFORMS ================= */
async function probeBalanceGateway(cfg, proxyUrl = '') {
  const t0 = Date.now();
  const subtype = cfg.subtype || 'deepseek';
  const apiKey = (cfg.apiKey || '').trim();

  if (subtype === 'deepseek') {
    const resp = await smartFetch(
      'https://api.deepseek.com/user/balance',
      {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        timeoutMs: 12000,
      },
      proxyUrl
    );
    const rawText = await resp.text();
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      // ignore
    }
    const ms = Date.now() - t0;
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        statusKind: resp.status === 401 ? 'auth_error' : 'error',
        ms,
        checkedAt: Date.now(),
        message: json?.error?.message || `HTTP ${resp.status}`,
        raw: safePrettyJson(json, rawText),
        buckets: [],
      };
    }
    const infos = Array.isArray(json?.balance_infos) ? json.balance_infos : [];
    const primary = infos[0] || {};
    const total = Number(primary.total_balance || 0);
    const currency = primary.currency || 'CNY';
    return {
      ok: true,
      status: resp.status,
      statusKind: total <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: total > 0 ? 100 : 0,
        remainingValue: total,
        totalValue: total,
        unit: currency,
        tier: 'DeepSeek',
      },
      buckets: infos.map((b, i) => ({
        id: `ds-${i}`,
        label: `${b.currency} (赠:${b.granted_balance} / 充:${b.topped_up_balance})`,
        remainingPct: Number(b.total_balance) > 0 ? 100 : 0,
        remain: Number(b.total_balance),
      })),
      message: `可用余额 ${total} ${currency}`,
      raw: safePrettyJson(json, rawText),
    };
  }

  if (subtype === 'moonshot') {
    const resp = await smartFetch(
      'https://api.moonshot.cn/v1/users/me/balance',
      {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        timeoutMs: 12000,
      },
      proxyUrl
    );
    const rawText = await resp.text();
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      // ignore
    }
    const ms = Date.now() - t0;
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        statusKind: resp.status === 401 ? 'auth_error' : 'error',
        ms,
        checkedAt: Date.now(),
        message: json?.error?.message || `HTTP ${resp.status}`,
        raw: safePrettyJson(json, rawText),
        buckets: [],
      };
    }
    const d = json?.data || {};
    const avail = Number(d.available_balance ?? 0);
    return {
      ok: true,
      status: resp.status,
      statusKind: avail <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: avail > 0 ? 100 : 0,
        remainingValue: Number(avail.toFixed(2)),
        totalValue: 0,
        unit: 'CNY',
        tier: 'Moonshot Kimi',
      },
      buckets: [
        {
          id: 'kimi-bal',
          label: `现金 ¥${d.cash_balance ?? 0} · 代金券 ¥${d.voucher_balance ?? 0}`,
          remainingPct: avail > 0 ? 100 : 0,
          remain: Number(avail.toFixed(2)),
        },
      ],
      message: `可用余额 ¥${avail.toFixed(2)}`,
      raw: safePrettyJson(json, rawText),
    };
  }

  if (subtype === 'siliconflow') {
    const resp = await smartFetch(
      'https://api.siliconflow.cn/v1/user/info',
      {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        timeoutMs: 12000,
      },
      proxyUrl
    );
    const rawText = await resp.text();
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      // ignore
    }
    const ms = Date.now() - t0;
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        statusKind: resp.status === 401 ? 'auth_error' : 'error',
        ms,
        checkedAt: Date.now(),
        message: json?.message || `HTTP ${resp.status}`,
        raw: safePrettyJson(json, rawText),
        buckets: [],
      };
    }
    const d = json?.data || {};
    const total = Number(d.totalBalance ?? d.balance ?? 0);
    return {
      ok: true,
      status: resp.status,
      statusKind: total <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: total > 0 ? 100 : 0,
        remainingValue: Number(total.toFixed(2)),
        totalValue: 0,
        unit: 'CNY',
        tier: 'SiliconFlow',
      },
      buckets: [
        {
          id: 'sf-bal',
          label: `充值 ¥${d.chargeBalance ?? 0} · 赠送 ¥${d.balance ?? 0}`,
          remainingPct: total > 0 ? 100 : 0,
          remain: Number(total.toFixed(2)),
        },
      ],
      message: `总余额 ¥${total.toFixed(2)}`,
      raw: safePrettyJson(json, rawText),
    };
  }

  if (subtype === 'openrouter') {
    const resp = await smartFetch(
      'https://openrouter.ai/api/v1/key',
      {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        timeoutMs: 12000,
      },
      proxyUrl
    );
    const rawText = await resp.text();
    let json = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      // ignore
    }
    const ms = Date.now() - t0;
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        statusKind: resp.status === 401 ? 'auth_error' : 'error',
        ms,
        checkedAt: Date.now(),
        message: json?.error?.message || `HTTP ${resp.status}`,
        raw: safePrettyJson(json, rawText),
        buckets: [],
      };
    }
    const d = json?.data || {};
    const limit = typeof d.limit === 'number' ? d.limit : null;
    const usage = typeof d.usage === 'number' ? d.usage : 0;
    const remain =
      typeof d.limit_remaining === 'number' ? d.limit_remaining : null;
    const pct =
      limit && limit > 0 && remain !== null
        ? Math.max(0, Math.min(100, Math.round((remain / limit) * 1000) / 10))
        : 100;
    return {
      ok: true,
      status: resp.status,
      statusKind: remain !== null && remain <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: pct,
        remainingValue:
          remain !== null
            ? Number(remain.toFixed(4))
            : Number(usage.toFixed(4)),
        usedValue: Number(usage.toFixed(4)),
        totalValue: limit,
        unit: 'USD',
        tier: d.is_free_tier ? 'Free Tier' : 'Paid',
      },
      buckets: [
        {
          id: 'or-main',
          label: limit
            ? `额度上限 $${limit} (已用 $${usage.toFixed(3)})`
            : `已消费 $${usage.toFixed(4)}`,
          remainingPct: pct,
          remain: remain ?? undefined,
          used: usage,
          total: limit ?? undefined,
        },
      ],
      message:
        remain !== null
          ? `剩余 $${remain.toFixed(3)} / $${limit}`
          : `已用 $${usage.toFixed(4)} (无限额)`,
      raw: safePrettyJson(json, rawText),
    };
  }

  const base = (cfg.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 0,
      statusKind: 'error',
      ms: 0,
      checkedAt: Date.now(),
      message: '请填写网关 Base URL',
      buckets: [],
    };
  }

  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  if (subtype === 'newapi') {
    const cleanBase = base.replace(/\/v1$/i, '');
    const [subRes, useRes] = await Promise.all([
      smartFetch(
        `${cleanBase}/v1/dashboard/billing/subscription`,
        { headers, timeoutMs: 12000 },
        proxyUrl
      ),
      smartFetch(
        `${cleanBase}/v1/dashboard/billing/usage`,
        { headers, timeoutMs: 12000 },
        proxyUrl
      ),
    ]);
    const subText = await subRes.text();
    const useText = await useRes.text();
    let subJson = null;
    let useJson = null;
    try {
      subJson = JSON.parse(subText);
    } catch {
      // ignore
    }
    try {
      useJson = JSON.parse(useText);
    } catch {
      // ignore
    }
    const ms = Date.now() - t0;
    if (!subRes.ok) {
      return {
        ok: false,
        status: subRes.status,
        statusKind: subRes.status === 401 ? 'auth_error' : 'error',
        ms,
        checkedAt: Date.now(),
        message: subJson?.error?.message || `HTTP ${subRes.status}`,
        raw: safePrettyJson(subJson, subText),
        buckets: [],
      };
    }
    const total = Number(
      subJson?.hard_limit_usd ?? subJson?.system_hard_limit_usd ?? 0
    );
    const used = Number(useJson?.total_usage ?? 0) / 100;
    const remain = Math.max(0, total - used);
    const pct = total > 0 ? Math.round((remain / total) * 1000) / 10 : 100;
    return {
      ok: true,
      status: subRes.status,
      statusKind: total > 0 && remain <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: pct,
        remainingValue: Number(remain.toFixed(3)),
        usedValue: Number(used.toFixed(3)),
        totalValue: Number(total.toFixed(3)),
        unit: 'USD',
        tier: 'OneAPI / NewAPI',
      },
      buckets: [
        {
          id: 'newapi-quota',
          label: `总配额 $${total.toFixed(2)} · 已用 $${used.toFixed(3)}`,
          remainingPct: pct,
          remain: Number(remain.toFixed(3)),
          used: Number(used.toFixed(3)),
          total: Number(total.toFixed(3)),
        },
      ],
      message: `剩余 $${remain.toFixed(3)} / $${total.toFixed(2)}`,
      raw: safePrettyJson({ subscription: subJson, usage: useJson }, subText),
    };
  }

  // Generic Custom JSON URL
  const resp = await smartFetch(
    base,
    { method: 'GET', headers, timeoutMs: 12000 },
    proxyUrl
  );
  const rawText = await resp.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      statusKind: resp.status === 401 ? 'auth_error' : 'error',
      ms,
      checkedAt: Date.now(),
      message: json?.error || `HTTP ${resp.status}`,
      raw: safePrettyJson(json, rawText),
      buckets: [],
    };
  }

  if (
    json?.service === 'workbuddy' &&
    json?.total &&
    Array.isArray(json?.accounts)
  ) {
    const t = json.total;
    const pct = t.size > 0 ? Math.round((t.remain / t.size) * 1000) / 10 : 100;
    return {
      ok: true,
      status: resp.status,
      statusKind: t.remain <= 0 ? 'exhausted' : 'ok',
      ms,
      checkedAt: Date.now(),
      summary: {
        remainingPct: pct,
        remainingValue: t.remain,
        usedValue: t.used,
        totalValue: t.size,
        unit: '积分',
        tier: `WorkBuddy 池 (${t.ok}/${t.accounts})`,
      },
      buckets: json.accounts.map((a, idx) => ({
        id: `wb-pool-${idx}`,
        label: a.nickname || a.uid || `账号 #${idx + 1}`,
        remainingPct:
          a.size > 0
            ? Math.round(((a.remain || 0) / a.size) * 1000) / 10
            : a.ok
            ? 100
            : 0,
        remain: a.remain ?? 0,
        total: a.size ?? 0,
      })),
      message: `聚合池剩余 ${Number(t.remain).toLocaleString()} / ${Number(
        t.size
      ).toLocaleString()}`,
      raw: safePrettyJson(json, rawText),
    };
  }

  const remain = Number(json?.remain ?? json?.remaining ?? json?.balance ?? 0);
  const total = Number(json?.total ?? json?.size ?? json?.limit ?? 0);
  const pct =
    typeof json?.remainingPct === 'number'
      ? json.remainingPct
      : total > 0
      ? Math.round((remain / total) * 1000) / 10
      : 100;

  return {
    ok: true,
    status: resp.status,
    statusKind: 'ok',
    ms,
    checkedAt: Date.now(),
    summary: {
      remainingPct: pct,
      remainingValue: remain,
      totalValue: total || remain,
      unit: json?.unit || '额度',
      tier: 'Custom JSON',
    },
    buckets: [
      { id: 'custom-main', label: '自定义 JSON 端点', remainingPct: pct, remain, total },
    ],
    message: `接口响应正常 (${ms}ms)`,
    raw: safePrettyJson(json, rawText),
  };
}

/* ================= EXPLICIT GEMINI OAUTH PRE-REFRESH ================= */
async function refreshGeminiOAuthExplicit(cfg = {}, proxyUrl = '') {
  const t0 = Date.now();
  const refreshToken = String(cfg.refreshToken || '').trim();
  const clientId = String(cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID || '').trim();
  if (!refreshToken) {
    return {
      ok: false,
      status: 400,
      statusKind: 'auth_error',
      ms: Date.now() - t0,
      checkedAt: Date.now(),
      message: '缺少 Refresh Token，无法自动续期（需重新 OAuth 登录）',
    };
  }
  if (!clientId) {
    return {
      ok: false,
      status: 400,
      statusKind: 'auth_error',
      ms: Date.now() - t0,
      checkedAt: Date.now(),
      message: '缺少 OAuth Client ID，无法刷新 Token',
    };
  }
  try {
    const refreshed = await refreshGoogleOAuthToken(cfg, proxyUrl);
    if (!refreshed?.accessToken) {
      return {
        ok: false,
        status: 401,
        statusKind: 'auth_error',
        ms: Date.now() - t0,
        checkedAt: Date.now(),
        message: 'Google OAuth 续期返回为空，请重新授权',
      };
    }
    return {
      ok: true,
      status: 200,
      statusKind: 'ok',
      ms: Date.now() - t0,
      checkedAt: Date.now(),
      refreshedToken: refreshed,
      message: `OAuth 预续期成功（有效期至 ${
        refreshed.expiresAt
          ? new Date(refreshed.expiresAt).toLocaleTimeString()
          : '约 1 小时后'
      }）`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 401,
      statusKind: 'auth_error',
      ms: Date.now() - t0,
      checkedAt: Date.now(),
      message: `OAuth 续期失败：${err?.message || String(err)}`,
    };
  }
}

/* ================= LIVE INFERENCE / TTFT CONNECTIVITY PROBE ================= */
async function probeLiveLatency(provider, cfg = {}, proxyUrl = '') {
  const t0 = Date.now();
  try {
    // 1. Gemini AI Studio API Key — real tiny generation to verify real availability & TTFT (catches hidden 429!)
    if (provider === 'gemini-apikey') {
      const apiKey = String(cfg.apiKey || '').trim();
      if (!apiKey) {
        return { ok: false, status: 400, ttftMs: 0, totalMs: 0, testedAt: Date.now(), message: '缺少 API Key' };
      }
      const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
      let lastRes = null;
      for (const model of models) {
        const mt0 = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const resp = await smartFetch(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Reply OK' }] }],
              generationConfig: { maxOutputTokens: 4, temperature: 0 },
            }),
            timeoutMs: 15000,
          },
          proxyUrl
        );
        const elapsed = Date.now() - mt0;
        const txt = await resp.text();
        if (resp.ok) {
          return {
            ok: true,
            status: resp.status,
            ttftMs: elapsed,
            totalMs: elapsed,
            model,
            testedAt: Date.now(),
            message: `真实推理通过 (${model} · ${elapsed}ms)`,
          };
        }
        lastRes = { status: resp.status, elapsed, model, txt };
        if (resp.status === 401 || resp.status === 403 || resp.status === 429) break;
      }
      return {
        ok: false,
        status: lastRes?.status || 500,
        ttftMs: lastRes?.elapsed || Date.now() - t0,
        totalMs: Date.now() - t0,
        model: lastRes?.model || 'gemini-2.5-flash',
        testedAt: Date.now(),
        message:
          lastRes?.status === 429
            ? `429 实测触发限流 (${lastRes.elapsed}ms)`
            : `HTTP ${lastRes?.status || 500} 实测异常 (${lastRes?.elapsed || 0}ms)`,
      };
    }

    // 2. Gemini OAuth — live loadCodeAssist latency & token validity probe
    if (provider === 'gemini-oauth') {
      let token = String(cfg.accessToken || '').trim();
      let refreshedToken = null;
      if (!token && cfg.refreshToken && (cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID)) {
        refreshedToken = await refreshGoogleOAuthToken(cfg, proxyUrl);
        token = refreshedToken?.accessToken || '';
      }
      if (!token) {
        return { ok: false, status: 401, ttftMs: 0, totalMs: 0, testedAt: Date.now(), message: '缺少 Access Token' };
      }
      const rt0 = Date.now();
      const resp = await smartFetch(
        'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'User-Agent': getGeminiOAuthUserAgent(),
          },
          body: JSON.stringify({
            metadata: {
              ideType: 'ANTIGRAVITY',
            },
          }),
          timeoutMs: 12000,
        },
        proxyUrl
      );
      const elapsed = Date.now() - rt0;
      return {
        ok: resp.ok,
        status: resp.status,
        ttftMs: elapsed,
        totalMs: elapsed,
        model: 'Code Assist',
        refreshedToken,
        testedAt: Date.now(),
        message: resp.ok
          ? `Code Assist 实测连通 (${elapsed}ms)`
          : resp.status === 429
          ? `429 实测限流 (${elapsed}ms)`
          : `HTTP ${resp.status} 实测失败 (${elapsed}ms)`,
      };
    }

    // 3. Gateway Balance (OpenAI-compatible / DeepSeek / Moonshot / SiliconFlow / OpenRouter / NewAPI)
    if (provider === 'gateway-balance') {
      const apiKey = String(cfg.apiKey || '').trim();
      const subtype = cfg.subtype || 'deepseek';
      const baseMap = {
        deepseek: 'https://api.deepseek.com/v1',
        moonshot: 'https://api.moonshot.cn/v1',
        siliconflow: 'https://api.siliconflow.cn/v1',
        openrouter: 'https://openrouter.ai/api/v1',
      };
      let baseUrl = String(cfg.baseUrl || baseMap[subtype] || '').trim().replace(/\/+$/, '');
      if (!baseUrl) {
        return { ok: false, status: 400, ttftMs: 0, totalMs: 0, testedAt: Date.now(), message: '缺少端点 URL' };
      }
      if (!/\/v\d+$/i.test(baseUrl) && subtype !== 'custom') baseUrl = `${baseUrl}/v1`;
      const target = subtype === 'custom' ? baseUrl : `${baseUrl}/models`;
      const rt0 = Date.now();
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      const resp = await smartFetch(target, { method: 'GET', headers, timeoutMs: 12000 }, proxyUrl);
      const elapsed = Date.now() - rt0;
      return {
        ok: resp.ok,
        status: resp.status,
        ttftMs: elapsed,
        totalMs: elapsed,
        model: subtype,
        testedAt: Date.now(),
        message: resp.ok
          ? `网关接口实测正常 (${elapsed}ms)`
          : `HTTP ${resp.status} 实测异常 (${elapsed}ms)`,
      };
    }

    // 4. Default: run lightweight quota probe and record RTT as live health check
    const res = await handleQuotaProbe({ provider, action: 'quota', config: cfg, globalProxy: proxyUrl });
    const elapsed = res.ms || Date.now() - t0;
    return {
      ok: Boolean(res.ok),
      status: res.status || (res.ok ? 200 : 500),
      ttftMs: elapsed,
      totalMs: elapsed,
      model: provider,
      refreshedToken: res.refreshedToken,
      refreshedWb: res.refreshedWb,
      testedAt: Date.now(),
      message: res.ok
        ? `实测连通正常 (${elapsed}ms)`
        : `${res.message || `HTTP ${res.status}`} (${elapsed}ms)`,
    };
  } catch (err) {
    const elapsed = Date.now() - t0;
    return {
      ok: false,
      status: 0,
      ttftMs: elapsed,
      totalMs: elapsed,
      testedAt: Date.now(),
      message: `实测连接失败：${err?.message || String(err)}`,
    };
  }
}

/* ================= MAIN DISPATCHER ================= */
export async function handleQuotaProbe({
  provider,
  action = 'quota',
  config = {},
  globalProxy = '',
}) {
  try {
    const proxyUrl = resolveEffectiveProxy(config, globalProxy);
    if (action === 'live_test') {
      return await probeLiveLatency(provider, config, proxyUrl);
    }
    if (provider === 'workbuddy')
      return await probeWorkbuddy(config, action, proxyUrl);
    if (provider === 'gemini-oauth') {
      if (action === 'refresh') {
        return await refreshGeminiOAuthExplicit(config, proxyUrl);
      }
      if (action === 'gemini_oauth_meta') {
        return {
          ok: true,
          hasEnvClient: Boolean(process.env.GEMINI_OAUTH_CLIENT_ID),
        };
      }
      if (action === 'gemini_oauth_start')
        return await startGeminiOAuthLogin(config, proxyUrl);
      if (action === 'gemini_oauth_poll') return pollGeminiOAuthLogin(config);
      if (action === 'gemini_oauth_exchange')
        return await exchangeManualGeminiOAuthCode(config, proxyUrl);
      if (action === 'gemini_oauth_cancel') return cancelGeminiOAuthLogin(config);
      if (action === 'gemini_import_local')
        return await importLocalGeminiCliCreds(proxyUrl);
      return await probeGeminiOAuth(config, proxyUrl);
    }
    if (provider === 'gemini-apikey')
      return await probeGeminiApiKey(config, proxyUrl);
    if (provider === 'claude-oauth')
      return await probeClaudeOAuth(config, proxyUrl);
    if (provider === 'codex-oauth')
      return await probeCodexOAuth(config, proxyUrl);
    if (provider === 'copilot') return await probeCopilot(config, proxyUrl);
    if (provider === 'magpie') {
      if (action === 'magpie_usage')
        return await probeMagpieUsage(config, proxyUrl);
      if (action === 'magpie_requests')
        return await probeMagpieRequests(config, proxyUrl);
      if (action === 'magpie_quotas_history')
        return await probeMagpieQuotasHistory(config, proxyUrl);
      return await probeMagpie(config, proxyUrl);
    }
    if (provider === 'wb-panel') return await probeWbPanel(config, proxyUrl);
    if (provider === 'gateway-balance')
      return await probeBalanceGateway(config, proxyUrl);

    return {
      ok: false,
      status: 400,
      statusKind: 'error',
      ms: 0,
      checkedAt: Date.now(),
      message: `不支持的监控类型: ${provider}`,
      buckets: [],
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      statusKind: 'error',
      ms: 0,
      checkedAt: Date.now(),
      message: `连接异常: ${err?.message || String(err)}（如访问海外接口超时，请点右上角「代理与告警」填写本地代理如 http://127.0.0.1:7890）`,
      raw: String(err?.stack || err?.message || err),
      buckets: [],
    };
  }
}
/* lumen-patched:agm:v6 */
