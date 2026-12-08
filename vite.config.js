import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {
  handleQuotaProbe,
  handleGoogleOAuthCallback,
} from './server/quotaProbe.js';
import {
  handleWorkbenchApi,
  isRequestAuthenticated,
  startBackgroundScheduler,
  getStoredAiLogs,
  appendStoredAiLog,
  clearStoredAiLogs,
} from './server/workbenchStore.js';
import { handleClaudeBridgeApi } from './server/claudeBridge.js';
import { handleGeminiBridgeApi } from './server/geminiBridge.js';
import { handleGeminiOAuthChatApi } from './server/geminiOAuthChat.js';
import { handleIpQualityApi } from './server/ipQuality.js';
import { handleSecretVaultApi } from './server/secretVault.js';

/**
 * 仅在本地开发模式 (vite dev) 生效的轻量流式转发与多账号额度探测中间件 v2.0
 * - /api/ai-proxy   : 解决浏览器直连自建/第三方 AI API 时的 CORS 限制
 * - /api/quota-probe: 支持 WorkBuddy(扫码/续期/签到)、Gemini/Claude/Codex/Copilot OAuth、Magpie、面板池及 HTTP 代理隧道
 */
function localAiProxyPlugin() {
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

  return {
    name: 'local-ai-proxy',
    configureServer(server) {
      startBackgroundScheduler();

      // Unified Workbench Auth / Cloud Sync / 24x7 Scheduler / Relay API
      server.middlewares.use(async (req, res, next) => {
        try {
          const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
          const pathname = parsedUrl.pathname;
          if (await handleWorkbenchApi(req, res, pathname, parsedUrl)) {
            return;
          }
          if (pathname.startsWith('/api/vault')) {
            if (!isRequestAuthenticated(req)) {
              res.statusCode = 401;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' }));
              return;
            }
            if (await handleSecretVaultApi(req, res, pathname)) {
              return;
            }
          }
          if (await handleClaudeBridgeApi(req, res, pathname, parsedUrl)) {
            return;
          }
          if (await handleGeminiBridgeApi(req, res, pathname, parsedUrl)) {
            return;
          }
          if (await handleGeminiOAuthChatApi(req, res, pathname, parsedUrl)) {
            return;
          }
          if (
            (pathname === '/api/ai-requests' ||
              pathname === '/api/quota-probe' ||
              pathname === '/api/ai-proxy' ||
              pathname === '/api/ip-check') &&
            !isRequestAuthenticated(req)
          ) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, authRequired: true, message: '请先输入访问密码解锁工作台' }));
            return;
          }
          if (await handleIpQualityApi(req, res, pathname, parsedUrl)) {
            return;
          }
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, message: err?.message || String(err) }));
          return;
        }
        next();
      });

      server.middlewares.use('/api/ai-requests', (req, res) => {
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
        res.end(JSON.stringify({ ok: true, total: rows.length, rows }));
      });

      server.middlewares.use('/api/oauth/google/callback', async (req, res) => {
        try {
          const result = await handleGoogleOAuthCallback(req.url || '/');
          res.statusCode = result.statusCode || 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(result.html);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(`OAuth callback error: ${err?.message || String(err)}`);
        }
      });

      server.middlewares.use('/api/quota-probe', async (req, res) => {
        if ((req.method || 'GET').toUpperCase() !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, message: 'Method Not Allowed (use POST)' }));
          return;
        }
        try {
          const chunks = [];
          for await (const chunk of req) {
            chunks.push(chunk);
          }
          const raw = Buffer.concat(chunks).toString('utf8');
          const body = raw ? JSON.parse(raw) : {};
          const result = await handleQuotaProbe(body);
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
      });

      server.middlewares.use('/api/ai-proxy', async (req, res) => {
        const targetUrl = req.headers['x-target-url'];
        if (
          !targetUrl ||
          !/^https?:\/\//i.test(String(targetUrl)) ||
          String(targetUrl).includes('/api/ai-proxy')
        ) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Missing or invalid x-target-url header' }));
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
            forwardHeaders[key] = String(req.headers[key]);
          }
        }

        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        const bodyBuf = chunks.length ? Buffer.concat(chunks) : undefined;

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
          const upstream = await fetch(String(targetUrl), {
            method: req.method || 'GET',
            headers: forwardHeaders,
            body:
              req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase())
                ? bodyBuf
                : undefined,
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
            recordAiLog({
              id: `loc-${t0}-${Math.random().toString(36).slice(2, 7)}`,
              t: new Date(t0).toISOString(),
              method: (req.method || 'GET').toUpperCase(),
              url: String(targetUrl),
              model: reqModel || '(endpoint)',
              status: upstream.status,
              ok: upstream.ok,
              ttftMs: Date.now() - t0,
              ms: Date.now() - t0,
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
            url: String(targetUrl),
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
          recordAiLog({
            id: `loc-${t0}-${Math.random().toString(36).slice(2, 7)}`,
            t: new Date(t0).toISOString(),
            method: (req.method || 'GET').toUpperCase(),
            url: String(targetUrl),
            model: reqModel || '(error)',
            status: 502,
            ok: false,
            ttftMs: Date.now() - t0,
            ms: Date.now() - t0,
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
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load .env / .env.local so Sub2API-style GEMINI_OAUTH_CLIENT_ID / SECRET work seamlessly
  const env = loadEnv(mode, process.cwd(), '');
  if (env.GEMINI_OAUTH_CLIENT_ID && !process.env.GEMINI_OAUTH_CLIENT_ID) {
    process.env.GEMINI_OAUTH_CLIENT_ID = env.GEMINI_OAUTH_CLIENT_ID;
  }
  if (env.GEMINI_OAUTH_CLIENT_SECRET && !process.env.GEMINI_OAUTH_CLIENT_SECRET) {
    process.env.GEMINI_OAUTH_CLIENT_SECRET = env.GEMINI_OAUTH_CLIENT_SECRET;
  }
  for (const key of [
    'CLAUDE_BRIDGE_URL',
    'CLAUDE_BRIDGE_TOKEN',
    'CLAUDE_BRIDGE_MIRROR_TG',
    'GEMINI_BRIDGE_URL',
    'GEMINI_BRIDGE_TOKEN',
  ]) {
    if (env[key] && !process.env[key]) {
      process.env[key] = env[key];
    }
  }
  return {
    plugins: [react(), tailwindcss(), localAiProxyPlugin()],
    server: {
      watch: {
        ignored: ['**/data/**'],
      },
    },
    build: {
      chunkSizeWarningLimit: 500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
          },
        },
      },
    },
  };
});
