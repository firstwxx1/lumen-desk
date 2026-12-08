import {
  appendStoredAiLog,
  getGeminiOAuthAccountsRaw,
  isRequestAuthenticated,
  updateGeminiOAuthAccountConfig,
} from './workbenchStore.js';
import { smartFetch } from './quotaProbe.js';

const CLOUDCODE_HOSTS = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
];

function getGeminiOAuthUA() {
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

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  const raw = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
  return raw ? JSON.parse(raw) : {};
}

function pickCandidateAccounts(accountId = 'auto') {
  const { list, globalProxy } = getGeminiOAuthAccountsRaw();
  const withCreds = list.filter(
    (x) =>
      x.account?.enabled !== false &&
      Boolean(x.account?.config?.accessToken || x.account?.config?.refreshToken)
  );
  const targetId = String(accountId || '').trim();
  if (targetId && targetId !== 'auto') {
    const exact = list.find((x) => x.account?.id === targetId);
    if (!exact) return { candidates: [], globalProxy, isAuto: false };
    return { candidates: [exact], globalProxy, isAuto: false };
  }
  const sorted = [...withCreds].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return String(a.account.id || '').localeCompare(String(b.account.id || ''));
  });
  return { candidates: sorted, globalProxy, isAuto: true };
}

async function refreshAccessToken(account, proxyUrl = '') {
  const cfg = account?.config || {};
  const refreshToken = String(cfg.refreshToken || '').trim();
  const clientId = String(cfg.clientId || process.env.GEMINI_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(cfg.clientSecret || process.env.GEMINI_OAUTH_CLIENT_SECRET || '').trim();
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
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google OAuth 令牌刷新失败 (HTTP ${resp.status}): ${errText.slice(0, 160)}`);
  }
  const data = await resp.json();
  if (!data?.access_token) return null;
  const expiresAt = data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : undefined;
  updateGeminiOAuthAccountConfig(account.id, {
    accessToken: data.access_token,
    ...(expiresAt ? { expiresAt } : {}),
  });
  return data.access_token;
}

async function ensureFreshTokenAndProject(account, globalProxy = '', forceRefresh = false) {
  const cfg = account?.config || {};
  const proxyUrl = String(cfg.proxy || globalProxy || '').trim();
  let accessToken = String(cfg.accessToken || '').trim();
  const isExpired = cfg.expiresAt && Number(cfg.expiresAt) < Date.now() + 60_000;

  if (forceRefresh || !accessToken || isExpired) {
    try {
      const fresh = await refreshAccessToken(account, proxyUrl);
      if (fresh) accessToken = fresh;
    } catch (err) {
      if (!accessToken || forceRefresh) throw err;
    }
  }
  if (!accessToken) {
    throw new Error(`账号「${account?.name || account?.id}」缺少有效 OAuth 令牌，请先在「额度监控」刷新或重新授权`);
  }

  let projectId = isValidGcpProjectId(cfg.projectId) ? String(cfg.projectId).trim() : '';
  if (!projectId) {
    for (const host of CLOUDCODE_HOSTS) {
      try {
        const r = await smartFetch(
          `${host}/v1internal:loadCodeAssist`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
              'User-Agent': getGeminiOAuthUA(),
            },
            body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } }),
            timeoutMs: 12000,
          },
          proxyUrl
        );
        if (r.ok) {
          const j = await r.json().catch(() => ({}));
          const disc =
            typeof j?.cloudaicompanionProject === 'string'
              ? j.cloudaicompanionProject
              : j?.cloudaicompanionProject?.id || '';
          if (isValidGcpProjectId(disc)) {
            projectId = disc.trim();
            updateGeminiOAuthAccountConfig(account.id, { projectId });
            break;
          }
        }
      } catch {
        // try next host
      }
    }
  }
  if (!projectId) projectId = 'aicode-consumers';
  return { accessToken, projectId, proxyUrl };
}

function buildUserReqPreview(body = {}) {
  try {
    const contents = Array.isArray(body.contents) ? body.contents : [];
    const lastUser = [...contents].reverse().find((c) => c?.role === 'user');
    const text = Array.isArray(lastUser?.parts)
      ? lastUser.parts
          .map((p) => (p?.text ? p.text : p?.inline_data ? '[image]' : ''))
          .filter(Boolean)
          .join('\n')
      : '';
    return JSON.stringify(
      {
        accountId: body.accountId || 'auto',
        model: body.model || '',
        stream: body.stream !== false,
        messages: contents.length,
        prompt: text.slice(0, 1000),
      },
      null,
      2
    );
  } catch {
    return '';
  }
}

function extractUsage(inner, acc) {
  const u = inner?.usageMetadata;
  if (!u || typeof u !== 'object') return;
  if (u.promptTokenCount != null) acc.inputTokens = Number(u.promptTokenCount) || acc.inputTokens;
  if (u.candidatesTokenCount != null) {
    acc.outputTokens = Number(u.candidatesTokenCount) || acc.outputTokens;
  } else if (u.totalTokenCount != null && u.promptTokenCount != null) {
    const derived = Number(u.totalTokenCount) - Number(u.promptTokenCount);
    if (derived > 0) acc.outputTokens = derived;
  }
  if (u.cachedContentTokenCount != null) {
    acc.cacheReadTokens = Number(u.cachedContentTokenCount) || acc.cacheReadTokens;
  }
}

function extractTextAndTools(inner, acc) {
  const parts = inner?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return;
  for (const p of parts) {
    if (p?.functionCall?.name && !acc.tools.includes(p.functionCall.name)) {
      acc.tools.push(String(p.functionCall.name));
    }
    if (!p?.thought && p?.text) {
      if (acc.respText.length < 3000) acc.respText += p.text;
      acc.sawOutput = true;
    } else if (p?.thought && p?.text) {
      acc.sawOutput = true;
    }
  }
}

async function fetchCloudCodeModels(account, globalProxy = '') {
  let { accessToken, projectId, proxyUrl } = await ensureFreshTokenAndProject(account, globalProxy, false);
  let lastErr = '拉取模型失败';
  let lastStatus = 502;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    for (const host of CLOUDCODE_HOSTS) {
      const resp = await smartFetch(
        `${host}/v1internal:fetchAvailableModels`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': getGeminiOAuthUA(),
          },
          body: JSON.stringify({ project: projectId }),
          timeoutMs: 15000,
        },
        proxyUrl
      );
      lastStatus = resp.status;
      if (resp.status === 401 && attempt === 0) {
        const refreshed = await ensureFreshTokenAndProject(account, globalProxy, true);
        accessToken = refreshed.accessToken;
        projectId = refreshed.projectId;
        break;
      }
      const raw = await resp.text();
      if (!resp.ok) {
        lastErr = `HTTP ${resp.status}: ${raw.slice(0, 220)}`;
        continue;
      }
      let json = null;
      try {
        json = JSON.parse(raw);
      } catch {
        json = null;
      }
      const rawMap = json?.models && typeof json.models === 'object' ? json.models : {};
      const items = Object.entries(rawMap)
        .filter(([, meta]) => meta && meta.displayName && !meta.isInternal)
        .map(([id, meta]) => ({
          id,
          name: String(meta.displayName || id),
          recommended: Boolean(meta.recommended),
          remainingPct:
            typeof meta.quotaInfo?.remainingFraction === 'number'
              ? Math.round(meta.quotaInfo.remainingFraction * 1000) / 10
              : null,
        }))
        .sort((a, b) => {
          if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
          return a.id.localeCompare(b.id);
        });
      return {
        ok: true,
        status: 200,
        accountId: account.id,
        accountName: account.name || account.id,
        projectId,
        models: items,
        data: items.map((m) => ({ id: m.id, name: m.name })),
      };
    }
  }
  return { ok: false, status: lastStatus, error: lastErr };
}

/**
 * Handles /api/gemini-oauth/* routes for both prodServer.js and Vite dev middleware.
 */
export async function handleGeminiOAuthChatApi(req, res, pathname) {
  if (!pathname.startsWith('/api/gemini-oauth/')) {
    return false;
  }

  if (!isRequestAuthenticated(req)) {
    sendJson(res, 401, {
      ok: false,
      authRequired: true,
      message: '请先输入访问密码解锁工作台',
    });
    return true;
  }

  const method = (req.method || 'GET').toUpperCase();

  // 1. Safe account list (zero secrets)
  if (pathname === '/api/gemini-oauth/accounts' && method === 'GET') {
    const { list } = getGeminiOAuthAccountsRaw();
    const accounts = list.map(({ account, score, eligible, status }) => ({
      id: account.id,
      name: account.name || account.id,
      enabled: account.enabled !== false,
      eligible,
      status,
      score,
      tier:
        account.lastResult?.summary?.subscription?.label ||
        account.lastResult?.summary?.tier ||
        account.config?.tier ||
        'Gemini OAuth',
      remainingPct: account.lastResult?.summary?.remainingPct ?? null,
      minRemainingPct: account.lastResult?.summary?.minRemainingPct ?? null,
      projectId: account.config?.projectId || '',
      hasToken: Boolean(account.config?.accessToken || account.config?.refreshToken),
      checkedAt: account.lastResult?.checkedAt || null,
    }));
    sendJson(res, 200, { ok: true, accounts });
    return true;
  }

  // 2. Fetch live available models for selected (or auto-picked) Gemini OAuth account
  if (pathname === '/api/gemini-oauth/models' && (method === 'POST' || method === 'GET')) {
    try {
      const body = method === 'POST' ? await readJsonBody(req) : {};
      const { candidates, globalProxy } = pickCandidateAccounts(body?.accountId || 'auto');
      if (candidates.length === 0) {
        sendJson(res, 400, {
          ok: false,
          error: '额度监控中暂无可用的 Gemini OAuth 账号，请先前往「额度监控」登录至少一个 Google 账号',
        });
        return true;
      }
      const chosen = candidates[0].account;
      const result = await fetchCloudCodeModels(chosen, globalProxy);
      sendJson(res, result.ok ? 200 : result.status || 502, result);
    } catch (err) {
      sendJson(res, 502, { ok: false, error: err?.message || String(err) });
    }
    return true;
  }

  // 3. Direct Chat / Ping / Arena / Capability Inference via Gemini OAuth Quota Pool
  if (pathname === '/api/gemini-oauth/chat' && method === 'POST') {
    const t0 = Date.now();
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON body' });
      return true;
    }

    const reqModel = String(body?.model || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
    const wantStream = body?.stream !== false;
    const { candidates, globalProxy, isAuto } = pickCandidateAccounts(body?.accountId || 'auto');
    if (candidates.length === 0) {
      sendJson(res, 400, {
        ok: false,
        error: '额度监控中暂无可用的 Gemini OAuth 账号，请先在「额度监控」授权 Google 账号',
      });
      return true;
    }

    const genCfg = { ...(body?.generationConfig || {}) };
    // Thinking models (Gemini 3.8 / Gemini 4) consume thought tokens from maxOutputTokens;
    // ensure short pings don't starve before emitting text.
    if (
      typeof genCfg.maxOutputTokens === 'number' &&
      genCfg.maxOutputTokens > 0 &&
      genCfg.maxOutputTokens < 512 &&
      /gemini-[34]|neon|hydrogen|argon|carbon|thinking/i.test(reqModel)
    ) {
      genCfg.maxOutputTokens = 512;
    }

    const innerRequest = {
      contents: Array.isArray(body?.contents) ? body.contents : [],
      ...(Object.keys(genCfg).length > 0 ? { generationConfig: genCfg } : {}),
      ...(body?.systemInstruction ? { systemInstruction: body.systemInstruction } : {}),
      ...(Array.isArray(body?.tools) && body.tools.length > 0 ? { tools: body.tools } : {}),
    };

    const reqPreview = buildUserReqPreview(body);
    const reqBytes = Buffer.byteLength(JSON.stringify(innerRequest), 'utf8');

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    const tryList = isAuto ? candidates.slice(0, 3) : candidates.slice(0, 1);
    let lastErrorStatus = 502;
    let lastErrorText = 'Gemini OAuth 上游调用失败';
    let lastAccountName = tryList[0]?.account?.name || 'Gemini OAuth';

    try {
      for (const item of tryList) {
        const acct = item.account;
        const acctName = acct.name || acct.id;
        lastAccountName = acctName;

        let auth;
        try {
          auth = await ensureFreshTokenAndProject(acct, globalProxy, false);
        } catch (authErr) {
          lastErrorStatus = 401;
          lastErrorText = authErr?.message || String(authErr);
          continue;
        }

        const cloudPayload = {
          project: auth.projectId,
          model: reqModel,
          request: innerRequest,
        };
        const endpointSuffix = wantStream
          ? '/v1internal:streamGenerateContent?alt=sse'
          : '/v1internal:generateContent';

        // Try daily-cloudcode-pa first (supports Gemini 4 / 3.8 / Claude 5.5), fallback to prod if needed
        let upstream = null;
        let usedHost = CLOUDCODE_HOSTS[0];
        let refreshedOnce = false;

        for (let hIdx = 0; hIdx < CLOUDCODE_HOSTS.length; hIdx += 1) {
          const host = CLOUDCODE_HOSTS[hIdx];
          usedHost = host;
          const headers = {
            Authorization: `Bearer ${auth.accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': getGeminiOAuthUA(),
          };
          const resp = await fetch(`${host}${endpointSuffix}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(cloudPayload),
            signal: controller.signal,
          });

          if (resp.status === 401 && !refreshedOnce) {
            refreshedOnce = true;
            try {
              auth = await ensureFreshTokenAndProject(acct, globalProxy, true);
              hIdx -= 1; // retry same host with refreshed token
              continue;
            } catch (rfErr) {
              lastErrorStatus = 401;
              lastErrorText = rfErr?.message || String(rfErr);
              upstream = null;
              break;
            }
          }

          if (resp.ok) {
            upstream = resp;
            break;
          }

          const errTxt = await resp.text().catch(() => '');
          lastErrorStatus = resp.status;
          lastErrorText = errTxt.slice(0, 800) || `HTTP ${resp.status}`;
          // On 429/403 quota exhausted in auto mode, fail over to next account immediately
          if (resp.status === 429 || resp.status === 403) {
            upstream = null;
            break;
          }
        }

        if (!upstream) {
          continue;
        }

        const reqId =
          upstream.headers.get('x-request-id') ||
          upstream.headers.get('x-goog-request-id') ||
          '';
        const acc = {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          respText: '',
          tools: [],
          returnedModel: reqModel,
          sawOutput: false,
          respBytes: 0,
        };
        let ttftMs = 0;

        if (wantStream && upstream.body) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader('X-Accel-Buffering', 'no');
          if (reqId) res.setHeader('x-upstream-req-id', reqId);
          res.setHeader('x-gemini-oauth-account', encodeURIComponent(acctName));
          if (typeof res.flushHeaders === 'function') res.flushHeaders();

          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (res.writableEnded || res.destroyed) break;
            acc.respBytes += value.length;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() || '';

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const dataStr = line.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;
              try {
                const outer = JSON.parse(dataStr);
                const inner = outer?.response && typeof outer.response === 'object' ? outer.response : outer;
                if (inner?.modelVersion) acc.returnedModel = String(inner.modelVersion);
                extractUsage(inner, acc);
                extractTextAndTools(inner, acc);
                if (acc.sawOutput && ttftMs === 0) {
                  ttftMs = Math.max(1, Date.now() - t0);
                }
                res.write(`data: ${JSON.stringify(inner)}\n\n`);
              } catch {
                // ignore malformed partial line
              }
            }
          }
          if (buf.trim().startsWith('data:')) {
            const dataStr = buf.trim().slice(5).trim();
            if (dataStr && dataStr !== '[DONE]') {
              try {
                const outer = JSON.parse(dataStr);
                const inner = outer?.response && typeof outer.response === 'object' ? outer.response : outer;
                if (inner?.modelVersion) acc.returnedModel = String(inner.modelVersion);
                extractUsage(inner, acc);
                extractTextAndTools(inner, acc);
                if (!res.writableEnded) res.write(`data: ${JSON.stringify(inner)}\n\n`);
              } catch {
                // ignore
              }
            }
          }
          if (!res.writableEnded) res.end();
        } else {
          const rawText = await upstream.text();
          acc.respBytes = Buffer.byteLength(rawText, 'utf8');
          ttftMs = Math.max(1, Date.now() - t0);
          let outer = null;
          try {
            outer = JSON.parse(rawText);
          } catch {
            outer = null;
          }
          const inner = outer?.response && typeof outer.response === 'object' ? outer.response : outer;
          if (inner) {
            if (inner.modelVersion) acc.returnedModel = String(inner.modelVersion);
            extractUsage(inner, acc);
            extractTextAndTools(inner, acc);
          }
          if (reqId) res.setHeader('x-upstream-req-id', reqId);
          res.setHeader('x-gemini-oauth-account', encodeURIComponent(acctName));
          sendJson(res, 200, inner || { raw: rawText });
        }

        const totalMs = Math.max(1, Date.now() - t0);
        const finalTtft = ttftMs > 0 ? ttftMs : totalMs;
        appendStoredAiLog({
          id: `goa-${t0}-${Math.random().toString(36).slice(2, 7)}`,
          source: 'gemini-oauth',
          t: new Date(t0).toISOString(),
          method: 'POST',
          url: `${usedHost}${endpointSuffix}`,
          host: acctName,
          workspace: acctName,
          model: acc.returnedModel || reqModel,
          status: 200,
          ok: true,
          isStream: wantStream,
          ttftMs: finalTtft,
          ms: totalMs,
          decodeMs: Math.max(0, totalMs - finalTtft),
          inputTokens: acc.inputTokens,
          outputTokens: acc.outputTokens,
          cacheReadTokens: acc.cacheReadTokens,
          reqBytes,
          respBytes: acc.respBytes,
          reqId,
          tools: acc.tools,
          reqPreview,
          respPreview: acc.respText.slice(0, 2500),
        });
        return true;
      }

      // All candidates failed -> record error log & return upstream error
      const totalMs = Math.max(1, Date.now() - t0);
      appendStoredAiLog({
        id: `goa-${t0}-${Math.random().toString(36).slice(2, 7)}`,
        source: 'gemini-oauth',
        t: new Date(t0).toISOString(),
        method: 'POST',
        url: `${CLOUDCODE_HOSTS[0]}/v1internal:${wantStream ? 'streamGenerateContent' : 'generateContent'}`,
        host: lastAccountName,
        workspace: lastAccountName,
        model: reqModel,
        status: lastErrorStatus,
        ok: false,
        isStream: wantStream,
        ttftMs: totalMs,
        ms: totalMs,
        decodeMs: 0,
        reqBytes,
        respBytes: Buffer.byteLength(lastErrorText, 'utf8'),
        reqPreview,
        respPreview: lastErrorText.slice(0, 2500),
      });
      let parsedErr = null;
      try {
        parsedErr = JSON.parse(lastErrorText);
      } catch {
        parsedErr = null;
      }
      sendJson(
        res,
        lastErrorStatus || 502,
        parsedErr || { ok: false, error: { message: lastErrorText } }
      );
    } catch (err) {
      if (err?.name === 'AbortError' || res.writableEnded || res.destroyed) {
        if (!res.writableEnded) res.end();
        return true;
      }
      const totalMs = Math.max(1, Date.now() - t0);
      appendStoredAiLog({
        id: `goa-${t0}-${Math.random().toString(36).slice(2, 7)}`,
        source: 'gemini-oauth',
        t: new Date(t0).toISOString(),
        method: 'POST',
        url: `${CLOUDCODE_HOSTS[0]}/v1internal:streamGenerateContent`,
        host: lastAccountName,
        workspace: lastAccountName,
        model: reqModel,
        status: 502,
        ok: false,
        isStream: wantStream,
        ttftMs: totalMs,
        ms: totalMs,
        reqBytes,
        respBytes: 0,
        reqPreview,
        respPreview: String(err?.message || err),
      });
      if (!res.headersSent) {
        sendJson(res, 502, { ok: false, error: { message: err?.message || String(err) } });
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      res.off('close', onClose);
    }
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'Unknown Gemini OAuth endpoint' });
  return true;
}
