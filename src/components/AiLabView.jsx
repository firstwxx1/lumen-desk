import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  History,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Minimize2,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Swords,
  Terminal,
  Trash2,
  Trophy,
  User,
  Wifi,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import LumenCard from './LumenCard';
const ClaudeBotPane = lazy(() => import('./ClaudeBotPane'));
const GeminiBotPane = lazy(() => import('./GeminiBotPane'));
import { parseMarkdown } from '../utils/markdown';
import { copyToClipboard } from '../utils/clipboard';
import { isHydratingCloud, queueCloudPush } from '../utils/cloudSync';

const PROFILES_STORAGE_KEY = 'lumen_ai_profiles_v1';
const ACTIVE_PROFILE_KEY = 'lumen_ai_active_profile_v1';
const SESSIONS_STORAGE_KEY = 'lumen_ai_sessions_v1';
const ACTIVE_SESSION_KEY = 'lumen_ai_active_session_v1';
const MAX_SAVED_SESSIONS = 30;

function loadSavedSessions() {
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((s) => s && s.id && Array.isArray(s.messages) && s.messages.length > 0)
          .slice(0, MAX_SAVED_SESSIONS)
      : [];
  } catch {
    return [];
  }
}

function sanitizeSessions(list, maxImageChars = 260000) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && s.id && Array.isArray(s.messages) && s.messages.length > 0)
    .slice(0, MAX_SAVED_SESSIONS)
    .map((s) => ({
      ...s,
      messages: s.messages.slice(-80).map((m) => {
        const cleanMeta = m.meta ? { ...m.meta, streaming: false } : undefined;
        if (!Array.isArray(m.images) || m.images.length === 0) {
          return { ...m, ...(cleanMeta ? { meta: cleanMeta } : {}) };
        }
        const cleanImages = m.images
          .filter((img) => img && (!maxImageChars || String(img.dataUrl || '').length <= maxImageChars))
          .slice(0, 4);
        return {
          ...m,
          ...(cleanMeta ? { meta: cleanMeta } : {}),
          ...(cleanImages.length > 0 ? { images: cleanImages } : { images: undefined }),
        };
      }),
    }));
}

function persistSessionsToLocal(list) {
  const cleaned = sanitizeSessions(list, 260000);
  try {
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(cleaned));
    return cleaned;
  } catch {
    // Fallback: strip base64 images if localStorage quota exceeded
    const textOnly = sanitizeSessions(list, 1);
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(textOnly));
    } catch {
      // ignore
    }
    return textOnly;
  }
}

function deriveSessionTitle(msgs = []) {
  const firstUser = msgs.find((m) => m.role === 'user' && m.content?.trim());
  if (!firstUser) return '新对话';
  const clean = firstUser.content.replace(/\s+/g, ' ').trim();
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
}

function formatSessionTime(ts) {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`;
}

const DEFAULT_PROFILES = [
  {
    id: 'prof-custom-gateway',
    name: '自建 OpenAI 兼容网关',
    protocol: 'openai',
    baseUrl: 'https://your-gateway.example.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
    temperature: 0.7,
    stream: true,
  },
  {
    id: 'prof-deepseek',
    name: 'DeepSeek 官方接口',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
    temperature: 0.7,
    stream: true,
  },
  {
    id: 'prof-anthropic',
    name: 'Anthropic Claude 原生',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKey: '',
    model: 'claude-3-5-sonnet-latest',
    systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
    temperature: 0.7,
    stream: true,
  },
  {
    id: 'prof-openai',
    name: 'OpenAI / 通用中转',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
    temperature: 0.7,
    stream: true,
  },
  {
    id: 'prof-deepseek',
    name: 'DeepSeek 官方',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
    temperature: 0.7,
    stream: true,
  },
];

const SYSTEM_PRESETS = [
  { label: '通用助手', text: '你是一个专业、简洁、直接的 AI 助手。' },
  {
    label: 'Linux 运维',
    text: '你是资深 Linux/Docker/Nginx/Caddy 运维架构师，给出可直接复制执行的命令与排障步骤，避免废话。',
  },
  {
    label: '代码审查',
    text: '你是资深全栈架构师，请重点指出代码中的边界 Bug、安全隐患与更简洁的重构方案。',
  },
  { label: '极简测速', text: '请用一句话简洁回复。' },
];

function loadProfiles() {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return DEFAULT_PROFILES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PROFILES;
  } catch {
    return DEFAULT_PROFILES;
  }
}

function normalizeEndpoint(baseUrl, path) {
  let base = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  if (path === '/chat/completions' && base.endsWith('/chat/completions')) return base;
  if (path === '/messages' && base.endsWith('/messages')) return base;
  if (path === '/models' && base.endsWith('/models')) return base;
  base = base
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/models$/i, '');
  if (!/\/v\d+(?:beta)?$/i.test(base) && !base.includes('/v1')) {
    return `${base}/v1${path}`;
  }
  return `${base}${path}`;
}

async function doApiFetch({
  targetUrl,
  method = 'GET',
  headers = {},
  body,
  useProxy,
  signal,
}) {
  if (String(targetUrl || '').startsWith('/api/')) {
    return fetch(targetUrl, {
      method,
      credentials: 'same-origin',
      headers,
      body,
      signal,
    });
  }
  if (useProxy) {
    return fetch('/api/ai-proxy', {
      method,
      credentials: 'same-origin',
      headers: {
        ...headers,
        'x-target-url': targetUrl,
      },
      body,
      signal,
    });
  }
  return fetch(targetUrl, {
    method,
    headers,
    body,
    signal,
  });
}

function normalizeGeminiBase(baseUrl) {
  let base = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return 'https://generativelanguage.googleapis.com/v1beta';
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  base = base.replace(/\/models(?:\/.*)?$/i, '');
  if (!/\/v1(?:beta)?$/i.test(base)) {
    base = `${base}/v1beta`;
  }
  return base;
}

const PROTO_BADGE = {
  openai: 'OAI',
  anthropic: 'ANT',
  gemini: 'GEM',
  'gemini-oauth': 'G-OA',
};

const ARENA_BENCHMARK_PROMPTS = [
  {
    id: 'speed',
    label: '⚡ 极速首字测速',
    text: '用两句话概括 HTTPS TLS 握手的核心步骤，力求精准简短。',
  },
  {
    id: 'logic',
    label: '🧠 防降智逻辑探针',
    text: '9.11 和 9.9 哪个更大？另外请数一数英文单词 strawberry 中包含几个字母 r，直接给出结论并附一句话理由。',
  },
  {
    id: 'code',
    label: '💻 运维实战代码',
    text: '写一段精简的 Nginx location 配置：代理 /api/ 到 http://127.0.0.1:3080 且关闭 SSE 缓冲确保流式输出不卡顿。',
  },
];

// Tiny valid 1x1 red PNG fallback (guaranteed valid PNG bytes for Vision probe)
const FALLBACK_RED_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

function generateRedProbePngBase64() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#E52521';
      ctx.fillRect(0, 0, 48, 48);
      const url = canvas.toDataURL('image/png');
      const idx = url.indexOf(',');
      if (idx > 0) return url.slice(idx + 1);
    }
  } catch {
    // fallback
  }
  return FALLBACK_RED_PNG_BASE64;
}

function normalizeModelComparable(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^models\//, '')
    .replace(/^(openai|anthropic|google|deepseek|meta-llama|qwen)\//, '')
    .replace(/:(free|extended|thinking)$/i, '')
    .replace(/@.*$/, '')
    .replace(/[-_](?:202\d{5}|202\d-\d{2}-\d{2}|latest|preview|exp-\d+)$/i, '')
    .replace(/\./g, '-');
}

/**
 * Smart Model Mismatch Detector (catches silent proxy substitution like claude-sonnet -> gpt-4o-mini)
 */
function isModelMismatch(requestedModel, returnedModel) {
  const req = normalizeModelComparable(requestedModel);
  const ret = normalizeModelComparable(returnedModel);
  if (!req || !ret) return false;
  if (req === ret) return false;
  if (ret.startsWith(req) || req.startsWith(ret)) return false;
  return true;
}

function buildAuthHeaders(profile) {
  const headers = { 'Content-Type': 'application/json' };
  if (profile.protocol === 'gemini-oauth') {
    return headers;
  }
  const key = (profile.apiKey || '').trim();
  if (profile.protocol === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else if (profile.protocol === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
  } else {
    if (key) headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function buildProtocolChatRequest(
  profile,
  modelId,
  historyMsgs,
  {
    stream = true,
    maxTokens = 2048,
    temperature = 0.7,
    systemPrompt = '',
    tools = null,
    jsonMode = false,
  } = {}
) {
  const proto = profile.protocol || 'openai';
  const model = (modelId || profile.model || '').trim();

  if (proto === 'gemini' || proto === 'gemini-oauth') {
    const contents = historyMsgs.map((m) => {
      const parts = [];
      if (Array.isArray(m.images)) {
        m.images.forEach((img) => {
          parts.push({
            inline_data: {
              mime_type: img.mimeType || 'image/png',
              data: img.base64,
            },
          });
        });
      }
      if (m.content) parts.push({ text: m.content });
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      };
    });
    const basePayload = {
      contents,
      generationConfig: {
        temperature: Number(temperature ?? 0.7),
        maxOutputTokens: maxTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
      ...(systemPrompt?.trim()
        ? { systemInstruction: { parts: [{ text: systemPrompt.trim() }] } }
        : {}),
      ...(tools
        ? {
            tools: [
              {
                functionDeclarations: tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parameters: t.parameters,
                })),
              },
            ],
          }
        : {}),
    };
    if (proto === 'gemini-oauth') {
      return {
        targetUrl: '/api/gemini-oauth/chat',
        payload: {
          accountId: profile.oauthAccountId || 'auto',
          model: model || 'gemini-4-neon-high',
          stream: Boolean(stream),
          ...basePayload,
        },
        proto,
      };
    }
    const base = normalizeGeminiBase(profile.baseUrl);
    const targetUrl = `${base}/models/${encodeURIComponent(model)}:${
      stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
    }`;
    return { targetUrl, payload: basePayload, proto };
  }

  if (proto === 'anthropic') {
    const targetUrl = normalizeEndpoint(profile.baseUrl, '/messages');
    const messages = historyMsgs.map((m) => {
      if (Array.isArray(m.images) && m.images.length > 0) {
        const blocks = m.images.map((img) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mimeType || 'image/png',
            data: img.base64,
          },
        }));
        if (m.content) blocks.push({ type: 'text', text: m.content });
        return { role: m.role, content: blocks };
      }
      return { role: m.role, content: m.content };
    });
    const payload = {
      model,
      max_tokens: maxTokens,
      temperature: Number(temperature ?? 0.7),
      stream: Boolean(stream),
      ...(systemPrompt?.trim() ? { system: systemPrompt.trim() } : {}),
      ...(tools
        ? {
            tools: tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
          }
        : {}),
      messages,
    };
    return { targetUrl, payload, proto };
  }

  // OpenAI-compatible (/v1/chat/completions)
  const targetUrl = normalizeEndpoint(profile.baseUrl, '/chat/completions');
  const messages = [
    ...(systemPrompt?.trim() ? [{ role: 'system', content: systemPrompt.trim() }] : []),
    ...historyMsgs.map((m) => {
      if (Array.isArray(m.images) && m.images.length > 0) {
        const blocks = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        m.images.forEach((img) => {
          blocks.push({
            type: 'image_url',
            image_url: {
              url: img.dataUrl || `data:${img.mimeType || 'image/png'};base64,${img.base64}`,
            },
          });
        });
        return { role: m.role, content: blocks };
      }
      return { role: m.role, content: m.content };
    }),
  ];
  const payload = {
    model,
    max_tokens: maxTokens,
    temperature: Number(temperature ?? 0.7),
    stream: Boolean(stream),
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    ...(tools
      ? {
          tools: tools.map((t) => ({
            type: 'function',
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            },
          })),
          tool_choice: 'auto',
        }
      : {}),
    messages,
  };
  return { targetUrl, payload, proto };
}

function parseProtocolSseEvent(proto, evt) {
  let model = '';
  let deltaText = '';
  let deltaReason = '';
  let usageIn = null;
  let usageOut = null;
  let hasToolCall = false;

  if (proto === 'gemini' || proto === 'gemini-oauth') {
    model = evt?.modelVersion || evt?.model || '';
    if (evt?.usageMetadata) {
      usageIn = evt.usageMetadata.promptTokenCount ?? null;
      usageOut = evt.usageMetadata.candidatesTokenCount ?? null;
    }
    const parts = evt?.candidates?.[0]?.content?.parts || [];
    for (const p of parts) {
      if (p.functionCall) hasToolCall = true;
      if (p.thought && p.text) deltaReason += p.text;
      else if (p.text) deltaText += p.text;
    }
    return { model, deltaText, deltaReason, usageIn, usageOut, hasToolCall };
  }

  if (proto === 'anthropic') {
    model = evt?.model || evt?.message?.model || '';
    if (evt?.usage) {
      usageIn = evt.usage.input_tokens ?? null;
      usageOut = evt.usage.output_tokens ?? null;
    }
    if (evt?.message?.usage) {
      usageIn = evt.message.usage.input_tokens ?? usageIn;
      usageOut = evt.message.usage.output_tokens ?? usageOut;
    }
    if (evt?.type === 'content_block_start' && evt?.content_block?.type === 'tool_use') {
      hasToolCall = true;
    }
    if (evt?.type === 'content_block_delta') {
      if (evt.delta?.type === 'text_delta') deltaText = evt.delta.text || '';
      if (evt.delta?.type === 'thinking_delta') deltaReason = evt.delta.thinking || '';
      if (evt.delta?.type === 'input_json_delta') hasToolCall = true;
    }
    return { model, deltaText, deltaReason, usageIn, usageOut, hasToolCall };
  }

  // OpenAI-compatible
  model = evt?.model || '';
  if (evt?.usage) {
    usageIn = evt.usage.prompt_tokens ?? evt.usage.input_tokens ?? null;
    usageOut = evt.usage.completion_tokens ?? evt.usage.output_tokens ?? null;
  }
  const delta = evt?.choices?.[0]?.delta;
  if (delta) {
    deltaText = delta.content || '';
    deltaReason = delta.reasoning_content || delta.reasoning || '';
    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
      hasToolCall = true;
    }
  }
  return { model, deltaText, deltaReason, usageIn, usageOut, hasToolCall };
}

function parseProtocolJsonResponse(proto, json) {
  if (!json || typeof json !== 'object') {
    return { model: '', text: '', reasoning: '', usageIn: null, usageOut: null, hasToolCall: false };
  }
  if (proto === 'gemini' || proto === 'gemini-oauth') {
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join('');
    const reasoning = parts.filter((p) => p.thought && p.text).map((p) => p.text).join('');
    const hasToolCall = parts.some((p) => Boolean(p.functionCall));
    return {
      model: json.modelVersion || json.model || '',
      text,
      reasoning,
      usageIn: json.usageMetadata?.promptTokenCount ?? null,
      usageOut: json.usageMetadata?.candidatesTokenCount ?? null,
      hasToolCall,
    };
  }
  if (proto === 'anthropic') {
    const blocks = Array.isArray(json.content) ? json.content : [];
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const reasoning = blocks.filter((b) => b.type === 'thinking').map((b) => b.thinking).join('');
    const hasToolCall = blocks.some((b) => b.type === 'tool_use');
    return {
      model: json.model || '',
      text,
      reasoning,
      usageIn: json.usage?.input_tokens ?? null,
      usageOut: json.usage?.output_tokens ?? null,
      hasToolCall,
    };
  }
  const msg = json?.choices?.[0]?.message || {};
  return {
    model: json.model || '',
    text: msg.content || '',
    reasoning: msg.reasoning_content || msg.reasoning || '',
    usageIn: json.usage?.prompt_tokens ?? json.usage?.input_tokens ?? null,
    usageOut: json.usage?.completion_tokens ?? json.usage?.output_tokens ?? null,
    hasToolCall: Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0,
  };
}

function extractErrorMessage(json, status) {
  if (typeof json?.error === 'string') return json.error;
  if (typeof json?.error?.message === 'string') return json.error.message;
  if (typeof json?.message === 'string') return json.message;
  if (json?.error) return JSON.stringify(json.error);
  return `HTTP ${status}`;
}

function formatRawOutput(json, rawText) {
  if (json) {
    try {
      const pretty = JSON.stringify(json, null, 2);
      return pretty.length > 4500
        ? `${pretty.slice(0, 4500)}\n... (已截断，完整返回共 ${pretty.length} 字符)`
        : pretty;
    } catch {
      // fallthrough
    }
  }
  if (!rawText) return '';
  try {
    const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
    return pretty.length > 4500 ? `${pretty.slice(0, 4500)}\n... (已截断)` : pretty;
  } catch {
    return String(rawText).slice(0, 4500);
  }
}

function fmtLatency(ms) {
  const n = Number(ms || 0);
  if (!n || n <= 0) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)}ms`;
}

function getTtftColor(ms) {
  const n = Number(ms || 0);
  if (!n || n <= 0) return 'var(--muted)';
  if (n <= 1500) return '#10B981';
  if (n <= 5000) return '#F59E0B';
  return '#F97316';
}

export default function AiLabView({ onNotify, onZenChange }) {
  const [profiles, setProfiles] = useState(loadProfiles);
  const [activeId, setActiveId] = useState(() => {
    const initial = loadProfiles();
    try {
      const savedPid = localStorage.getItem(ACTIVE_PROFILE_KEY);
      if (savedPid && initial.some((p) => p.id === savedPid)) return savedPid;
    } catch {
      // ignore
    }
    return initial[0]?.id || '';
  });
  const [useProxy, setUseProxy] = useState(true);
  const [showKey, setShowKey] = useState(false);

  // Main workspace mode: 'chat' | 'arena' | 'diagnostics' | 'claude' | 'gemini' (remembered per tab session)
  const [mode, setMode] = useState(() => {
    try {
      const m = sessionStorage.getItem('lumen_ai_mode');
      if (['chat', 'arena', 'diagnostics', 'claude', 'gemini'].includes(m)) return m;
    } catch {
      // ignore
    }
    return 'chat';
  });
  const [claudeStatus, setClaudeStatus] = useState({
    configured: false,
    connected: false,
    running: false,
    project: '',
  });
  const [geminiStatus, setGeminiStatus] = useState({
    configured: false,
    connected: false,
    authReady: false,
    running: false,
    project: '',
  });
  const [geminiOAuthAccounts, setGeminiOAuthAccounts] = useState([]);
  const fetchGeminiOAuthAccounts = () =>
    fetch('/api/gemini-oauth/accounts', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && Array.isArray(data.accounts)) {
          setGeminiOAuthAccounts(data.accounts);
          return data.accounts;
        }
        return [];
      })
      .catch(() => []);
  useEffect(() => {
    let alive = true;
    fetch('/api/claude-bridge/config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data?.ok) return;
        setClaudeStatus((prev) => ({
          ...prev,
          configured: Boolean(data.configured),
        }));
      })
      .catch(() => {});
    fetch('/api/gemini-bridge/config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data?.ok) return;
        setGeminiStatus((prev) => ({
          ...prev,
          configured: Boolean(data.configured),
        }));
      })
      .catch(() => {});
    fetchGeminiOAuthAccounts();
    return () => {
      alive = false;
    };
  }, []);
  const [showRibbon, setShowRibbon] = useState(true);
  const [zenFullscreen, setZenFullscreen] = useState(false);

  useEffect(() => {
    onZenChange?.(zenFullscreen);
    if (!zenFullscreen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setZenFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [zenFullscreen, onZenChange]);

  useEffect(() => () => onZenChange?.(false), [onZenChange]);

  // Collapsible overlays (API channels & settings are hidden by default!)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);
  const [editingProfile, setEditingProfile] = useState(null);

  // Health, Models & Batch Ping cache per profile
  const [healthMap, setHealthMap] = useState({});
  const [modelsByProfile, setModelsByProfile] = useState({});
  const [batchChecking, setBatchChecking] = useState(false);
  const [batchPinging, setBatchPinging] = useState(false);
  const [testingModels, setTestingModels] = useState(false);
  const [testingPing, setTestingPing] = useState(false);
  const [lastDiag, setLastDiag] = useState(null);
  const [modelFilter, setModelFilter] = useState('');

  // Feature 2: Multi-Model Batch Ping (inside Diagnostics Models Explorer)
  const [modelPingMode, setModelPingMode] = useState(false);
  const [selectedModelsForPing, setSelectedModelsForPing] = useState(() => new Set());
  const [modelPingResults, setModelPingResults] = useState({});
  const [batchModelPinging, setBatchModelPinging] = useState(false);

  // Feature 3: 4-Way Agent Capability Probe Suite (SSE / Tools / Vision / JSON)
  const [capResults, setCapResults] = useState({});
  const [testingCaps, setTestingCaps] = useState(false);

  // Feature 1: Arena Multi-Channel Concurrent Streaming Race
  const [arenaSlots, setArenaSlots] = useState(() => {
    const initial = loadProfiles();
    const withKeys = initial.filter(
      (p) => Boolean(p.apiKey) || p.protocol === 'gemini-oauth'
    );
    const seed = (withKeys.length >= 2 ? withKeys : initial).slice(0, 2);
    return seed.map((p, idx) => ({
      slotId: `slot-${idx}-${p.id}`,
      profileId: p.id,
      modelOverride: p.model || '',
    }));
  });
  const [arenaPrompt, setArenaPrompt] = useState(ARENA_BENCHMARK_PROMPTS[0].text);
  const [arenaRunning, setArenaRunning] = useState(false);
  const [arenaResults, setArenaResults] = useState({});

  // Persistent Multi-Session Chat State (+ Feature 3 Vision image attachments)
  const [sessions, setSessions] = useState(loadSavedSessions);
  const [activeSessionId, setActiveSessionId] = useState(() => {
    const saved = loadSavedSessions();
    try {
      const storedSid = localStorage.getItem(ACTIVE_SESSION_KEY);
      if (storedSid === '__NEW__') return '';
      if (storedSid && saved.some((s) => s.id === storedSid)) return storedSid;
    } catch {
      // ignore
    }
    return saved[0]?.id || '';
  });
  const [messages, setMessages] = useState(() => {
    const saved = loadSavedSessions();
    try {
      const storedSid = localStorage.getItem(ACTIVE_SESSION_KEY);
      if (storedSid === '__NEW__') return [];
      const found =
        (storedSid ? saved.find((s) => s.id === storedSid) : null) || saved[0];
      return found?.messages || [];
    } catch {
      return saved[0]?.messages || [];
    }
  });
  const [promptInput, setPromptInput] = useState('');
  const [chatImages, setChatImages] = useState([]);
  const [isStreaming, setIsStreaming] = useState(false);

  const abortRef = useRef(null);
  const arenaAbortsRef = useRef([]);
  const chatEndRef = useRef(null);
  const channelMenuRef = useRef(null);
  const modelMenuRef = useRef(null);
  const sessionMenuRef = useRef(null);
  const apiKeyInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const activeProfile =
    profiles.find((p) => p.id === activeId) || profiles[0];
  const fetchedModels = modelsByProfile[activeProfile?.id] || [];
  const activeHealth = healthMap[activeProfile?.id] || null;
  const activeModelPingMap = modelPingResults[activeProfile?.id] || {};
  const activeCaps = capResults[activeProfile?.id] || null;

  useEffect(() => {
    try {
      if (activeId) localStorage.setItem(ACTIVE_PROFILE_KEY, activeId);
    } catch {
      // ignore
    }
  }, [activeId]);

  useEffect(() => {
    try {
      sessionStorage.setItem('lumen_ai_mode', mode);
    } catch {
      // ignore
    }
  }, [mode]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionId || '__NEW__');
    } catch {
      // ignore
    }
  }, [activeSessionId]);

  const profilesMountedRef = useRef(false);
  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      // ignore
    }
    if (!profilesMountedRef.current) {
      profilesMountedRef.current = true;
      return;
    }
    if (!isHydratingCloud()) {
      queueCloudPush({ aiProfiles: profiles }, 1100);
    }
  }, [profiles]);

  // Persist current chat messages into sessions (syncs immediately to localStorage + cloud when idle)
  const messagesMountedRef = useRef(false);
  useEffect(() => {
    if (!messagesMountedRef.current) {
      messagesMountedRef.current = true;
      return;
    }
    if (messages.length === 0) return;

    let sid = activeSessionIdRef.current;
    if (!sid) {
      sid = `sess-${Date.now()}`;
      activeSessionIdRef.current = sid;
      setActiveSessionId(sid);
    }

    const updatedSession = {
      id: sid,
      title: deriveSessionTitle(messages),
      profileId: activeProfile?.id || '',
      profileName: activeProfile?.name || '',
      model: activeProfile?.model || '',
      updatedAt: Date.now(),
      messages,
    };

    const nextList = [
      updatedSession,
      ...sessionsRef.current.filter((s) => s.id !== sid),
    ].slice(0, MAX_SAVED_SESSIONS);

    sessionsRef.current = nextList;
    setSessions(nextList);
    persistSessionsToLocal(nextList);

    if (!isStreaming && !isHydratingCloud()) {
      queueCloudPush({ aiSessions: sanitizeSessions(nextList, 100000) }, 1200);
    }
  }, [messages, isStreaming]);

  useEffect(() => {
    const onHydrated = (e) => {
      if (Array.isArray(e.detail?.aiProfiles) && e.detail.aiProfiles.length > 0) {
        setProfiles(e.detail.aiProfiles);
      }
      if (Array.isArray(e.detail?.aiSessions) && e.detail.aiSessions.length > 0) {
        setSessions(e.detail.aiSessions);
        sessionsRef.current = e.detail.aiSessions;
        // If current chat canvas is empty and user hasn't explicitly started a blank new chat, load latest
        if (messagesRef.current.length === 0) {
          const storedSid = localStorage.getItem(ACTIVE_SESSION_KEY);
          if (storedSid !== '__NEW__') {
            const target =
              (storedSid
                ? e.detail.aiSessions.find((s) => s.id === storedSid)
                : null) || e.detail.aiSessions[0];
            if (target?.messages?.length > 0) {
              setActiveSessionId(target.id);
              activeSessionIdRef.current = target.id;
              setMessages(target.messages);
            }
          }
        }
      }
    };
    window.addEventListener('lumen-cloud-hydrated', onHydrated);
    return () => window.removeEventListener('lumen-cloud-hydrated', onHydrated);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setChannelMenuOpen(false);
        setModelMenuOpen(false);
        setSessionMenuOpen(false);
        setEditingProfile(null);
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!channelMenuOpen && !modelMenuOpen && !sessionMenuOpen) return undefined;
    const onDocClick = (e) => {
      if (
        channelMenuOpen &&
        channelMenuRef.current &&
        !channelMenuRef.current.contains(e.target)
      ) {
        setChannelMenuOpen(false);
      }
      if (
        modelMenuOpen &&
        modelMenuRef.current &&
        !modelMenuRef.current.contains(e.target)
      ) {
        setModelMenuOpen(false);
      }
      if (
        sessionMenuOpen &&
        sessionMenuRef.current &&
        !sessionMenuRef.current.contains(e.target)
      ) {
        setSessionMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [channelMenuOpen, modelMenuOpen]);

  const openDrawerForKey = () => {
    setChannelMenuOpen(false);
    setModelMenuOpen(false);
    setDrawerOpen(true);
    setTimeout(() => apiKeyInputRef.current?.focus(), 80);
  };

  const updateActiveProfile = (patch) => {
    setProfiles((prev) =>
      prev.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p))
    );
  };

  const handleSelectProfile = (id) => {
    setActiveId(id);
    setModelFilter('');
    setSelectedModelsForPing(new Set());
    setModelPingMode(false);
    setChannelMenuOpen(false);
    setModelMenuOpen(false);
    setLastDiag(healthMap[id] || null);
    setShowRibbon(Boolean(healthMap[id]));
  };

  /* ---------- Connectivity Check: GET /models (OpenAI / Anthropic / Gemini Native / Gemini OAuth Pool) ---------- */
  const probeModels = async (prof = activeProfile, silent = false) => {
    if (!prof?.baseUrl && prof?.protocol !== 'gemini' && prof?.protocol !== 'gemini-oauth') return null;
    if (!silent) setTestingModels(true);
    const isGemOAuth = prof.protocol === 'gemini-oauth';
    const targetUrl = isGemOAuth
      ? '/api/gemini-oauth/models'
      : prof.protocol === 'gemini'
      ? `${normalizeGeminiBase(prof.baseUrl)}/models`
      : normalizeEndpoint(prof.baseUrl, '/models');
    const t0 = performance.now();

    try {
      const resp = await doApiFetch({
        targetUrl,
        method: isGemOAuth ? 'POST' : 'GET',
        headers: buildAuthHeaders(prof),
        body: isGemOAuth ? JSON.stringify({ accountId: prof.oauthAccountId || 'auto' }) : undefined,
        useProxy,
      });
      const ms = Math.round(performance.now() - t0);
      const rawText = await resp.text();
      let json = null;
      try {
        json = JSON.parse(rawText);
      } catch {
        // non-json
      }

      const list = Array.isArray(json?.data)
        ? json.data.map((m) => m.id || m.name).filter(Boolean).sort()
        : Array.isArray(json?.models)
        ? json.models
            .map((m) => {
              const rawName = typeof m === 'string' ? m : m.id || m.name || '';
              return prof.protocol === 'gemini'
                ? String(rawName).replace(/^models\//, '')
                : rawName;
            })
            .filter(Boolean)
            .sort()
        : [];

      const ok = resp.ok;
      const result = {
        type: 'models',
        ok,
        status: resp.status,
        ms,
        modelCount: list.length,
        url: targetUrl,
        reqId:
          resp.headers.get('x-upstream-req-id') ||
          resp.headers.get('x-request-id') ||
          '',
        raw: formatRawOutput(json, rawText),
        error: ok ? '' : extractErrorMessage(json, resp.status),
      };

      setHealthMap((prev) => ({
        ...prev,
        [prof.id]: ok
          ? { ...(prev[prof.id] || {}), ...result }
          : result,
      }));
      if (list.length > 0) {
        setModelsByProfile((prev) => ({ ...prev, [prof.id]: list }));
      }

      if (!silent) {
        setLastDiag(result);
        setShowRibbon(true);
        if (list.length > 0) {
          onNotify(`连通成功 (${ms}ms)，拉取到 ${list.length} 个模型`);
        } else if (ok) {
          onNotify(`HTTP ${resp.status} 连通 (${ms}ms)，返回列表为空`);
        } else {
          onNotify(`连通异常：HTTP ${resp.status}`);
        }
      }
      return result;
    } catch (err) {
      const ms = Math.round(performance.now() - t0);
      const isCors = /failed to fetch|networkerror|load failed/i.test(
        err?.message || ''
      );
      const errMsg =
        isCors && !useProxy
          ? '网络请求失败（可能触发浏览器 CORS 跨域限制，请在配置中开启「防跨域代理」）'
          : err?.message || String(err);

      const result = {
        type: 'models',
        ok: false,
        status: 0,
        ms,
        modelCount: 0,
        url: targetUrl,
        raw: errMsg,
        error: errMsg,
      };
      setHealthMap((prev) => ({ ...prev, [prof.id]: result }));
      if (!silent) {
        setLastDiag(result);
        setShowRibbon(true);
        onNotify('接口连接失败，请查看诊断详情');
      }
      return result;
    } finally {
      if (!silent) setTestingModels(false);
    }
  };

  /* ---------- Batch Check All Profiles (/models) ---------- */
  const handleBatchCheck = async () => {
    setChannelMenuOpen(false);
    setBatchChecking(true);
    await Promise.all(profiles.map((p) => probeModels(p, true)));
    setBatchChecking(false);
    setMode('diagnostics');
    onNotify(`已完成 ${profiles.length} 个渠道 /models 并发测活`);
  };

  /* ---------- Unified 3-Protocol Streaming Ping Helper (TTFT + Model Mismatch Check) ---------- */
  const runSingleStreamPing = async (prof, modelOverride = null) => {
    if (!prof) return null;
    const requestedModel = (modelOverride || prof.model || '').trim();
    const { targetUrl, payload, proto } = buildProtocolChatRequest(
      prof,
      requestedModel,
      [{ role: 'user', content: 'Reply with OK only.' }],
      { stream: true, maxTokens: 32, temperature: 0 }
    );
    const t0 = performance.now();
    try {
      const resp = await doApiFetch({
        targetUrl,
        method: 'POST',
        headers: buildAuthHeaders(prof),
        body: JSON.stringify(payload),
        useProxy,
      });

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const isStreamResp =
        resp.ok &&
        resp.body &&
        (ct.includes('text/event-stream') || !ct.includes('application/json'));

      let ttftMs = null;
      let returnedModel = '';
      let replyPreview = '';
      let usage = '';
      let outTokens = 0;
      let rawText = '';
      let json = null;

      if (isStreamResp) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let rawAcc = '';
        let inTok = null;
        let outTok = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunkStr = decoder.decode(value, { stream: true });
          if (rawAcc.length < 4500) rawAcc += chunkStr;
          buffer += chunkStr;
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              const evt = JSON.parse(dataStr);
              const parsed = parseProtocolSseEvent(proto, evt);
              if (parsed.model) returnedModel = parsed.model;
              if (parsed.usageIn !== null) inTok = parsed.usageIn;
              if (parsed.usageOut !== null) outTok = parsed.usageOut;
              if ((parsed.deltaText || parsed.deltaReason) && ttftMs === null) {
                ttftMs = Math.round(performance.now() - t0);
              }
              if (parsed.deltaText) replyPreview += parsed.deltaText;
            } catch {
              // ignore partial json
            }
          }
        }
        rawText = rawAcc;
        if (inTok !== null || outTok !== null) {
          usage = `in:${inTok ?? '?'} / out:${outTok ?? '?'}`;
          outTokens = Number(outTok || 0);
        }
      } else {
        rawText = await resp.text();
        ttftMs = Math.round(performance.now() - t0);
        try {
          json = JSON.parse(rawText);
        } catch {
          // ignore
        }
        const parsed = parseProtocolJsonResponse(proto, json);
        returnedModel = parsed.model || '';
        replyPreview = parsed.text || '';
        if (parsed.usageIn !== null || parsed.usageOut !== null) {
          usage = `in:${parsed.usageIn ?? '?'} / out:${parsed.usageOut ?? '?'}`;
          outTokens = Number(parsed.usageOut || 0);
        }
      }

      const ms = Math.round(performance.now() - t0);
      const finalTtft = resp.ok ? ttftMs ?? ms : null;
      const decodeMs = finalTtft !== null ? Math.max(0, ms - finalTtft) : 0;
      const tps =
        outTokens > 3 && decodeMs > 80
          ? `${Math.round(outTokens / (decodeMs / 1000))} tok/s`
          : '';
      const mismatch = resp.ok && isModelMismatch(requestedModel, returnedModel);

      return {
        type: 'ping',
        ok: resp.ok,
        status: resp.status,
        ms,
        ttftMs: finalTtft,
        streamed: isStreamResp,
        tps,
        url: targetUrl,
        reqId:
          resp.headers.get('x-upstream-req-id') ||
          resp.headers.get('x-request-id') ||
          '',
        requestedModel,
        returnedModel,
        modelMismatch: mismatch,
        replyPreview: replyPreview.slice(0, 80),
        usage,
        modelCount: (modelsByProfile[prof.id] || []).length,
        raw: formatRawOutput(json, rawText),
        error: resp.ok ? '' : extractErrorMessage(json, resp.status),
      };
    } catch (err) {
      const ms = Math.round(performance.now() - t0);
      const msg = err?.message || String(err);
      return {
        type: 'ping',
        ok: false,
        status: 0,
        ms,
        ttftMs: null,
        requestedModel,
        returnedModel: '',
        modelMismatch: false,
        url: targetUrl,
        raw: msg,
        error: msg,
      };
    }
  };

  /* ---------- Live Streaming Chat Completion Ping (Measures Real TTFT + Model Mismatch) ---------- */
  const handleChatPing = async (targetProf = activeProfile) => {
    if (!targetProf) return;
    setTestingPing(true);
    const diag = await runSingleStreamPing(targetProf);
    setTestingPing(false);
    if (!diag) return;
    setLastDiag(diag);
    setShowRibbon(true);
    setHealthMap((prev) => ({
      ...prev,
      [targetProf.id]: {
        ...(prev[targetProf.id] || {}),
        ...diag,
      },
    }));
    onNotify(
      diag.ok
        ? `Ping 成功 · 首字 ${fmtLatency(diag.ttftMs)} · 总计 ${fmtLatency(diag.ms)}${
            diag.modelMismatch ? ` ⚠️ 实返不符: ${diag.returnedModel}` : ''
          }`
        : `Ping 失败：HTTP ${diag.status || 'ERR'}`
    );
  };

  /* ---------- Feature 2A: All-Channel Concurrent Streaming Ping ---------- */
  const handleBatchStreamPing = async () => {
    setBatchPinging(true);
    setMode('diagnostics');
    let okCnt = 0;
    let mismatchCnt = 0;
    await Promise.all(
      profiles.map(async (p) => {
        const diag = await runSingleStreamPing(p);
        if (!diag) return;
        if (diag.ok) okCnt += 1;
        if (diag.modelMismatch) mismatchCnt += 1;
        setHealthMap((prev) => ({
          ...prev,
          [p.id]: { ...(prev[p.id] || {}), ...diag },
        }));
      })
    );
    setBatchPinging(false);
    onNotify(
      `全渠道流式 Ping 完成：${okCnt}/${profiles.length} 真通${
        mismatchCnt > 0 ? `，⚠️ ${mismatchCnt} 个疑似模型不符` : ''
      }`
    );
  };

  /* ---------- Feature 2B: Multi-Model Batch Ping on Active Channel ---------- */
  const toggleModelForBatchPing = (modelId) => {
    setSelectedModelsForPing((prev) => {
      const next = new Set(prev);
      if (next.has(modelId)) next.delete(modelId);
      else next.add(modelId);
      return next;
    });
  };

  const handleBatchModelPing = async (overrideList = null) => {
    if (!activeProfile) return;
    const list = overrideList
      ? overrideList
      : Array.from(selectedModelsForPing);
    if (list.length === 0) {
      onNotify('请先勾选至少 1 个模型，或点击「抽测前 5 个」');
      return;
    }
    setBatchModelPinging(true);
    let okCnt = 0;
    let mismatchCnt = 0;
    const queue = [...list];
    const concurrency = Math.min(3, queue.length);
    const worker = async () => {
      while (queue.length > 0) {
        const mId = queue.shift();
        if (!mId) break;
        const diag = await runSingleStreamPing(activeProfile, mId);
        if (!diag) continue;
        if (diag.ok) okCnt += 1;
        if (diag.modelMismatch) mismatchCnt += 1;
        setModelPingResults((prev) => ({
          ...prev,
          [activeProfile.id]: {
            ...(prev[activeProfile.id] || {}),
            [mId]: diag,
          },
        }));
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    setBatchModelPinging(false);
    onNotify(
      `批量测模型完成：${okCnt}/${list.length} 可用${
        mismatchCnt > 0 ? `，⚠️ ${mismatchCnt} 个实返模型不符` : ''
      }`
    );
  };

  /* ---------- Feature 3: 4-Way Agent Capability Probe Suite (SSE / Tools / Vision / JSON) ---------- */
  const runCapabilitySuite = async () => {
    if (!activeProfile) return;
    setTestingCaps(true);
    const model = activeProfile.model;

    // 1. SSE Streaming Check
    const testSse = async () => {
      const res = await runSingleStreamPing(activeProfile, model);
      if (!res?.ok) {
        return {
          status: 'fail',
          label: '不支持 / 失败',
          detail: res?.error || `HTTP ${res?.status || 'ERR'}`,
          ms: res?.ms || 0,
        };
      }
      if (res.streamed) {
        return {
          status: 'pass',
          label: '真流式 SSE',
          detail: `首字 ${fmtLatency(res.ttftMs)} · 总 ${fmtLatency(res.ms)}`,
          ms: res.ttftMs || res.ms,
        };
      }
      return {
        status: 'warn',
        label: '仅非流式返回',
        detail: `整包返回 ${fmtLatency(res.ms)}（非 text/event-stream）`,
        ms: res.ms,
      };
    };

    // 2. Function / Tool Calling Check
    const testTools = async () => {
      const t0 = performance.now();
      const { targetUrl, payload, proto } = buildProtocolChatRequest(
        activeProfile,
        model,
        [{ role: 'user', content: '请调用 get_weather 工具查询上海今天的天气，不要直接回答。' }],
        {
          stream: false,
          maxTokens: 128,
          temperature: 0,
          tools: [
            {
              name: 'get_weather',
              description: 'Get current weather for a city',
              parameters: {
                type: 'object',
                properties: {
                  city: { type: 'string', description: 'City name, e.g. Shanghai' },
                },
                required: ['city'],
              },
            },
          ],
        }
      );
      try {
        const resp = await doApiFetch({
          targetUrl,
          method: 'POST',
          headers: buildAuthHeaders(activeProfile),
          body: JSON.stringify(payload),
          useProxy,
        });
        const ms = Math.round(performance.now() - t0);
        const rawText = await resp.text();
        let json = null;
        try {
          json = JSON.parse(rawText);
        } catch {
          // ignore
        }
        if (!resp.ok) {
          return {
            status: 'fail',
            label: `HTTP ${resp.status}`,
            detail: extractErrorMessage(json, resp.status).slice(0, 80),
            ms,
          };
        }
        const parsed = parseProtocolJsonResponse(proto, json);
        if (parsed.hasToolCall) {
          return {
            status: 'pass',
            label: '原生支持工具调用',
            detail: `正确触发 tool_calls (${fmtLatency(ms)})`,
            ms,
          };
        }
        return {
          status: 'warn',
          label: '未触发工具调用',
          detail: `HTTP 200 但返回纯文本 (${fmtLatency(ms)})`,
          ms,
        };
      } catch (err) {
        return {
          status: 'fail',
          label: '请求异常',
          detail: String(err?.message || err).slice(0, 80),
          ms: Math.round(performance.now() - t0),
        };
      }
    };

    // 3. Multimodal Vision Check (48x48 red PNG)
    const testVision = async () => {
      const t0 = performance.now();
      const redB64 = generateRedProbePngBase64();
      const { targetUrl, payload, proto } = buildProtocolChatRequest(
        activeProfile,
        model,
        [
          {
            role: 'user',
            content: '这张纯色图片是什么颜色？只回复颜色名称（如：红色 / red）。',
            images: [
              {
                mimeType: 'image/png',
                base64: redB64,
                dataUrl: `data:image/png;base64,${redB64}`,
              },
            ],
          },
        ],
        { stream: false, maxTokens: 32, temperature: 0 }
      );
      try {
        const resp = await doApiFetch({
          targetUrl,
          method: 'POST',
          headers: buildAuthHeaders(activeProfile),
          body: JSON.stringify(payload),
          useProxy,
        });
        const ms = Math.round(performance.now() - t0);
        const rawText = await resp.text();
        let json = null;
        try {
          json = JSON.parse(rawText);
        } catch {
          // ignore
        }
        if (!resp.ok) {
          return {
            status: 'fail',
            label: `不支持识图 (${resp.status})`,
            detail: extractErrorMessage(json, resp.status).slice(0, 80),
            ms,
          };
        }
        const parsed = parseProtocolJsonResponse(proto, json);
        const ans = (parsed.text || '').trim();
        const sawRed = /红|red|crimson|scarlet/i.test(ans);
        return {
          status: sawRed ? 'pass' : 'warn',
          label: sawRed ? '准确识图 (红色)' : '接受图片输入',
          detail: ans ? `回复：${ans.slice(0, 36)} (${fmtLatency(ms)})` : `HTTP 200 (${fmtLatency(ms)})`,
          ms,
        };
      } catch (err) {
        return {
          status: 'fail',
          label: '请求异常',
          detail: String(err?.message || err).slice(0, 80),
          ms: Math.round(performance.now() - t0),
        };
      }
    };

    // 4. Structured JSON Output Check
    const testJson = async () => {
      const t0 = performance.now();
      const { targetUrl, payload, proto } = buildProtocolChatRequest(
        activeProfile,
        model,
        [
          {
            role: 'user',
            content: '只输出严格合法的 JSON 对象，不要包含任何多余文字或 Markdown 代码块：{"ok":true,"score":100}',
          },
        ],
        { stream: false, maxTokens: 64, temperature: 0, jsonMode: true }
      );
      try {
        const resp = await doApiFetch({
          targetUrl,
          method: 'POST',
          headers: buildAuthHeaders(activeProfile),
          body: JSON.stringify(payload),
          useProxy,
        });
        const ms = Math.round(performance.now() - t0);
        const rawText = await resp.text();
        let json = null;
        try {
          json = JSON.parse(rawText);
        } catch {
          // ignore
        }
        if (!resp.ok) {
          return {
            status: 'fail',
            label: `HTTP ${resp.status}`,
            detail: extractErrorMessage(json, resp.status).slice(0, 80),
            ms,
          };
        }
        const parsed = parseProtocolJsonResponse(proto, json);
        const clean = (parsed.text || '')
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        try {
          const obj = JSON.parse(clean);
          if (obj && typeof obj === 'object') {
            return {
              status: 'pass',
              label: '严格 JSON 通过',
              detail: `${clean.slice(0, 40)} (${fmtLatency(ms)})`,
              ms,
            };
          }
        } catch {
          // fallthrough
        }
        return {
          status: 'warn',
          label: 'JSON 格式偏离',
          detail: clean.slice(0, 48) || `HTTP 200 (${fmtLatency(ms)})`,
          ms,
        };
      } catch (err) {
        return {
          status: 'fail',
          label: '请求异常',
          detail: String(err?.message || err).slice(0, 80),
          ms: Math.round(performance.now() - t0),
        };
      }
    };

    const [sse, tools, vision, jsonOut] = await Promise.all([
      testSse(),
      testTools(),
      testVision(),
      testJson(),
    ]);

    setCapResults((prev) => ({
      ...prev,
      [activeProfile.id]: {
        testedAt: Date.now(),
        model,
        sse,
        tools,
        vision,
        json: jsonOut,
      },
    }));
    setTestingCaps(false);
    const passCount = [sse, tools, vision, jsonOut].filter((x) => x.status === 'pass').length;
    onNotify(`Agent 能力体检完成：${passCount}/4 项完全通过`);
  };

  /* ---------- Feature 1: Arena Multi-Channel Concurrent Streaming Battle ---------- */
  const toggleArenaProfile = (prof) => {
    setArenaSlots((prev) => {
      const existsIdx = prev.findIndex((s) => s.profileId === prof.id);
      if (existsIdx >= 0) {
        if (prev.length <= 1) return prev;
        return prev.filter((_, i) => i !== existsIdx);
      }
      if (prev.length >= 4) {
        onNotify('同题竞速最多同时对比 4 路');
        return prev;
      }
      return [
        ...prev,
        {
          slotId: `slot-${Date.now()}-${prof.id}`,
          profileId: prof.id,
          modelOverride: prof.model || '',
        },
      ];
    });
  };

  const addExtraArenaSlot = () => {
    if (arenaSlots.length >= 4) {
      onNotify('同题竞速最多同时对比 4 路');
      return;
    }
    const base = activeProfile || profiles[0];
    if (!base) return;
    setArenaSlots((prev) => [
      ...prev,
      {
        slotId: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        profileId: base.id,
        modelOverride: base.model || '',
      },
    ]);
  };

  const stopArenaBattle = () => {
    arenaAbortsRef.current.forEach((ctrl) => {
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    });
    arenaAbortsRef.current = [];
    setArenaRunning(false);
  };

  const runArenaBattle = async (overridePrompt = null) => {
    const prompt = (overridePrompt ?? arenaPrompt).trim();
    if (!prompt || arenaRunning) return;
    const validSlots = arenaSlots
      .map((s) => ({
        ...s,
        prof: profiles.find((p) => p.id === s.profileId),
      }))
      .filter((s) => Boolean(s.prof));

    if (validSlots.length === 0) {
      onNotify('请先在上方选择至少 1 个参赛渠道');
      return;
    }

    if (overridePrompt !== null) setArenaPrompt(overridePrompt);
    setArenaRunning(true);
    arenaAbortsRef.current = [];

    const initMap = {};
    validSlots.forEach((s) => {
      initMap[s.slotId] = {
        status: 'streaming',
        content: '',
        reasoning: '',
        ttftMs: null,
        totalMs: null,
        tpsVal: 0,
        speedLabel: '',
        requestedModel: (s.modelOverride || s.prof.model || '').trim(),
        returnedModel: '',
        modelMismatch: false,
        usage: '',
        error: '',
      };
    });
    setArenaResults(initMap);

    const patchSlot = (slotId, patch) => {
      setArenaResults((prev) => ({
        ...prev,
        [slotId]: { ...(prev[slotId] || {}), ...patch },
      }));
    };

    await Promise.all(
      validSlots.map(async (slot) => {
        const controller = new AbortController();
        arenaAbortsRef.current.push(controller);
        const reqModel = (slot.modelOverride || slot.prof.model || '').trim();
        const { targetUrl, payload, proto } = buildProtocolChatRequest(
          slot.prof,
          reqModel,
          [{ role: 'user', content: prompt }],
          {
            stream: true,
            maxTokens: 1024,
            temperature: Number(slot.prof.temperature ?? 0.7),
            systemPrompt: slot.prof.systemPrompt || '',
          }
        );

        const t0 = performance.now();
        let ttftMs = null;
        let accContent = '';
        let accReasoning = '';
        let returnedModel = '';
        let usageIn = null;
        let usageOut = null;

        try {
          const resp = await doApiFetch({
            targetUrl,
            method: 'POST',
            headers: buildAuthHeaders(slot.prof),
            body: JSON.stringify(payload),
            useProxy,
            signal: controller.signal,
          });
          if (!resp.ok) {
            const errText = await resp.text();
            let errDetail = errText;
            try {
              errDetail = extractErrorMessage(JSON.parse(errText), resp.status);
            } catch {
              // keep raw
            }
            patchSlot(slot.slotId, {
              status: 'error',
              totalMs: Math.round(performance.now() - t0),
              error: `HTTP ${resp.status} · ${String(errDetail).slice(0, 180)}`,
            });
            return;
          }

          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          const isStream =
            resp.body && (ct.includes('text/event-stream') || !ct.includes('application/json'));

          if (isStream) {
            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || !line.startsWith('data:')) continue;
                const dataStr = line.slice(5).trim();
                if (!dataStr || dataStr === '[DONE]') continue;
                try {
                  const evt = JSON.parse(dataStr);
                  const parsed = parseProtocolSseEvent(proto, evt);
                  if (parsed.model) returnedModel = parsed.model;
                  if (parsed.usageIn !== null) usageIn = parsed.usageIn;
                  if (parsed.usageOut !== null) usageOut = parsed.usageOut;
                  if ((parsed.deltaText || parsed.deltaReason) && ttftMs === null) {
                    ttftMs = Math.round(performance.now() - t0);
                  }
                  if (parsed.deltaText) accContent += parsed.deltaText;
                  if (parsed.deltaReason) accReasoning += parsed.deltaReason;
                  patchSlot(slot.slotId, {
                    content: accContent,
                    reasoning: accReasoning,
                    ttftMs,
                    returnedModel,
                  });
                } catch {
                  // ignore partial json
                }
              }
            }
          } else {
            const json = await resp.json();
            ttftMs = Math.round(performance.now() - t0);
            const parsed = parseProtocolJsonResponse(proto, json);
            returnedModel = parsed.model || '';
            accContent = parsed.text || '';
            accReasoning = parsed.reasoning || '';
            usageIn = parsed.usageIn;
            usageOut = parsed.usageOut;
          }

          const totalMs = Math.round(performance.now() - t0);
          const finalTtft = ttftMs ?? totalMs;
          const decodeMs = Math.max(0, totalMs - finalTtft);
          const outLen = accContent.length + accReasoning.length;
          let tpsVal = 0;
          let speedLabel = '';
          if (usageOut > 4 && decodeMs > 120) {
            tpsVal = Math.round(usageOut / (decodeMs / 1000));
            speedLabel = `${tpsVal} tok/s`;
          } else if (isStream && outLen >= 10 && decodeMs > 150) {
            tpsVal = Math.round(outLen / (decodeMs / 1000));
            speedLabel = `${tpsVal} 字/s`;
          }

          const mismatch = isModelMismatch(reqModel, returnedModel);
          patchSlot(slot.slotId, {
            status: 'done',
            content: accContent || '*(返回为空)*',
            reasoning: accReasoning,
            ttftMs: finalTtft,
            totalMs,
            tpsVal,
            speedLabel,
            returnedModel,
            modelMismatch: mismatch,
            usage:
              usageIn !== null || usageOut !== null
                ? `in:${usageIn ?? '?'} / out:${usageOut ?? '?'}`
                : '',
          });
        } catch (err) {
          const totalMs = Math.round(performance.now() - t0);
          patchSlot(slot.slotId, {
            status: err?.name === 'AbortError' ? 'aborted' : 'error',
            totalMs,
            content: accContent,
            error:
              err?.name === 'AbortError'
                ? '已手动停止'
                : String(err?.message || err).slice(0, 180),
          });
        }
      })
    );

    arenaAbortsRef.current = [];
    setArenaRunning(false);
  };

  /* ---------- Vision Image Attachments for Chat Mode (Feature 3) ---------- */
  const handleAttachImageFiles = (fileList) => {
    const files = Array.from(fileList || []).filter((f) =>
      String(f.type || '').startsWith('image/')
    );
    if (files.length === 0) return;
    files.slice(0, 4).forEach((file) => {
      if (file.size > 6 * 1024 * 1024) {
        onNotify(`图片 ${file.name} 超过 6MB，已跳过`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx <= 0) return;
        const base64 = dataUrl.slice(commaIdx + 1);
        setChatImages((prev) =>
          [
            ...prev,
            {
              id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: file.name || 'clipboard.png',
              mimeType: file.type || 'image/png',
              base64,
              dataUrl,
            },
          ].slice(-4)
        );
      };
      reader.readAsDataURL(file);
    });
  };

  const handleComposerPaste = (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles = items
      .filter((it) => it.kind === 'file' && String(it.type || '').startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      e.preventDefault();
      handleAttachImageFiles(imgFiles);
      onNotify(`已粘贴 ${imgFiles.length} 张图片，发送即可测试识图能力`);
    }
  };

  /* ---------- Copy Sanitized cURL (OpenAI / Anthropic / Gemini Native) ---------- */
  const copySanitizedCurl = () => {
    if (!activeProfile) return;
    const proto = activeProfile.protocol || 'openai';
    let curlCmd = '';
    if (proto === 'gemini-oauth') {
      curlCmd = `curl -sS -X POST "${window.location.origin}/api/gemini-oauth/chat" \\\n  -H "Content-Type: application/json" \\\n  -b "lumen_sid=\${LUMEN_SID}" \\\n  -d '{"accountId":"${activeProfile.oauthAccountId || 'auto'}","model":"${activeProfile.model}","stream":false,"contents":[{"role":"user","parts":[{"text":"Reply with OK only."}]}]}'`;
    } else if (proto === 'gemini') {
      const url = `${normalizeGeminiBase(activeProfile.baseUrl)}/models/${encodeURIComponent(
        activeProfile.model
      )}:generateContent`;
      curlCmd = `curl -sS -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: \${GEMINI_API_KEY:-AIza-your-key}" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"Reply with OK only."}]}]}'`;
    } else if (proto === 'anthropic') {
      const url = normalizeEndpoint(activeProfile.baseUrl, '/messages');
      curlCmd = `curl -sS -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-api-key: \${API_KEY:-sk-your-key}" \\\n  -H "anthropic-version: 2023-06-01" \\\n  -d '{"model":"${activeProfile.model}","max_tokens":64,"messages":[{"role":"user","content":"Reply with OK only."}]}'`;
    } else {
      const url = normalizeEndpoint(activeProfile.baseUrl, '/chat/completions');
      curlCmd = `curl -sS -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer \${API_KEY:-sk-your-key}" \\\n  -d '{"model":"${activeProfile.model}","max_tokens":64,"messages":[{"role":"user","content":"Reply with OK only."}]}'`;
    }
    copyToClipboard(curlCmd).then((ok) =>
      onNotify(ok ? '已复制脱敏 cURL 命令（环境变量占位符）' : '复制失败，请手动选中复制')
    );
  };

  /* ---------- Streaming & Non-Streaming AI Chat (OpenAI / Anthropic / Gemini + Vision) ---------- */
  const sendChatMessage = async (overrideText = null, baseHistory = null) => {
    const content = (overrideText ?? promptInput).trim();
    const attachedImgs = overrideText === null ? [...chatImages] : [];
    if ((!content && attachedImgs.length === 0) || isStreaming || !activeProfile) return;

    setMode('chat');
    const history = baseHistory ?? messages;
    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: content || (attachedImgs.length > 0 ? '请描述这张图片的内容。' : ''),
      ...(attachedImgs.length > 0 ? { images: attachedImgs } : {}),
    };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantPlaceholder = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoning: '',
      meta: { model: activeProfile.model, streaming: true },
    };

    setMessages([...history, userMsg, assistantPlaceholder]);
    if (overrideText === null) {
      setPromptInput('');
      setChatImages([]);
    }
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const apiHistory = [...history, userMsg].map((m) => ({
      role: m.role,
      content: m.content,
      ...(Array.isArray(m.images) && m.images.length > 0 ? { images: m.images } : {}),
    }));

    const { targetUrl, payload, proto } = buildProtocolChatRequest(
      activeProfile,
      activeProfile.model,
      apiHistory,
      {
        stream: Boolean(activeProfile.stream),
        maxTokens: 2048,
        temperature: Number(activeProfile.temperature ?? 0.7),
        systemPrompt: activeProfile.systemPrompt || '',
      }
    );

    const t0 = performance.now();
    let ttft = null;
    let returnedModel = activeProfile.model;
    let accContent = '';
    let accReasoning = '';
    let usageIn = null;
    let usageOut = null;

    const patchAssistant = (extra) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, ...extra } : m))
      );
    };

    try {
      const resp = await doApiFetch({
        targetUrl,
        method: 'POST',
        headers: buildAuthHeaders(activeProfile),
        body: JSON.stringify(payload),
        useProxy,
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text();
        let errDetail = errText;
        try {
          const j = JSON.parse(errText);
          errDetail = extractErrorMessage(j, resp.status);
        } catch {
          // keep text
        }
        const totalMs = Math.round(performance.now() - t0);
        patchAssistant({
          content: `**请求失败 (HTTP ${resp.status})**\n\n\`\`\`text\n${String(errDetail).slice(0, 800)}\n\`\`\``,
          error: true,
          meta: { model: activeProfile.model, totalMs, status: resp.status },
        });
        setLastDiag({
          type: 'chat',
          ok: false,
          status: resp.status,
          ms: totalMs,
          ttftMs: null,
          url: targetUrl,
          raw: formatRawOutput(null, errText),
          error: String(errDetail).slice(0, 200),
        });
        setShowRibbon(true);
        return;
      }

      const contentType = resp.headers.get('content-type') || '';
      const shouldStream =
        activeProfile.stream &&
        resp.body &&
        (contentType.includes('text/event-stream') ||
          !contentType.includes('application/json'));

      if (shouldStream) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;

            try {
              const evt = JSON.parse(dataStr);
              const parsed = parseProtocolSseEvent(proto, evt);
              if (parsed.model) returnedModel = parsed.model;
              if (parsed.usageIn !== null) usageIn = parsed.usageIn;
              if (parsed.usageOut !== null) usageOut = parsed.usageOut;

              if ((parsed.deltaText || parsed.deltaReason) && ttft === null) {
                ttft = Math.round(performance.now() - t0);
              }
              if (parsed.deltaText) accContent += parsed.deltaText;
              if (parsed.deltaReason) accReasoning += parsed.deltaReason;

              patchAssistant({
                content: accContent,
                reasoning: accReasoning,
                meta: { model: returnedModel, ttft, streaming: true },
              });
            } catch {
              // ignore partial json
            }
          }
        }
      } else {
        const json = await resp.json();
        ttft = Math.round(performance.now() - t0);
        const parsed = parseProtocolJsonResponse(proto, json);
        if (parsed.model) returnedModel = parsed.model;
        usageIn = parsed.usageIn;
        usageOut = parsed.usageOut;
        accContent = parsed.text || JSON.stringify(json, null, 2);
        accReasoning = parsed.reasoning || '';
      }

      const totalMs = Math.round(performance.now() - t0);
      const finalTtft = ttft ?? totalMs;
      const decodeMs = Math.max(0, totalMs - finalTtft);
      const outLen = accContent.length + accReasoning.length;
      const speedLabel =
        usageOut > 4 && decodeMs > 120
          ? `${Math.round(usageOut / (decodeMs / 1000))} tok/s`
          : shouldStream && outLen >= 12 && decodeMs > 150
          ? `${Math.round(outLen / (decodeMs / 1000))} 字/s`
          : '';
      const usageStr =
        usageIn !== null || usageOut !== null
          ? `in:${usageIn ?? '?'} / out:${usageOut ?? '?'}`
          : '';
      const mismatch = isModelMismatch(activeProfile.model, returnedModel);

      patchAssistant({
        content: accContent || '*(接口返回成功，但内容为空)*',
        reasoning: accReasoning,
        meta: {
          model: returnedModel,
          modelMismatch: mismatch,
          ttft: finalTtft,
          totalMs,
          speedLabel,
          streamed: shouldStream,
          streaming: false,
        },
      });
      setHealthMap((prev) => ({
        ...prev,
        [activeProfile.id]: {
          ...(prev[activeProfile.id] || {}),
          type: 'chat',
          ok: true,
          status: resp.status,
          ms: totalMs,
          ttftMs: finalTtft,
          streamed: shouldStream,
          tps: speedLabel,
          requestedModel: activeProfile.model,
          returnedModel,
          modelMismatch: mismatch,
          ...(usageStr ? { usage: usageStr } : {}),
        },
      }));
    } catch (err) {
      const totalMs = Math.round(performance.now() - t0);
      if (err?.name === 'AbortError') {
        patchAssistant({
          content: accContent + '\n\n*(已手动停止生成)*',
          meta: { model: returnedModel, ttft, totalMs, streaming: false },
        });
      } else {
        const isCors = /failed to fetch|networkerror|load failed/i.test(
          err?.message || ''
        );
        const hint =
          isCors && !useProxy
            ? '\n\n💡 提示：浏览器直连被 CORS 拦截，请点右上角「渠道配置」开启防跨域代理重试。'
            : '';
        patchAssistant({
          content: `**连接出错**：${err?.message || String(err)}${hint}`,
          error: true,
          meta: { model: activeProfile.model, totalMs, streaming: false },
        });
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const stopStreaming = () => {
    if (abortRef.current) abortRef.current.abort();
  };

  /* ---------- Multi-Session Management & Markdown Export ---------- */
  const handleNewChatSession = () => {
    stopStreaming();
    setSessionMenuOpen(false);
    setActiveSessionId('');
    activeSessionIdRef.current = '';
    setMessages([]);
    setChatImages([]);
    setMode('chat');
  };

  const handleSwitchSession = (sess) => {
    if (!sess) return;
    stopStreaming();
    setSessionMenuOpen(false);
    setActiveSessionId(sess.id);
    activeSessionIdRef.current = sess.id;
    setMessages(Array.isArray(sess.messages) ? sess.messages : []);
    if (sess.profileId && profiles.some((p) => p.id === sess.profileId)) {
      setActiveId(sess.profileId);
    }
    setMode('chat');
  };

  const handleDeleteSession = (sid, e) => {
    if (e) e.stopPropagation();
    const nextList = sessionsRef.current.filter((s) => s.id !== sid);
    sessionsRef.current = nextList;
    setSessions(nextList);
    persistSessionsToLocal(nextList);
    if (!isHydratingCloud()) {
      queueCloudPush({ aiSessions: sanitizeSessions(nextList, 100000) }, 600);
    }
    if (activeSessionIdRef.current === sid) {
      const fallback = nextList[0] || null;
      if (fallback) {
        setActiveSessionId(fallback.id);
        activeSessionIdRef.current = fallback.id;
        setMessages(fallback.messages || []);
      } else {
        setActiveSessionId('');
        activeSessionIdRef.current = '';
        setMessages([]);
      }
    }
    onNotify('已删除该对话记录');
  };

  const handleClearCurrentSession = () => {
    stopStreaming();
    const sid = activeSessionIdRef.current;
    if (sid) {
      const nextList = sessionsRef.current.filter((s) => s.id !== sid);
      sessionsRef.current = nextList;
      setSessions(nextList);
      persistSessionsToLocal(nextList);
      if (!isHydratingCloud()) {
        queueCloudPush({ aiSessions: sanitizeSessions(nextList, 100000) }, 600);
      }
    }
    setActiveSessionId('');
    activeSessionIdRef.current = '';
    setMessages([]);
    onNotify('已清空当前对话');
  };

  const handleExportSessionMarkdown = () => {
    if (messages.length === 0) return;
    const title = deriveSessionTitle(messages);
    const lines = [
      `# ${title}`,
      '',
      `- 渠道：${activeProfile?.name || '未知'}`,
      `- 模型：\`${activeProfile?.model || ''}\``,
      `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      '---',
      '',
    ];
    messages.forEach((m) => {
      if (m.role === 'user') {
        lines.push(`## 👤 用户\n\n${m.content || ''}\n`);
      } else {
        const metaParts = [
          m.meta?.model,
          m.meta?.ttft ? `TTFT ${fmtLatency(m.meta.ttft)}` : '',
          m.meta?.totalMs ? `总计 ${fmtLatency(m.meta.totalMs)}` : '',
          m.meta?.speedLabel || '',
        ].filter(Boolean);
        lines.push(`## 🤖 助手${metaParts.length ? ` (${metaParts.join(' · ')})` : ''}\n`);
        if (m.reasoning) {
          lines.push(`> 💭 思考过程：\n> ${m.reasoning.replace(/\n/g, '\n> ')}\n`);
        }
        lines.push(`${m.content || ''}\n`);
      }
    });
    const d = new Date();
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumen-chat-${dateKey}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出对话 Markdown 报告');
  };

  const regenerateLast = () => {
    if (isStreaming || messages.length < 2) return;
    const lastUserIdx = [...messages]
      .reverse()
      .findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const targetText = messages[actualIdx].content;
    const prior = messages.slice(0, actualIdx);
    sendChatMessage(targetText, prior);
  };

  const handleSaveProfileModal = (e) => {
    e.preventDefault();
    const isGemOAuth = editingProfile.protocol === 'gemini-oauth';
    if (!editingProfile.name.trim() || (!isGemOAuth && !editingProfile.baseUrl.trim())) return;
    const normalized = isGemOAuth
      ? {
          ...editingProfile,
          baseUrl: 'gemini-oauth://pool',
          apiKey: '',
          oauthAccountId: editingProfile.oauthAccountId || 'auto',
          model: (editingProfile.model || '').trim() || 'gemini-4-neon-high',
        }
      : editingProfile;
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === normalized.id);
      if (exists) {
        return prev.map((p) => (p.id === normalized.id ? normalized : p));
      }
      return [...prev, normalized];
    });
    setActiveId(normalized.id);
    setEditingProfile(null);
    onNotify(`渠道「${normalized.name}」已保存`);
  };

  const handleDeleteProfile = (id) => {
    if (profiles.length <= 1) {
      onNotify('至少保留一个 API 渠道');
      return;
    }
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    if (activeId === id) setActiveId(next[0].id);
    onNotify('渠道已删除');
  };

  const copyText = async (text, msg = '已复制到剪贴板') => {
    const ok = await copyToClipboard(text);
    onNotify(ok ? msg : '复制失败，请手动选中复制');
  };

  const filteredModels = fetchedModels.filter((m) =>
    !modelFilter.trim()
      ? true
      : m.toLowerCase().includes(modelFilter.trim().toLowerCase())
  );

  const importFromQuotaPool = async () => {
    setChannelMenuOpen(false);
    try {
      const serverOAuth = await fetchGeminiOAuthAccounts();
      const raw = localStorage.getItem('lumen_quota_accounts_v2');
      const accts = raw ? JSON.parse(raw) : [];
      const subtypeMap = {
        deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
        moonshot: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
        siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
        openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash' },
      };
      const candidates = [];

      // 1. Gemini OAuth Quota Pool (Auto Smart Failover + Individual Accounts)
      const activeOAuth = (Array.isArray(serverOAuth) ? serverOAuth : []).filter(
        (a) => a.enabled !== false && a.hasToken
      );
      if (activeOAuth.length > 0) {
        candidates.push({
          id: 'prof-q-gemini-oauth-auto',
          name: '✦ Gemini 额度池 (自动优选)',
          protocol: 'gemini-oauth',
          oauthAccountId: 'auto',
          baseUrl: 'gemini-oauth://pool',
          apiKey: '',
          model: 'gemini-4-neon-high',
          systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
          temperature: 0.7,
          stream: true,
        });
        activeOAuth.forEach((a) => {
          candidates.push({
            id: `prof-q-${a.id}`,
            name: `${a.name} (额度池)`,
            protocol: 'gemini-oauth',
            oauthAccountId: a.id,
            baseUrl: 'gemini-oauth://pool',
            apiKey: '',
            model: 'gemini-4-neon-high',
            systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
            temperature: 0.7,
            stream: true,
          });
        });
      }

      // 2. Gemini API Key / Gateway Balance / Magpie from local quota list
      if (Array.isArray(accts)) {
        accts.forEach((a) => {
          if (a.enabled === false) return;
          const c = a.config || {};
          if (a.provider === 'gemini-apikey' && c.apiKey) {
            candidates.push({
              id: `prof-q-${a.id}`,
              name: `${a.name} (Gemini Key)`,
              protocol: 'gemini',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              apiKey: c.apiKey,
              model: 'gemini-2.5-flash',
              systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
              temperature: 0.7,
              stream: true,
            });
          } else if (a.provider === 'gateway-balance' && c.apiKey) {
            const preset = subtypeMap[c.subtype] || {
              baseUrl: c.baseUrl || '',
              model: 'gpt-4o-mini',
            };
            if (preset.baseUrl) {
              candidates.push({
                id: `prof-q-${a.id}`,
                name: `${a.name} (额度池)`,
                protocol: 'openai',
                baseUrl: preset.baseUrl,
                apiKey: c.apiKey,
                model: preset.model,
                systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
                temperature: 0.7,
                stream: true,
              });
            }
          } else if (a.provider === 'magpie' && c.baseUrl) {
            candidates.push({
              id: `prof-q-${a.id}`,
              name: `${a.name} (Magpie)`,
              protocol: 'openai',
              baseUrl: `${String(c.baseUrl).replace(/\/+$/, '')}/v1`,
              apiKey: c.apiKey || '',
              model: 'claude-sonnet-4-5',
              systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
              temperature: 0.7,
              stream: true,
            });
          }
        });
      }

      if (candidates.length === 0) {
        onNotify('额度池中暂无可直接转入测联的账号（支持 Gemini OAuth、Gemini Key、中转站与 Magpie）');
        return;
      }

      let added = 0;
      let updated = 0;
      setProfiles((prev) => {
        const next = [...prev];
        candidates.forEach((cand) => {
          const idx = next.findIndex((p) => p.id === cand.id);
          if (idx >= 0) {
            next[idx] = {
              ...next[idx],
              protocol: cand.protocol,
              apiKey: cand.apiKey,
              baseUrl: cand.baseUrl,
              name: cand.name,
              ...(cand.oauthAccountId ? { oauthAccountId: cand.oauthAccountId } : {}),
            };
            updated += 1;
          } else {
            next.unshift(cand);
            added += 1;
          }
        });
        return next;
      });
      setActiveId(candidates[0].id);
      onNotify(`已从额度池同步 ${candidates.length} 个测联渠道（含 ${activeOAuth.length} 个 Gemini OAuth 账号；新增 ${added}，更新 ${updated}）`);
    } catch {
      onNotify('读取额度池账号失败');
    }
  };

  const openNewProfileModal = () => {
    setChannelMenuOpen(false);
    setEditingProfile({
      id: `prof-${Date.now()}`,
      name: '',
      protocol: 'openai',
      baseUrl: 'https://',
      apiKey: '',
      model: 'gpt-4o-mini',
      systemPrompt: '你是一个专业、简洁、直接的 AI 助手。',
      temperature: 0.7,
      stream: true,
    });
  };

  const modeSwitcher = (
    <div
      className="inline-flex items-center p-0.5 rounded-full w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar justify-between sm:justify-start shrink-0"
      style={{ background: 'var(--surface-subtle)' }}
    >
      <button
        type="button"
        onClick={() => setMode('chat')}
        className="px-2 sm:px-1.5 xl:px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap flex-1 sm:flex-initial"
        style={
          mode === 'chat'
            ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
            : { color: 'var(--muted)' }
        }
      >
        <MessageSquare className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>对话</span>
      </button>
      <button
        type="button"
        onClick={() => setMode('arena')}
        className="px-2 sm:px-1.5 xl:px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap flex-1 sm:flex-initial"
        style={
          mode === 'arena'
            ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
            : { color: 'var(--muted)' }
        }
        title="多渠道/多模型同题并发流式竞速对比（TTFT + 吞吐 + 回复质量）"
      >
        <Swords className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>竞速</span>
      </button>
      <button
        type="button"
        onClick={() => setMode('diagnostics')}
        className="px-2 sm:px-1.5 xl:px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap flex-1 sm:flex-initial"
        style={
          mode === 'diagnostics'
            ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
            : { color: 'var(--muted)' }
        }
      >
        <Radio className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>诊断</span>
      </button>
      <button
        type="button"
        onClick={() => setMode('claude')}
        className="px-2 sm:px-1.5 xl:px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap flex-1 sm:flex-initial"
        style={
          mode === 'claude'
            ? { background: 'var(--accent)', color: '#FFFFFF' }
            : { color: 'var(--muted)' }
        }
        title="一键切换服务器 Claude Telegram 机器人（双通道对话 + 实时记忆同步）"
      >
        <Bot className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>Claude</span>
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{
            background:
              mode === 'claude'
                ? '#FFFFFF'
                : claudeStatus.connected
                ? '#10B981'
                : claudeStatus.configured
                ? '#3B82F6'
                : '#F59E0B',
          }}
        />
      </button>
      <button
        type="button"
        onClick={() => setMode('gemini')}
        className="px-2 sm:px-1.5 xl:px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap flex-1 sm:flex-initial"
        style={
          mode === 'gemini'
            ? { background: '#2563EB', color: '#FFFFFF' }
            : { color: 'var(--muted)' }
        }
        title="一键切换远程 Antigravity CLI (agy · 支持 Gemini 4 系列 + 共享项目与笔记)"
      >
        <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>Gemini</span>
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{
            background:
              mode === 'gemini'
                ? '#FFFFFF'
                : geminiStatus.authReady && geminiStatus.connected
                ? '#10B981'
                : geminiStatus.configured
                ? '#3B82F6'
                : '#F59E0B',
          }}
        />
      </button>
      <span className="hidden sm:inline-block w-px h-3.5 mx-0.5 opacity-20 bg-current shrink-0" />
      <button
        type="button"
        onClick={() => setZenFullscreen((z) => !z)}
        className="hidden sm:inline-flex items-center justify-center gap-1 px-2 py-1 rounded-full text-[11px] sm:text-xs font-semibold cursor-pointer transition whitespace-nowrap shrink-0"
        style={
          zenFullscreen
            ? { background: 'var(--fg)', color: 'var(--bg)' }
            : { color: 'var(--muted)' }
        }
        title={zenFullscreen ? '退出沉浸大屏 (Esc)' : '沉浸大屏阅读模式（展开至全屏，Esc 退出）'}
      >
        {zenFullscreen ? (
          <>
            <Minimize2 className="w-3 h-3 shrink-0" />
            <span>还原</span>
          </>
        ) : (
          <>
            <Maximize2 className="w-3 h-3 shrink-0" />
            <span className="hidden xl:inline">大屏</span>
          </>
        )}
      </button>
    </div>
  );

  return (
    <section className="relative">
      {zenFullscreen && (
        <div
          className="fixed inset-0 z-[45] backdrop-blur-md"
          style={{ background: 'color-mix(in srgb, var(--bg) 84%, transparent)' }}
          onClick={() => setZenFullscreen(false)}
        />
      )}
      {/* Unified Full-Width Serene AI Studio (Channels & Config tucked into Slide-Over Drawer) */}
      <div
        className={
          zenFullscreen
            ? 'fixed inset-2 sm:inset-3 z-[48] flex flex-col'
            : ''
        }
      >
        <LumenCard
          className={
            zenFullscreen
              ? 'h-full w-full rounded-2xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl'
              : 'rounded-2xl sm:rounded-3xl flex flex-col h-[calc(100dvh-120px-env(safe-area-inset-bottom,0px))] sm:h-[calc(100dvh-136px)] min-h-[460px] sm:min-h-[560px] overflow-hidden'
          }
          lift={false}
        >
        {mode === 'claude' ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--accent)' }} />
                <span>正在加载 Claude 远程机器人...</span>
              </div>
            }
          >
            <ClaudeBotPane
              modeSwitcher={modeSwitcher}
              onNotify={onNotify}
              onStatusChange={setClaudeStatus}
            />
          </Suspense>
        ) : mode === 'gemini' ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <Loader2 className="w-4 h-4 animate-spin" style={{ color: '#2563EB' }} />
                <span>正在加载 Antigravity Gemini 4 终端...</span>
              </div>
            }
          >
            <GeminiBotPane
              modeSwitcher={modeSwitcher}
              onNotify={onNotify}
              onStatusChange={setGeminiStatus}
            />
          </Suspense>
        ) : (
        <>
        {/* Single Crisp Integrated Top Bar */}
        <div
          className="shrink-0 px-3 sm:px-4 py-1.5 sm:py-2 flex flex-wrap lg:flex-nowrap items-center justify-between lg:justify-start gap-1.5 sm:gap-2 text-xs relative z-20"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          {/* Left: Compact Channel & Model Quick-Switch Pills */}
          <div className="order-2 lg:order-1 flex items-center gap-1 sm:gap-2 min-w-0 flex-1 lg:flex-initial">
            {/* Quick Channel Dropdown Pill */}
            <div className="relative shrink-0" ref={channelMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setChannelMenuOpen((o) => !o);
                  setModelMenuOpen(false);
                }}
                className="px-2 sm:px-2.5 py-1.5 rounded-full font-semibold inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-[100px] sm:max-w-[116px] xl:max-w-[170px]"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
                title="点击快速切换 API 渠道"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    background: activeHealth
                      ? activeHealth.ok
                        ? '#10B981'
                        : '#EF4444'
                      : activeProfile?.protocol === 'gemini-oauth'
                      ? '#6366F1'
                      : activeProfile?.apiKey
                      ? '#F59E0B'
                      : '#94A3B8',
                  }}
                />
                <span className="truncate">{activeProfile?.name}</span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
              </button>

              {channelMenuOpen && (
                <div
                  className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-2 shadow-2xl space-y-1.5"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <div className="px-2.5 py-1 flex items-center justify-between text-[11px]">
                    <span className="font-bold" style={{ color: 'var(--muted)' }}>
                      切换 API 渠道 ({profiles.length})
                    </span>
                    <button
                      onClick={handleBatchCheck}
                      disabled={batchChecking}
                      className="font-semibold cursor-pointer hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      {batchChecking ? '测活中...' : '全渠道测活'}
                    </button>
                  </div>

                  {/* One-click switch pinned entry to Claude Telegram Bot */}
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMenuOpen(false);
                      setMode('claude');
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition hover:opacity-90"
                    style={{
                      background: 'var(--accent-soft)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className="w-6 h-6 rounded-lg shrink-0 flex items-center justify-center text-white"
                        style={{ background: 'var(--accent)' }}
                      >
                        <Bot className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-xs truncate" style={{ color: 'var(--fg)' }}>
                          Claude 服务器机器人
                        </div>
                        <div className="text-[10px] truncate" style={{ color: 'var(--muted)' }}>
                          Telegram 双通道 · 共享记忆与进度笔记
                        </div>
                      </div>
                    </div>
                    <span
                      className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 text-white"
                      style={{ background: 'var(--accent)' }}
                    >
                      一键切换
                    </span>
                  </button>

                  {/* One-click switch pinned entry to Remote Gemini CLI */}
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMenuOpen(false);
                      setMode('gemini');
                    }}
                    className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition hover:opacity-90"
                    style={{
                      background: 'rgba(59,130,246,0.1)',
                      border: '1px solid rgba(59,130,246,0.28)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className="w-6 h-6 rounded-lg shrink-0 flex items-center justify-center text-white"
                        style={{ background: '#2563EB' }}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-xs truncate" style={{ color: 'var(--fg)' }}>
                          Antigravity CLI (Gemini 4)
                        </div>
                        <div className="text-[10px] truncate" style={{ color: 'var(--muted)' }}>
                          远程 Bridge · agy · Gemini 4 系列 + 共享项目
                        </div>
                      </div>
                    </div>
                    <span
                      className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 text-white"
                      style={{ background: '#2563EB' }}
                    >
                      一键切换
                    </span>
                  </button>

                  <div className="max-h-60 overflow-y-auto lumen-scroll space-y-1">
                    {profiles.map((p) => {
                      const active = p.id === activeProfile?.id;
                      const h = healthMap[p.id];
                      return (
                        <button
                          key={p.id}
                          onClick={() => handleSelectProfile(p.id)}
                          className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition"
                          style={{
                            background: active
                              ? 'var(--surface-subtle)'
                              : 'transparent',
                          }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                background: h
                                  ? h.ok
                                    ? '#10B981'
                                    : '#EF4444'
                                  : p.protocol === 'gemini-oauth'
                                  ? '#6366F1'
                                  : p.apiKey
                                  ? '#F59E0B'
                                  : '#94A3B8',
                              }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-xs truncate">
                                {p.name}
                              </div>
                              <div
                                className="text-[11px] font-mono-code truncate"
                                style={{ color: 'var(--muted)' }}
                              >
                                {p.model} ·{' '}
                                {PROTO_BADGE[p.protocol] || 'OAI'}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {h && (
                              <span
                                className="text-[10px] font-mono-code px-1.5 py-0.5 rounded"
                                style={{
                                  background: h.ok
                                    ? 'rgba(16,185,129,0.14)'
                                    : 'rgba(239,68,68,0.14)',
                                  color: h.ok ? '#10B981' : '#EF4444',
                                }}
                              >
                                {h.ok ? `${h.ms}ms` : `E${h.status || '!'}`}
                              </span>
                            )}
                            {active && (
                              <Check
                                className="w-3.5 h-3.5"
                                style={{ color: 'var(--accent)' }}
                              />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div
                    className="pt-1.5 space-y-1.5"
                    style={{ borderTop: '1px solid var(--border)' }}
                  >
                    <button
                      onClick={importFromQuotaPool}
                      className="w-full py-1.5 rounded-xl font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition hover:opacity-85"
                      style={{
                        background: 'rgba(16,185,129,0.12)',
                        color: '#059669',
                      }}
                      title="自动把「额度监控」里已登录的 Gemini OAuth 账号池 / Gemini Key / 中转站 / Magpie 同步为测联渠道"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>
                        从额度池同步{geminiOAuthAccounts.length > 0 ? ` (${geminiOAuthAccounts.length}个Gemini OAuth)` : ''}
                      </span>
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={openNewProfileModal}
                        className="flex-1 py-1.5 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1 cursor-pointer"
                        style={{ background: 'var(--accent)' }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>新增渠道</span>
                      </button>
                      <button
                        onClick={() => {
                          setChannelMenuOpen(false);
                          setDrawerOpen(true);
                        }}
                        className="flex-1 py-1.5 rounded-xl font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>管理与参数</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Model Picker Pill (Supports both Pulled List & Custom Model Typing) */}
            <div className="relative flex-1 lg:flex-initial min-w-0 max-w-[115px] sm:max-w-[125px] xl:max-w-[195px]" ref={modelMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setModelMenuOpen((o) => !o);
                  setChannelMenuOpen(false);
                }}
                className="px-2 sm:px-2.5 py-1.5 rounded-full font-mono-code inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-full"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
                title="点击切换或输入 Model ID"
              >
                <span className="truncate">{activeProfile?.model}</span>
                {fetchedModels.length > 0 && (
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px]"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {fetchedModels.length}
                  </span>
                )}
                <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
              </button>

              {modelMenuOpen && (
                <div
                  className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-3 shadow-2xl space-y-2.5"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <div>
                    <div
                      className="text-[11px] font-medium mb-1"
                      style={{ color: 'var(--muted)' }}
                    >
                      自定义 Model ID（回车生效）
                    </div>
                    <input
                      value={activeProfile?.model || ''}
                      onChange={(e) =>
                        updateActiveProfile({ model: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setModelMenuOpen(false);
                      }}
                      placeholder="gpt-4o-mini / claude-sonnet-4-5"
                      className="w-full px-3 py-1.5 rounded-xl font-mono-code text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>

                  {fetchedModels.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search
                          className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                          style={{ color: 'var(--muted)' }}
                        />
                        <input
                          value={modelFilter}
                          onChange={(e) => setModelFilter(e.target.value)}
                          placeholder={`搜索已拉取的 ${fetchedModels.length} 个模型...`}
                          className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div className="max-h-52 overflow-y-auto lumen-scroll space-y-0.5 pr-0.5">
                        {filteredModels.map((m) => (
                          <button
                            key={m}
                            onClick={() => {
                              updateActiveProfile({ model: m });
                              setModelMenuOpen(false);
                              onNotify(`已切换模型：${m}`);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg text-left font-mono-code text-xs truncate cursor-pointer transition"
                            style={
                              activeProfile?.model === m
                                ? {
                                    background: 'var(--accent)',
                                    color: '#FFFFFF',
                                  }
                                : { color: 'var(--fg)' }
                            }
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setModelMenuOpen(false);
                        probeModels(activeProfile, false);
                      }}
                      className="w-full py-2 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      style={{ background: 'var(--accent)' }}
                    >
                      <Wifi className="w-3.5 h-3.5" />
                      <span>拉取该渠道 /models 列表</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Persistent Chat Sessions Dropdown Pill */}
            <div className="relative shrink-0" ref={sessionMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setSessionMenuOpen((o) => !o);
                  setChannelMenuOpen(false);
                  setModelMenuOpen(false);
                }}
                className="px-2 sm:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 shrink-0"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  color: 'var(--fg)',
                }}
                title="查看历史对话记录或新建对话（自动保存并云同步）"
              >
                <History className="w-3.5 h-3.5 opacity-75 shrink-0" />
                <span className="hidden xl:inline">会话</span>
                {sessions.length > 0 && (
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px] font-mono-code"
                    style={{
                      background: 'var(--surface-solid)',
                      color: 'var(--muted)',
                    }}
                  >
                    {sessions.length}
                  </span>
                )}
              </button>

              {sessionMenuOpen && (
                <div
                  className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-2.5 shadow-2xl space-y-2"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="font-bold text-xs">
                      已保存对话 ({sessions.length}/{MAX_SAVED_SESSIONS})
                    </span>
                    <button
                      type="button"
                      onClick={handleNewChatSession}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                      style={{ background: 'var(--accent)' }}
                    >
                      <MessageSquarePlus className="w-3 h-3" />
                      <span>新对话</span>
                    </button>
                  </div>

                  {sessions.length === 0 ? (
                    <div
                      className="py-6 text-center rounded-xl text-[11px]"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      发送任意消息后自动保存，切页与刷新不丢失
                    </div>
                  ) : (
                    <div className="max-h-64 overflow-y-auto lumen-scroll space-y-1 pr-0.5">
                      {sessions.map((s) => {
                        const isCur = s.id === activeSessionId;
                        return (
                          <div
                            key={s.id}
                            onClick={() => handleSwitchSession(s)}
                            className="px-2.5 py-2 rounded-xl cursor-pointer transition flex items-start justify-between gap-2 group"
                            style={
                              isCur
                                ? {
                                    background: 'var(--surface-subtle)',
                                    border: '1px solid var(--accent)',
                                  }
                                : {
                                    background: 'transparent',
                                    border: '1px solid transparent',
                                  }
                            }
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-xs truncate">
                                {s.title || '未命名对话'}
                              </div>
                              <div
                                className="text-[10px] font-mono-code truncate mt-0.5"
                                style={{ color: 'var(--muted)' }}
                              >
                                {s.profileName || '渠道'} · {s.messages?.length || 0}条 ·{' '}
                                {formatSessionTime(s.updatedAt)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteSession(s.id, e)}
                              className="p-1 rounded opacity-50 hover:opacity-100 hover:text-red-500 cursor-pointer shrink-0"
                              title="删除此会话"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact Live Latency Badge (Clickable to Diagnostics) */}
            {activeHealth && (
              <button
                onClick={() => setMode('diagnostics')}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono-code text-[11px] cursor-pointer transition hover:opacity-85"
                style={{
                  background: activeHealth.ok
                    ? 'rgba(16,185,129,0.12)'
                    : 'rgba(239,68,68,0.12)',
                  color: activeHealth.ok ? '#10B981' : '#EF4444',
                }}
                title="查看连通诊断详情"
              >
                <span>
                  {activeHealth.ok
                    ? `HTTP ${activeHealth.status} · ${activeHealth.ms}ms`
                    : `HTTP ${activeHealth.status || 'ERR'}`}
                </span>
              </button>
            )}
          </div>

          {/* 5-Way Mode Switcher: Anchored Row 1 on Mobile, Right-Anchored on Desktop */}
          <div className="order-1 lg:order-2 w-full lg:w-auto lg:ml-auto flex justify-center lg:justify-end">
            {modeSwitcher}
          </div>

          {/* Right: One-Click Probes + Hidden Config Drawer Trigger */}
          <div className="order-3 flex items-center gap-1 sm:gap-1.5 shrink-0">

            <button
              onClick={() => probeModels(activeProfile, false)}
              disabled={testingModels}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition hover:opacity-90 shrink-0 whitespace-nowrap"
              style={{ background: 'var(--accent)' }}
              title="测试 GET /models 连通性并拉取可用模型"
            >
              {testingModels ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wifi className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">测连通</span>
            </button>

            <button
              onClick={() => handleChatPing()}
              disabled={testingPing}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition hover:opacity-90 shrink-0 whitespace-nowrap"
              style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              title="发送流式最小对话请求，实测首字耗时 (TTFT) 与实返模型（含偷换检测）"
            >
              {testingPing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">Ping</span>
            </button>

            <button
              onClick={() => setDrawerOpen(true)}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 relative shrink-0 whitespace-nowrap"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
              }}
              title="打开 API 渠道管理与连接参数抽屉"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">渠道配置</span>
              {!activeProfile?.apiKey && activeProfile?.protocol !== 'gemini-oauth' && (
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: '#F59E0B' }}
                  title="当前渠道尚未填写 API Key"
                />
              )}
            </button>
          </div>
        </div>

        {/* Slim Dismissible Telemetry Ribbon (Only appears right after a test in Chat Mode) */}
        {mode === 'chat' && lastDiag && showRibbon && (
          <div
            className="shrink-0 px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code"
            style={{
              background: lastDiag.ok
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(239, 68, 68, 0.08)',
              borderBottom: `1px solid ${
                lastDiag.ok
                  ? 'rgba(16, 185, 129, 0.20)'
                  : 'rgba(239, 68, 68, 0.20)'
              }`,
            }}
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span
                className="font-bold shrink-0"
                style={{ color: lastDiag.ok ? '#10B981' : '#EF4444' }}
              >
                {lastDiag.ok ? '● 连通正常' : '● 请求异常'} · HTTP{' '}
                {lastDiag.status || 'ERR'}
              </span>
              {lastDiag.ttftMs > 0 && (
                <span
                  className="font-bold px-2 py-0.5 rounded-full"
                  style={{
                    background: 'var(--surface-solid)',
                    color: getTtftColor(lastDiag.ttftMs),
                  }}
                >
                  首字耗时 {fmtLatency(lastDiag.ttftMs)}
                </span>
              )}
              <span style={{ color: 'var(--muted)' }}>
                总耗时 {fmtLatency(lastDiag.ms)}
              </span>
              {lastDiag.tps && (
                <span style={{ color: '#10B981' }}>{lastDiag.tps}</span>
              )}
              {lastDiag.modelCount > 0 && (
                <span style={{ color: 'var(--muted)' }}>
                  {lastDiag.modelCount} 个模型可用
                </span>
              )}
              {lastDiag.returnedModel && (
                <span style={{ color: 'var(--muted)' }}>
                  实返: {lastDiag.returnedModel}
                </span>
              )}
              {lastDiag.error && (
                <span className="text-red-500 truncate max-w-[360px]">
                  {lastDiag.error}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0 font-sans">
              {!lastDiag.ok && (lastDiag.status === 401 || lastDiag.status === 403) && (
                <button
                  onClick={openDrawerForKey}
                  className="font-semibold cursor-pointer hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  填入 API Key →
                </button>
              )}
              <button
                onClick={() => setMode('diagnostics')}
                className="inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                <span>查看诊断与报文</span>
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                onClick={() => setShowRibbon(false)}
                className="p-0.5 rounded opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* MODE 1: SERENE FULL-WIDTH EDITORIAL CHAT CANVAS */}
        {mode === 'chat' ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll px-3 sm:px-5 py-3 sm:py-4">
              {messages.length === 0 ? (
                <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    <Sparkles className="w-6 h-6" />
                  </div>

                  <div className="space-y-1.5">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                      AI 接口测联 &amp; 实时对话
                    </h2>
                    <p
                      className="text-xs sm:text-sm max-w-xl mx-auto leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      当前使用{' '}
                      <span className="font-semibold" style={{ color: 'var(--fg)' }}>
                        {activeProfile?.name}
                      </span>{' '}
                      ·{' '}
                      <code
                        className="font-mono-code px-1.5 py-0.5 rounded text-xs"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        {activeProfile?.model}
                      </code>
                      ，右上角可随时切换或展开渠道配置
                    </p>
                  </div>

                  <div className="flex flex-wrap justify-center gap-2 text-xs max-w-xl">
                    {[
                      '你是哪个模型？简述今天的日期与能力边界。',
                      '写一条限制 Docker 容器日志大小的 daemon.json 配置',
                      '用三句话对比 Caddy 与 Nginx 做反代的优缺点',
                    ].map((quickPrompt) => (
                      <button
                        key={quickPrompt}
                        onClick={() => sendChatMessage(quickPrompt)}
                        className="px-3.5 py-2 rounded-full cursor-pointer transition hover:opacity-85"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        {quickPrompt}
                      </button>
                    ))}
                  </div>

                  {!activeProfile?.apiKey && activeProfile?.protocol !== 'gemini-oauth' && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {geminiOAuthAccounts.filter((a) => a.hasToken).length > 0 && (
                        <button
                          onClick={importFromQuotaPool}
                          className="text-xs inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold cursor-pointer transition hover:opacity-85"
                          style={{
                            background: 'rgba(99, 102, 241, 0.14)',
                            color: '#6366F1',
                          }}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>
                            一键接入「Gemini 额度池」对话 ({geminiOAuthAccounts.filter((a) => a.hasToken).length} 个账号) →
                          </span>
                        </button>
                      )}
                      <button
                        onClick={openDrawerForKey}
                        className="text-xs inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full cursor-pointer transition hover:opacity-85"
                        style={{
                          background: 'rgba(245, 158, 11, 0.12)',
                          color: '#D97706',
                        }}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>填写 API Key 配置 →</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="w-full space-y-4">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex gap-2 ${
                        msg.role === 'user' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {msg.role === 'assistant' && (
                        <div
                          className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center mt-0.5"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                        >
                          <Bot className="w-3.5 h-3.5" />
                        </div>
                      )}

                      <div
                        className={`min-w-0 break-words rounded-2xl px-3.5 sm:px-5 py-2.5 sm:py-3.5 space-y-2 ${
                          msg.role === 'user'
                            ? 'max-w-[84%] sm:max-w-[76%] text-white'
                            : 'flex-1 max-w-[calc(100%-2.25rem)]'
                        }`}
                        style={
                          msg.role === 'user'
                            ? { background: 'var(--accent)' }
                            : {
                                background: 'var(--surface-solid)',
                                border: '1px solid var(--border)',
                              }
                        }
                      >
                        {msg.role === 'user' ? (
                          <div className="space-y-2">
                            {Array.isArray(msg.images) && msg.images.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {msg.images.map((img) => (
                                  <img
                                    key={img.id || img.name}
                                    src={img.dataUrl}
                                    alt={img.name || 'image'}
                                    className="max-h-28 max-w-[160px] rounded-xl object-cover border border-white/25"
                                  />
                                ))}
                              </div>
                            )}
                            <div className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed">
                              {msg.content}
                            </div>
                          </div>
                        ) : (
                          <>
                            {msg.reasoning && (
                              <details
                                className="p-2.5 rounded-xl text-xs"
                                style={{ background: 'var(--surface-subtle)' }}
                              >
                                <summary
                                  className="cursor-pointer font-medium select-none"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  💭 思考过程 (Reasoning)
                                </summary>
                                <div
                                  className="mt-1.5 whitespace-pre-wrap leading-relaxed font-mono-code text-[11px]"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {msg.reasoning}
                                </div>
                              </details>
                            )}

                            {msg.content ? (
                              <div
                                className="lumen-prose lumen-prose-compact"
                                dangerouslySetInnerHTML={{
                                  __html: parseMarkdown(msg.content).html,
                                }}
                              />
                            ) : (
                              <div
                                className="flex items-center gap-2 text-xs py-1"
                                style={{ color: 'var(--muted)' }}
                              >
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>等待模型首字响应...</span>
                              </div>
                            )}

                            {msg.meta && (msg.meta.ttft > 0 || !msg.meta.streaming) && (
                              <div
                                className="pt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
                                style={{
                                  borderTop: '1px solid var(--border)',
                                  color: 'var(--muted)',
                                }}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span>{msg.meta.model}</span>
                                  {msg.meta.modelMismatch && (
                                    <span
                                      className="font-semibold px-1.5 py-0.2 rounded inline-flex items-center gap-0.5"
                                      style={{
                                        background: 'rgba(245,158,11,0.16)',
                                        color: '#D97706',
                                      }}
                                      title={`请求模型与实返模型不一致：实返 ${msg.meta.model}`}
                                    >
                                      ⚠️ 实返不符
                                    </span>
                                  )}
                                  {msg.meta.ttft > 0 && (
                                    <span
                                      className="font-semibold px-1.5 py-0.2 rounded"
                                      style={{
                                        background: 'var(--surface-subtle)',
                                        color: getTtftColor(msg.meta.ttft),
                                      }}
                                    >
                                      首字耗时 {fmtLatency(msg.meta.ttft)}
                                    </span>
                                  )}
                                  {msg.meta.streaming ? (
                                    <span className="inline-flex items-center gap-1">
                                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                      <span>生成中...</span>
                                    </span>
                                  ) : (
                                    <>
                                      {msg.meta.totalMs > 0 && (
                                        <span>总耗时 {fmtLatency(msg.meta.totalMs)}</span>
                                      )}
                                      {msg.meta.speedLabel && (
                                        <span style={{ color: '#10B981' }}>
                                          {msg.meta.speedLabel}
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                                {!msg.meta.streaming && (
                                  <button
                                    onClick={() =>
                                      copyText(msg.content, '回复内容已复制')
                                    }
                                    className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                                    style={{ color: 'var(--accent)' }}
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>复制</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {msg.role === 'user' && (
                        <div
                          className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center mt-0.5"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <User className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            {/* Centered Airy Composer Dock */}
            <div
              className="shrink-0 px-3 sm:px-5 pt-1.5 pb-1.5 sm:pb-2"
              style={{
                borderTop: '1px solid var(--border)',
                background: 'var(--surface-subtle)',
              }}
            >
              <div className="w-full space-y-1">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleAttachImageFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                {chatImages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 px-1">
                    {chatImages.map((img) => (
                      <div
                        key={img.id}
                        className="relative group rounded-xl overflow-hidden"
                        style={{ border: '1px solid var(--border-strong)' }}
                      >
                        <img
                          src={img.dataUrl}
                          alt={img.name}
                          className="w-14 h-14 object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setChatImages((prev) => prev.filter((x) => x.id !== img.id))
                          }
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                          title="移除图片"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                    <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      已附 {chatImages.length} 张图（支持多模态识图实测）
                    </span>
                  </div>
                )}

                <div
                  className="rounded-2xl p-1.5 flex items-end gap-2 shadow-sm"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="p-2 rounded-xl cursor-pointer transition hover:opacity-80 shrink-0"
                    style={{
                      background: 'var(--surface-subtle)',
                      color: chatImages.length > 0 ? 'var(--accent)' : 'var(--muted)',
                    }}
                    title="上传图片测试多模态 Vision 识图（也支持直接 Ctrl+V 粘贴截图）"
                  >
                    <ImagePlus className="w-4 h-4" />
                  </button>
                  <textarea
                    rows={1}
                    value={promptInput}
                    onChange={(e) => {
                      setPromptInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 136)}px`;
                    }}
                    onPaste={handleComposerPaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendChatMessage();
                      }
                    }}
                    placeholder="输入测试消息或粘贴截图... (Enter 发送，Shift+Enter 换行)"
                    className="flex-1 min-w-0 min-h-[36px] max-h-[136px] overflow-y-auto bg-transparent px-1.5 sm:px-2 py-1.5 text-xs sm:text-sm focus:outline-none resize-none"
                    style={{ color: 'var(--fg)', ...(!promptInput ? { height: 'auto' } : {}) }}
                  />
                  {isStreaming ? (
                    <button
                      onClick={stopStreaming}
                      className="px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-red-500 text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>停止</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => sendChatMessage()}
                      disabled={!promptInput.trim() && chatImages.length === 0}
                      className="px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-40 transition hover:opacity-90"
                      style={{ background: 'var(--accent)' }}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>发送</span>
                    </button>
                  )}
                </div>

                {/* Subtle Utility Footer under Composer */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px]"
                  style={{ color: 'var(--muted)' }}
                >
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <Shield className="w-3 h-3 text-emerald-500" />
                      <span>对话自动保存并云同步</span>
                    </span>
                    <span>
                      {useProxy ? '本地防跨域代理：开启' : '浏览器直连模式'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {messages.length > 0 && !isStreaming && (
                      <button
                        onClick={handleNewChatSession}
                        className="inline-flex items-center gap-1 cursor-pointer hover:underline font-medium"
                        style={{ color: 'var(--accent)' }}
                      >
                        <MessageSquarePlus className="w-3 h-3" />
                        <span>新对话</span>
                      </button>
                    )}
                    {messages.length > 0 && !isStreaming && (
                      <button
                        onClick={handleExportSessionMarkdown}
                        className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                      >
                        <Download className="w-3 h-3" />
                        <span>导出 .md</span>
                      </button>
                    )}
                    {messages.length >= 2 && !isStreaming && (
                      <button
                        onClick={regenerateLast}
                        className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>重新生成</span>
                      </button>
                    )}
                    {messages.length > 0 && (
                      <button
                        onClick={handleClearCurrentSession}
                        className="cursor-pointer hover:text-red-500"
                      >
                        删除会话
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : mode === 'arena' ? (
          /* MODE 2: MULTI-CHANNEL CONCURRENT STREAMING ARENA RACE (Feature 1) */
          (() => {
            const doneList = arenaSlots
              .map((s) => ({ slotId: s.slotId, res: arenaResults[s.slotId] }))
              .filter((x) => x.res?.status === 'done');
            const fastestTtftSlot =
              doneList.length >= 2
                ? [...doneList]
                    .filter((x) => x.res.ttftMs > 0)
                    .sort((a, b) => a.res.ttftMs - b.res.ttftMs)[0]?.slotId
                : null;
            const fastestTpsSlot =
              doneList.length >= 2
                ? [...doneList]
                    .filter((x) => x.res.tpsVal > 0)
                    .sort((a, b) => b.res.tpsVal - a.res.tpsVal)[0]?.slotId
                : null;

            return (
              <div className="flex-1 flex flex-col min-h-0 text-xs">
                {/* Arena Controls & Participant Picker */}
                <div
                  className="shrink-0 px-4 sm:px-6 py-3 space-y-2.5"
                  style={{
                    borderBottom: '1px solid var(--border)',
                    background: 'var(--surface-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold inline-flex items-center gap-1 mr-1">
                        <Swords className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>参赛渠道 ({arenaSlots.length}/4)：</span>
                      </span>
                      {profiles.map((p) => {
                        const selected = arenaSlots.some((s) => s.profileId === p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => toggleArenaProfile(p)}
                            className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition"
                            style={
                              selected
                                ? { background: 'var(--fg)', color: 'var(--bg)' }
                                : {
                                    background: 'var(--surface-solid)',
                                    color: 'var(--muted)',
                                    border: '1px solid var(--border)',
                                  }
                            }
                          >
                            <span>{selected ? '✓' : '+'}</span>
                            <span className="max-w-[130px] truncate">{p.name}</span>
                            <span className="opacity-65 font-mono-code text-[10px]">
                              {PROTO_BADGE[p.protocol] || 'OAI'}
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={addExtraArenaSlot}
                        disabled={arenaSlots.length >= 4}
                        className="px-2.5 py-1 rounded-full font-medium cursor-pointer disabled:opacity-40"
                        style={{
                          background: 'var(--accent-soft)',
                          color: 'var(--accent)',
                        }}
                        title="用同一渠道加一列，填入不同 Model ID 做同站模型对比"
                      >
                        + 同渠道对比模型
                      </button>
                    </div>
                  </div>

                  {/* Benchmark Prompt Presets + Prompt Input */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ARENA_BENCHMARK_PROMPTS.map((bp) => (
                      <button
                        key={bp.id}
                        type="button"
                        onClick={() => setArenaPrompt(bp.text)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition hover:opacity-85"
                        style={{
                          background:
                            arenaPrompt === bp.text
                              ? 'var(--accent-soft)'
                              : 'var(--surface-solid)',
                          color:
                            arenaPrompt === bp.text ? 'var(--accent)' : 'var(--muted)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        {bp.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      value={arenaPrompt}
                      onChange={(e) => setArenaPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          runArenaBattle();
                        }
                      }}
                      placeholder="输入同一道测试题，并发对比各渠道首字耗时、吞吐与回复质量..."
                      className="flex-1 px-3.5 py-2 rounded-xl text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-solid)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                    {arenaRunning ? (
                      <button
                        onClick={stopArenaBattle}
                        className="px-4 py-2 rounded-xl font-semibold bg-red-500 text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>全部停止</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => runArenaBattle()}
                        disabled={!arenaPrompt.trim() || arenaSlots.length === 0}
                        className="px-4 py-2 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-40"
                        style={{ background: 'var(--accent)' }}
                      >
                        <Swords className="w-3.5 h-3.5" />
                        <span>并发竞速</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Side-by-Side Live Streaming Race Cards */}
                <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-4 sm:p-5">
                  <div
                    className={`grid gap-3.5 ${
                      arenaSlots.length === 1
                        ? 'grid-cols-1 max-w-2xl mx-auto'
                        : arenaSlots.length === 2
                        ? 'grid-cols-1 md:grid-cols-2'
                        : arenaSlots.length === 3
                        ? 'grid-cols-1 md:grid-cols-3'
                        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
                    }`}
                  >
                    {arenaSlots.map((slot, sIdx) => {
                      const prof = profiles.find((p) => p.id === slot.profileId);
                      const res = arenaResults[slot.slotId];
                      const isFastestTtft = fastestTtftSlot === slot.slotId;
                      const isFastestTps = fastestTpsSlot === slot.slotId;
                      return (
                        <div
                          key={slot.slotId}
                          className="rounded-2xl flex flex-col overflow-hidden min-h-[260px]"
                          style={{
                            background: 'var(--surface-solid)',
                            border:
                              isFastestTtft || isFastestTps
                                ? '1px solid rgba(16,185,129,0.45)'
                                : '1px solid var(--border)',
                          }}
                        >
                          {/* Slot Header */}
                          <div
                            className="px-3.5 py-2.5 space-y-2"
                            style={{
                              background: 'var(--surface-subtle)',
                              borderBottom: '1px solid var(--border)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="text-[10px] font-mono-code font-bold px-1.5 py-0.2 rounded"
                                  style={{
                                    background: 'var(--surface-solid)',
                                    color: 'var(--muted)',
                                  }}
                                >
                                  #{sIdx + 1}
                                </span>
                                <span className="font-bold truncate">
                                  {prof?.name || '已删除渠道'}
                                </span>
                                <span
                                  className="text-[10px] font-mono-code px-1 rounded shrink-0"
                                  style={{
                                    background: 'var(--surface-solid)',
                                    color: 'var(--muted)',
                                  }}
                                >
                                  {PROTO_BADGE[prof?.protocol] || 'OAI'}
                                </span>
                              </div>
                              {arenaSlots.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setArenaSlots((prev) =>
                                      prev.filter((x) => x.slotId !== slot.slotId)
                                    )
                                  }
                                  className="p-0.5 rounded opacity-60 hover:opacity-100 cursor-pointer"
                                  title="移除此赛道"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            {/* Editable Model Override Input */}
                            <input
                              value={slot.modelOverride}
                              onChange={(e) =>
                                setArenaSlots((prev) =>
                                  prev.map((x) =>
                                    x.slotId === slot.slotId
                                      ? { ...x, modelOverride: e.target.value }
                                      : x
                                  )
                                )
                              }
                              placeholder={prof?.model || '输入模型 ID'}
                              className="w-full px-2.5 py-1 rounded-lg font-mono-code text-[11px] focus:outline-none"
                              style={{
                                background: 'var(--surface-solid)',
                                border: '1px solid var(--border)',
                              }}
                            />

                            {/* Live Telemetry Strip + Winner Badges */}
                            {res && (
                              <div className="flex flex-wrap items-center gap-1.5 font-mono-code text-[10px]">
                                {res.ttftMs > 0 && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-bold"
                                    style={{
                                      background: 'var(--surface-solid)',
                                      color: getTtftColor(res.ttftMs),
                                    }}
                                  >
                                    首字 {fmtLatency(res.ttftMs)}
                                  </span>
                                )}
                                {res.speedLabel && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-semibold"
                                    style={{
                                      background: 'rgba(16,185,129,0.12)',
                                      color: '#10B981',
                                    }}
                                  >
                                    {res.speedLabel}
                                  </span>
                                )}
                                {res.totalMs > 0 && (
                                  <span style={{ color: 'var(--muted)' }}>
                                    总 {fmtLatency(res.totalMs)}
                                  </span>
                                )}
                                {isFastestTtft && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-sans font-bold inline-flex items-center gap-0.5"
                                    style={{
                                      background: 'rgba(245,158,11,0.18)',
                                      color: '#D97706',
                                    }}
                                  >
                                    <Trophy className="w-2.5 h-2.5" />
                                    首字最快
                                  </span>
                                )}
                                {isFastestTps && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-sans font-bold"
                                    style={{
                                      background: 'rgba(16,185,129,0.16)',
                                      color: '#059669',
                                    }}
                                  >
                                    🚀 吞吐最快
                                  </span>
                                )}
                                {res.modelMismatch && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-sans font-bold"
                                    style={{
                                      background: 'rgba(239,68,68,0.14)',
                                      color: '#EF4444',
                                    }}
                                    title={`请求 ${res.requestedModel}，实际返回 ${res.returnedModel}`}
                                  >
                                    ⚠️ 实返 {res.returnedModel}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Slot Body */}
                          <div className="flex-1 p-3.5 overflow-y-auto max-h-[380px] lumen-scroll space-y-2">
                            {!res ? (
                              <div
                                className="h-full min-h-[120px] flex items-center justify-center text-center"
                                style={{ color: 'var(--muted)' }}
                              >
                                点击「并发竞速」同步实测首字与回复
                              </div>
                            ) : res.error ? (
                              <div className="p-2.5 rounded-xl bg-red-500/10 text-red-500 font-mono-code text-[11px] break-all">
                                {res.error}
                              </div>
                            ) : (
                              <>
                                {res.reasoning && (
                                  <details
                                    className="p-2 rounded-xl text-[11px]"
                                    style={{ background: 'var(--surface-subtle)' }}
                                  >
                                    <summary
                                      className="cursor-pointer font-medium"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      💭 思考过程
                                    </summary>
                                    <div
                                      className="mt-1 whitespace-pre-wrap font-mono-code"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      {res.reasoning}
                                    </div>
                                  </details>
                                )}
                                {res.content ? (
                                  <div
                                    className="lumen-prose lumen-prose-compact"
                                    dangerouslySetInnerHTML={{
                                      __html: parseMarkdown(res.content).html,
                                    }}
                                  />
                                ) : (
                                  <div
                                    className="flex items-center gap-1.5"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>等待首字响应...</span>
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {/* Slot Footer */}
                          {res?.returnedModel && (
                            <div
                              className="px-3.5 py-1.5 flex items-center justify-between text-[10px] font-mono-code"
                              style={{
                                borderTop: '1px solid var(--border)',
                                color: 'var(--muted)',
                              }}
                            >
                              <span className="truncate">实返: {res.returnedModel}</span>
                              {res.usage && <span className="shrink-0">{res.usage}</span>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()
        ) : (
          /* MODE 3: SPACIOUS DIAGNOSTICS, CAPABILITY SUITE, BATCH PING & HEALTH MATRIX */
          <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll px-4 sm:px-8 py-5 text-xs">
            <div className="max-w-4xl mx-auto space-y-4">
              {/* 5 KPI Tiles (Includes Dedicated Streaming TTFT) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div
                  className="p-3.5 rounded-2xl"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    HTTP 状态
                  </div>
                  <div
                    className="text-lg font-bold font-mono-code mt-0.5"
                    style={{
                      color: activeHealth
                        ? activeHealth.ok
                          ? '#10B981'
                          : '#EF4444'
                        : 'var(--fg)',
                    }}
                  >
                    {activeHealth
                      ? activeHealth.status
                        ? `${activeHealth.status} ${activeHealth.ok ? 'OK' : 'ERR'}`
                        : 'NETWORK'
                      : '待测试'}
                  </div>
                </div>

                <div
                  className="p-3.5 rounded-2xl"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="text-[11px] flex items-center justify-between" style={{ color: 'var(--muted)' }}>
                    <span>首字耗时 (TTFT)</span>
                    <Zap className="w-3 h-3" style={{ color: '#F59E0B' }} />
                  </div>
                  <div
                    className="text-lg font-bold font-mono-code mt-0.5"
                    style={{
                      color:
                        activeHealth?.ttftMs > 0
                          ? getTtftColor(activeHealth.ttftMs)
                          : 'var(--fg)',
                    }}
                  >
                    {activeHealth?.ttftMs > 0
                      ? fmtLatency(activeHealth.ttftMs)
                      : '—'}
                  </div>
                  <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--muted)' }}>
                    {activeHealth?.ttftMs > 0
                      ? activeHealth.streamed
                        ? '流式实测首字'
                        : '非流式整包返回'
                      : '点右上角 Ping 实测'}
                  </div>
                </div>

                <div
                  className="p-3.5 rounded-2xl"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    总响应耗时
                  </div>
                  <div className="text-lg font-bold font-mono-code mt-0.5">
                    {activeHealth ? fmtLatency(activeHealth.ms) : '—'}
                  </div>
                  {activeHealth?.tps && (
                    <div className="text-[10px] font-mono-code mt-0.5" style={{ color: '#10B981' }}>
                      {activeHealth.tps}
                    </div>
                  )}
                </div>

                <div
                  className="p-3.5 rounded-2xl"
                  style={{
                    background: 'var(--surface-subtle)',
                    border:
                      lastDiag?.modelMismatch || activeHealth?.modelMismatch
                        ? '1px solid rgba(245,158,11,0.5)'
                        : '1px solid var(--border)',
                  }}
                >
                  <div className="text-[11px] flex items-center justify-between" style={{ color: 'var(--muted)' }}>
                    <span>可用模型 / 实返</span>
                    {(lastDiag?.modelMismatch || activeHealth?.modelMismatch) && (
                      <span className="text-[10px] font-bold text-amber-600">⚠️ 疑似偷换</span>
                    )}
                  </div>
                  <div className="text-sm font-bold font-mono-code mt-1.5 truncate">
                    {lastDiag?.returnedModel || activeHealth?.returnedModel
                      ? lastDiag?.returnedModel || activeHealth?.returnedModel
                      : fetchedModels.length > 0
                      ? `${fetchedModels.length} 个`
                      : '—'}
                  </div>
                </div>

                <div
                  className="p-3.5 rounded-2xl col-span-2 sm:col-span-1"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    协议 / 用量
                  </div>
                  <div className="text-sm font-bold font-mono-code mt-1.5 truncate">
                    {lastDiag?.usage || activeHealth?.usage
                      ? lastDiag?.usage || activeHealth?.usage
                      : activeProfile?.protocol === 'anthropic'
                      ? 'Anthropic'
                      : activeProfile?.protocol === 'gemini'
                      ? 'Gemini 原生'
                      : 'OpenAI /v1'}
                  </div>
                </div>
              </div>

              {/* Feature 3: 4-Way Agent Capability Probe Suite (SSE / Tools / Vision / JSON) */}
              <div
                className="p-4 rounded-2xl space-y-3"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FlaskConical className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span className="font-bold">Agent 能力体检套件</span>
                    <span className="text-[11px] font-mono-code" style={{ color: 'var(--muted)' }}>
                      ({activeProfile?.model})
                    </span>
                    {activeCaps && (
                      <span
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                        style={
                          activeCaps.sse?.status === 'pass' && activeCaps.tools?.status === 'pass'
                            ? { background: 'rgba(16,185,129,0.14)', color: '#059669' }
                            : { background: 'rgba(245,158,11,0.15)', color: '#D97706' }
                        }
                      >
                        {activeCaps.sse?.status === 'pass' && activeCaps.tools?.status === 'pass'
                          ? '✅ 可稳跑 Claude Code / Agent'
                          : '⚠️ 工具调用或流式存在受限'}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={runCapabilitySuite}
                    disabled={testingCaps}
                    className="px-3 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--accent)' }}
                  >
                    {testingCaps ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FlaskConical className="w-3.5 h-3.5" />
                    )}
                    <span>{testingCaps ? '四项并发体检中...' : '一键四项能力体检'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {[
                    { key: 'sse', title: 'SSE 流式输出', desc: '验证实时分片推送与 TTFT' },
                    { key: 'tools', title: 'Tool Calling 工具调用', desc: 'Agent / Claude Code 核心依赖' },
                    { key: 'vision', title: 'Vision 多模态识图', desc: '发送测试图验证图像理解' },
                    { key: 'json', title: 'JSON 结构化输出', desc: '验证严格合法 JSON 返回' },
                  ].map((item) => {
                    const r = activeCaps?.[item.key];
                    const tone =
                      r?.status === 'pass'
                        ? { color: '#10B981', bg: 'rgba(16,185,129,0.10)', Icon: CheckCircle2 }
                        : r?.status === 'warn'
                        ? { color: '#D97706', bg: 'rgba(245,158,11,0.10)', Icon: AlertTriangle }
                        : r?.status === 'fail'
                        ? { color: '#EF4444', bg: 'rgba(239,68,68,0.10)', Icon: XCircle }
                        : { color: 'var(--muted)', bg: 'var(--surface-subtle)', Icon: FlaskConical };
                    const IconC = tone.Icon;
                    return (
                      <div
                        key={item.key}
                        className="p-3 rounded-xl space-y-1"
                        style={{
                          background: tone.bg,
                          border: '1px solid var(--border)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-[11px]">{item.title}</span>
                          <IconC className="w-3.5 h-3.5 shrink-0" style={{ color: tone.color }} />
                        </div>
                        <div
                          className="text-[11px] font-semibold truncate"
                          style={{ color: r ? tone.color : 'var(--muted)' }}
                        >
                          {r ? r.label : '待体检'}
                        </div>
                        <div
                          className="text-[10px] font-mono-code truncate"
                          style={{ color: 'var(--muted)' }}
                          title={r?.detail || item.desc}
                        >
                          {r ? r.detail : item.desc}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Models Explorer + Feature 2B: Multi-Model Batch Ping */}
              <div
                className="p-4 rounded-2xl space-y-3"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold flex items-center gap-2">
                    <span>可用模型列表</span>
                    {fetchedModels.length > 0 && (
                      <span
                        className="font-mono-code font-normal text-[11px] px-2 py-0.5 rounded-full"
                        style={{
                          background: 'var(--surface-subtle)',
                          color: 'var(--muted)',
                        }}
                      >
                        {filteredModels.length} / {fetchedModels.length}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {fetchedModels.length > 0 && (
                      <div className="relative">
                        <Search
                          className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                          style={{ color: 'var(--muted)' }}
                        />
                        <input
                          value={modelFilter}
                          onChange={(e) => setModelFilter(e.target.value)}
                          placeholder="过滤模型名..."
                          className="pl-7 pr-3 py-1 rounded-full text-xs focus:outline-none w-40"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    )}
                    {fetchedModels.length > 0 && (
                      <>
                        <button
                          onClick={() => setModelPingMode((v) => !v)}
                          className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
                          style={
                            modelPingMode
                              ? { background: 'var(--fg)', color: 'var(--bg)' }
                              : { background: 'var(--surface-subtle)' }
                          }
                          title="开启后点击模型标签可多选并批量真实 Ping 验活"
                        >
                          <CheckSquare className="w-3 h-3" />
                          <span>{modelPingMode ? `多选测模型 (${selectedModelsForPing.size})` : '批量测模型'}</span>
                        </button>
                        {modelPingMode ? (
                          <button
                            onClick={() => handleBatchModelPing()}
                            disabled={batchModelPinging || selectedModelsForPing.size === 0}
                            className="px-3 py-1 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            style={{ background: 'var(--accent)' }}
                          >
                            {batchModelPinging ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Zap className="w-3 h-3" />
                            )}
                            <span>批量 Ping ({selectedModelsForPing.size})</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleBatchModelPing(filteredModels.slice(0, 5))}
                            disabled={batchModelPinging}
                            className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            style={{
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                            }}
                            title="直接对当前过滤结果的前 5 个模型并发真 Ping 验活并检测偷换"
                          >
                            {batchModelPinging ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Zap className="w-3 h-3" />
                            )}
                            <span>抽测前 5 个</span>
                          </button>
                        )}
                      </>
                    )}
                    <button
                      onClick={copySanitizedCurl}
                      className="px-3 py-1 rounded-full font-mono-code inline-flex items-center gap-1 cursor-pointer"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <Copy className="w-3 h-3" />
                      <span>复制 cURL</span>
                    </button>
                    <button
                      onClick={() => setMode('chat')}
                      className="px-3 py-1 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer"
                      style={{
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      <span>去对话</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {fetchedModels.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto lumen-scroll pr-1">
                      {filteredModels.map((m) => {
                        const mp = activeModelPingMap[m];
                        const isPicked = selectedModelsForPing.has(m);
                        const isCur = activeProfile?.model === m;
                        return (
                          <button
                            key={m}
                            onClick={() => {
                              if (modelPingMode) {
                                toggleModelForBatchPing(m);
                              } else {
                                updateActiveProfile({ model: m });
                                onNotify(`已选定模型：${m}`);
                              }
                            }}
                            className="px-2.5 py-1 rounded-full font-mono-code text-[11px] cursor-pointer transition inline-flex items-center gap-1.5"
                            style={
                              modelPingMode && isPicked
                                ? { background: 'var(--fg)', color: 'var(--bg)' }
                                : !modelPingMode && isCur
                                ? { background: 'var(--accent)', color: '#FFFFFF' }
                                : {
                                    background: 'var(--surface-subtle)',
                                    color: 'var(--fg)',
                                  }
                            }
                          >
                            {mp && (
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  background: mp.ok
                                    ? mp.modelMismatch
                                      ? '#F59E0B'
                                      : '#10B981'
                                    : '#EF4444',
                                }}
                              />
                            )}
                            <span>{m}</span>
                            {mp && (
                              <span className="text-[10px] opacity-80">
                                {mp.ok ? fmtLatency(mp.ttftMs || mp.ms) : `E${mp.status || '!'}`}
                                {mp.modelMismatch ? '⚠️' : ''}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {Object.keys(activeModelPingMap).length > 0 && (
                      <div
                        className="rounded-xl overflow-hidden"
                        style={{ border: '1px solid var(--border)' }}
                      >
                        <div
                          className="px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold"
                          style={{
                            background: 'var(--surface-subtle)',
                            borderBottom: '1px solid var(--border)',
                          }}
                        >
                          <span>模型批量真 Ping 实测结果 ({Object.keys(activeModelPingMap).length})</span>
                          <button
                            onClick={() =>
                              setModelPingResults((prev) => ({
                                ...prev,
                                [activeProfile.id]: {},
                              }))
                            }
                            className="font-normal hover:underline cursor-pointer"
                            style={{ color: 'var(--muted)' }}
                          >
                            清空结果
                          </button>
                        </div>
                        <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                          {Object.entries(activeModelPingMap).map(([mId, r]) => (
                            <div
                              key={mId}
                              className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ background: r.ok ? '#10B981' : '#EF4444' }}
                                />
                                <span className="font-semibold truncate">{mId}</span>
                                {r.modelMismatch && (
                                  <span
                                    className="px-1.5 py-0.2 rounded font-sans text-[10px] font-bold"
                                    style={{
                                      background: 'rgba(245,158,11,0.16)',
                                      color: '#D97706',
                                    }}
                                  >
                                    ⚠️ 实返不符: {r.returnedModel}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                {r.ok ? (
                                  <>
                                    <span style={{ color: getTtftColor(r.ttftMs) }}>
                                      首字 {fmtLatency(r.ttftMs)}
                                    </span>
                                    <span style={{ color: 'var(--muted)' }}>
                                      总 {fmtLatency(r.ms)}
                                    </span>
                                    {r.returnedModel && !r.modelMismatch && (
                                      <span
                                        className="hidden sm:inline"
                                        style={{ color: 'var(--muted)' }}
                                      >
                                        ✓ {r.returnedModel}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-red-500">
                                    HTTP {r.status || 'ERR'} · {String(r.error || '').slice(0, 48)}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div
                    className="py-5 text-center rounded-xl space-y-2"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <div style={{ color: 'var(--muted)' }}>
                      点击右上角「测连通」即可自动拉取当前渠道的所有可用模型
                    </div>
                    <button
                      onClick={() => probeModels(activeProfile, false)}
                      disabled={testingModels}
                      className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent)' }}
                    >
                      立即拉取 /models
                    </button>
                  </div>
                )}
              </div>

              {/* All-Channel Health Matrix + Feature 2A: All-Channel Streaming Ping */}
              <div
                className="p-4 rounded-2xl space-y-2.5"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">全渠道连通与真 Ping 概览 ({profiles.length})</span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      onClick={() => setDrawerOpen(true)}
                      className="text-[11px] font-medium hover:underline cursor-pointer"
                      style={{ color: 'var(--muted)' }}
                    >
                      编辑渠道
                    </button>
                    <button
                      onClick={handleBatchCheck}
                      disabled={batchChecking || batchPinging}
                      className="text-[11px] font-medium hover:underline cursor-pointer inline-flex items-center gap-1"
                      style={{ color: 'var(--muted)' }}
                    >
                      {batchChecking && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>/models 测活</span>
                    </button>
                    <button
                      onClick={handleBatchStreamPing}
                      disabled={batchPinging || batchChecking}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold text-white cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                      style={{ background: 'var(--accent)' }}
                      title="对全部渠道并发发送真实流式 Ping，实测 TTFT 与偷换模型检测"
                    >
                      {batchPinging ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Zap className="w-3 h-3" />
                      )}
                      <span>{batchPinging ? '全渠道 Ping 中...' : '全渠道流式 Ping'}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {profiles.map((p) => {
                    const h = healthMap[p.id];
                    const isActive = p.id === activeProfile?.id;
                    return (
                      <div
                        key={p.id}
                        className="px-3 py-2 rounded-xl flex flex-wrap items-center justify-between gap-2.5"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: isActive
                            ? '1px solid var(--accent)'
                            : '1px solid transparent',
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              background: h
                                ? h.ok
                                  ? '#10B981'
                                  : '#EF4444'
                                : '#94A3B8',
                            }}
                          />
                          <span className="font-semibold truncate">{p.name}</span>
                          <span
                            className="text-[10px] font-mono-code px-1 rounded"
                            style={{ background: 'var(--surface-solid)', color: 'var(--muted)' }}
                          >
                            {PROTO_BADGE[p.protocol] || 'OAI'}
                          </span>
                          {h?.modelMismatch && (
                            <span
                              className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full"
                              style={{
                                background: 'rgba(245,158,11,0.16)',
                                color: '#D97706',
                              }}
                              title={`请求 ${h.requestedModel}，实返 ${h.returnedModel}`}
                            >
                              ⚠️ 实返 {h.returnedModel}
                            </span>
                          )}
                          <span
                            className="font-mono-code text-[11px] truncate hidden md:inline"
                            style={{ color: 'var(--muted)' }}
                          >
                            {p.model}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono-code text-[11px]">
                          {h ? (
                            <span
                              style={{ color: h.ok ? '#10B981' : '#EF4444' }}
                            >
                              {h.ok
                                ? `HTTP ${h.status}${
                                    h.ttftMs > 0
                                      ? ` · 首字 ${fmtLatency(h.ttftMs)}`
                                      : ''
                                  }${h.tps ? ` · ${h.tps}` : ''} · 总 ${fmtLatency(h.ms)}${
                                    h.modelCount ? ` · ${h.modelCount}模型` : ''
                                  }`
                                : `HTTP ${h.status || 'ERR'} · ${fmtLatency(h.ms)}`}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--muted)' }}>未测</span>
                          )}
                          <button
                            onClick={() => handleChatPing(p)}
                            disabled={testingPing}
                            className="px-2 py-0.5 rounded-full font-sans cursor-pointer hover:opacity-80"
                            style={{ background: 'var(--surface-solid)' }}
                            title="对该渠道执行一次真实流式 Ping"
                          >
                            Ping
                          </button>
                          <button
                            onClick={() => handleSelectProfile(p.id)}
                            className="px-2.5 py-0.5 rounded-full font-sans cursor-pointer"
                            style={{ background: 'var(--surface-solid)' }}
                          >
                            {isActive ? '当前' : '选用'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Raw HTTP Inspector */}
              {lastDiag && (
                <div
                  className="p-4 rounded-2xl space-y-2"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold">
                      <Terminal
                        className="w-3.5 h-3.5"
                        style={{ color: 'var(--accent)' }}
                      />
                      <span>原始 HTTP 响应报文</span>
                      {lastDiag.reqId && (
                        <span
                          className="font-mono-code font-normal text-[11px]"
                          style={{ color: 'var(--muted)' }}
                        >
                          ({lastDiag.reqId})
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() =>
                        copyText(lastDiag.raw || '', '原始报文已复制')
                      }
                      className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <Copy className="w-3 h-3" />
                      <span>复制</span>
                    </button>
                  </div>
                  <div
                    className="text-[11px] font-mono-code truncate"
                    style={{ color: 'var(--muted)' }}
                  >
                    URL: {lastDiag.url}
                  </div>
                  {lastDiag.error && (
                    <div className="text-red-500 font-mono-code break-all">
                      Error: {lastDiag.error}
                    </div>
                  )}
                  <pre
                    className="p-3 rounded-xl overflow-auto max-h-56 lumen-scroll font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {lastDiag.raw}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
        </>
        )}
        </LumenCard>
      </div>

      {/* SLIDE-OVER DRAWER: Portaled into #lumen-root to sit cleanly above header & dock */}
      {drawerOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex justify-end bg-black/30 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
          >
            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[400px] h-full flex flex-col shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                borderLeft: '1px solid var(--border-strong)',
              }}
            >
            {/* Drawer Header */}
            <div
              className="shrink-0 px-5 py-4 flex items-center justify-between gap-2"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <div>
                <h3 className="text-sm font-bold">API 渠道与连接配置</h3>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  API Key 独立保存在本机浏览器，不随博客备份导出
                </p>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-full cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Scroll Body */}
            <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5 space-y-5">
              {/* Proxy & Batch Quick Controls */}
              <div
                className="p-3 rounded-2xl flex items-center justify-between gap-2"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium">
                  <input
                    type="checkbox"
                    checked={useProxy}
                    onChange={(e) => setUseProxy(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>本地防跨域代理</span>
                </label>
                <button
                  onClick={handleBatchCheck}
                  disabled={batchChecking}
                  className="px-2.5 py-1 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer"
                  style={{
                    background: 'var(--surface-solid)',
                    color: 'var(--accent)',
                  }}
                >
                  {batchChecking ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Activity className="w-3 h-3" />
                  )}
                  <span>全渠道测活</span>
                </button>
              </div>

              {/* Channel Profiles Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold">API 渠道档案 ({profiles.length})</span>
                  <button
                    onClick={openNewProfileModal}
                    className="px-2.5 py-1 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                    style={{ background: 'var(--accent)' }}
                  >
                    <Plus className="w-3 h-3" />
                    <span>新增</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {profiles.map((p) => {
                    const active = p.id === activeProfile?.id;
                    const h = healthMap[p.id];
                    return (
                      <div
                        key={p.id}
                        onClick={() => handleSelectProfile(p.id)}
                        className="px-3 py-2 rounded-xl cursor-pointer transition group"
                        style={{
                          background: active
                            ? 'var(--surface-subtle)'
                            : 'transparent',
                          border: `1px solid ${
                            active ? 'var(--accent)' : 'var(--border)'
                          }`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                background: h
                                  ? h.ok
                                    ? '#10B981'
                                    : '#EF4444'
                                  : p.protocol === 'gemini-oauth'
                                  ? '#6366F1'
                                  : p.apiKey
                                  ? '#F59E0B'
                                  : '#94A3B8',
                              }}
                            />
                            <span className="font-semibold truncate">{p.name}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {h && (
                              <span
                                className="text-[10px] font-mono-code px-1.5 py-0.5 rounded"
                                style={{
                                  background: h.ok
                                    ? 'rgba(16,185,129,0.14)'
                                    : 'rgba(239,68,68,0.14)',
                                  color: h.ok ? '#10B981' : '#EF4444',
                                }}
                              >
                                {h.ok ? `${h.ms}ms` : `E${h.status || '!'}`}
                              </span>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingProfile({ ...p });
                              }}
                              className="p-1 rounded opacity-60 hover:opacity-100 cursor-pointer"
                              title="编辑"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteProfile(p.id);
                              }}
                              className="p-1 rounded opacity-60 hover:text-red-500 cursor-pointer"
                              title="删除"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5 pl-4">
                          <span
                            className="text-[11px] font-mono-code truncate"
                            style={{ color: 'var(--muted)' }}
                          >
                            {p.model}
                          </span>
                          <span
                            className="text-[10px] font-mono-code px-1.5 rounded"
                            style={{
                              background: 'var(--surface-subtle)',
                              color: 'var(--muted)',
                            }}
                          >
                            {PROTO_BADGE[p.protocol] || 'OAI'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Active Channel Parameters */}
              {activeProfile && (
                <div
                  className="pt-4 space-y-3"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">当前渠道参数</span>
                    <div
                      className="inline-flex flex-wrap p-0.5 rounded-2xl sm:rounded-full text-[11px] font-medium max-w-full"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      {[
                        { id: 'openai', label: 'OpenAI' },
                        { id: 'anthropic', label: 'Anthropic' },
                        { id: 'gemini', label: 'Gemini Key' },
                        { id: 'gemini-oauth', label: '✦ Gemini 额度' },
                      ].map((proto) => (
                        <button
                          key={proto.id}
                          type="button"
                          onClick={() => {
                            const patch = { protocol: proto.id };
                            if (
                              proto.id === 'gemini' &&
                              (!activeProfile.baseUrl ||
                                /openai\.com|anthropic\.com|gemini-oauth/i.test(activeProfile.baseUrl))
                            ) {
                              patch.baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
                              if (!/gemini/i.test(activeProfile.model || '')) {
                                patch.model = 'gemini-2.5-flash';
                              }
                            } else if (proto.id === 'gemini-oauth') {
                              patch.baseUrl = 'gemini-oauth://pool';
                              patch.oauthAccountId = activeProfile.oauthAccountId || 'auto';
                              if (!/gemini|claude-opus-5|claude-sonnet-5|gpt-oss/i.test(activeProfile.model || '')) {
                                patch.model = 'gemini-4-neon-high';
                              }
                              fetchGeminiOAuthAccounts();
                            }
                            updateActiveProfile(patch);
                          }}
                          className="px-2 py-0.5 rounded-full cursor-pointer transition"
                          style={
                            activeProfile.protocol === proto.id
                              ? { background: 'var(--fg)', color: 'var(--bg)' }
                              : { color: 'var(--muted)' }
                          }
                        >
                          {proto.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeProfile.protocol === 'gemini-oauth' ? (
                    <div className="space-y-2">
                      <label
                        className="block text-[11px] font-medium"
                        style={{ color: 'var(--muted)' }}
                      >
                        绑定「额度监控」Google OAuth 账号（自动续期 · 零密钥暴露）
                      </label>
                      <select
                        value={activeProfile.oauthAccountId || 'auto'}
                        onChange={(e) =>
                          updateActiveProfile({ oauthAccountId: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl text-xs focus:outline-none cursor-pointer"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                          color: 'var(--fg)',
                        }}
                      >
                        <option value="auto">
                          ⚡ 智能优选（自动挑余量最高账号，429 自动切换 · 共 {geminiOAuthAccounts.filter((a) => a.hasToken).length} 个可用）
                        </option>
                        {geminiOAuthAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} · {a.tier}
                            {a.remainingPct !== null ? ` (${a.remainingPct}%)` : ''}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                        直接调用服务端保存的 Google OAuth 令牌访问 Gemini 4 / 3.8 / Claude 5.5，点下方「保存并测连通」可拉取全部 38+ 实时可用模型，每次请求自动记入「模型请求」。
                      </p>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label
                          className="block mb-1 text-[11px] font-medium"
                          style={{ color: 'var(--muted)' }}
                        >
                          API Base URL
                        </label>
                        <input
                          value={activeProfile.baseUrl}
                          onChange={(e) =>
                            updateActiveProfile({ baseUrl: e.target.value })
                          }
                          placeholder="https://api.example.com/v1"
                          className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border-strong)',
                          }}
                        />
                      </div>

                      <div>
                        <label
                          className="block mb-1 text-[11px] font-medium"
                          style={{ color: 'var(--muted)' }}
                        >
                          API Key
                        </label>
                        <div className="relative">
                          <input
                            ref={apiKeyInputRef}
                            type={showKey ? 'text' : 'password'}
                            value={activeProfile.apiKey}
                            onChange={(e) =>
                              updateActiveProfile({ apiKey: e.target.value })
                            }
                            placeholder="sk-..."
                            className="w-full pl-3 pr-9 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                            style={{
                              background: 'var(--surface-subtle)',
                              border: '1px solid var(--border-strong)',
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => setShowKey((s) => !s)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100 cursor-pointer"
                          >
                            {showKey ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  <div>
                    <label
                      className="block mb-1 text-[11px] font-medium"
                      style={{ color: 'var(--muted)' }}
                    >
                      Model ID
                    </label>
                    <input
                      value={activeProfile.model}
                      onChange={(e) =>
                        updateActiveProfile({ model: e.target.value })
                      }
                      placeholder="gpt-4o-mini"
                      className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>

                  <div
                    className="p-3 rounded-2xl space-y-2"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={Boolean(activeProfile.stream)}
                          onChange={(e) =>
                            updateActiveProfile({ stream: e.target.checked })
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span>SSE 流式输出</span>
                      </label>
                      <span
                        className="font-mono-code text-[11px]"
                        style={{ color: 'var(--muted)' }}
                      >
                        Temp {Number(activeProfile.temperature ?? 0.7).toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1.5"
                      step="0.1"
                      value={activeProfile.temperature ?? 0.7}
                      onChange={(e) =>
                        updateActiveProfile({
                          temperature: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[var(--accent)] cursor-pointer"
                    />
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowSystemPrompt((s) => !s)}
                      className="flex items-center gap-1 font-medium cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      {showSystemPrompt ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>System Prompt 设定</span>
                    </button>

                    {showSystemPrompt && (
                      <div className="mt-2 space-y-2">
                        <div className="flex flex-wrap gap-1">
                          {SYSTEM_PRESETS.map((sp) => (
                            <button
                              key={sp.label}
                              type="button"
                              onClick={() =>
                                updateActiveProfile({ systemPrompt: sp.text })
                              }
                              className="px-2 py-0.5 rounded-full text-[11px] cursor-pointer"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              {sp.label}
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={3}
                          value={activeProfile.systemPrompt || ''}
                          onChange={(e) =>
                            updateActiveProfile({
                              systemPrompt: e.target.value,
                            })
                          }
                          className="w-full p-2.5 rounded-xl focus:outline-none resize-none text-xs"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer Actions */}
            <div
              className="shrink-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center gap-2"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <button
                onClick={() => {
                  setDrawerOpen(false);
                  probeModels(activeProfile, false);
                }}
                className="flex-1 py-2 rounded-full font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent)' }}
              >
                保存并测连通
              </button>
              <button
                onClick={() => setDrawerOpen(false)}
                className="px-4 py-2 rounded-full font-medium cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                完成
              </button>
            </div>
          </aside>
        </div>,
          document.getElementById('lumen-root') || document.body
        )}

      {/* Add / Edit API Channel Modal (Portaled above Drawer) */}
      {editingProfile &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
            onClick={() => setEditingProfile(null)}
          >
          <form
            onSubmit={handleSaveProfileModal}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto lumen-scroll rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl text-xs"
            style={{
              background: 'var(--surface-solid)',
              color: 'var(--fg)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">配置 AI API 渠道档案</h3>
              <button
                type="button"
                onClick={() => setEditingProfile(null)}
                className="p-1.5 rounded-full cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block mb-1 font-medium">渠道名称 *</label>
                <input
                  required
                  value={editingProfile.name}
                  onChange={(e) =>
                    setEditingProfile({ ...editingProfile, name: e.target.value })
                  }
                  placeholder="例如：我的自建 OneAPI / 中转站"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">协议类型</label>
                  <select
                    value={editingProfile.protocol}
                    onChange={(e) => {
                      const nextProto = e.target.value;
                      if (nextProto === 'gemini-oauth') fetchGeminiOAuthAccounts();
                      setEditingProfile((prev) => ({
                        ...prev,
                        protocol: nextProto,
                        ...(nextProto === 'gemini-oauth'
                          ? {
                              baseUrl: 'gemini-oauth://pool',
                              oauthAccountId: prev.oauthAccountId || 'auto',
                              model:
                                !prev.model || prev.model === 'gpt-4o-mini'
                                  ? 'gemini-4-neon-high'
                                  : prev.model,
                            }
                          : nextProto === 'gemini' &&
                            (!prev.baseUrl || prev.baseUrl === 'https://' || prev.baseUrl === 'gemini-oauth://pool')
                          ? {
                              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                              model: prev.model === 'gpt-4o-mini' ? 'gemini-2.5-flash' : prev.model,
                            }
                          : {}),
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-xl focus:outline-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                      color: 'var(--fg)',
                    }}
                  >
                    <option value="openai">OpenAI 兼容 (/v1)</option>
                    <option value="anthropic">Anthropic 原生</option>
                    <option value="gemini">Gemini Key (v1beta)</option>
                    <option value="gemini-oauth">✦ Gemini 额度池 (OAuth)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">默认模型</label>
                  <input
                    value={editingProfile.model}
                    onChange={(e) =>
                      setEditingProfile({
                        ...editingProfile,
                        model: e.target.value,
                      })
                    }
                    placeholder={
                      editingProfile.protocol === 'gemini-oauth'
                        ? 'gemini-4-neon-high'
                        : 'gpt-4o-mini'
                    }
                    className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  />
                </div>
              </div>

              {editingProfile.protocol === 'gemini-oauth' ? (
                <div>
                  <label className="block mb-1 font-medium">绑定 Gemini OAuth 额度账号</label>
                  <select
                    value={editingProfile.oauthAccountId || 'auto'}
                    onChange={(e) =>
                      setEditingProfile({
                        ...editingProfile,
                        oauthAccountId: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl focus:outline-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border-strong)',
                      color: 'var(--fg)',
                    }}
                  >
                    <option value="auto">
                      ⚡ 自动优选最高余量账号（{geminiOAuthAccounts.filter((a) => a.hasToken).length} 个可用）
                    </option>
                    {geminiOAuthAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {a.tier}
                        {a.remainingPct !== null ? ` (${a.remainingPct}%)` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block mb-1 font-medium">API Base URL *</label>
                    <input
                      required
                      value={editingProfile.baseUrl}
                      onChange={(e) =>
                        setEditingProfile({
                          ...editingProfile,
                          baseUrl: e.target.value,
                        })
                      }
                      placeholder="https://your-gateway.example.com/v1"
                      className="w-full px-3.5 py-2 rounded-xl font-mono-code focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>

                  <div>
                    <label className="block mb-1 font-medium">
                      API Key（选填，仅保存在本机浏览器）
                    </label>
                    <input
                      type="password"
                      value={editingProfile.apiKey}
                      onChange={(e) =>
                        setEditingProfile({
                          ...editingProfile,
                          apiKey: e.target.value,
                        })
                      }
                      placeholder="sk-..."
                      className="w-full px-3.5 py-2 rounded-xl font-mono-code focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    />
                  </div>
                </>
              )}
            </div>

            <button
              type="submit"
              className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              保存渠道
            </button>
          </form>
        </div>,
          document.getElementById('lumen-root') || document.body
        )}
    </section>
  );
}
