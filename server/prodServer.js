import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  handleQuotaProbe,
  handleGoogleOAuthCallback,
} from './quotaProbe.js';
import {
  handleWorkbenchApi,
  isRequestAuthenticated,
  startBackgroundScheduler,
  getStoredAiLogs,
  appendStoredAiLog,
  clearStoredAiLogs,
  flushPendingAiLogs,
  hydrateSentinelsInHeaderValue,
  hydrateQuotaProbeConfig,
  persistAndRedactProbeResult,
} from './workbenchStore.js';
import { handleClaudeBridgeApi } from './claudeBridge.js';
import { handleGeminiBridgeApi } from './geminiBridge.js';
import { handleGeminiOAuthChatApi } from './geminiOAuthChat.js';
import { handleIpQualityApi } from './ipQuality.js';
import { handleSecretVaultApi, lockAllVaultSessions } from './secretVault.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

/* ---------- Lightweight .env / .env.local loader (no dependencies) ---------- */
function loadDotEnvFiles() {
  for (const fname of ['.env', '.env.local']) {
    const fpath = path.join(ROOT_DIR, fname);
    if (!fs.existsSync(fpath)) continue;
    try {
      const lines = fs.readFileSync(fpath, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key && !process.env[key]) {
          process.env[key] = val;
        }
      }
    } catch {
      // ignore unreadable env file
    }
  }
}

loadDotEnvFiles();

const PORT = Number(process.env.PORT || 3080);
const HOST = process.env.HOST || '127.0.0.1';

// Persisted sanitized request ring buffer for /api/ai-proxy calls (never stores API keys)
function recordAiLog(entry) {
  let host = '';
  try {
    host = new URL(entry.url).host;
  } catch {
    host = '';
  }
  appendStoredAiLog({ ...entry, host });
}

function extractUsageFromEvent(evt, acc) {
  if (!evt || typeof evt !== 'object') return;
  if (evt.usage) {
    const u = evt.usage;
    if (u.prompt_tokens != null) acc.inputTokens = Number(u.prompt_tokens) || acc.inputTokens;
    if (u.input_tokens != null) acc.inputTokens = Number(u.input_tokens) || acc.inputTokens;
    if (u.completion_tokens != null) acc.outputTokens = Number(u.completion_tokens) || acc.outputTokens;
    if (u.output_tokens != null) acc.outputTokens = Number(u.output_tokens) || acc.outputTokens;
    const cached = u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens ?? u.cached_tokens;
    if (cached != null) acc.cacheReadTokens = Number(cached) || acc.cacheReadTokens;
  }
  if (evt.message?.usage) {
    const u = evt.message.usage;
    if (u.input_tokens != null) acc.inputTokens = Number(u.input_tokens) || acc.inputTokens;
    if (u.output_tokens != null) acc.outputTokens = Number(u.output_tokens) || acc.outputTokens;
    if (u.cache_read_input_tokens != null) acc.cacheReadTokens = Number(u.cache_read_input_tokens) || acc.cacheReadTokens;
  }
  if (evt.usageMetadata) {
    const u = evt.usageMetadata;
    if (u.promptTokenCount != null) acc.inputTokens = Number(u.promptTokenCount) || acc.inputTokens;
    if (u.candidatesTokenCount != null) acc.outputTokens = Number(u.candidatesTokenCount) || acc.outputTokens;
    if (u.cachedContentTokenCount != null) acc.cacheReadTokens = Number(u.cachedContentTokenCount) || acc.cacheReadTokens;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt']);

function isPrivateOrReservedIp(rawIp) {
  if (!rawIp) return true;
  let ip = String(rawIp).trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice(7);
      if (net.isIPv4(tail)) return isPrivateOrReservedIp(tail);
      const hexParts = tail.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrReservedIp(v4);
        }
      }
      return true;
    }
    // ULA fc00::/7, link-local fe80::/10, multicast ff00::/8, 6to4/nat64 local
    if (/^(fc|fd|fe[89ab]|ff)/i.test(ip)) return true;
    if (ip.startsWith('0:0:0:0:0:0:0:') || ip.startsWith('0000:')) return true;
    return false;
  }
  return true;
}

// [SECURITY-HARDENED] Strict SSRF guard: blocks loopback/private/metadata IPs & DNS rebinding
async function isBlockedProxyTarget(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const rawHost = (u.hostname || '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
    if (!rawHost) return true;
    if (
      rawHost === 'localhost' ||
      rawHost.endsWith('.localhost') ||
      rawHost.endsWith('.local') ||
      rawHost.endsWith('.internal') ||
      rawHost === 'metadata' ||
      rawHost === 'metadata.google.internal' ||
      rawHost === '169.254.169.254'
    ) {
      return true;
    }
    if (net.isIP(rawHost)) {
      return isPrivateOrReservedIp(rawHost);
    }
    const addrs = await dns.lookup(rawHost, { all: true, verbatim: true });
    if (!addrs || addrs.length === 0) return true;
    for (const entry of addrs) {
      if (isPrivateOrReservedIp(entry.address)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function readBodyBuffer(req, maxBytes = 8 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

async function handleAiProxy(req, res) {
  const targetUrl = String(req.headers['x-target-url'] || '').trim();
  if (
    !targetUrl ||
    !/^https?:\/\//i.test(targetUrl) ||
    targetUrl.includes('/api/ai-proxy') ||
    await isBlockedProxyTarget(targetUrl)
  ) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Missing, invalid, or blocked x-target-url header' }));
    return;
  }

  const forwardHeaders = {};
  for (const key of [
    'authorization',
    'x-api-key',
    'x-goog-api-key',
    'anthropic-version',
    'content-type',
    'accept',
    'openai-organization',
  ]) {
    if (req.headers[key]) {
      forwardHeaders[key] = hydrateSentinelsInHeaderValue(String(req.headers[key]));
    }
  }

  const bodyBuf = await readBodyBuffer(req);
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const t0 = Date.now();
  let reqModel = '';
  let reqPreview = '';
  const reqBytes = bodyBuf ? bodyBuf.length : 0;
  if (bodyBuf && reqBytes > 0) {
    const reqStr = bodyBuf.toString('utf8');
    reqPreview = reqStr.slice(0, 6000);
    try {
      const parsedReq = JSON.parse(reqStr);
      if (parsedReq?.model) reqModel = String(parsedReq.model);
    } catch {
      // non-json body
    }
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method || 'GET',
      headers: forwardHeaders,
      body:
        req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase())
          ? bodyBuf
          : undefined,
      redirect: 'manual',
      signal: controller.signal,
    });

    res.statusCode = upstream.status;
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    const reqId =
      upstream.headers.get('x-request-id') ||
      upstream.headers.get('request-id') ||
      upstream.headers.get('cf-ray');
    if (reqId) res.setHeader('x-upstream-req-id', reqId);
    res.setHeader('Cache-Control', 'no-cache');

    if (!upstream.body) {
      const totalMs = Date.now() - t0;
      recordAiLog({
        id: `loc-${t0}-${Math.random().toString(36).slice(2, 7)}`,
        t: new Date(t0).toISOString(),
        method: (req.method || 'GET').toUpperCase(),
        url: targetUrl,
        model: reqModel || '(endpoint)',
        status: upstream.status,
        ok: upstream.ok,
        isStream: false,
        ttfbMs: totalMs,
        ttftMs: totalMs,
        ms: totalMs,
        reqBytes,
        respBytes: 0,
        reqId: reqId || '',
        reqPreview,
        respPreview: '',
      });
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    const isSse = (ct || '').toLowerCase().includes('text/event-stream');
    let firstByteMs = null;
    let firstTokenMs = null;
    let sseCarry = '';
    let respModel = '';
    let respBytes = 0;
    let respPreview = '';
    const usageAcc = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const nowElapsed = Date.now() - t0;
      if (firstByteMs === null) firstByteMs = nowElapsed;
      respBytes += value.byteLength;
      const chunkText = decoder.decode(value, { stream: true });
      if (respPreview.length < 8000) {
        respPreview += chunkText;
      }
      if (isSse) {
        sseCarry += chunkText;
        const lines = sseCarry.split('\n');
        sseCarry = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const evt = JSON.parse(payload);
            extractUsageFromEvent(evt, usageAcc);
            if (!respModel) {
              respModel = evt?.model || evt?.message?.model || evt?.modelVersion || '';
            }
            if (firstTokenMs === null) {
              const oaiDelta = evt?.choices?.[0]?.delta;
              const hasOaiToken = Boolean(
                oaiDelta?.content || oaiDelta?.reasoning_content || oaiDelta?.reasoning || oaiDelta?.tool_calls
              );
              const hasAntToken =
                evt?.type === 'content_block_delta' &&
                Boolean(evt?.delta?.text || evt?.delta?.thinking || evt?.delta?.partial_json);
              const hasGemToken = Boolean(
                evt?.candidates?.[0]?.content?.parts?.some((p) => p?.text || p?.functionCall)
              );
              if (hasOaiToken || hasAntToken || hasGemToken) {
                firstTokenMs = nowElapsed;
              }
            }
          } catch {
            // ignore partial json
          }
        }
      }
      res.write(Buffer.from(value));
    }
    res.end();

    const totalMs = Date.now() - t0;
    if (!isSse && respPreview) {
      try {
        const parsedResp = JSON.parse(respPreview);
        if (!respModel && (parsedResp?.model || parsedResp?.modelVersion)) {
          respModel = String(parsedResp.model || parsedResp.modelVersion);
        }
        extractUsageFromEvent(parsedResp, usageAcc);
      } catch {
        // ignore non-json
      }
    }

    const finalTtft = (isSse ? firstTokenMs ?? firstByteMs : firstByteMs) ?? totalMs;
    recordAiLog({
      id: `loc-${t0}-${Math.random().toString(36).slice(2, 7)}`,
      t: new Date(t0).toISOString(),
      method: (req.method || 'GET').toUpperCase(),
      url: targetUrl,
      model: respModel || reqModel || '(models/check)',
      status: upstream.status,
      ok: upstream.ok,
      isStream: isSse,
      ttfbMs: firstByteMs ?? totalMs,
      ttftMs: finalTtft,
      decodeMs: Math.max(0, totalMs - finalTtft),
      ms: totalMs,
      inputTokens: usageAcc.inputTokens,
      outputTokens: usageAcc.outputTokens,
      cacheReadTokens: usageAcc.cacheReadTokens,
      reqBytes,
      respBytes,
      reqId: reqId || '',
      reqPreview,
      respPreview: respPreview.slice(0, 8000),
    });
  } catch (err) {
    const totalMs = Date.now() - t0;
    recordAiLog({
      id: `loc-${t0}-${Math.random().toString(36).slice(2, 7)}`,
      t: new Date(t0).toISOString(),
      method: (req.method || 'GET').toUpperCase(),
      url: targetUrl,
      model: reqModel || '(error)',
      status: 502,
      ok: false,
      ttftMs: totalMs,
      ms: totalMs,
      reqBytes,
      respBytes: 0,
      reqId: '',
      reqPreview,
      respPreview: `Proxy upstream error: ${err?.message || String(err)}`,
    });
    if (!res.writableEnded) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: `Proxy upstream error: ${err?.message || String(err)}`,
        })
      );
    }
  }
}

function serveStaticFile(req, res, pathname) {
  let cleanPath = '/';
  try {
    cleanPath = decodeURIComponent(pathname || '/');
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  if (cleanPath === '/') cleanPath = '/index.html';

  let filePath = path.resolve(DIST_DIR, `.${cleanPath}`);
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback
    filePath = path.join(DIST_DIR, 'index.html');
    if (!fs.existsSync(filePath)) {
      res.statusCode = 404;
      res.end('dist/index.html not found. Run npm run build first.');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const isImmutable = cleanPath.startsWith('/assets/');

  res.statusCode = 200;
  res.setHeader('Content-Type', mime);
  res.setHeader(
    'Cache-Control',
    isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache'
  );

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (COMPRESSIBLE_EXT.has(ext) && acceptEnc.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
  } else {
    fs.createReadStream(filePath).pipe(res);
  }
}

function applySecurityHeaders(res, pathname) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (pathname.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  } else {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss:; media-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
  }
}

function isSameOriginMutationAllowed(req, pathname) {
  if (!pathname.startsWith('/api/')) return true;
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  // Programmatic Bearer / Basic auth callers are immune to cookie CSRF
  const auth = String(req.headers.authorization || '').trim();
  if (/^(bearer|basic)\s+/i.test(auth)) return true;

  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;

  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  const referer = String(req.headers.referer || '').trim();
  if (referer) {
    try {
      return new URL(referer).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  // Allow same-host non-browser clients (curl/scripts) that omit both Origin & Referer
  return true;
}

const PUBLIC_OR_SELF_AUTH_API_PATHS = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/oauth/google/callback',
  '/api/relay/active',
  '/api/ai-requests/ingest',
]);

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    applySecurityHeaders(res, pathname);

    if (!isSameOriginMutationAllowed(req, pathname)) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, message: 'Forbidden: cross-origin state mutation blocked (CSRF)' }));
      return;
    }

    if (pathname === '/api/health') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          service: 'lumen-workbench',
          uptimeSec: Math.round(process.uptime()),
          node: process.version,
        })
      );
      return;
    }

    if (pathname === '/api/oauth/google/callback') {
      const result = await handleGoogleOAuthCallback(req.url || '/');
      res.statusCode = result.statusCode || 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(result.html);
      return;
    }

    // Workbench Auth / Cloud Sync / 24x7 Scheduler / Relay API
    if (await handleWorkbenchApi(req, res, pathname, parsedUrl)) {
      return;
    }

    // [SECURITY-HARDENED] Strict DEFAULT-DENY global /api/* auth gate!
    if (
      pathname.startsWith('/api/') &&
      !PUBLIC_OR_SELF_AUTH_API_PATHS.has(pathname) &&
      !isRequestAuthenticated(req)
    ) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' }));
      return;
    }

    // Zero-Trust Encrypted Secret Vault API (double-gated: workbench session + vault master passphrase)
    if (await handleSecretVaultApi(req, res, pathname)) {
      return;
    }

    // Claude Telegram Bot Dual-Channel Bridge Proxy (zero-secret server-side)
    if (await handleClaudeBridgeApi(req, res, pathname, parsedUrl)) {
      return;
    }

    // Gemini CLI Remote Bridge Proxy (zero-secret server-side)
    if (await handleGeminiBridgeApi(req, res, pathname, parsedUrl)) {
      return;
    }

    // Gemini OAuth Quota Pool Direct Model Inference (zero-secret server-side)
    if (await handleGeminiOAuthChatApi(req, res, pathname, parsedUrl)) {
      return;
    }

    if (await handleIpQualityApi(req, res, pathname, parsedUrl)) {
      return;
    }

    if (pathname === '/api/ai-requests') {
      const method = (req.method || 'GET').toUpperCase();
      if (method === 'DELETE') {
        clearStoredAiLogs();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, rows: [] }));
        return;
      }
      const rows = getStoredAiLogs();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({ ok: true, total: rows.length, rows })
      );
      return;
    }

    if (pathname === '/api/quota-probe') {
      if ((req.method || 'GET').toUpperCase() !== 'POST') {
        res.statusCode = 405;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, message: 'Method Not Allowed (use POST)' }));
        return;
      }
      try {
        const bodyBuf = await readBodyBuffer(req);
        const body = bodyBuf && bodyBuf.length ? JSON.parse(bodyBuf.toString('utf8')) : {};
        const { cfg: hydratedCfg, accountId: sentinelAcctId } = hydrateQuotaProbeConfig(body?.config || {});
        const rawResult = await handleQuotaProbe({ ...body, config: hydratedCfg });
        const result = persistAndRedactProbeResult(rawResult, sentinelAcctId);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(result));
      } catch (err) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            ok: false,
            status: 400,
            statusKind: 'error',
            message: `Invalid request payload: ${err?.message || String(err)}`,
          })
        );
      }
      return;
    }

    if (pathname === '/api/ai-proxy') {
      await handleAiProxy(req, res);
      return;
    }

    serveStaticFile(req, res, pathname);
  } catch (err) {
    console.error('[lumen-workbench] Unhandled error:', err?.stack || err?.message || err);
    if (!res.writableEnded) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, message: 'Internal Server Error' }));
    }
  }
});

// Disable requestTimeout so long-running Gemini/Claude SSE streams (>5 min) are never cut off by Node HTTP server.
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  startBackgroundScheduler();
  console.log(
    `[lumen-workbench] production server listening on http://${HOST}:${PORT} (dist=${DIST_DIR})`
  );
});

let shuttingDown = false;
function handleGracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    lockAllVaultSessions();
    flushPendingAiLogs();
  } catch {
    // ignore
  }
  console.log(`[lumen-workbench] received ${signal}, shutting down cleanly`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
