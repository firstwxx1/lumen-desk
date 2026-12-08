import {
  appendStoredAiLog,
  getClaudeBridgeSettings,
  updateClaudeBridgeSettings,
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
  const stored = getClaudeBridgeSettings();
  const url = String(override.url || stored.url || '').trim().replace(/\/+$/, '');
  const token = String(override.token || stored.token || '').trim();
  const mirrorToTg =
    typeof override.mirrorToTg === 'boolean' ? override.mirrorToTg : stored.mirrorToTg;
  return {
    ...stored,
    url,
    token,
    mirrorToTg,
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
      data: { ok: false, error: '无效或受限的 Bridge 地址' },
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
          ? `连接 Bridge 超时（${Math.round(timeoutMs / 1000)}s）`
          : `无法连接 Bridge：${err?.message || String(err)}`,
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
    sendJson(res, 400, { ok: false, error: '无效或受限的 Bridge 地址' });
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
      streamErr = errText || `Bridge HTTP ${upstream.status}`;
      let errJson = null;
      try {
        errJson = errText ? JSON.parse(errText) : null;
      } catch {
        errJson = null;
      }
      sendJson(
        res,
        upstream.status || 502,
        errJson || { ok: false, error: errText || `Bridge HTTP ${upstream.status}` }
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
        error: `Bridge 流式代理异常：${err?.message || String(err)}`,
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
 * Handles all /api/claude-bridge/* routes cleanly for both prodServer.js and Vite dev middleware.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleClaudeBridgeApi(req, res, pathname, parsedUrl) {
  if (!pathname.startsWith('/api/claude-bridge/')) {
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
  if (pathname === '/api/claude-bridge/config') {
    if (method === 'GET') {
      const cfg = resolveBridgeConfig();
      sendJson(res, 200, {
        ok: true,
        configured: cfg.configured,
        url: cfg.url,
        hasToken: Boolean(cfg.token),
        tokenPreview: maskToken(cfg.token),
        mirrorToTg: cfg.mirrorToTg,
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
        const saved = updateClaudeBridgeSettings({
          url: typeof body.url === 'string' ? body.url : undefined,
          token: typeof body.token === 'string' ? body.token : undefined,
          clearToken: Boolean(body.clearToken),
          mirrorToTg: typeof body.mirrorToTg === 'boolean' ? body.mirrorToTg : undefined,
        });
        sendJson(res, 200, {
          ok: true,
          configured: Boolean(saved.url && saved.token),
          url: saved.url,
          hasToken: Boolean(saved.token),
          tokenPreview: maskToken(saved.token),
          mirrorToTg: saved.mirrorToTg,
          urlSource: saved.urlSource,
          tokenSource: saved.tokenSource,
          message: 'Claude Bridge 配置已保存至服务端',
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

  // 2. State Snapshot (GET /api/claude-bridge/state)
  if (pathname === '/api/claude-bridge/state' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 200, {
        ok: false,
        configured: false,
        url: cfg.url,
        mirrorToTg: cfg.mirrorToTg,
        error: '尚未配置 Claude Telegram Bridge 地址或 Token',
      });
      return true;
    }
    const result = await fetchBridgeJson(cfg.url, cfg.token, '/api/state', { timeoutMs: 15000 });
    sendJson(res, result.ok ? 200 : result.status, {
      ...result.data,
      ok: result.ok && result.data?.ok !== false,
      configured: true,
      bridgeUrl: cfg.url,
      mirrorToTg: cfg.mirrorToTg,
    });
    return true;
  }

  // 3. History & Notes Snapshot (GET /api/claude-bridge/history?project=...&limit=...)
  if (pathname === '/api/claude-bridge/history' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 200, {
        ok: false,
        configured: false,
        messages: [],
        notes: '',
        error: '尚未配置 Claude Telegram Bridge',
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

  // 4. Live Dual-Channel SSE Events Stream (GET /api/claude-bridge/events)
  if (pathname === '/api/claude-bridge/events' && method === 'GET') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: 'Bridge 尚未配置' });
      return true;
    }
    await proxySseStream(req, res, `${cfg.url}/api/events`, cfg.token, { method: 'GET' });
    return true;
  }

  // 5. Chat Streaming Turn (POST /api/claude-bridge/chat)
  if (pathname === '/api/claude-bridge/chat' && method === 'POST') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: '请先配置 Claude Telegram Bridge' });
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const text = String(body?.text || '').trim();
      if (!text) {
        sendJson(res, 400, { ok: false, error: '消息内容不能为空' });
        return true;
      }
      const payload = {
        text,
        project: body.project ? String(body.project) : undefined,
        stream: body.stream !== false,
        mirror_to_tg:
          typeof body.mirror_to_tg === 'boolean' ? body.mirror_to_tg : cfg.mirrorToTg,
        attachments: Array.isArray(body.attachments) ? body.attachments.slice(0, 4) : undefined,
      };
      if (payload.stream) {
        const t0 = Date.now();
        const reqBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
        const tel = {
          ttftMs: 0,
          model: 'claude',
          respText: '',
          tools: [],
          meta: null,
          error: '',
        };
        await proxySseStream(req, res, `${cfg.url}/api/chat`, cfg.token, {
          method: 'POST',
          bodyObj: payload,
          onSseBlock: (evtName, data) => {
            if (evtName === 'delta' || evtName === 'message') {
              if (tel.ttftMs === 0 && (data?.text || data?.content || data?.thinking)) {
                tel.ttftMs = Math.max(1, Date.now() - t0);
              }
              if (typeof data?.text === 'string') tel.respText = data.text;
              else if (typeof data?.content === 'string') tel.respText = data.content;
              if (Array.isArray(data?.tools)) tel.tools = data.tools.slice(0, 20);
            } else if (evtName === 'done') {
              if (data?.message?.meta) tel.meta = data.message.meta;
              if (data?.meta) tel.meta = data.meta;
              if (data?.message?.text) tel.respText = String(data.message.text);
              else if (data?.text) tel.respText = String(data.text);
              if (tel.meta?.model) tel.model = String(tel.meta.model);
              if (Array.isArray(data?.tools)) tel.tools = data.tools.slice(0, 20);
            } else if (evtName === 'error') {
              tel.error = String(data?.error || 'error');
            }
          },
          onStreamEnd: ({ respBytes, upstreamStatus, streamErr }) => {
            const totalMs = Math.max(1, Date.now() - t0);
            const meta = tel.meta && typeof tel.meta === 'object' ? tel.meta : {};
            const ok = Boolean(upstreamStatus >= 200 && upstreamStatus < 300 && !streamErr && !tel.error);
            const finalTtft = tel.ttftMs > 0 ? tel.ttftMs : totalMs;
            appendStoredAiLog({
              id: `ccli-${t0}-${Math.random().toString(36).slice(2, 7)}`,
              source: 'claude-cli',
              t: new Date(t0).toISOString(),
              method: 'CLI',
              url: `${cfg.url}/api/chat`,
              host: meta.provider ? `Claude (${meta.provider})` : 'Claude CLI',
              workspace: payload.project || '默认',
              model: String(meta.model || tel.model || 'claude'),
              status: ok ? 200 : upstreamStatus >= 400 ? upstreamStatus : 500,
              ok,
              isStream: true,
              ttftMs: finalTtft,
              ms: totalMs,
              decodeMs: Math.max(0, totalMs - finalTtft),
              inputTokens: Number(meta.input_tokens || 0),
              outputTokens: Number(meta.output_tokens || 0),
              cacheReadTokens: Number(meta.cache_read_tokens || 0),
              reqBytes,
              respBytes,
              tools: tel.tools,
              reqPreview: JSON.stringify(
                { project: payload.project || '默认', prompt: payload.text.slice(0, 1200) },
                null,
                2
              ),
              respPreview: (tel.respText || tel.error || streamErr || '').slice(0, 2500),
            });
          },
        });
      } else {
        const result = await fetchBridgeJson(cfg.url, cfg.token, '/api/chat', {
          method: 'POST',
          body: payload,
          timeoutMs: 300000,
        });
        sendJson(res, result.ok ? 200 : result.status, result.data);
      }
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Bad request' });
    }
    return true;
  }

  // 5b. Image / File Upload to Remote Project Workspace (POST /api/claude-bridge/upload)
  if (pathname === '/api/claude-bridge/upload' && method === 'POST') {
    if (!cfg.configured) {
      sendJson(res, 503, { ok: false, configured: false, error: '请先配置 Claude Telegram Bridge' });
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

  // 6. Control Actions (POST /api/claude-bridge/action)
  if (pathname === '/api/claude-bridge/action' && method === 'POST') {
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

      if (action === 'set_mirror') {
        const saved = updateClaudeBridgeSettings({ mirrorToTg: Boolean(body.mirrorToTg) });
        sendJson(res, 200, { ok: true, mirrorToTg: saved.mirrorToTg });
        return true;
      }

      if (!cfg.configured) {
        sendJson(res, 503, { ok: false, configured: false, error: 'Bridge 尚未配置' });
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
        case 'update_provider':
          result = await fetchBridgeJson(cfg.url, cfg.token, '/api/provider', {
            method: 'POST',
            body: {
              ...(body.provider !== undefined ? { provider: body.provider } : {}),
              ...(body.model !== undefined ? { model: body.model } : {}),
              ...(body.effort !== undefined ? { effort: body.effort } : {}),
              ...(body.new_session !== undefined ? { new_session: Boolean(body.new_session) } : {}),
              ...(body.collab_enabled !== undefined
                ? { collab_enabled: Boolean(body.collab_enabled) }
                : {}),
              ...(body.collab_worker !== undefined ? { collab_worker: body.collab_worker } : {}),
            },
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

  sendJson(res, 404, { ok: false, error: 'Unknown Claude Bridge endpoint' });
  return true;
}
