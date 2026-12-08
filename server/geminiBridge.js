import {
  appendStoredAiLog,
  getGeminiBridgeSettings,
  updateGeminiBridgeSettings,
  isRequestAuthenticated,
} from './workbenchStore.js';

function isBlockedMetadataHost(urlStr) {
  try {
    const u = new URL(urlStr);
    if (!['http:', 'https:'].includes(u.protocol)) return true;
    const host = u.hostname.toLowerCase();
    return (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host.endsWith('.internal')
    );
  } catch {
    return true;
  }
}

function maskToken(token = '') {
  const t = String(token || '').trim();
  if (!t) return '';
  if (t.length <= 10) return `${t.slice(0, 2)}••••${t.slice(-2)}`;
  return `${t.slice(0, 6)}••••••${t.slice(-4)}`;
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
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

function resolveBridgeConfig(override = {}) {
  const stored = getGeminiBridgeSettings();
  const url = String(override.url || stored.url || '').trim().replace(/\/+$/, '');
  const token = String(override.token || stored.token || '').trim();
  return {
    ...stored,
    url,
    token,
    configured: Boolean(url && token),
  };
}

function buildAuthHeaders(token, extra = {}) {
  const headers = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchBridgeJson(url, token, pathAndQuery, options = {}) {
  if (!url || isBlockedMetadataHost(url)) {
    return {
      ok: false,
      status: 400,
      data: { ok: false, error: '无效或受限的 Gemini Bridge 地址' },
    };
  }
  const timeoutMs = Number(options.timeoutMs || 25000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${url}${pathAndQuery}`, {
      method: options.method || 'GET',
      headers: buildAuthHeaders(
        token,
        options.body !== undefined ? { 'Content-Type': 'application/json' } : {}
      ),
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { ok: resp.ok, raw: text.slice(0, 1000) };
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      status: 502,
      data: {
        ok: false,
        error: isAbort
          ? `连接 Gemini Bridge 超时（${Math.round(timeoutMs / 1000)}s）`
          : `无法连接 Gemini Bridge：${err?.message || String(err)}`,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function proxySseStream(
  req,
  res,
  targetUrl,
  token,
  { method = 'GET', bodyObj = undefined, onSseBlock = null, onStreamEnd = null } = {}
) {
  if (!targetUrl || isBlockedMetadataHost(targetUrl)) {
    sendJson(res, 400, { ok: false, error: '无效或受限的 Gemini Bridge 地址' });
    return;
  }

  const controller = new AbortController();
  const abortUpstream = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  const onResClose = () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  };
  // For POST requests, readJsonBody(req) has already drained req before proxySseStream runs,
  // so only abort on res close (client actually disconnected before stream finished).
  if (method === 'GET') {
    req.on('close', onResClose);
  }
  res.on('close', onResClose);

  let respBytes = 0;
  let upstreamStatus = 0;
  let streamErr = null;
  const tapDecoder = onSseBlock ? new TextDecoder() : null;
  let tapBuf = '';
  const flushTapBlock = (block) => {
    if (!onSseBlock || !block.trim()) return;
    let evtName = 'message';
    const dataLines = [];
    for (const ln of block.split('\n')) {
      const t = ln.trim();
      if (!t || t.startsWith(':')) continue;
      if (t.startsWith('event:')) evtName = t.slice(6).trim();
      else if (t.startsWith('data:')) dataLines.push(t.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      onSseBlock(evtName, JSON.parse(dataLines.join('\n')));
    } catch {
      // ignore non-json SSE block
    }
  };

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: buildAuthHeaders(token, {
        Accept: 'text/event-stream',
        ...(bodyObj !== undefined ? { 'Content-Type': 'application/json' } : {}),
      }),
      body: bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined,
      signal: controller.signal,
    });
    upstreamStatus = upstream.status || 0;

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => '');
      streamErr = errText || `Gemini Bridge HTTP ${upstream.status}`;
      let errJson = null;
      try {
        errJson = errText ? JSON.parse(errText) : null;
      } catch {
        errJson = null;
      }
      sendJson(
        res,
        upstream.status || 502,
        errJson || { ok: false, error: errText || `Gemini Bridge HTTP ${upstream.status}` }
      );
      return;
    }

    const ct = upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8';
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded || res.destroyed) break;
      respBytes += value.length;
      if (tapDecoder) {
        tapBuf += tapDecoder.decode(value, { stream: true });
        const parts = tapBuf.split('\n\n');
        tapBuf = parts.pop() || '';
        for (const p of parts) flushTapBlock(p);
      }
      res.write(Buffer.from(value));
    }
    if (tapBuf.trim()) flushTapBlock(tapBuf);
    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    streamErr = err?.message || String(err);
    if (err?.name === 'AbortError' || res.writableEnded || res.destroyed) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (!res.headersSent) {
      sendJson(res, 502, {
        ok: false,
        error: `Gemini Bridge 流式代理异常：${err?.message || String(err)}`,
      });
    } else if (!res.writableEnded) {
      try {
        res.write(`event: error\ndata: ${JSON.stringify({ error: err?.message || String(err) })}\n\n`);
      } catch {
        // ignore
      }
      res.end();
    }
  } finally {
    if (onStreamEnd) {
      try {
        onStreamEnd({ respBytes, upstreamStatus, streamErr });
      } catch {
        // ignore logging errors
      }
    }
    if (method === 'GET') {
      req.off('close', onResClose);
    }
    res.off('close', onResClose);
  }
}

/**
 * Handles all /api/gemini-bridge/* routes cleanly for both prodServer.js and Vite dev middleware.
 */
export async function handleGeminiBridgeApi(req, res, pathname, parsedUrl) {
  if (!pathname.startsWith('/api/gemini-bridge/')) {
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

  // 1. Bridge Config (GET masked / POST update)
  if (pathname === '/api/gemini-bridge/config') {
    if (method === 'GET') {
      const cfg = resolveBridgeConfig();
      sendJson(res, 200, {
        ok: true,
        configured: cfg.configured,
        url: cfg.url,
        hasToken: Boolean(cfg.token),
        tokenPreview: maskToken(cfg.token),
        urlSource: cfg.urlSource,
        tokenSource: cfg.tokenSource,
      });
      return true;
    }
    if (method === 'POST' || method === 'PUT') {
      try {
        const body = await readJsonBody(req);
        if (typeof body.url === 'string' && body.url.trim() && isBlockedMetadataHost(body.url.trim())) {
          sendJson(res, 400, { ok: false, error: 'Bridge URL 必须为合法的 http(s) 地址且不能指向内网元数据服务' });
          return true;
        }
        const saved = updateGeminiBridgeSettings({
          url: typeof body.url === 'string' ? body.url : undefined,
          token: typeof body.token === 'string' ? body.token : undefined,
          clearToken: Boolean(body.clearToken),
        });
        sendJson(res, 200, {
          ok: true,
          configured: Boolean(saved.url && saved.token),
          url: saved.url,
          hasToken: Boolean(saved.token),
          tokenPreview: maskToken(saved.token),
          urlSource: saved.urlSource,
          tokenSource: saved.tokenSource,
          message: 'Gemini Bridge 配置已保存至服务端',
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || '配置格式错误' });
      }
      return true;
    }
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return true;
  }

  const cfg = resolveBridgeConfig();

  // 2. State Snapshot (GET /api/gemini-bridge/state)
  if (pathname === '/api/gemini-bridge/state' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 200, {
        ok: false,
        configured: false,
        url: cfg.url,
        error: '尚未配置 Gemini CLI Bridge 地址或 Token',
      });
      return true;
    }
    const result = await fetchBridgeJson(cfg.url, cfg.token, '/api/state', { timeoutMs: 15000 });
    sendJson(res, result.ok ? 200 : result.status, {
      ...result.data,
      ok: result.ok && result.data?.ok !== false,
      configured: true,
      bridgeUrl: cfg.url,
    });
    return true;
  }

  // 3. History & Notes Snapshot (GET /api/gemini-bridge/history?project=...&limit=...)
  if (pathname === '/api/gemini-bridge/history' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 200, {
        ok: false,
        configured: false,
        messages: [],
        notes: '',
        error: '尚未配置 Gemini CLI Bridge',
      });
      return true;
    }
    const project = String(parsedUrl?.searchParams?.get('project') || '').trim();
    const limit = Math.max(10, Math.min(300, Number(parsedUrl?.searchParams?.get('limit') || 120)));
    const qs = new URLSearchParams({ limit: String(limit) });
    if (project) qs.set('project', project);
    const result = await fetchBridgeJson(cfg.url, cfg.token, `/api/history?${qs.toString()}`, {
      timeoutMs: 20000,
    });
    sendJson(res, result.ok ? 200 : result.status, result.data);
    return true;
  }

  // 4. Live SSE Events Stream (GET /api/gemini-bridge/events)
  if (pathname === '/api/gemini-bridge/events' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: 'Gemini Bridge 尚未配置' });
      return true;
    }
    await proxySseStream(req, res, `${cfg.url}/api/events`, cfg.token, { method: 'GET' });
    return true;
  }

  // 5. Chat Streaming Turn (POST /api/gemini-bridge/chat)
  if (pathname === '/api/gemini-bridge/chat' && method === 'POST') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: '请先配置 Gemini CLI Bridge' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const text = String(body?.text || '').trim();
      const attachments = Array.isArray(body?.attachments) ? body.attachments.slice(0, 4) : [];
      if (!text && attachments.length === 0) {
        sendJson(res, 400, { ok: false, error: '消息内容不能为空' });
        return true;
      }
      const payload = {
        text: text || '请查看我上传的图片并分析内容。',
        project: body.project ? String(body.project) : undefined,
        model: body.model ? String(body.model) : undefined,
        effort: body.effort ? String(body.effort) : undefined,
        approval_mode: body.approval_mode ? String(body.approval_mode) : undefined,
        mirror_to_tg: typeof body.mirror_to_tg === 'boolean' ? body.mirror_to_tg : undefined,
        attachments: attachments.length ? attachments : undefined,
      };
      const t0 = Date.now();
      const reqBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      const tel = {
        ttftMs: 0,
        model: payload.model || 'auto',
        sessionId: '',
        status: 'ok',
        doneMessage: null,
        tools: [],
        respText: '',
      };
      await proxySseStream(req, res, `${cfg.url}/api/chat`, cfg.token, {
        method: 'POST',
        bodyObj: payload,
        onSseBlock: (evtName, data) => {
          if (evtName === 'init') {
            if (data?.model) tel.model = String(data.model);
            if (data?.session_id) tel.sessionId = String(data.session_id);
          } else if (evtName === 'delta') {
            if (tel.ttftMs === 0 && (data?.content || data?.thinking)) {
              tel.ttftMs = Math.max(1, Date.now() - t0);
            }
            if (data?.model) tel.model = String(data.model);
            if (typeof data?.content === 'string') tel.respText = data.content;
          } else if (evtName === 'tool') {
            if (tel.ttftMs === 0) tel.ttftMs = Math.max(1, Date.now() - t0);
            if (Array.isArray(data?.steps)) {
              tel.tools = data.steps.map((s) => s?.tool || s?.label).filter(Boolean).slice(0, 20);
            }
          } else if (evtName === 'done') {
            if (data?.session_id) tel.sessionId = String(data.session_id);
            if (data?.message && typeof data.message === 'object') {
              tel.doneMessage = data.message;
              if (data.message.model) tel.model = String(data.message.model);
              if (data.message.status) tel.status = String(data.message.status);
              if (typeof data.message.text === 'string') tel.respText = data.message.text;
              if (Array.isArray(data.message.steps)) {
                tel.tools = data.message.steps.map((s) => s?.tool || s?.label).filter(Boolean).slice(0, 20);
              }
            }
          }
        },
        onStreamEnd: ({ respBytes, upstreamStatus, streamErr }) => {
          const totalMs = Math.max(1, Date.now() - t0);
          const msg = tel.doneMessage || {};
          const stats = msg.stats && typeof msg.stats === 'object' ? msg.stats : {};
          const ok = Boolean(
            upstreamStatus >= 200 &&
              upstreamStatus < 300 &&
              !streamErr &&
              (!msg.status || msg.status === 'ok')
          );
          const finalStatus = ok
            ? 200
            : msg.status === 'stopped'
            ? 499
            : upstreamStatus >= 400
            ? upstreamStatus
            : 500;
          const finalTtft = tel.ttftMs > 0 ? tel.ttftMs : totalMs;
          appendStoredAiLog({
            id: `gcli-${t0}-${Math.random().toString(36).slice(2, 7)}`,
            source: 'gemini-cli',
            t: new Date(t0).toISOString(),
            method: 'CLI',
            url: `${cfg.url}/api/chat`,
            host: 'Gemini CLI (agy)',
            workspace: payload.project || '默认',
            session: tel.sessionId || '',
            model: tel.model || 'auto',
            status: finalStatus,
            ok,
            isStream: true,
            ttftMs: finalTtft,
            ms: totalMs,
            decodeMs: Math.max(0, totalMs - finalTtft),
            inputTokens: Number(stats.input_tokens || stats.prompt_tokens || 0),
            outputTokens: Number(stats.output_tokens || stats.completion_tokens || 0),
            cacheReadTokens: Number(stats.cache_read_tokens || stats.cached_tokens || 0),
            reqBytes,
            respBytes,
            tools: tel.tools,
            terminationReason: msg.status || (streamErr ? 'stream_error' : 'ok'),
            reqPreview: JSON.stringify(
              {
                project: payload.project || '默认',
                model: payload.model || 'auto',
                approval_mode: payload.approval_mode || 'yolo',
                prompt: payload.text.slice(0, 1200),
              },
              null,
              2
            ),
            respPreview: (tel.respText || streamErr || '').slice(0, 2500),
          });
        },
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Bad request' });
    }
    return true;
  }

  // 5b. Image / File Upload to Remote Project Workspace (POST /api/gemini-bridge/upload)
  if (pathname === '/api/gemini-bridge/upload' && method === 'POST') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: '请先配置 Gemini CLI Bridge' });
      return true;
    }
    try {
      const body = await readJsonBody(req, 12 * 1024 * 1024);
      const result = await fetchBridgeJson(cfg.url, cfg.token, '/api/upload', {
        method: 'POST',
        body: {
          project: body.project ? String(body.project) : undefined,
          filename: String(body.filename || 'image.png').slice(0, 120),
          mime_type: String(body.mime_type || 'image/png').slice(0, 64),
          base64: String(body.base64 || ''),
        },
        timeoutMs: 30000,
      });
      sendJson(res, result.ok ? 200 : result.status, result.data);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Upload failed' });
    }
    return true;
  }

  // 6. Control & Auth Actions (POST /api/gemini-bridge/action)
  if (pathname === '/api/gemini-bridge/action' && method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const action = String(body?.action || '').trim();

      if (action === 'test_connection') {
        const testCfg = resolveBridgeConfig({
          url: typeof body.url === 'string' && body.url.trim() ? body.url.trim() : undefined,
          token: typeof body.token === 'string' && body.token.trim() ? body.token.trim() : undefined,
        });
        if (!testCfg.url) {
          sendJson(res, 400, { ok: false, error: '请先填写 Bridge URL' });
          return true;
        }
        const t0 = Date.now();
        const health = await fetchBridgeJson(testCfg.url, '', '/health', { timeoutMs: 10000 });
        if (!health.ok) {
          sendJson(res, 200, {
            ok: false,
            ms: Date.now() - t0,
            status: health.status,
            error: health.data?.error || `健康检查失败 (HTTP ${health.status})`,
          });
          return true;
        }
        const state = await fetchBridgeJson(testCfg.url, testCfg.token, '/api/state', {
          timeoutMs: 12000,
        });
        sendJson(res, 200, {
          ok: state.ok && state.data?.ok !== false,
          ms: Date.now() - t0,
          status: state.status,
          health: health.data,
          state: state.ok ? state.data : undefined,
          error: state.ok
            ? undefined
            : state.status === 401
            ? '健康检查通过，但 Bearer Token 认证失败 (401)'
            : state.data?.error || `状态接口异常 (HTTP ${state.status})`,
        });
        return true;
      }

      if (!cfg.configured) {
        sendJson(res, 503, { ok: false, configured: false, error: 'Gemini Bridge 尚未配置' });
        return true;
      }

      let result;
      switch (action) {
        case 'switch_project':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/projects/switch', {
            method: 'POST',
            body: { project: String(body.project || '').trim() },
          });
          break;
        case 'create_project':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/projects/create', {
            method: 'POST',
            body: {
              name: String(body.name || '').trim(),
              path: body.path ? String(body.path).trim() : undefined,
            },
          });
          break;
        case 'delete_project':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/projects/delete', {
            method: 'POST',
            body: {
              project: String(body.project || body.name || '').trim(),
            },
          });
          break;
        case 'new_session':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/session/new', {
            method: 'POST',
            body: body.project ? { project: String(body.project) } : {},
          });
          break;
        case 'stop':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/stop', {
            method: 'POST',
            body: body.project ? { project: String(body.project) } : {},
          });
          break;
        case 'get_notes': {
          const qs = new URLSearchParams();
          if (body.project) qs.set('project', String(body.project));
          result = await fetchBridgeJson(cfg.url, cfg.token, `/api/notes?${qs.toString()}`);
          break;
        }
        case 'update_notes':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/notes', {
            method: 'PUT',
            body: {
              project: body.project ? String(body.project) : undefined,
              content: String(body.content ?? ''),
            },
          });
          break;
        case 'update_settings':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/settings', {
            method: 'POST',
            body: {
              ...(body.model !== undefined ? { model: body.model } : {}),
              ...(body.effort !== undefined ? { effort: body.effort } : {}),
              ...(body.approval_mode !== undefined ? { approval_mode: body.approval_mode } : {}),
              ...(body.inject_notes !== undefined ? { inject_notes: Boolean(body.inject_notes) } : {}),
              ...(body.mirror_to_tg !== undefined ? { mirror_to_tg: Boolean(body.mirror_to_tg) } : {}),
              ...(body.warm_pool !== undefined ? { warm_pool: Boolean(body.warm_pool) } : {}),
              ...(body.new_session !== undefined ? { new_session: Boolean(body.new_session) } : {}),
              ...(body.project ? { project: String(body.project) } : {}),
            },
          });
          break;
        case 'refresh_models':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/models/refresh', {
            method: 'POST',
            body: {},
            timeoutMs: 20000,
          });
          break;
        case 'update_auth':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/auth/config', {
            method: 'POST',
            body: {
              ...(body.auth_mode !== undefined ? { auth_mode: body.auth_mode } : {}),
              ...(body.api_key !== undefined ? { api_key: body.api_key } : {}),
              ...(body.clear_api_key !== undefined ? { clear_api_key: Boolean(body.clear_api_key) } : {}),
              ...(body.base_url !== undefined ? { base_url: body.base_url } : {}),
              ...(body.proxy_url !== undefined ? { proxy_url: body.proxy_url } : {}),
            },
          });
          break;
        case 'oauth_start':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/auth/oauth/start', {
            method: 'POST',
            body: { force: Boolean(body.force) },
            timeoutMs: 30000,
          });
          break;
        case 'oauth_submit':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/auth/oauth/submit', {
            method: 'POST',
            body: {
              session_id: String(body.session_id || ''),
              code: String(body.code || ''),
            },
            timeoutMs: 35000,
          });
          break;
        case 'oauth_logout':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/auth/oauth/logout', {
            method: 'POST',
            body: {},
          });
          break;
        default:
          sendJson(res, 400, { ok: false, error: `未知操作：${action}` });
          return true;
      }

      sendJson(res, result.ok ? 200 : result.status, result.data);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Bad request' });
    }
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'Unknown Gemini Bridge endpoint' });
  return true;
}
