import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarCheck,
  CheckSquare,
  ChevronDown,
  Clock,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileSpreadsheet,
  Flame,
  FolderUp,
  Globe,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  LogOut,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Send,
  Server,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Table2,
  Tag,
  Terminal,
  Trash2,
  TrendingDown,
  Unlock,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import LumenCard from './LumenCard';
const MagpieUsagePanel = lazy(() => import('./MagpieUsagePanel'));
const ModelRequestsPanel = lazy(() => import('./ModelRequestsPanel'));
const QuotaHistoryPanel = lazy(() => import('./QuotaHistoryPanel'));
import { copyToClipboard } from '../utils/clipboard';
import {
  getCachedApiToken,
  getCachedScheduler,
  isHydratingCloud,
  pullCloudState,
  pushCloudNow,
  queueCloudPush,
  setCachedApiToken,
  setCachedScheduler,
} from '../utils/cloudSync';

const QUOTA_ACCOUNTS_KEY = 'lumen_quota_accounts_v2';
const QUOTA_LEGACY_KEY = 'lumen_quota_accounts_v1';
const QUOTA_PREFS_KEY = 'lumen_quota_prefs_v2';
const QUOTA_EVENTS_KEY = 'lumen_quota_events_v1';

const PROVIDER_META = {
  'gemini-oauth': {
    label: 'Gemini OAuth',
    group: 'gemini',
    color: '#6366F1',
    icon: '✦',
    desc: 'Gemini CLI / Antigravity 真实配额桶 + OAuth 自动续期',
  },
  'gemini-apikey': {
    label: 'Gemini Key',
    group: 'gemini',
    color: '#0EA5E9',
    icon: '◈',
    desc: 'AI Studio API Key (AIza...) 连通与 429 限流探测',
  },
  workbuddy: {
    label: 'WorkBuddy',
    group: 'workbuddy',
    color: '#E04F33',
    icon: '⚡',
    desc: 'CN / Global 真实积分、7日临期分桶、扫码登录、自动续期与签到',
  },
  'wb-panel': {
    label: 'WB 面板池',
    group: 'workbuddy',
    color: '#F97316',
    icon: '🏢',
    desc: '直连 WorkBuddy-Manager 或 workbuddy2api /status 同步整池',
  },
  'claude-oauth': {
    label: 'Claude OAuth',
    group: 'coding',
    color: '#D97706',
    icon: '✳',
    desc: 'Claude Code / Pro / Max 5h 与 7d 滚动窗口监控',
  },
  'codex-oauth': {
    label: 'Codex / GPT',
    group: 'coding',
    color: '#10B981',
    icon: '◎',
    desc: 'ChatGPT Plus/Pro & Codex CLI 5h / 7d 窗口与 Credits',
  },
  copilot: {
    label: 'GitHub Copilot',
    group: 'coding',
    color: '#3B82F6',
    icon: '🐙',
    desc: 'Copilot Premium 高级请求余量与月度重置时间',
  },
  magpie: {
    label: 'Magpie 网关',
    group: 'magpie',
    color: '#14B8A6',
    icon: '🐦',
    desc: '同步 yetone/magpie (/v1/magpie/quotas) 全量供应商窗口',
  },
  'gateway-balance': {
    label: 'API 余额',
    group: 'balance',
    color: '#8B5CF6',
    icon: '💳',
    desc: 'DeepSeek / Kimi / 硅基流动 / OpenRouter / NewAPI 余额',
  },
};

const STARTER_ACCOUNTS = [
  {
    id: 'qa-gemini-1',
    name: 'Gemini 主力号',
    provider: 'gemini-oauth',
    enabled: true,
    note: '支持拖拽或粘贴 oauth_creds.json',
    config: {
      accessToken: '',
      refreshToken: '',
      clientId: '',
      clientSecret: '',
      projectId: '',
      proxy: '',
      tier: 'OAuth',
    },
    lastResult: null,
    history: [],
  },
  {
    id: 'qa-workbuddy-1',
    name: 'WorkBuddy 主号',
    provider: 'workbuddy',
    enabled: true,
    note: '支持右上角「扫码登录」或拖入 auth.json',
    config: {
      realm: 'cn',
      accessToken: '',
      refreshToken: '',
      uid: '',
      enterpriseId: '',
      domain: '',
      proxy: '',
    },
    lastResult: null,
    history: [],
  },
  {
    id: 'qa-claude-1',
    name: 'Claude Code 主号',
    provider: 'claude-oauth',
    enabled: true,
    note: '支持粘贴 ~/.claude/.credentials.json 查 5h/7d 窗口',
    config: {
      accessToken: '',
      proxy: '',
      tier: 'Pro / Max',
    },
    lastResult: null,
    history: [],
  },
  {
    id: 'qa-magpie-local',
    name: 'Magpie 本机网关',
    provider: 'magpie',
    enabled: true,
    note: '自动同步 127.0.0.1:3425 渠道与账单',
    config: {
      baseUrl: 'http://127.0.0.1:3425',
      apiKey: '',
    },
    lastResult: null,
    history: [],
  },
];

function todayNaturalKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function loadAccounts() {
  try {
    const raw =
      localStorage.getItem(QUOTA_ACCOUNTS_KEY) ||
      localStorage.getItem(QUOTA_LEGACY_KEY);
    if (!raw) return STARTER_ACCOUNTS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? parsed.map((a) => ({
          enabled: true,
          ...a,
          name: a.name === 'Gemini 主力号 (OAuth)' ? 'Gemini 主力号' : a.name,
        }))
      : STARTER_ACCOUNTS;
  } catch {
    return STARTER_ACCOUNTS;
  }
}

const PRESET_ACCOUNT_TAGS = ['主力', '备用', '工作', '个人', '测试', '待清理'];

function loadPrefs() {
  try {
    const raw = localStorage.getItem(QUOTA_PREFS_KEY);
    const defaults = {
      intervalSec: 0,
      warnThreshold: 20,
      viewLayout: 'grid', // 'grid' | 'matrix' | 'table'
      globalProxy: '',
      desktopNotify: false,
      activeAccountId: '',
    };
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch {
    return {
      intervalSec: 0,
      warnThreshold: 20,
      viewLayout: 'grid',
      globalProxy: '',
      desktopNotify: false,
      activeAccountId: '',
    };
  }
}

function loadEvents() {
  try {
    const raw = localStorage.getItem(QUOTA_EVENTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function formatCountdown(isoOrDate, nowMs) {
  if (!isoOrDate) return '';
  const target = new Date(isoOrDate).getTime();
  if (Number.isNaN(target)) return '';
  const diff = target - nowMs;
  if (diff <= 0) return '已刷新';
  const totalSec = Math.floor(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}天 ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRelativeTime(ts, nowMs) {
  if (!ts) return '未探测';
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 10) return '刚刚';
  if (sec < 60) return `${sec}s 前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m 前`;
  return `${Math.floor(min / 60)}h 前`;
}

function formatQuotaPct(pct) {
  const v = Math.max(0, Math.min(100, Number(pct ?? 0)));
  if (v <= 0) return '0%';
  if (v >= 100) return '100%';
  const rounded = Math.round(v * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

function isValidClientProjectId(val) {
  const s = String(val || '').trim();
  if (!s || s.length > 64) return false;
  if (/[/?&#=\s]/.test(s) || s.startsWith('4/')) return false;
  return /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(s);
}

/**
 * Returns the earliest genuinely active reset ISO timestamp for an account,
 * filtering out Google's synthetic rolling (now + 5h / 7d) placeholder on untouched 100% buckets.
 */
function getActiveResetIso(acct) {
  const res = acct?.lastResult;
  if (!res?.ok) return null;
  const summary = res.summary || {};
  const buckets = Array.isArray(res.buckets) ? res.buckets : [];
  if (acct.provider === 'gemini-oauth') {
    const activeDates = buckets
      .filter((b) => b && b.resetAt && !b.isIdleFull && Number(b.remainingPct ?? 100) < 100)
      .map((b) => b.resetAt)
      .sort((a, b) => new Date(a) - new Date(b));
    if (activeDates.length > 0) return activeDates[0];
    // If all buckets are 100% untouched (or legacy cached snapshot), ignore synthetic rolling reset
    const minPct = Number(summary.minRemainingPct ?? summary.remainingPct ?? 100);
    if (minPct >= 100) return null;
  }
  const all = [
    summary.nextResetAt,
    ...buckets.filter((b) => b && b.resetAt && !b.isIdleFull).map((b) => b.resetAt),
  ].filter(Boolean);
  return all.sort((a, b) => new Date(a) - new Date(b))[0] || null;
}

function getEffectiveThreshold(acct, globalThreshold) {
  const custom = Number(acct?.protectThreshold);
  return Number.isFinite(custom) && custom > 0 ? custom : globalThreshold;
}

function getEffectiveStatus(acct, warnThreshold) {
  if (acct.enabled === false) {
    return { code: 'paused', label: '已暂停', color: '#64748B', bg: 'rgba(100,116,139,0.14)' };
  }
  const res = acct.lastResult;
  if (!res) {
    return { code: 'idle', label: '未探测', color: '#94A3B8', bg: 'rgba(148,163,184,0.14)' };
  }
  if (!res.ok) {
    if (res.statusKind === 'auth_error') {
      return { code: 'auth_error', label: '凭证失效', color: '#EF4444', bg: 'rgba(239,68,68,0.14)' };
    }
    if (res.statusKind === 'rate_limited') {
      return { code: 'rate_limited', label: '429 限流', color: '#F97316', bg: 'rgba(249,115,22,0.14)' };
    }
    return { code: 'error', label: '连接异常', color: '#EF4444', bg: 'rgba(239,68,68,0.14)' };
  }
  const pct = res.summary?.minRemainingPct ?? res.summary?.remainingPct ?? 100;
  if (res.statusKind === 'exhausted' || (pct <= 0 && !res.summary?.partialExhausted)) {
    return { code: 'exhausted', label: '已耗尽', color: '#EF4444', bg: 'rgba(239,68,68,0.14)' };
  }
  if (res.summary?.partialExhausted) {
    return { code: 'low', label: '部分耗尽', color: '#F97316', bg: 'rgba(249,115,22,0.15)' };
  }
  const customProtect = Number(acct?.protectThreshold);
  if (Number.isFinite(customProtect) && customProtect > 0 && pct <= customProtect) {
    return {
      code: 'protected',
      label: `触发保护 ≤${customProtect}%`,
      color: '#D97706',
      bg: 'rgba(245,158,11,0.18)',
    };
  }
  if (pct <= warnThreshold) {
    return { code: 'low', label: '低额预警', color: '#F59E0B', bg: 'rgba(245,158,11,0.15)' };
  }
  return { code: 'ok', label: '正常', color: '#10B981', bg: 'rgba(16,185,129,0.14)' };
}

function barColor(pct, warnThreshold) {
  if (pct === null || pct === undefined) return 'var(--accent)';
  if (pct <= Math.min(10, warnThreshold / 2)) return '#EF4444';
  if (pct <= warnThreshold) return '#F59E0B';
  return '#10B981';
}

function hasCredentials(acct) {
  const c = acct.config || {};
  if (acct.provider === 'magpie' || acct.provider === 'wb-panel') return Boolean(c.baseUrl);
  if (acct.provider === 'workbuddy') return Boolean(c.accessToken || c.refreshToken);
  if (acct.provider === 'gemini-oauth')
    return Boolean(c.accessToken || (c.refreshToken && c.clientId));
  if (acct.provider === 'gemini-apikey') return Boolean(c.apiKey);
  if (['claude-oauth', 'codex-oauth', 'copilot'].includes(acct.provider))
    return Boolean(c.accessToken || c.apiKey);
  if (acct.provider === 'gateway-balance') return Boolean(c.apiKey || c.baseUrl);
  return false;
}

/**
 * Universal Credential JSON Parser:
 * Recognizes nested & flat WorkBuddy auth.json, Gemini CLI oauth_creds.json,
 * Claude Code .credentials.json, OpenAI Codex auth.json, Copilot tokens, etc.
 */
function parseCredentialObject(obj, fallbackName = '') {
  if (!obj || typeof obj !== 'object') return null;

  // 1. Nested WorkBuddy auth.json: { account: { uid, nickname, enterpriseId }, auth: { accessToken, refreshToken, domain, realm }, proxy }
  if (obj.auth && typeof obj.auth === 'object' && (obj.auth.accessToken || obj.auth.refreshToken)) {
    const a = obj.auth;
    const acct = obj.account || {};
    const domain = a.domain || obj.domain || '';
    const isGlobal =
      a.realm === 'global' || obj.realm === 'global' || /workbuddy\.ai/i.test(domain);
    const uid = String(acct.uid || obj.uid || '');
    return {
      provider: 'workbuddy',
      name:
        acct.nickname ||
        obj.nickname ||
        fallbackName ||
        `WorkBuddy-${uid.slice(-4) || '新号'}`,
      config: {
        realm: isGlobal ? 'global' : 'cn',
        accessToken: a.accessToken || '',
        refreshToken: a.refreshToken || '',
        expiresAt: a.expiresAt || undefined,
        uid,
        enterpriseId: acct.enterpriseId || obj.enterpriseId || '',
        domain,
        proxy: obj.proxy || '',
      },
    };
  }

  // 2. Flat WorkBuddy JSON: { accessToken, uid, nickname, enterpriseId, ... }
  if (
    (obj.accessToken || obj.uid || obj.enterpriseId) &&
    !obj.claudeAiOauth &&
    !obj.client_id
  ) {
    const domain = obj.domain || '';
    const isGlobal = obj.realm === 'global' || /workbuddy\.ai/i.test(domain);
    const uid = String(obj.uid || obj.userId || '');
    return {
      provider: 'workbuddy',
      name:
        obj.nickname ||
        obj.name ||
        fallbackName ||
        `WorkBuddy-${uid.slice(-4) || '新号'}`,
      config: {
        realm: isGlobal ? 'global' : 'cn',
        accessToken: obj.accessToken || obj.access_token || '',
        refreshToken: obj.refreshToken || obj.refresh_token || '',
        expiresAt: obj.expiresAt || undefined,
        uid,
        enterpriseId: obj.enterpriseId || '',
        domain,
        proxy: obj.proxy || '',
      },
    };
  }

  // 3. Claude Code ~/.claude/.credentials.json: { claudeAiOauth: { accessToken, refreshToken, subscriptionType } }
  if (obj.claudeAiOauth && obj.claudeAiOauth.accessToken) {
    const c = obj.claudeAiOauth;
    return {
      provider: 'claude-oauth',
      name: fallbackName || `Claude (${c.subscriptionType || 'OAuth'})`,
      config: {
        accessToken: c.accessToken,
        refreshToken: c.refreshToken || '',
        tier: c.subscriptionType || 'Claude OAuth',
        proxy: obj.proxy || '',
      },
    };
  }

  // 4. OpenAI Codex ~/.codex/auth.json: { tokens: { access_token, refresh_token, account_id } }
  if (obj.tokens && obj.tokens.access_token) {
    return {
      provider: 'codex-oauth',
      name: fallbackName || `Codex (${String(obj.tokens.account_id || '').slice(0, 6) || 'Plus'})`,
      config: {
        accessToken: obj.tokens.access_token,
        refreshToken: obj.tokens.refresh_token || '',
        accountId: obj.tokens.account_id || '',
        proxy: obj.proxy || '',
      },
    };
  }

  // 5. Google / Gemini CLI / Antigravity oauth_creds.json: { access_token, refresh_token, client_id, ... }
  if (obj.access_token || obj.refresh_token || obj.client_id) {
    return {
      provider: 'gemini-oauth',
      name: obj.email || obj.name || fallbackName || 'Gemini OAuth 账号',
      config: {
        accessToken: obj.access_token || '',
        refreshToken: obj.refresh_token || '',
        clientId: obj.client_id || '',
        clientSecret: obj.client_secret || '',
        projectId: obj.project_id || obj.projectId || '',
        expiresAt: obj.expiry_date || obj.expiresAt || undefined,
        proxy: obj.proxy || '',
      },
    };
  }

  return null;
}

function MiniSparkline({ points = [], color = 'var(--accent)' }) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const vals = points.map((p) => Number(p.pct ?? 0));
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 100);
  const span = Math.max(1, max - min);
  const w = 78;
  const h = 22;
  const coords = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 overflow-visible"
      title={`近 ${vals.length} 次探测余量趋势`}
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

function PaceBadge({ pace }) {
  if (!pace) return null;
  const styles =
    pace.kind === 'fast'
      ? { bg: 'rgba(239,68,68,0.12)', color: '#EF4444', prefix: '⚡ ' }
      : pace.kind === 'surplus'
      ? { bg: 'rgba(16,185,129,0.13)', color: '#10B981', prefix: '💎 ' }
      : { bg: 'var(--surface-subtle)', color: 'var(--muted)', prefix: '' };
  return (
    <span
      className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0"
      style={{ background: styles.bg, color: styles.color }}
      title="Magpie Pace 配速评估：对比剩余额度与窗口剩余时间比例"
    >
      {styles.prefix}
      {pace.label}
    </span>
  );
}

function formatResetZh(isoOrTs, nowMs) {
  if (!isoOrTs) return '';
  const target = new Date(isoOrTs).getTime();
  if (Number.isNaN(target)) return '';
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return '即将重置';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时后重置` : `${days} 天后重置`;
  if (hours > 0) return mins > 0 ? `${hours} 小时 ${mins} 分钟后重置` : `${hours} 小时后重置`;
  return `${Math.max(1, mins)} 分钟后重置`;
}

function QuotaRing({ pct = 100, warnThreshold = 20, size = 20 }) {
  const clamped = Math.max(0, Math.min(100, Number(pct ?? 0)));
  const stroke = 2.6;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped / 100);
  const color =
    clamped <= Math.min(10, warnThreshold / 2)
      ? '#EF4444'
      : clamped <= warnThreshold
      ? '#F59E0B'
      : '#4D9A3D';

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-label={`${clamped}% left`}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--border-strong)"
        strokeWidth={stroke}
        opacity="0.45"
      />
      {clamped > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

/**
 * Group raw or pre-grouped quota buckets into clean minimalist Quota Pools
 * matching the exact clean usage popover design:
 *  - Gemini OAuth: 「Gemini 模型」 / 「Gemini 4 Argon」(单独配额) / 「Claude 与 GPT 模型」
 *    each showing only 「周限额」 & 「5h limit」 (never spamming individual models)
 *  - Claude / Codex / Copilot / WorkBuddy / Magpie: clean concise quota groups
 */
function groupQuotaBuckets(buckets, provider, nowMs) {
  if (!Array.isArray(buckets) || buckets.length === 0) return [];

  const isGeminiLike = provider === 'gemini-oauth';
  const isClaudeOrCodex = provider === 'claude-oauth' || provider === 'codex-oauth';

  if (isGeminiLike) {
    const groupsMap = new Map();
    const upsertGroup = (key, title, order) => {
      if (!groupsMap.has(key)) {
        groupsMap.set(key, { key, title, order, windows: new Map() });
      }
      return groupsMap.get(key);
    };

    buckets.forEach((b) => {
      const labelStr = String(b.label || '');
      const fullHint = `${b.groupKey || ''} ${b.groupTitle || ''} ${labelStr}`;
      let gKey = b.groupKey;
      let gTitle = b.groupTitle;
      let gOrder = b.groupOrder;

      if (!gKey) {
        if (/argon/i.test(fullHint)) {
          gKey = 'gemini-argon';
          gTitle = 'Gemini 4 Argon';
          gOrder = 2;
        } else if (/claude|sonnet|opus|haiku|gpt|codex|openai|\bo[134]\b/i.test(fullHint)) {
          gKey = 'claude-gpt';
          gTitle = 'Claude 与 GPT 模型';
          gOrder = 3;
        } else {
          gKey = 'gemini';
          gTitle = 'Gemini 模型';
          gOrder = 1;
        }
      }

      const grp = upsertGroup(gKey, gTitle, gOrder ?? 9);

      let wKey = b.windowKey;
      let wLabel = b.label;
      let wOrder = b.windowOrder;
      if (!wKey) {
        const hrs = b.resetAt
          ? (new Date(b.resetAt).getTime() - nowMs) / 3600_000
          : null;
        if (/周|week|7d|7\s*天/i.test(labelStr) || (hrs !== null && hrs > 26)) {
          wKey = 'weekly';
          wLabel = '周限额';
          wOrder = 1;
        } else if (/日|daily|24h/i.test(labelStr) || (hrs !== null && hrs > 6.5)) {
          wKey = 'daily';
          wLabel = '日限额 (24h)';
          wOrder = 2;
        } else {
          wKey = '5h';
          wLabel = '5h limit';
          wOrder = 2;
        }
      } else {
        wLabel =
          wKey === 'weekly'
            ? '周限额'
            : wKey === '5h'
            ? '5h limit'
            : wKey === 'daily'
            ? '日限额 (24h)'
            : b.label || wKey;
        wOrder = b.windowOrder ?? (wKey === 'weekly' ? 1 : 2);
      }

      const pct =
        typeof b.remainingPct === 'number'
          ? Math.max(0, Math.min(100, Math.round(b.remainingPct * 10) / 10))
          : 100;

      const cur = grp.windows.get(wKey);
      if (!cur) {
        grp.windows.set(wKey, {
          id: `${gKey}-${wKey}`,
          label: wLabel,
          order: wOrder,
          remainingPct: pct,
          resetAt: b.isIdleFull ? null : b.resetAt || null,
          isIdleFull: Boolean(b.isIdleFull),
          tags: Array.isArray(b.tags) ? [...b.tags] : [],
          valueText: b.valueText || '',
          remain: b.remain,
          total: b.total,
        });
      } else {
        if (pct < cur.remainingPct) cur.remainingPct = pct;
        if (!b.isIdleFull) cur.isIdleFull = false;
        if (!b.isIdleFull && b.resetAt && (!cur.resetAt || new Date(b.resetAt) < new Date(cur.resetAt))) {
          cur.resetAt = b.resetAt;
        }
        if (Array.isArray(b.tags)) {
          b.tags.forEach((t) => {
            if (!cur.tags.some((x) => x.label === t.label)) cur.tags.push(t);
          });
        }
      }
    });

    return Array.from(groupsMap.values())
      .sort((a, b) => a.order - b.order)
      .map((g) => ({
        key: g.key,
        title: g.title,
        items: Array.from(g.windows.values()).sort((a, b) => a.order - b.order),
      }));
  }

  if (isClaudeOrCodex) {
    const title = provider === 'claude-oauth' ? 'Claude 模型' : 'Codex / GPT 模型';
    const items = buckets
      .map((b, idx) => {
        const s = String(b.label || '');
        const isWeekly = /7\s*天|7d|week/i.test(s) && !/sonnet|opus/i.test(s);
        const is5h = /5\s*小时|5h/i.test(s);
        const label = isWeekly
          ? '周限额'
          : is5h
          ? '5h limit'
          : s.replace(/\s*\(7d\)|\s*\(5h\)/gi, '').trim();
        return {
          id: b.id || `w-${idx}`,
          label,
          order: isWeekly ? 1 : is5h ? 2 : 3 + idx,
          remainingPct:
            typeof b.remainingPct === 'number'
              ? Math.max(0, Math.min(100, Math.round(b.remainingPct * 10) / 10))
              : 100,
          resetAt: b.resetAt || null,
          tags: [],
          valueText: b.valueText || '',
          remain: b.remain,
          total: b.total,
        };
      })
      .sort((a, b) => a.order - b.order);
    return [{ key: provider, title, items }];
  }

  // WorkBuddy, Magpie, Copilot, Balance Gateways: clean flat concise quota rows
  const groupTitle =
    provider === 'workbuddy' || provider === 'wb-panel'
      ? 'WorkBuddy 积分额度'
      : provider === 'magpie'
      ? 'Magpie 路由额度'
      : provider === 'copilot'
      ? 'GitHub Copilot 配额'
      : '账户配额';

  return [
    {
      key: provider || 'default',
      title: groupTitle,
      items: buckets.map((b, idx) => ({
        id: b.id || `b-${idx}`,
        label: String(b.label || `配额 #${idx + 1}`)
          .replace(/\s*·\s*最近路由/g, '')
          .replace(/\s*·\s*余额\s*[^\s]+/g, '')
          .trim(),
        remainingPct:
          typeof b.remainingPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(b.remainingPct * 10) / 10))
            : 100,
        resetAt: b.resetAt || null,
        tags: b.expiringSoon ? [{ label: '临期', tone: 'warn' }] : [],
        valueText: b.valueText || '',
        remain: b.remain,
        total: b.total,
      })),
    },
  ];
}

const SUB_TONE_STYLES = {
  ultra: {
    bg: 'rgba(168,85,247,0.16)',
    color: '#A855F7',
    border: 'rgba(168,85,247,0.32)',
  },
  pro: {
    bg: 'rgba(99,102,241,0.15)',
    color: '#6366F1',
    border: 'rgba(99,102,241,0.30)',
  },
  free: {
    bg: 'rgba(100,116,139,0.14)',
    color: '#64748B',
    border: 'rgba(100,116,139,0.24)',
  },
  cn: {
    bg: 'rgba(224,79,51,0.13)',
    color: '#E04F33',
    border: 'rgba(224,79,51,0.24)',
  },
  global: {
    bg: 'rgba(14,165,233,0.14)',
    color: '#0EA5E9',
    border: 'rgba(14,165,233,0.26)',
  },
  neutral: {
    bg: 'var(--surface-subtle)',
    color: 'var(--muted)',
    border: 'var(--border)',
  },
};

function resolveSubscriptionInfo(acct) {
  const meta = PROVIDER_META[acct.provider] || PROVIDER_META.workbuddy;
  const sub = acct.lastResult?.summary?.subscription;
  if (sub?.label) {
    return { label: sub.label, tone: sub.tone || 'pro' };
  }
  const rawTier = String(
    acct.lastResult?.summary?.tier || acct.config?.tier || ''
  ).trim();
  const low = rawTier.toLowerCase();

  if (rawTier) {
    if (/ultra|max|enterprise|20x|5x|chatgpt pro/i.test(low)) {
      return { label: rawTier, tone: 'ultra' };
    }
    if (/pro|plus|standard|team|business/i.test(low)) {
      return { label: rawTier, tone: 'pro' };
    }
    if (/free|免费|starter|basic|individual|ai studio/i.test(low)) {
      return { label: rawTier, tone: 'free' };
    }
    if (rawTier === 'Global') return { label: 'Global', tone: 'global' };
    if (rawTier === 'CN') return { label: 'CN', tone: 'cn' };
    return { label: rawTier, tone: 'neutral' };
  }

  if (acct.provider === 'workbuddy') {
    return acct.config?.realm === 'global'
      ? { label: 'Global', tone: 'global' }
      : { label: 'CN', tone: 'cn' };
  }
  return { label: meta.label, tone: 'neutral' };
}

function SubscriptionBadge({ acct }) {
  const info = resolveSubscriptionInfo(acct);
  const st = SUB_TONE_STYLES[info.tone] || SUB_TONE_STYLES.neutral;
  return (
    <span
      className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 leading-tight whitespace-nowrap"
      style={{
        background: st.bg,
        color: st.color,
        border: `1px solid ${st.border}`,
      }}
      title={`订阅类型：${info.label}`}
    >
      {info.label}
    </span>
  );
}

const EFFORT_TAG_STYLES = {
  high: { bg: 'rgba(139,92,246,0.16)', color: '#8B5CF6', border: 'rgba(139,92,246,0.28)' },
  med: { bg: 'rgba(99,102,241,0.16)', color: '#6366F1', border: 'rgba(99,102,241,0.28)' },
  low: { bg: 'rgba(14,165,233,0.16)', color: '#0EA5E9', border: 'rgba(14,165,233,0.28)' },
  warn: { bg: 'rgba(245,158,11,0.16)', color: '#D97706', border: 'rgba(245,158,11,0.28)' },
  neutral: { bg: 'var(--surface-solid)', color: 'var(--muted)', border: 'var(--border)' },
};

function QuotaUsageList({
  buckets,
  provider,
  nowMs,
  warnThreshold = 20,
  compact = false,
  showHeader = false,
}) {
  const groups = groupQuotaBuckets(buckets, provider, nowMs);
  if (groups.length === 0) return null;

  return (
    <div
      className={`rounded-2xl ${compact ? 'px-3.5 py-3 space-y-3' : 'px-5 py-4 space-y-4'}`}
      style={{
        background: 'var(--surface-subtle)',
        border: '1px solid var(--border)',
      }}
    >
      {showHeader && (
        <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
          使用量
        </div>
      )}

      {groups.map((grp) => (
        <div key={grp.key} className="space-y-2.5">
          <div
            className={`font-bold tracking-tight ${compact ? 'text-xs' : 'text-sm'}`}
            style={{ color: 'var(--fg)' }}
          >
            {grp.title}
          </div>

          <div className="space-y-2.5">
            {grp.items.map((item) => {
              const pct = item.remainingPct;
              const isDanger = pct <= Math.min(10, warnThreshold / 2);
              const isWarn = !isDanger && pct <= warnThreshold;
              const resetText = item.resetAt ? formatResetZh(item.resetAt, nowMs) : '';
              const hasRatio =
                typeof item.remain === 'number' &&
                typeof item.total === 'number' &&
                item.total > 0;

              return (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`${compact ? 'text-xs' : 'text-[13px]'} font-medium`}
                        style={{ color: 'var(--fg)', opacity: 0.85 }}
                      >
                        {item.label}
                      </span>
                      {item.tags?.map((t, tIdx) => {
                        const st =
                          EFFORT_TAG_STYLES[t.tone] || EFFORT_TAG_STYLES.neutral;
                        return (
                          <span
                            key={`${t.label}-${tIdx}`}
                            className="px-1.5 py-0.2 rounded text-[10px] font-semibold"
                            style={{
                              background: st.bg,
                              color: st.color,
                              border: `1px solid ${st.border}`,
                            }}
                          >
                            {t.label}
                          </span>
                        );
                      })}
                    </div>
                    {resetText && (
                      <div
                        className={`${compact ? 'text-[11px]' : 'text-xs'} mt-0.5`}
                        style={{ color: 'var(--muted)' }}
                      >
                        {resetText}
                      </div>
                    )}
                    {!resetText && hasRatio && (
                      <div
                        className="text-[11px] font-mono-code mt-0.5"
                        style={{ color: 'var(--muted)' }}
                      >
                        {item.remain.toLocaleString()} / {item.total.toLocaleString()}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pt-0.5">
                    <span
                      className={`font-mono-code tabular-nums ${
                        compact ? 'text-xs' : 'text-[13px]'
                      } ${isDanger || isWarn ? 'font-semibold' : ''}`}
                      style={{
                        color: isDanger
                          ? '#EF4444'
                          : isWarn
                          ? '#F59E0B'
                          : 'var(--muted)',
                      }}
                    >
                      {item.valueText ? item.valueText : `${formatQuotaPct(pct)} left`}
                    </span>
                    <QuotaRing
                      pct={pct}
                      warnThreshold={warnThreshold}
                      size={compact ? 18 : 20}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Smart Relay Score (0–100) inspired by Antigravity-Manager's best-account scoring:
 * Combines bottleneck quota %, subscription tier, expiring credit priority & reset urgency.
 * Accounts that are disabled, errored, exhausted, or under per-account protection threshold
 * are automatically excluded (score = 0, eligible = false).
 */
function computeAccountScore(acct, globalThreshold, nowMs) {
  const st = getEffectiveStatus(acct, globalThreshold);
  const res = acct.lastResult;
  if (
    acct.enabled === false ||
    !res?.ok ||
    ['exhausted', 'auth_error', 'rate_limited', 'error', 'protected', 'paused', 'idle'].includes(
      st.code
    )
  ) {
    return { score: 0, eligible: false, reason: st.label };
  }
  const summary = res.summary || {};
  const minPct = Math.max(
    0,
    Math.min(100, Number(summary.minRemainingPct ?? summary.remainingPct ?? 100))
  );
  if (minPct <= 5) {
    return { score: 0, eligible: false, reason: '余量过低' };
  }

  let score = minPct * 0.68; // 0–68 pts from remaining quota
  const sub = resolveSubscriptionInfo(acct);
  if (sub.tone === 'ultra') score += 14;
  else if (sub.tone === 'pro') score += 8;
  else if (sub.tone === 'cn' || sub.tone === 'global') score += 4;
  else score += 2;

  const expiringVal = Number(summary.expiringValue || 0);
  if (expiringVal > 0) score += 12;

  const activeResetIso = getActiveResetIso(acct);
  const resetMs = activeResetIso ? new Date(activeResetIso).getTime() : null;
  const hrsToReset = resetMs && !Number.isNaN(resetMs) ? (resetMs - nowMs) / 3600_000 : null;
  if (hrsToReset !== null && hrsToReset > 0 && hrsToReset <= 6 && minPct >= 30 && minPct < 100) {
    score += 6;
  }

  const finalScore = Math.max(1, Math.min(100, Math.round(score)));
  const pctText = formatQuotaPct(minPct);
  let reason = `综合余量 ${pctText}`;
  if (expiringVal > 0) {
    reason = `含 ${expiringVal.toLocaleString()} 临期积分优先消耗`;
  } else if (hrsToReset !== null && hrsToReset > 0 && hrsToReset <= 6 && minPct >= 30 && minPct < 100) {
    reason = `${formatCountdown(activeResetIso, nowMs)} 后重置 · 余量 ${pctText}`;
  } else if (sub.tone === 'ultra') {
    reason = `${sub.label} 高配池 · 余量 ${pctText}`;
  } else if (activeResetIso) {
    reason = `余量 ${pctText} · ${formatCountdown(activeResetIso, nowMs)} 后重置`;
  } else if (minPct >= 100) {
    reason = `${sub.label} · 满额 100% 待用`;
  }
  return { score: finalScore, eligible: true, reason };
}

/**
 * Extract structured multi-pool columns for the Matrix Comparison View
 * (Gemini / Argon / Claude&GPT / Credits&Balance)
 */
function extractMatrixCells(acct, nowMs) {
  const res = acct.lastResult;
  const summary = res?.summary || null;
  const buckets = res?.buckets || [];
  const groups = res?.ok ? groupQuotaBuckets(buckets, acct.provider, nowMs) : [];

  let geminiItems = [];
  let argonItems = [];
  let claudeItems = [];
  let creditText = '';
  let creditSub = '';

  if (res?.ok) {
    if (acct.provider === 'gemini-oauth') {
      const gGem = groups.find((g) => g.key === 'gemini');
      const gArg = groups.find((g) => g.key === 'gemini-argon');
      const gCla = groups.find((g) => g.key === 'claude-gpt');
      const gCre = groups.find((g) => g.key === 'ai-credits');
      if (gGem) geminiItems = gGem.items;
      if (gArg) argonItems = gArg.items;
      if (gCla) claudeItems = gCla.items;
      if (gCre && gCre.items[0]) {
        creditText = gCre.items[0].valueText || `${Math.round(gCre.items[0].remainingPct)}%`;
      }
    } else if (acct.provider === 'gemini-apikey') {
      geminiItems = [
        {
          id: 'gkey',
          label: 'Key',
          remainingPct: summary?.remainingPct ?? 100,
          resetAt: summary?.nextResetAt || null,
        },
      ];
    } else if (['claude-oauth', 'codex-oauth', 'copilot'].includes(acct.provider)) {
      claudeItems = groups.flatMap((g) => g.items).slice(0, 2);
      if (claudeItems.length === 0 && summary) {
        claudeItems = [
          {
            id: 'coding',
            label: '限额',
            remainingPct: summary.remainingPct ?? 100,
            resetAt: summary.nextResetAt || null,
          },
        ];
      }
    } else if (['workbuddy', 'wb-panel', 'gateway-balance', 'magpie'].includes(acct.provider)) {
      if (summary) {
        creditText = summary.displayText
          ? summary.displayText
          : summary.unit === '%'
          ? `${summary.remainingPct ?? 0}%`
          : `${Number(summary.remainingValue ?? 0).toLocaleString()} ${summary.unit || ''}`.trim();
        if (summary.expiringValue > 0) {
          creditSub = `🔥 临期 ${summary.expiringValue.toLocaleString()}`;
        } else if (summary.totalValue && !summary.displayText && summary.unit !== '%') {
          creditSub = `总额 ${Number(summary.totalValue).toLocaleString()}`;
        }
      }
    }
  }

  const earliestReset = getActiveResetIso(acct);

  return {
    geminiItems,
    argonItems,
    claudeItems,
    creditText,
    creditSub,
    earliestReset,
  };
}

function MatrixPoolCell({ items, warnThreshold }) {
  if (!items || items.length === 0) {
    return (
      <span className="text-[11px] font-mono-code" style={{ color: 'var(--muted)' }}>
        —
      </span>
    );
  }
  return (
    <div className="space-y-1">
      {items.slice(0, 2).map((item) => {
        const pct = Math.max(0, Math.min(100, Number(item.remainingPct ?? 0)));
        const shortLabel =
          item.label === '周限额'
            ? '周'
            : item.label === '5h limit'
            ? '5h'
            : item.label === '日限额 (24h)'
            ? '日'
            : item.label.length > 6
            ? `${item.label.slice(0, 6)}`
            : item.label;
        const isDanger = pct <= Math.min(10, warnThreshold / 2);
        const isWarn = !isDanger && pct <= warnThreshold;
        return (
          <div key={item.id} className="flex items-center gap-1.5 whitespace-nowrap">
            <QuotaRing pct={pct} warnThreshold={warnThreshold} size={15} />
            <span
              className="text-[11px] font-mono-code tabular-nums font-semibold inline-block min-w-[38px]"
              style={{
                color: isDanger ? '#EF4444' : isWarn ? '#F59E0B' : 'var(--fg)',
              }}
            >
              {formatQuotaPct(pct)}
            </span>
            <span className="text-[10px]" style={{ color: 'var(--muted)' }}>
              {shortLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function csvEscapeCell(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function exportAccountsCsvFile(list, globalThreshold, activeAccountId, nowMs) {
  const headers = [
    '账号名称',
    '平台',
    '订阅类型',
    '状态',
    '主力标记',
    '分组标签',
    '独立保护线(%)',
    '综合推荐分',
    '主余量(%)',
    '额度/余额文本',
    'Gemini配额',
    'Argon独立池',
    'Claude/GPT配额',
    '最近重置时间',
    '7日临期',
    '备注',
    '最近探测时间',
  ];

  const fmtItems = (items) =>
    items.map((x) => `${x.label}:${Math.round(x.remainingPct)}%`).join(' / ');

  const rows = list.map((acct) => {
    const meta = PROVIDER_META[acct.provider] || { label: acct.provider };
    const sub = resolveSubscriptionInfo(acct);
    const st = getEffectiveStatus(acct, globalThreshold);
    const scoreInfo = computeAccountScore(acct, globalThreshold, nowMs);
    const cells = extractMatrixCells(acct, nowMs);
    const summary = acct.lastResult?.summary;
    const mainVal = summary
      ? summary.displayText ||
        (summary.unit === '%'
          ? `${summary.remainingPct ?? 0}%`
          : `${summary.remainingValue ?? 0} ${summary.unit || ''}`.trim())
      : '';
    return [
      acct.name,
      meta.label,
      sub.label,
      st.label,
      acct.id === activeAccountId ? '主力' : '',
      Array.isArray(acct.tags) ? acct.tags.join('|') : '',
      acct.protectThreshold > 0 ? acct.protectThreshold : '',
      scoreInfo.eligible ? scoreInfo.score : 0,
      typeof summary?.remainingPct === 'number' ? summary.remainingPct : '',
      mainVal,
      fmtItems(cells.geminiItems),
      fmtItems(cells.argonItems),
      fmtItems(cells.claudeItems),
      cells.earliestReset ? new Date(cells.earliestReset).toLocaleString() : '',
      summary?.expiringValue > 0 ? summary.expiringValue : '',
      acct.note || '',
      acct.lastResult?.checkedAt
        ? new Date(acct.lastResult.checkedAt).toLocaleString()
        : '',
    ];
  });

  const csvBody =
    '\uFEFF' +
    [headers, ...rows].map((r) => r.map(csvEscapeCell).join(',')).join('\r\n');
  const blob = new Blob([csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `lumen-quota-snapshot-${todayNaturalKey()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Feature 3: OAuth Token Expiry & Auto-Refresh Health Assessment
 */
function getTokenHealth(acct, nowMs) {
  if (!['gemini-oauth', 'workbuddy', 'claude-oauth', 'codex-oauth'].includes(acct?.provider)) {
    return null;
  }
  const c = acct.config || {};
  const hasAccess = Boolean(c.accessToken);
  const hasRefresh = Boolean(c.refreshToken);
  if (!hasAccess && !hasRefresh) return null;

  const exp = Number(c.expiresAt || 0);
  if (exp > 0) {
    const diffMs = exp - nowMs;
    if (diffMs <= 0) {
      return hasRefresh
        ? {
            state: 'expired_refreshable',
            label: 'Token 已过期(可续期)',
            shortLabel: '过期可续',
            color: '#D97706',
            bg: 'rgba(245,158,11,0.14)',
          }
        : {
            state: 'expired_relogin',
            label: 'Token 已过期需重登',
            shortLabel: '需重登',
            color: '#EF4444',
            bg: 'rgba(239,68,68,0.14)',
          };
    }
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    if (mins <= 20) {
      return {
        state: 'expiring',
        label: `Token 即将过期 (${mins}m)`,
        shortLabel: `${mins}m 过期`,
        color: '#D97706',
        bg: 'rgba(245,158,11,0.14)',
      };
    }
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    const dur = hrs > 24 ? `${Math.floor(hrs / 24)}天` : hrs > 0 ? `${hrs}h${remM}m` : `${mins}m`;
    return {
      state: 'valid',
      label: `Token 有效 (${dur})`,
      shortLabel: `有效 ${dur}`,
      color: '#10B981',
      bg: 'rgba(16,185,129,0.12)',
    };
  }

  if (hasRefresh) {
    return {
      state: 'auto',
      label: '含 Refresh Token（自动续期）',
      shortLabel: '可自动续期',
      color: '#10B981',
      bg: 'rgba(16,185,129,0.12)',
    };
  }
  return {
    state: 'manual',
    label: '单次 Token（无自动续期）',
    shortLabel: '无自动续期',
    color: '#64748B',
    bg: 'rgba(100,116,139,0.12)',
  };
}

/**
 * Feature 5: Context-Aware Active Account Export Snippets (CLI / PowerShell / JSON / Relay API)
 */
function buildActiveExportSnippets(acct, apiToken = '') {
  if (!acct) return [];
  const c = acct.config || {};
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3080';
  const items = [];

  if (acct.provider === 'gemini-apikey' && c.apiKey) {
    items.push({
      id: 'bash',
      label: '复制 Bash/Zsh 环境变量',
      desc: 'export GEMINI_API_KEY=...',
      text: `export GEMINI_API_KEY="${c.apiKey}"\nexport GOOGLE_API_KEY="${c.apiKey}"`,
    });
    items.push({
      id: 'ps',
      label: '复制 PowerShell 环境变量',
      desc: '$env:GEMINI_API_KEY=...',
      text: `$env:GEMINI_API_KEY = "${c.apiKey}"\n$env:GOOGLE_API_KEY = "${c.apiKey}"`,
    });
  } else if (acct.provider === 'gemini-oauth' && (c.accessToken || c.refreshToken)) {
    const credsObj = {
      access_token: c.accessToken || '',
      refresh_token: c.refreshToken || '',
      ...(c.clientId ? { client_id: c.clientId } : {}),
      ...(c.clientSecret ? { client_secret: c.clientSecret } : {}),
      ...(c.projectId ? { project_id: c.projectId } : {}),
      ...(c.expiresAt ? { expiry_date: Number(c.expiresAt) } : {}),
      token_type: 'Bearer',
    };
    items.push({
      id: 'oauth-json',
      label: '复制 ~/.gemini/oauth_creds.json',
      desc: '直接写入 Gemini CLI 凭证文件',
      text: JSON.stringify(credsObj, null, 2),
    });
    if (c.accessToken) {
      items.push({
        id: 'bash',
        label: '复制 Access Token 环境变量',
        desc: 'export GOOGLE_OAUTH_ACCESS_TOKEN=...',
        text: `export GOOGLE_OAUTH_ACCESS_TOKEN="${c.accessToken}"${
          c.projectId ? `\nexport GOOGLE_CLOUD_PROJECT="${c.projectId}"` : ''
        }`,
      });
    }
  } else if (acct.provider === 'workbuddy' && (c.accessToken || c.refreshToken)) {
    const wbPayload = {
      account: {
        uid: c.uid || '',
        nickname: acct.name,
        enterpriseId: c.enterpriseId || '',
      },
      auth: {
        accessToken: c.accessToken || '',
        refreshToken: c.refreshToken || '',
        expiresAt: c.expiresAt || undefined,
        domain: c.domain || (c.realm === 'global' ? 'workbuddy.ai' : 'codebuddy.cn'),
        realm: c.realm || 'cn',
      },
    };
    items.push({
      id: 'wb-json',
      label: '复制 WorkBuddy auth.json',
      desc: '兼容 WorkBuddy-Proxy / 面板导入',
      text: JSON.stringify(wbPayload, null, 2),
    });
  } else if (c.apiKey || c.accessToken) {
    const secret = c.apiKey || c.accessToken;
    const base = c.baseUrl || '';
    items.push({
      id: 'bash',
      label: '复制 Bash 环境变量',
      desc: 'OPENAI_API_KEY / BASE_URL',
      text: `${base ? `export OPENAI_BASE_URL="${base}"\n` : ''}export OPENAI_API_KEY="${secret}"`,
    });
    items.push({
      id: 'ps',
      label: '复制 PowerShell 环境变量',
      desc: '$env:OPENAI_API_KEY',
      text: `${base ? `$env:OPENAI_BASE_URL = "${base}"\n` : ''}$env:OPENAI_API_KEY = "${secret}"`,
    });
  }

  // Always offer the authenticated Programmatic Active Relay API snippet
  const tokenHint = apiToken || '<你的_RELAY_API_TOKEN>';
  items.push({
    id: 'relay-curl',
    label: '复制接力 API (curl)',
    desc: '供脚本自动获取当前主力/最佳号',
    text: `curl -s -H "Authorization: Bearer ${tokenHint}" "${origin}/api/relay/active"`,
  });
  return items;
}

function PollCountdown({ nextPollAt }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!nextPollAt) return undefined;
    setTick(Date.now());
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [nextPollAt]);
  if (!nextPollAt) return null;
  return (
    <span
      className="font-mono-code text-[11px] inline-block min-w-[42px] text-center tabular-nums"
      style={{ color: 'var(--accent)' }}
    >
      {formatCountdown(nextPollAt, tick)}
    </span>
  );
}

export default function QuotaMonitorView({ onNotify, initialTab = 'quotas', onTabChange }) {
  const [accounts, setAccounts] = useState(loadAccounts);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [events, setEvents] = useState(loadEvents);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [activeTab, setActiveTab] = useState(() => {
    if (['quotas', 'history', 'requests', 'usage'].includes(initialTab)) return initialTab;
    try {
      const saved = sessionStorage.getItem('lumen_quota_tab');
      if (['quotas', 'history', 'requests', 'usage'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'quotas';
  }); // 'quotas' | 'history' | 'requests' | 'usage'
  useEffect(() => {
    if (initialTab && ['quotas', 'history', 'requests', 'usage'].includes(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const selectTab = (nextTab) => {
    setActiveTab(nextTab);
    try {
      sessionStorage.setItem('lumen_quota_tab', nextTab);
    } catch {
      // ignore
    }
    if (onTabChange) onTabChange(nextTab);
  };

  const [filterGroup, setFilterGroup] = useState(() => {
    try {
      return sessionStorage.getItem('lumen_quota_filter_group') || 'all';
    } catch {
      return 'all';
    }
  });
  const [filterTag, setFilterTag] = useState('');
  const [sortBy, setSortBy] = useState(() => {
    try {
      return sessionStorage.getItem('lumen_quota_sort_by') || 'smart';
    } catch {
      return 'smart';
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem('lumen_quota_filter_group', filterGroup);
      sessionStorage.setItem('lumen_quota_sort_by', sortBy);
    } catch {
      // ignore
    }
  }, [filterGroup, sortBy]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);
  const [batchTagMenuOpen, setBatchTagMenuOpen] = useState(false);
  const [customTagInput, setCustomTagInput] = useState('');
  const [editorTagInput, setEditorTagInput] = useState('');

  const [refreshingIds, setRefreshingIds] = useState(() => new Set());
  const [liveTestingIds, setLiveTestingIds] = useState(() => new Set());
  const [checkingInIds, setCheckingInIds] = useState(() => new Set());
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [preRefreshingOAuth, setPreRefreshingOAuth] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [checkingInAll, setCheckingInAll] = useState(false);
  const [nextPollAt, setNextPollAt] = useState(null);
  const [activeExportMenuOpen, setActiveExportMenuOpen] = useState(false);

  // Feature 1 & 2: Cloud Sync, Security Lock & 24x7 VPS Scheduler Drawer State
  const [settingsTab, setSettingsTab] = useState('sync'); // 'sync' | 'scheduler' | 'events'
  const [authStatus, setAuthStatus] = useState({
    locked: false,
    hasPassword: false,
    hasEnvPassword: false,
  });
  const [newLockPass, setNewLockPass] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [apiToken, setApiToken] = useState(() => getCachedApiToken());
  const [schedulerCfg, setSchedulerCfg] = useState(
    () =>
      getCachedScheduler() || {
        enabled: false,
        intervalMin: 15,
        autoCheckin: false,
        checkinHour: 8,
        lastPollAt: 0,
        lastPollSummary: '',
        lastCheckinDate: '',
        lastCheckinSummary: '',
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
      }
  );
  const [schedulerBusy, setSchedulerBusy] = useState(false);
  const [testNotifyResults, setTestNotifyResults] = useState(null);

  // Overlays (all portaled into #lumen-root!)
  const [editingAcct, setEditingAcct] = useState(null);
  const [smartPasteText, setSmartPasteText] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [batchDefaultType, setBatchDefaultType] = useState('workbuddy');
  const [inspectAcct, setInspectAcct] = useState(null);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);

  // Unified 1-Click OAuth Login Modal State (WorkBuddy QR/Web + Gemini Google OAuth Auto-Redirect)
  const [wbLoginOpen, setWbLoginOpen] = useState(false);
  const [loginModalTab, setLoginModalTab] = useState('workbuddy'); // 'workbuddy' | 'gemini'
  const [wbLoginRealm, setWbLoginRealm] = useState('cn');
  const [wbLoginSession, setWbLoginSession] = useState(null); // { state, authUrl, realm, loading, statusText }
  const [geminiLoginSession, setGeminiLoginSession] = useState(null); // { loading, state, authUrl, redirectUri, statusText, error }
  const [geminiManualCode, setGeminiManualCode] = useState('');
  const [geminiExchanging, setGeminiExchanging] = useState(false);
  const [geminiImportingLocal, setGeminiImportingLocal] = useState(false);
  const [geminiHasEnvClient, setGeminiHasEnvClient] = useState(false);
  const [geminiOAuthType, setGeminiOAuthType] = useState('code_assist'); // 'code_assist' | 'ai_studio'
  const [geminiCallbackMode, setGeminiCallbackMode] = useState('fixed'); // 'fixed' | 'loopback'
  const [geminiProjectId, setGeminiProjectId] = useState('');
  const [geminiEditClientOpen, setGeminiEditClientOpen] = useState(false);

  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const refreshingAllRef = useRef(false);
  const fileInputRef = useRef(null);
  const backupInputRef = useRef(null);

  const acctsMountedRef = useRef(false);
  const prefsMountedRef = useRef(false);
  const eventsMountedRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(QUOTA_ACCOUNTS_KEY, JSON.stringify(accounts));
    } catch {
      // ignore
    }
    if (!acctsMountedRef.current) {
      acctsMountedRef.current = true;
      return;
    }
    if (!isHydratingCloud()) {
      queueCloudPush({ quota: { accounts } }, 900);
    }
  }, [accounts]);

  useEffect(() => {
    try {
      localStorage.setItem(QUOTA_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
    if (!prefsMountedRef.current) {
      prefsMountedRef.current = true;
      return;
    }
    if (!isHydratingCloud()) {
      queueCloudPush({ quota: { prefs } }, 900);
    }
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(QUOTA_EVENTS_KEY, JSON.stringify(events.slice(0, 60)));
    } catch {
      // ignore
    }
    if (!eventsMountedRef.current) {
      eventsMountedRef.current = true;
      return;
    }
    if (!isHydratingCloud()) {
      queueCloudPush({ quota: { events: events.slice(0, 60) } }, 1500);
    }
  }, [events]);

  // Listen for cloud hydration & header settings shortcut
  const loadServerMeta = async () => {
    try {
      const [authResp, schResp] = await Promise.all([
        fetch('/api/auth/status', { credentials: 'same-origin' }),
        fetch('/api/scheduler', { credentials: 'same-origin' }),
      ]);
      if (authResp.ok) {
        const aj = await authResp.json();
        setAuthStatus({
          locked: Boolean(aj.locked),
          hasPassword: Boolean(aj.hasPassword),
          hasEnvPassword: Boolean(aj.hasEnvPassword),
        });
      }
      if (schResp.ok) {
        const sj = await schResp.json();
        if (sj?.scheduler) {
          setSchedulerCfg(sj.scheduler);
          setCachedScheduler(sj.scheduler);
        }
      }
      const tok = getCachedApiToken();
      if (tok) setApiToken(tok);
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    loadServerMeta();
    const onHydrated = (e) => {
      const d = e.detail;
      if (d?.quota) {
        if (Array.isArray(d.quota.accounts) && d.quota.accounts.length > 0) {
          setAccounts(d.quota.accounts);
        }
        if (d.quota.prefs && typeof d.quota.prefs === 'object') {
          setPrefs((prev) => ({ ...prev, ...d.quota.prefs }));
        }
        if (Array.isArray(d.quota.events) && d.quota.events.length > 0) {
          setEvents(d.quota.events);
        }
      }
      if (d?.apiToken) {
        setApiToken(d.apiToken);
        setCachedApiToken(d.apiToken);
      }
      if (d?.scheduler) {
        setSchedulerCfg(d.scheduler);
        setCachedScheduler(d.scheduler);
      }
    };
    const onOpenSettings = (e) => {
      if (e.detail?.tab) setSettingsTab(e.detail.tab);
      setSettingsDrawerOpen(true);
    };
    window.addEventListener('lumen-cloud-hydrated', onHydrated);
    window.addEventListener('lumen-open-quota-settings', onOpenSettings);
    return () => {
      window.removeEventListener('lumen-cloud-hydrated', onHydrated);
      window.removeEventListener('lumen-open-quota-settings', onOpenSettings);
    };
  }, []);

  useEffect(() => {
    if (settingsDrawerOpen) {
      loadServerMeta();
    }
  }, [settingsDrawerOpen]);

  useEffect(() => {
    if (activeTab !== 'quotas' && !settingsDrawerOpen) return undefined;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(id);
  }, [activeTab, settingsDrawerOpen]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setEditingAcct(null);
        setBatchModalOpen(false);
        setInspectAcct(null);
        setSettingsDrawerOpen(false);
        setWbLoginOpen(false);
        setActiveExportMenuOpen(false);
        setBatchTagMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pushEvent = (level, title, detail = '') => {
    const entry = { id: `ev-${Date.now()}-${Math.random()}`, ts: Date.now(), level, title, detail };
    setEvents((prev) => [entry, ...prev].slice(0, 60));
    if (
      prefsRef.current.desktopNotify &&
      level !== 'info' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(`Lumen Workbench 额度预警 · ${title}`, { body: detail });
      } catch {
        // ignore
      }
    }
  };

  /* ---------- Helper: Pre-open popup synchronously to avoid popup blockers ---------- */
  const openAuthPopupSync = (title = '正在跳转授权页...') => {
    try {
      const win = window.open('about:blank', '_blank');
      if (win && win.document) {
        win.document.title = title;
        win.document.body.innerHTML =
          '<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:48px 24px;text-align:center;color:#475569;font-size:14px;">正在建立本地 OAuth 回调并跳转至官方登录页，请稍候...</div>';
      }
      return win;
    } catch {
      return null;
    }
  };

  /* ---------- WorkBuddy Interactive OAuth Polling ---------- */
  const startWbOAuthFlow = async (realmChoice = wbLoginRealm) => {
    const popup = openAuthPopupSync('正在跳转 WorkBuddy 登录...');
    setWbLoginSession({ loading: true, realm: realmChoice, statusText: '正在向官方请求授权链接...' });
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'workbuddy',
          action: 'wb_login_start',
          config: { realm: realmChoice },
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok) {
        try { popup?.close(); } catch { /* ignore */ }
        setWbLoginSession({
          loading: false,
          error: res.message || '获取授权链接失败',
          realm: realmChoice,
        });
        return;
      }
      setWbLoginSession({
        loading: false,
        state: res.state,
        authUrl: res.authUrl,
        realm: res.realm,
        statusText: '等待在浏览器完成扫码或手机号授权登录...',
      });
      if (popup && !popup.closed) {
        popup.location.href = res.authUrl;
      } else {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      try { popup?.close(); } catch { /* ignore */ }
      setWbLoginSession({
        loading: false,
        error: err?.message || String(err),
        realm: realmChoice,
      });
    }
  };

  /* ---------- Gemini Google OAuth Auto-Redirect Loopback Flow ---------- */
  useEffect(() => {
    if (!wbLoginOpen || loginModalTab !== 'gemini') return;
    fetch('/api/quota-probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini-oauth', action: 'gemini_oauth_meta' }),
    })
      .then((r) => r.json())
      .then((j) => {
        if (j?.ok) setGeminiHasEnvClient(Boolean(j.hasEnvClient));
      })
      .catch(() => {});
  }, [wbLoginOpen, loginModalTab]);

  const cancelGeminiOAuthIfActive = (stateToCancel = geminiLoginSession?.state) => {
    if (!stateToCancel) return;
    fetch('/api/quota-probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'gemini-oauth',
        action: 'gemini_oauth_cancel',
        config: { state: stateToCancel },
      }),
    }).catch(() => {});
  };

  const applyGeminiOAuthAccount = (acctData, sourceLabel = 'OAuth 跳转授权') => {
    const email = (acctData.email || '').trim();
    const displayName = email
      ? `Gemini (${email})`
      : acctData.name
      ? `Gemini (${acctData.name})`
      : `Gemini OAuth #${accountsRef.current.length + 1}`;

    const newAcct = {
      id: `qa-gem-${Date.now()}`,
      name: displayName,
      provider: 'gemini-oauth',
      enabled: true,
      note: email ? `${email} · ${sourceLabel}` : sourceLabel,
      config: {
        accessToken: acctData.accessToken || '',
        refreshToken: acctData.refreshToken || '',
        expiresAt: acctData.expiresAt,
        clientId: acctData.clientId || prefsRef.current.googleClientId || '',
        clientSecret: acctData.clientSecret || prefsRef.current.googleClientSecret || '',
        projectId: acctData.projectId || geminiProjectId.trim() || '',
        proxy: '',
      },
      lastResult: null,
      history: [],
    };

    setAccounts((prev) => {
      const existing = prev.find(
        (x) =>
          x.provider === 'gemini-oauth' &&
          ((email && (x.name.includes(email) || (x.note || '').includes(email))) ||
            (acctData.refreshToken && x.config?.refreshToken === acctData.refreshToken))
      );
      if (existing) {
        const merged = {
          ...existing,
          name: existing.name || newAcct.name,
          config: { ...existing.config, ...newAcct.config },
        };
        setTimeout(() => probeOneAccount(merged), 120);
        return prev.map((x) => (x.id === existing.id ? merged : x));
      }
      setTimeout(() => probeOneAccount(newAcct), 120);
      return [newAcct, ...prev];
    });

    setWbLoginOpen(false);
    setGeminiLoginSession(null);
    setGeminiManualCode('');
    pushEvent('info', `Gemini OAuth 登录成功：${displayName}`, sourceLabel);
    onNotify(`Gemini 账号「${displayName}」已接入，正在拉取实时配额...`);
  };

  const startGeminiOAuthFlow = async ({ clientIdOverride, clientSecretOverride } = {}) => {
    const cid = String(clientIdOverride ?? prefsRef.current.googleClientId ?? '').trim();
    const csec = String(clientSecretOverride ?? prefsRef.current.googleClientSecret ?? '').trim();

    if (!cid && !geminiHasEnvClient) {
      setGeminiLoginSession({
        loading: false,
        error:
          '请先在上方填写你自己的 Google Cloud 桌面端 OAuth Client ID（只需填一次，会自动保存在本机，后续添加多个 Gemini 账号均可一键自动跳转）；若不想在 GCP 建应用，可直接点上方「方式一：一键读取本机凭证」。',
      });
      return;
    }

    // Persist Google OAuth Desktop Client ID/Secret in localStorage for future 1-click logins
    if (cid) {
      setPrefs((p) => ({
        ...p,
        googleClientId: cid,
        googleClientSecret: csec,
      }));
    }

    cancelGeminiOAuthIfActive();
    const popup = openAuthPopupSync('正在跳转 Google / Gemini 授权...');
    setGeminiManualCode('');
    setGeminiLoginSession({
      loading: true,
      statusText: '正在启动本地回调端口并生成 Google OAuth 链接...',
    });

    try {
      const fixedCallbackUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/api/oauth/google/callback`
          : 'http://localhost:5173/api/oauth/google/callback';
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'gemini-oauth',
          action: 'gemini_oauth_start',
          config: {
            clientId: cid,
            clientSecret: csec,
            oauthType: geminiOAuthType,
            callbackMode: geminiCallbackMode,
            fixedCallbackUrl,
            projectId: geminiProjectId.trim(),
          },
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok || !res.authUrl) {
        try { popup?.close(); } catch { /* ignore */ }
        setGeminiLoginSession({
          loading: false,
          error: res.message || '启动 Gemini OAuth 本地回调失败',
        });
        return;
      }

      setGeminiLoginSession({
        loading: false,
        state: res.state,
        authUrl: res.authUrl,
        redirectUri: res.redirectUri,
        statusText: '已在浏览器打开 Google 登录页，完成授权后将自动回调写入...',
      });

      if (popup && !popup.closed) {
        popup.location.href = res.authUrl;
      } else {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      try { popup?.close(); } catch { /* ignore */ }
      setGeminiLoginSession({
        loading: false,
        error: err?.message || String(err),
      });
    }
  };

  useEffect(() => {
    if (!wbLoginOpen || loginModalTab !== 'gemini' || !geminiLoginSession?.state) {
      return undefined;
    }
    let cancelled = false;

    const doPoll = async () => {
      try {
        const resp = await fetch('/api/quota-probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'gemini-oauth',
            action: 'gemini_oauth_poll',
            config: { state: geminiLoginSession.state },
          }),
        });
        const res = await resp.json();
        if (cancelled) return;
        if (res.done) {
          clearInterval(timer);
          if (res.ok && res.account) {
            applyGeminiOAuthAccount(res.account, 'Google OAuth 回调');
          } else {
            setGeminiLoginSession((prev) => ({
              ...(prev || {}),
              loading: false,
              state: null,
              error: res.message || 'Google 授权未完成或换取 Token 失败',
            }));
          }
        }
      } catch {
        // ignore transient poll errors
      }
    };

    const timer = setInterval(doPoll, 1500);
    const onMsg = (ev) => {
      if (ev?.data?.type === 'lumen-gemini-oauth-done') {
        doPoll();
      }
    };
    window.addEventListener('message', onMsg);

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
  }, [wbLoginOpen, loginModalTab, geminiLoginSession?.state]);

  const submitManualGeminiCode = async () => {
    if (!geminiLoginSession?.state || !geminiManualCode.trim()) return;
    setGeminiExchanging(true);
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'gemini-oauth',
          action: 'gemini_oauth_exchange',
          config: {
            state: geminiLoginSession.state,
            codeOrUrl: geminiManualCode.trim(),
          },
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      if (res.ok && res.account) {
        applyGeminiOAuthAccount(res.account, 'Google OAuth 手动回调');
      } else {
        onNotify(res.message || '回调码换取 Token 失败');
      }
    } catch (err) {
      onNotify(err?.message || '回调码提交失败');
    } finally {
      setGeminiExchanging(false);
    }
  };

  const handleImportLocalGeminiCli = async (fillEditor = false) => {
    setGeminiImportingLocal(true);
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'gemini-oauth',
          action: 'gemini_import_local',
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok || !res.account) {
        onNotify(res.message || '未找到本机 Gemini CLI 凭证');
        return;
      }
      if (fillEditor && editingAcct) {
        const a = res.account;
        setEditingAcct((prev) => ({
          ...prev,
          name: prev.name || (a.email ? `Gemini (${a.email})` : 'Gemini CLI 本机号'),
          config: {
            ...prev.config,
            accessToken: a.accessToken || prev.config?.accessToken || '',
            refreshToken: a.refreshToken || prev.config?.refreshToken || '',
            expiresAt: a.expiresAt || prev.config?.expiresAt,
            clientId: a.clientId || prev.config?.clientId || prefsRef.current.googleClientId || '',
            clientSecret:
              a.clientSecret ||
              prev.config?.clientSecret ||
              prefsRef.current.googleClientSecret ||
              '',
          },
        }));
        onNotify('已从本机 ~/.gemini/oauth_creds.json 自动填入凭证');
      } else {
        applyGeminiOAuthAccount(res.account, '本机 Gemini CLI 导入');
      }
    } catch (err) {
      onNotify(err?.message || '读取本机凭证失败');
    } finally {
      setGeminiImportingLocal(false);
    }
  };

  useEffect(() => {
    if (!wbLoginOpen || !wbLoginSession?.state) return undefined;
    let cancelled = false;

    const timer = setInterval(async () => {
      try {
        const resp = await fetch('/api/quota-probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'workbuddy',
            action: 'wb_login_poll',
            config: {
              state: wbLoginSession.state,
              realm: wbLoginSession.realm,
            },
            globalProxy: prefsRef.current.globalProxy,
          }),
        });
        const res = await resp.json();
        if (cancelled) return;
        if (res.loginStatus === 'ready' && res.account) {
          clearInterval(timer);
          const a = res.account;
          const newAcct = {
            id: `qa-wb-${a.uid}`,
            name: a.nickname || `WorkBuddy-${String(a.uid).slice(-4)}`,
            provider: 'workbuddy',
            enabled: true,
            note: `${a.realm === 'global' ? '国际版' : '国内版'} · 扫码接入`,
            config: {
              realm: a.realm,
              accessToken: a.accessToken,
              refreshToken: a.refreshToken,
              expiresAt: a.expiresAt,
              uid: a.uid,
              enterpriseId: a.enterpriseId || '',
              domain: a.domain || '',
              proxy: '',
            },
            lastResult: null,
            history: [],
          };
          setAccounts((prev) => {
            const exists = prev.some(
              (x) => x.provider === 'workbuddy' && x.config?.uid && x.config.uid === a.uid
            );
            if (exists) {
              return prev.map((x) =>
                x.provider === 'workbuddy' && x.config?.uid === a.uid
                  ? { ...x, name: newAcct.name, config: newAcct.config }
                  : x
              );
            }
            return [newAcct, ...prev];
          });
          setWbLoginOpen(false);
          setWbLoginSession(null);
          pushEvent('info', `扫码登录成功：${newAcct.name}`, `UID ${a.uid}`);
          onNotify(`WorkBuddy 账号「${newAcct.name}」授权成功，正在拉取实时积分...`);
          setTimeout(() => probeOneAccount(newAcct), 120);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2200);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [wbLoginOpen, wbLoginSession?.state]);

  /* ---------- Pure Helpers for Atomic Single & Batch Probe Commits ---------- */
  const applyProbeResultToAccount = (item, result) => {
    const nextConfig = { ...item.config };
    if (result.refreshedToken?.accessToken) {
      nextConfig.accessToken = result.refreshedToken.accessToken;
      if (result.refreshedToken.expiresAt) {
        nextConfig.expiresAt = result.refreshedToken.expiresAt;
      }
    }
    if (result.refreshedWb?.accessToken) {
      nextConfig.accessToken = result.refreshedWb.accessToken;
      if (result.refreshedWb.refreshToken) {
        nextConfig.refreshToken = result.refreshedWb.refreshToken;
      }
      if (result.refreshedWb.expiresAt) {
        nextConfig.expiresAt = result.refreshedWb.expiresAt;
      }
      if (result.refreshedWb.domain) {
        nextConfig.domain = result.refreshedWb.domain;
      }
    }
    if (result.discoveredProjectId && !isValidClientProjectId(nextConfig.projectId)) {
      nextConfig.projectId = result.discoveredProjectId;
    }
    if (result.summary?.subscription?.label) {
      nextConfig.tier = result.summary.subscription.label;
    }

    const pct = result.summary?.remainingPct;
    const val = result.summary?.remainingValue;
    let nextHistory = item.history || [];
    if (result.ok && typeof pct === 'number') {
      const nowTs = Date.now();
      const targetVal = val ?? pct;
      const lastPt = nextHistory[nextHistory.length - 1];
      if (
        lastPt &&
        nowTs - Number(lastPt.ts || 0) < 180_000 &&
        lastPt.pct === pct &&
        lastPt.value === targetVal
      ) {
        nextHistory = [
          ...nextHistory.slice(0, -1),
          {
            ...lastPt,
            ts: nowTs,
            resetsAt: result.summary?.nextResetAt || null,
          },
        ];
      } else {
        nextHistory = [
          ...nextHistory,
          {
            ts: nowTs,
            pct,
            value: targetVal,
            resetsAt: result.summary?.nextResetAt || null,
          },
        ].slice(-200);
      }
    }

    return {
      ...item,
      config: nextConfig,
      lastResult: result,
      history: nextHistory,
    };
  };

  const fetchAccountProbe = async (acct) => {
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: acct.provider,
          action: 'quota',
          config: acct.config,
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      return await resp.json();
    } catch (err) {
      return {
        ok: false,
        status: 0,
        statusKind: 'error',
        ms: 0,
        checkedAt: Date.now(),
        message:
          err?.message || '探测接口连接失败（请确认后端服务 /api/quota-probe 正常运行）',
        buckets: [],
      };
    }
  };

  const recordProbeEvents = (acct, prevStatus, result) => {
    const nextSt = getEffectiveStatus(
      { ...acct, lastResult: result },
      prefsRef.current.warnThreshold
    );
    if (nextSt.code !== prevStatus) {
      if (nextSt.code === 'protected') {
        pushEvent(
          'warn',
          `${acct.name} 触发额度保护 (≤${acct.protectThreshold}%)`,
          result.message || '已自动移出智能接力推荐队列'
        );
      } else if (nextSt.code === 'low') {
        pushEvent('warn', `${acct.name} 跌破预警线`, result.message || '');
      } else if (['exhausted', 'rate_limited', 'auth_error'].includes(nextSt.code)) {
        pushEvent('error', `${acct.name} · ${nextSt.label}`, result.message || '');
      }
    }
    if (result.refreshedToken || result.refreshedWb) {
      pushEvent('info', `${acct.name} 自动续期 Token 成功`, '');
    }
  };

  /* ---------- Probe Single Account ---------- */
  const probeOneAccount = async (acct, { silent = false } = {}) => {
    setRefreshingIds((prev) => new Set(prev).add(acct.id));
    const prevStatus = getEffectiveStatus(acct, prefsRef.current.warnThreshold).code;

    try {
      const result = await fetchAccountProbe(acct);
      setAccounts((prev) =>
        prev.map((item) =>
          item.id === acct.id ? applyProbeResultToAccount(item, result) : item
        )
      );
      recordProbeEvents(acct, prevStatus, result);
      if (!silent) {
        onNotify(
          result.ok
            ? `${acct.name}：${result.message || '刷新成功'}`
            : `${acct.name}：${result.message || '探测异常'}`
        );
      }
      return result;
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(acct.id);
        return next;
      });
    }
  };

  /* ---------- Atomic Batch Probe (Zero Mid-Flight Row Shuffling / Repaint Storm) ---------- */
  const runBatchProbe = async (targets, { silent = false, doneMessage = '' } = {}) => {
    if (targets.length === 0 || refreshingAllRef.current) return;
    refreshingAllRef.current = true;
    setRefreshingAll(true);
    setBatchProgress(`0/${targets.length}`);
    const targetIdSet = new Set(targets.map((a) => a.id));
    setRefreshingIds((prev) => {
      const next = new Set(prev);
      targetIdSet.forEach((id) => next.add(id));
      return next;
    });

    const prevStatusMap = new Map(
      targets.map((a) => [a.id, getEffectiveStatus(a, prefsRef.current.warnThreshold).code])
    );
    const resultMap = new Map();
    let done = 0;

    try {
      const queue = [...targets];
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          const res = await fetchAccountProbe(item);
          resultMap.set(item.id, res);
          done += 1;
          setBatchProgress(`${done}/${targets.length}`);
        }
      });
      await Promise.all(workers);

      // Single atomic state commit eliminates repeated row jumps & layout thrash
      setAccounts((prev) =>
        prev.map((item) => {
          const res = resultMap.get(item.id);
          return res ? applyProbeResultToAccount(item, res) : item;
        })
      );

      targets.forEach((acct) => {
        const res = resultMap.get(acct.id);
        if (res) {
          recordProbeEvents(acct, prevStatusMap.get(acct.id), res);
        }
      });

      if (!silent && doneMessage) onNotify(doneMessage);
    } finally {
      refreshingAllRef.current = false;
      setRefreshingAll(false);
      setBatchProgress('');
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        targetIdSet.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  /* ---------- Refresh All Active Accounts (Concurrency = 4, Atomic Commit) ---------- */
  const handleRefreshAll = async (silent = false) => {
    const list = accountsRef.current.filter(
      (a) => a.enabled !== false && hasCredentials(a)
    );
    if (list.length === 0) {
      if (!silent)
        onNotify('暂无已配置且启用的账号，请先点「扫码添加」「填入凭证」或拖拽导入 JSON');
      return;
    }
    await runBatchProbe(list, {
      silent,
      doneMessage: `已完成 ${list.length} 个账号实时额度同步`,
    });
  };

  /* ---------- WorkBuddy Check-in (Single & Batch All) ---------- */
  const handleWorkbuddyCheckin = async (acct, silent = false) => {
    setCheckingInIds((prev) => new Set(prev).add(acct.id));
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'workbuddy',
          action: 'checkin',
          config: acct.config,
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      if (res.ok) {
        const today = todayNaturalKey();
        setAccounts((prev) =>
          prev.map((x) =>
            x.id === acct.id
              ? {
                  ...x,
                  checkedInDate: today,
                  config: res.refreshedWb
                    ? { ...x.config, ...res.refreshedWb }
                    : x.config,
                }
              : x
          )
        );
        pushEvent('info', `${acct.name} · ${res.message}`, '');
        probeOneAccount(acct, { silent: true });
      }
      if (!silent) {
        onNotify(`${acct.name}：${res.message || (res.ok ? '签到成功' : '签到失败')}`);
      }
      return res;
    } catch (err) {
      if (!silent) onNotify(`签到失败：${err?.message || String(err)}`);
      return { ok: false };
    } finally {
      setCheckingInIds((prev) => {
        const next = new Set(prev);
        next.delete(acct.id);
        return next;
      });
    }
  };

  const handleBatchCheckinAll = async () => {
    const wbList = accountsRef.current.filter(
      (a) =>
        a.provider === 'workbuddy' &&
        a.enabled !== false &&
        a.config?.realm !== 'global' &&
        hasCredentials(a)
    );
    if (wbList.length === 0) {
      onNotify('暂无可签到的国内版 WorkBuddy 账号');
      return;
    }
    setCheckingInAll(true);
    let okCount = 0;
    for (const a of wbList) {
      const r = await handleWorkbuddyCheckin(a, true);
      if (r?.ok) okCount += 1;
    }
    setCheckingInAll(false);
    onNotify(`批量签到完成：成功 ${okCount} / ${wbList.length} 个账号`);
  };

  /* ---------- Export Single WorkBuddy Account as workbuddy-<uid>.json ---------- */
  const exportWorkbuddyAuthJson = (acct) => {
    const c = acct.config || {};
    const uid = c.uid || acct.id;
    const payload = {
      account: {
        uid: String(uid),
        enterpriseId: c.enterpriseId || '',
        nickname: acct.name || '',
      },
      auth: {
        accessToken: c.accessToken || '',
        refreshToken: c.refreshToken || '',
        expiresAt: c.expiresAt || Math.floor(Date.now() / 1000) + 3600,
        domain: c.domain || '',
        realm: c.realm || 'cn',
      },
      ...(c.proxy ? { proxy: c.proxy } : {}),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `workbuddy-${uid}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已导出 workbuddy-${uid}.json（可直接放入 WorkBuddy-Proxy/auths）`);
  };

  /* ---------- Export / Restore Full Quota Monitor Backup ---------- */
  const exportQuotaBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      prefs,
      accounts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumen-quota-accounts-${todayNaturalKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出额度监控完整配置备份');
  };

  const handleRestoreQuotaBackup = async (file) => {
    if (!file) return;
    try {
      const txt = await file.text();
      const data = JSON.parse(txt);
      if (Array.isArray(data?.accounts)) {
        setAccounts(data.accounts);
        if (data.prefs) setPrefs((p) => ({ ...p, ...data.prefs }));
        onNotify(`已恢复 ${data.accounts.length} 个监控账号配置`);
      } else {
        onNotify('备份文件格式不匹配');
      }
    } catch {
      onNotify('无法解析该 JSON 文件');
    }
  };

  /* ---------- Multi-File JSON Credential Drag/Upload ---------- */
  const handleFilesSelected = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const imported = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const txt = await f.text();
        const json = JSON.parse(txt);
        const baseName = f.name.replace(/\.json$/i, '');

        if (Array.isArray(json?.accounts) && json?.prefs) {
          // Full backup file
          json.accounts.forEach((a) => imported.push(a));
          continue;
        }

        const arr = Array.isArray(json) ? json : [json];
        arr.forEach((item, idx) => {
          const parsed = parseCredentialObject(
            item,
            arr.length > 1 ? `${baseName}-${idx + 1}` : baseName
          );
          if (parsed) {
            imported.push({
              id: `qa-file-${Date.now()}-${i}-${idx}`,
              name: parsed.name,
              provider: parsed.provider,
              enabled: true,
              note: `来自文件 ${f.name}`,
              config: parsed.config,
              lastResult: null,
              history: [],
            });
          }
        });
      } catch {
        // skip invalid file
      }
    }

    if (imported.length === 0) {
      onNotify('未在所选文件中识别到有效凭证（支持 WorkBuddy / Gemini / Claude / Codex JSON）');
      return;
    }

    setAccounts((prev) => [...imported, ...prev]);
    setBatchModalOpen(false);
    onNotify(`成功从文件导入 ${imported.length} 个账号，点击「全部刷新」即可探测`);
  };

  // Auto-polling timer + initial silent Magpie sync
  useEffect(() => {
    const magpieAccts = accountsRef.current.filter(
      (a) => a.provider === 'magpie' && a.enabled !== false && hasCredentials(a)
    );
    magpieAccts.forEach((m) => probeOneAccount(m, { silent: true }));
  }, []);

  useEffect(() => {
    const sec = Number(prefs.intervalSec || 0);
    if (sec <= 0) {
      setNextPollAt(null);
      return undefined;
    }
    setNextPollAt(Date.now() + sec * 1000);
    const id = setInterval(() => {
      setNextPollAt(Date.now() + sec * 1000);
      if (typeof document !== 'undefined' && document.hidden) return;
      if (refreshingAllRef.current) return;
      handleRefreshAll(true);
    }, sec * 1000);
    return () => clearInterval(id);
  }, [prefs.intervalSec]);

  /* ---------- Smart Paste in Single Add/Edit Modal ---------- */
  const applySmartPaste = (rawStr) => {
    setSmartPasteText(rawStr);
    const txt = rawStr.trim();
    if (!txt) return;
    try {
      const obj = JSON.parse(txt);
      const parsed = parseCredentialObject(obj, editingAcct?.name || '');
      if (parsed) {
        setEditingAcct((prev) => ({
          ...prev,
          provider: parsed.provider,
          name: prev.name || parsed.name,
          config: { ...prev.config, ...parsed.config },
        }));
        onNotify(`已自动识别 ${PROVIDER_META[parsed.provider]?.label} JSON 凭证`);
        return;
      }
    } catch {
      if (/^AIza[0-9A-Za-z_-]{20,}$/.test(txt)) {
        setEditingAcct((prev) => ({
          ...prev,
          provider: 'gemini-apikey',
          name: prev.name || `Gemini Key (${txt.slice(-4)})`,
          config: { ...prev.config, apiKey: txt },
        }));
        onNotify('已识别为 Gemini AI Studio Key');
      } else if (/^gh[ou]_[0-9A-Za-z_]{20,}$/.test(txt)) {
        setEditingAcct((prev) => ({
          ...prev,
          provider: 'copilot',
          name: prev.name || `Copilot (${txt.slice(-4)})`,
          config: { ...prev.config, accessToken: txt },
        }));
        onNotify('已识别为 GitHub Copilot Token');
      } else if (/^ya29\./.test(txt)) {
        setEditingAcct((prev) => ({
          ...prev,
          provider: 'gemini-oauth',
          config: { ...prev.config, accessToken: txt },
        }));
        onNotify('已识别为 Google OAuth Access Token');
      }
    }
  };

  /* ---------- Batch Text Import ---------- */
  const handleConfirmBatchImport = () => {
    const raw = batchText.trim();
    if (!raw) return;
    const imported = [];

    try {
      const parsed = JSON.parse(raw);
      if (parsed?.service === 'workbuddy' && Array.isArray(parsed?.accounts)) {
        parsed.accounts.forEach((a, idx) => {
          const pct =
            a.size > 0
              ? Math.round(((a.remain || 0) / a.size) * 1000) / 10
              : a.ok
              ? 100
              : 0;
          imported.push({
            id: `qa-wb-snap-${Date.now()}-${idx}`,
            name: a.nickname || a.uid || `WorkBuddy #${idx + 1}`,
            provider: 'workbuddy',
            enabled: true,
            note: '由 credit.sh -json 快照导入',
            config: { realm: 'cn', accessToken: '', uid: a.uid || '' },
            lastResult: {
              ok: Boolean(a.ok),
              status: a.ok ? 200 : 0,
              statusKind: a.ok ? (a.remain <= 0 ? 'exhausted' : 'ok') : 'error',
              ms: 0,
              checkedAt: (parsed.ts || Math.floor(Date.now() / 1000)) * 1000,
              summary: {
                remainingPct: pct,
                remainingValue: a.remain ?? 0,
                usedValue: a.used ?? 0,
                totalValue: a.size ?? 0,
                unit: '积分',
                tier: 'Snapshot',
              },
              buckets: [
                {
                  id: `snap-${idx}`,
                  label: `${a.packages || 1} 个有效积分包`,
                  remainingPct: pct,
                  remain: a.remain ?? 0,
                  total: a.size ?? 0,
                },
              ],
              message: a.error || `快照导入：剩余 ${a.remain}/${a.size}`,
            },
            history: [{ ts: Date.now(), pct, value: a.remain ?? 0 }],
          });
        });
      } else {
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        arr.forEach((item, idx) => {
          const cred = parseCredentialObject(item, `账号 #${idx + 1}`);
          if (cred) {
            imported.push({
              id: `qa-json-${Date.now()}-${idx}`,
              name: cred.name,
              provider: cred.provider,
              enabled: true,
              note: item.note || '',
              config: cred.config,
              lastResult: null,
              history: [],
            });
          }
        });
      }
    } catch {
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      lines.forEach((line, idx) => {
        const parts = line.split(/[|,;\t]/).map((s) => s.trim());
        const first = parts[0] || '';
        const second = parts[1] || '';
        const third = parts[2] || '';

        if (
          /^AIza[0-9A-Za-z_-]{20,}$/.test(first) ||
          /^AIza[0-9A-Za-z_-]{20,}$/.test(second)
        ) {
          const key = second.startsWith('AIza') ? second : first;
          const label = second.startsWith('AIza') ? first : `Gemini Key #${idx + 1}`;
          imported.push({
            id: `qa-gkey-${Date.now()}-${idx}`,
            name: label,
            provider: 'gemini-apikey',
            enabled: true,
            note: '',
            config: { apiKey: key },
            lastResult: null,
            history: [],
          });
        } else {
          const token = second || first;
          const label = second ? first : `${PROVIDER_META[batchDefaultType]?.label} #${idx + 1}`;
          imported.push({
            id: `qa-line-${Date.now()}-${idx}`,
            name: label,
            provider: batchDefaultType,
            enabled: true,
            note: '',
            config:
              batchDefaultType === 'workbuddy'
                ? { realm: 'cn', accessToken: token, uid: third }
                : { accessToken: token, projectId: third },
            lastResult: null,
            history: [],
          });
        }
      });
    }

    if (imported.length === 0) {
      onNotify('未能解析到有效账号，请检查格式或直接拖入 .json 文件');
      return;
    }

    setAccounts((prev) => [...imported, ...prev]);
    setBatchModalOpen(false);
    setBatchText('');
    onNotify(`成功批量导入 ${imported.length} 个监控账号`);
  };

  const handleSaveAccount = (e) => {
    e.preventDefault();
    if (!editingAcct?.name?.trim()) return;
    setAccounts((prev) => {
      const exists = prev.some((a) => a.id === editingAcct.id);
      if (exists) {
        return prev.map((a) => (a.id === editingAcct.id ? editingAcct : a));
      }
      return [editingAcct, ...prev];
    });
    const saved = editingAcct;
    setEditingAcct(null);
    setSmartPasteText('');
    onNotify(`已保存账号「${saved.name}」`);
    if (hasCredentials(saved)) {
      setTimeout(() => probeOneAccount(saved), 80);
    }
  };

  const handleDeleteAccount = (id) => {
    const target = accounts.find((a) => a.id === id);
    setAccounts((prev) => prev.filter((a) => a.id !== id));
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (prefs.activeAccountId === id) {
      setPrefs((p) => ({ ...p, activeAccountId: '' }));
    }
    if (target) onNotify(`已移除监控账号「${target.name}」`);
  };

  const toggleAccountEnabled = (id) => {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === id ? { ...a, enabled: a.enabled === false } : a
      )
    );
  };

  const handleSetActiveAccount = (acct) => {
    if (!acct) return;
    setPrefs((p) => ({ ...p, activeAccountId: acct.id }));
    pushEvent('info', `已切换主力账号：${acct.name}`, resolveSubscriptionInfo(acct).label);
    onNotify(`已将「${acct.name}」设为当前活跃主力账号`);
  };

  /* ---------- Multi-Select & Batch Operations (Antigravity-Manager Style) ---------- */
  const toggleSelectAccount = (id) => {
    setBatchDeleteConfirm(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setBatchDeleteConfirm(false);
    setBatchTagMenuOpen(false);
  };

  const handleBatchRefreshSelected = async () => {
    const targets = accounts.filter((a) => selectedIds.has(a.id) && hasCredentials(a));
    if (targets.length === 0) {
      onNotify('选中的账号均未配置凭证，无法探测');
      return;
    }
    await runBatchProbe(targets, {
      silent: false,
      doneMessage: `已完成 ${targets.length} 个选中账号的实时额度刷新`,
    });
  };

  const handleBatchToggleEnabled = (enableBool) => {
    const count = selectedIds.size;
    if (count === 0) return;
    setAccounts((prev) =>
      prev.map((a) => (selectedIds.has(a.id) ? { ...a, enabled: enableBool } : a))
    );
    onNotify(`已批量${enableBool ? '启用' : '暂停'} ${count} 个账号`);
  };

  const handleBatchApplyTag = (rawTag) => {
    const tag = String(rawTag || '').trim().slice(0, 16);
    if (!tag || selectedIds.size === 0) return;
    const selectedList = accounts.filter((a) => selectedIds.has(a.id));
    const allHave = selectedList.every((a) => Array.isArray(a.tags) && a.tags.includes(tag));
    setAccounts((prev) =>
      prev.map((a) => {
        if (!selectedIds.has(a.id)) return a;
        const prevTags = Array.isArray(a.tags) ? a.tags : [];
        const nextTags = allHave
          ? prevTags.filter((t) => t !== tag)
          : prevTags.includes(tag)
          ? prevTags
          : [...prevTags, tag];
        return { ...a, tags: nextTags };
      })
    );
    setCustomTagInput('');
    onNotify(
      allHave
        ? `已为 ${selectedList.length} 个账号移除标签「${tag}」`
        : `已为 ${selectedList.length} 个账号打上标签「${tag}」`
    );
  };

  const handleBatchExportSanitizedJson = () => {
    const list =
      selectedIds.size > 0
        ? accounts.filter((a) => selectedIds.has(a.id))
        : visibleAccounts;
    if (list.length === 0) {
      onNotify('当前没有可导出的账号');
      return;
    }
    const sanitized = list.map((a) => ({
      id: a.id,
      name: a.name,
      provider: a.provider,
      enabled: a.enabled !== false,
      tags: Array.isArray(a.tags) ? a.tags : [],
      protectThreshold: a.protectThreshold || 0,
      note: a.note || '',
      subscription: resolveSubscriptionInfo(a),
      status: getEffectiveStatus(a, prefs.warnThreshold),
      score: computeAccountScore(a, prefs.warnThreshold, nowMs),
      summary: a.lastResult?.summary || null,
      buckets: a.lastResult?.buckets || [],
      checkedAt: a.lastResult?.checkedAt || null,
    }));
    const blob = new Blob(
      [JSON.stringify({ exportedAt: new Date().toISOString(), count: sanitized.length, accounts: sanitized }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumen-quota-sanitized-${todayNaturalKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已导出 ${sanitized.length} 个账号的脱敏 JSON 快照（不含任何密钥/Token）`);
  };

  const handleExportCsv = (onlySelected = false) => {
    const list =
      onlySelected && selectedIds.size > 0
        ? accounts.filter((a) => selectedIds.has(a.id))
        : visibleAccounts.length > 0
        ? visibleAccounts
        : accounts;
    if (list.length === 0) {
      onNotify('当前没有可导出的账号数据');
      return;
    }
    exportAccountsCsvFile(list, prefs.warnThreshold, effectiveActiveId, nowMs);
    onNotify(`已导出 ${list.length} 个账号的配额快照 CSV 报表`);
  };

  const handleBatchDeleteSelected = () => {
    const count = selectedIds.size;
    if (count === 0) return;
    setAccounts((prev) => prev.filter((a) => !selectedIds.has(a.id)));
    if (prefs.activeAccountId && selectedIds.has(prefs.activeAccountId)) {
      setPrefs((p) => ({ ...p, activeAccountId: '' }));
    }
    clearSelection();
    onNotify(`已批量删除 ${count} 个监控账号`);
  };

  /* ---------- Feature 4: Real Live Inference / TTFT Connectivity Test ---------- */
  const liveTestOneAccount = async (acct) => {
    if (!acct || !hasCredentials(acct)) {
      onNotify('该账号尚未配置凭证，无法执行实测');
      return;
    }
    setLiveTestingIds((prev) => new Set(prev).add(acct.id));
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: acct.provider,
          action: 'live_test',
          config: acct.config,
          globalProxy: prefsRef.current.globalProxy,
        }),
      });
      const res = await resp.json();
      setAccounts((prev) =>
        prev.map((item) => {
          if (item.id !== acct.id) return item;
          const nextCfg = { ...item.config };
          if (res.refreshedToken?.accessToken) {
            nextCfg.accessToken = res.refreshedToken.accessToken;
            if (res.refreshedToken.expiresAt) nextCfg.expiresAt = res.refreshedToken.expiresAt;
          }
          if (res.refreshedWb?.accessToken) {
            Object.assign(nextCfg, res.refreshedWb);
          }
          return {
            ...item,
            config: nextCfg,
            lastLiveTest: {
              ok: Boolean(res.ok),
              status: res.status || 0,
              ttftMs: res.ttftMs || 0,
              totalMs: res.totalMs || 0,
              model: res.model || '',
              message: res.message || '',
              testedAt: res.testedAt || Date.now(),
            },
          };
        })
      );
      onNotify(`${acct.name}：${res.message || (res.ok ? '实测通过' : '实测异常')}`);
    } catch (err) {
      onNotify(`${acct.name} 实测失败：${err?.message || String(err)}`);
    } finally {
      setLiveTestingIds((prev) => {
        const next = new Set(prev);
        next.delete(acct.id);
        return next;
      });
    }
  };

  /* ---------- Feature 3: Batch OAuth Pre-Refresh ---------- */
  const handleBatchPreRefreshOAuth = async (onlySelected = false) => {
    const pool =
      onlySelected && selectedIds.size > 0
        ? accounts.filter((a) => selectedIds.has(a.id))
        : accounts;
    const targets = pool.filter(
      (a) =>
        a.enabled !== false &&
        ['gemini-oauth', 'workbuddy'].includes(a.provider) &&
        Boolean(a.config?.refreshToken)
    );
    if (targets.length === 0) {
      onNotify('未发现含 Refresh Token 的 OAuth 账号（Gemini OAuth / WorkBuddy）');
      return;
    }
    setPreRefreshingOAuth(true);
    let okCnt = 0;
    let failCnt = 0;
    for (const acct of targets) {
      try {
        const resp = await fetch('/api/quota-probe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: acct.provider,
            action: 'refresh',
            config: acct.config,
            globalProxy: prefsRef.current.globalProxy,
          }),
        });
        const res = await resp.json();
        if (res.ok && (res.refreshedToken?.accessToken || res.refreshedWb?.accessToken)) {
          okCnt += 1;
          setAccounts((prev) =>
            prev.map((item) => {
              if (item.id !== acct.id) return item;
              const nextCfg = { ...item.config };
              if (res.refreshedToken?.accessToken) {
                nextCfg.accessToken = res.refreshedToken.accessToken;
                if (res.refreshedToken.expiresAt) nextCfg.expiresAt = res.refreshedToken.expiresAt;
              }
              if (res.refreshedWb?.accessToken) {
                Object.assign(nextCfg, res.refreshedWb);
              }
              return { ...item, config: nextCfg };
            })
          );
          pushEvent('info', `OAuth 预续期成功：${acct.name}`, res.message || '');
        } else {
          failCnt += 1;
          pushEvent('error', `OAuth 预续期失败：${acct.name}`, res.message || '请重新授权');
        }
      } catch (err) {
        failCnt += 1;
        pushEvent('error', `OAuth 预续期异常：${acct.name}`, err?.message || String(err));
      }
    }
    setPreRefreshingOAuth(false);
    onNotify(`OAuth 预续期完成：${okCnt} 成功${failCnt > 0 ? `，${failCnt} 需重登` : ''}`);
  };

  /* ---------- Feature 1 & 2: Auth Lock, Cloud Sync & 24x7 Server Scheduler Handlers ---------- */
  const handleSetLockPassword = async () => {
    const pass = newLockPass.trim();
    if (pass.length < 4) {
      onNotify('访问密码至少需要 4 位字符');
      return;
    }
    setAuthBusy(true);
    try {
      const resp = await fetch('/api/auth/setup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pass }),
      });
      const json = await resp.json();
      if (json?.ok) {
        setNewLockPass('');
        setAuthStatus((s) => ({ ...s, locked: true, hasPassword: true }));
        window.dispatchEvent(new CustomEvent('lumen-auth-changed'));
        onNotify(json.message || '访问密码锁已启用');
      } else {
        onNotify(json?.message || '设置密码失败');
      }
    } catch (err) {
      onNotify(err?.message || '请求失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDisableLockPassword = async () => {
    setAuthBusy(true);
    try {
      const resp = await fetch('/api/auth/setup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disable' }),
      });
      const json = await resp.json();
      if (json?.ok) {
        setAuthStatus((s) => ({ ...s, locked: false, hasPassword: false }));
        window.dispatchEvent(new CustomEvent('lumen-auth-changed'));
        onNotify('已关闭访问密码锁');
      } else {
        onNotify(json?.message || '关闭失败');
      }
    } catch (err) {
      onNotify(err?.message || '请求失败');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogoutLock = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    setSettingsDrawerOpen(false);
    window.dispatchEvent(new CustomEvent('lumen-auth-changed'));
    onNotify('已锁定并退出当前会话');
  };

  const handleRotateApiToken = async () => {
    const resp = await fetch('/api/auth/setup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rotate_token' }),
    });
    const json = await resp.json();
    if (json?.ok && json.apiToken) {
      setApiToken(json.apiToken);
      setCachedApiToken(json.apiToken);
      onNotify('接力 API Token 已重新生成');
    }
  };

  const handleForcePullCloud = async () => {
    const res = await pullCloudState({ seedIfEmpty: false });
    onNotify(res.ok ? '已从服务端拉取最新云端快照' : '拉取失败，请检查服务端连接');
  };

  const handleForcePushCloud = async () => {
    const res = await pushCloudNow({
      quota: { accounts, prefs, events: events.slice(0, 60), replaceAll: true },
    });
    onNotify(res.ok ? '已将当前账号池强制同步至服务端' : '同步失败，请检查网络');
  };

  const handleSaveScheduler = async () => {
    setSchedulerBusy(true);
    try {
      // Ensure latest accounts are pushed first so the 24x7 server has up-to-date credentials
      await pushCloudNow({ quota: { accounts, prefs } });
      const resp = await fetch('/api/scheduler', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scheduler: schedulerCfg }),
      });
      const json = await resp.json();
      if (json?.ok && json.scheduler) {
        setSchedulerCfg(json.scheduler);
        setCachedScheduler(json.scheduler);
        onNotify(json.message || 'VPS 24h 巡检与手机告警配置已保存');
      } else {
        onNotify(json?.message || '保存失败');
      }
    } catch (err) {
      onNotify(err?.message || '保存失败');
    } finally {
      setSchedulerBusy(false);
    }
  };

  const handleRunServerScheduler = async (action = 'poll') => {
    setSchedulerBusy(true);
    try {
      await pushCloudNow({ quota: { accounts, prefs } });
      const resp = await fetch('/api/scheduler/run-now', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await resp.json();
      if (json?.ok) {
        if (Array.isArray(json.quota?.accounts)) setAccounts(json.quota.accounts);
        if (Array.isArray(json.quota?.events)) setEvents(json.quota.events);
        if (json.scheduler) {
          setSchedulerCfg(json.scheduler);
          setCachedScheduler(json.scheduler);
        }
        onNotify(json.summary || '服务端执行完成');
      } else {
        onNotify(json?.message || '服务端执行失败');
      }
    } catch (err) {
      onNotify(err?.message || '执行失败');
    } finally {
      setSchedulerBusy(false);
    }
  };

  const handleTestWebhookNotify = async () => {
    setSchedulerBusy(true);
    setTestNotifyResults(null);
    try {
      const resp = await fetch('/api/scheduler/test-notify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhooks: schedulerCfg.webhooks,
          globalProxy: prefs.globalProxy,
        }),
      });
      const json = await resp.json();
      setTestNotifyResults(json.results || []);
      onNotify(json.message || '测试完成');
    } catch (err) {
      onNotify(err?.message || '测试推送失败');
    } finally {
      setSchedulerBusy(false);
    }
  };

  const hasRefreshableOAuth = accounts.some(
    (a) =>
      a.enabled !== false &&
      ['gemini-oauth', 'workbuddy'].includes(a.provider) &&
      Boolean(a.config?.refreshToken)
  );

  /* ---------- KPIs, Active Account & Smart Relay Recommendation ---------- */
  const statusList = accounts.map((a) => ({
    acct: a,
    st: getEffectiveStatus(a, prefs.warnThreshold),
    scoreInfo: computeAccountScore(a, prefs.warnThreshold, nowMs),
  }));
  const onlineCount = statusList.filter((x) => x.st.code === 'ok').length;
  const alertCodes = ['low', 'protected', 'exhausted', 'rate_limited', 'auth_error', 'error'];
  const alertCount = statusList.filter((x) => alertCodes.includes(x.st.code)).length;
  const protectedCount = statusList.filter((x) => x.st.code === 'protected').length;

  const allUsedTags = Array.from(
    new Set(
      accounts.flatMap((a) => (Array.isArray(a.tags) ? a.tags : [])).filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b, 'zh-CN'));

  const accountIndexMap = new Map(accounts.map((a, idx) => [a.id, idx]));

  const geminiAccounts = accounts.filter(
    (a) =>
      PROVIDER_META[a.provider]?.group === 'gemini' &&
      a.enabled !== false &&
      a.lastResult?.ok
  );
  const geminiAvgPct =
    geminiAccounts.length > 0
      ? Math.round(
          (geminiAccounts.reduce(
            (s, a) =>
              s +
              (a.lastResult?.summary?.geminiRemainingPct ??
                a.lastResult?.summary?.minRemainingPct ??
                a.lastResult?.summary?.remainingPct ??
                100),
            0
          ) /
            geminiAccounts.length) *
            10
        ) / 10
      : null;
  const earliestGeminiReset = geminiAccounts
    .map((a) => getActiveResetIso(a))
    .filter(Boolean)
    .sort((a, b) => new Date(a) - new Date(b))[0] || null;

  const wbAccounts = accounts.filter(
    (a) =>
      (a.provider === 'workbuddy' || a.provider === 'wb-panel') &&
      a.enabled !== false &&
      a.lastResult?.ok
  );
  const wbTotalRemain = wbAccounts.reduce(
    (s, a) => s + Number(a.lastResult?.summary?.remainingValue || 0),
    0
  );
  const wbTotalSize = wbAccounts.reduce(
    (s, a) => s + Number(a.lastResult?.summary?.totalValue || 0),
    0
  );
  const wbTotalExpiring = wbAccounts.reduce(
    (s, a) => s + Number(a.lastResult?.summary?.expiringValue || 0),
    0
  );

  // Ranked eligible candidates by Smart Score (deterministic tie-breaker prevents relay flapping)
  const rankedCandidates = statusList
    .filter((x) => x.scoreInfo.eligible)
    .sort((a, b) => {
      if (b.scoreInfo.score !== a.scoreInfo.score) return b.scoreInfo.score - a.scoreInfo.score;
      const expA = Number(a.acct.lastResult?.summary?.expiringValue || 0);
      const expB = Number(b.acct.lastResult?.summary?.expiringValue || 0);
      if (expA !== expB) return expB - expA;
      const pA = a.acct.lastResult?.summary?.minRemainingPct ?? a.acct.lastResult?.summary?.remainingPct ?? 0;
      const pB = b.acct.lastResult?.summary?.minRemainingPct ?? b.acct.lastResult?.summary?.remainingPct ?? 0;
      if (pB !== pA) return pB - pA;
      return (accountIndexMap.get(a.acct.id) ?? 0) - (accountIndexMap.get(b.acct.id) ?? 0);
    });

  const pinnedActive = prefs.activeAccountId
    ? accounts.find((a) => a.id === prefs.activeAccountId) || null
    : null;
  const activeAccount = pinnedActive || rankedCandidates[0]?.acct || accounts[0] || null;
  const effectiveActiveId = activeAccount?.id || '';
  const activeAccountScore = activeAccount
    ? computeAccountScore(activeAccount, prefs.warnThreshold, nowMs)
    : null;
  const bestRelayEntry =
    rankedCandidates.find((x) => x.acct.id !== effectiveActiveId) || null;
  const bestRelayAccount = bestRelayEntry?.acct || null;

  /* ---------- Visible Filtered & Deterministically Sorted Accounts ---------- */
  const visibleAccounts = accounts
    .filter((a) => {
      const meta = PROVIDER_META[a.provider];
      const st = getEffectiveStatus(a, prefs.warnThreshold);
      if (filterGroup === 'alerts') {
        if (!alertCodes.includes(st.code)) return false;
      } else if (filterGroup !== 'all' && meta?.group !== filterGroup) {
        return false;
      }
      if (filterTag) {
        if (!Array.isArray(a.tags) || !a.tags.includes(filterTag)) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const subLabel = resolveSubscriptionInfo(a).label.toLowerCase();
        const tagsStr = (Array.isArray(a.tags) ? a.tags : []).join(' ').toLowerCase();
        return (
          a.name.toLowerCase().includes(q) ||
          (a.note || '').toLowerCase().includes(q) ||
          (a.config?.uid || '').toLowerCase().includes(q) ||
          (meta?.label || '').toLowerCase().includes(q) ||
          subLabel.includes(q) ||
          tagsStr.includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      const idxDiff = (accountIndexMap.get(a.id) ?? 0) - (accountIndexMap.get(b.id) ?? 0);
      if ((a.enabled === false) !== (b.enabled === false)) {
        return a.enabled === false ? 1 : -1;
      }
      const pctA = a.lastResult?.summary?.minRemainingPct ?? a.lastResult?.summary?.remainingPct ?? -1;
      const pctB = b.lastResult?.summary?.minRemainingPct ?? b.lastResult?.summary?.remainingPct ?? -1;
      if (sortBy === 'score') {
        const sA = computeAccountScore(a, prefs.warnThreshold, nowMs).score;
        const sB = computeAccountScore(b, prefs.warnThreshold, nowMs).score;
        if (sB !== sA) return sB - sA;
        if (pctB !== pctA) return pctB - pctA;
        return idxDiff;
      }
      if (sortBy === 'lowest') {
        const vA = pctA === -1 ? 999 : pctA;
        const vB = pctB === -1 ? 999 : pctB;
        if (vA !== vB) return vA - vB;
        return idxDiff;
      }
      if (sortBy === 'highest') {
        if (pctB !== pctA) return pctB - pctA;
        return idxDiff;
      }
      if (sortBy === 'smart') {
        const expA = Number(a.lastResult?.summary?.expiringValue || 0);
        const expB = Number(b.lastResult?.summary?.expiringValue || 0);
        if (expA !== expB) return expB - expA;
        // Quantize active resets to whole minutes & ignore untouched 100% placeholders so refreshes NEVER shuffle rows
        const activeResetA = getActiveResetIso(a);
        const activeResetB = getActiveResetIso(b);
        const resetMinA = activeResetA
          ? Math.floor(new Date(activeResetA).getTime() / 60_000)
          : Number.MAX_SAFE_INTEGER;
        const resetMinB = activeResetB
          ? Math.floor(new Date(activeResetB).getTime() / 60_000)
          : Number.MAX_SAFE_INTEGER;
        if (resetMinA !== resetMinB) return resetMinA - resetMinB;
        if (pctB !== pctA) return pctB - pctA;
        return idxDiff;
      }
      return idxDiff;
    });

  const matrixCellsMap = new Map(
    visibleAccounts.map((a) => [a.id, extractMatrixCells(a, nowMs)])
  );
  const hasArgonColumn = visibleAccounts.some(
    (a) => (matrixCellsMap.get(a.id)?.argonItems?.length || 0) > 0
  );

  const allVisibleSelected =
    visibleAccounts.length > 0 && visibleAccounts.every((a) => selectedIds.has(a.id));

  const toggleSelectAllVisible = () => {
    setBatchDeleteConfirm(false);
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        visibleAccounts.forEach((a) => next.delete(a.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        visibleAccounts.forEach((a) => next.add(a.id));
        return next;
      });
    }
  };

  const selectFaultyAccounts = () => {
    const faultyIds = statusList
      .filter((x) => alertCodes.includes(x.st.code))
      .map((x) => x.acct.id);
    if (faultyIds.length === 0) {
      onNotify('当前没有预警、受保护或失效账号');
      return;
    }
    setSelectedIds(new Set(faultyIds));
    setBatchDeleteConfirm(false);
    onNotify(`已一键选中 ${faultyIds.length} 个预警/异常/触发保护账号`);
  };

  const openNewAccountModal = (defaultProvider = 'workbuddy') => {
    setSmartPasteText('');
    setShowSecret(false);
    setEditorTagInput('');
    setEditingAcct({
      id: `qa-${Date.now()}`,
      name: '',
      provider: defaultProvider,
      enabled: true,
      note: '',
      tags: [],
      protectThreshold: 0,
      config:
        defaultProvider === 'workbuddy'
          ? { realm: 'cn', accessToken: '', refreshToken: '', uid: '', enterpriseId: '', domain: '', proxy: '' }
          : defaultProvider === 'gemini-oauth'
          ? {
              accessToken: '',
              refreshToken: '',
              clientId: prefs.googleClientId || '',
              clientSecret: prefs.googleClientSecret || '',
              projectId: '',
              proxy: '',
            }
          : defaultProvider === 'gemini-apikey'
          ? { apiKey: '', proxy: '' }
          : defaultProvider === 'wb-panel'
          ? { baseUrl: '', username: '', password: '', apiKey: '' }
          : defaultProvider === 'magpie'
          ? { baseUrl: 'http://127.0.0.1:3425', apiKey: '' }
          : defaultProvider === 'gateway-balance'
          ? { subtype: 'deepseek', baseUrl: '', apiKey: '', proxy: '' }
          : { accessToken: '', accountId: '', proxy: '' },
      lastResult: null,
      history: [],
    });
  };

  const todayStr = todayNaturalKey();
  const hasAnyWorkbuddy = accounts.some(
    (a) => a.provider === 'workbuddy' && hasCredentials(a)
  );
  const portalTarget =
    typeof document !== 'undefined'
      ? document.getElementById('lumen-root') || document.body
      : null;

  return (
    <section className="space-y-4">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          handleRestoreQuotaBackup(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Fixed-Geometry Two-Row Top Masthead (Zero Tab-Position Shift Across All 4 Tabs) */}
      <div className="space-y-2.5">
        {/* Row 1: Title + 4-Tab Pill Switcher + Settings Button (Pixel-Identical on Every Tab) */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3">
          <h1 className="order-1 text-lg sm:text-2xl font-bold tracking-tight shrink-0">
            AI 账号额度与用量雷达
          </h1>

          <button
            onClick={() => setSettingsDrawerOpen(true)}
            className="order-2 sm:order-3 sm:ml-auto p-2 rounded-full cursor-pointer transition hover:opacity-85 relative shrink-0"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border-strong)',
            }}
            title="云同步、访问密码锁、24h 后台巡检、代理与日志"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {events.length > 0 && (
              <span
                className="w-1.5 h-1.5 rounded-full absolute top-1 right-1"
                style={{ background: 'var(--accent)' }}
              />
            )}
          </button>

          <div
            className="order-3 sm:order-2 w-full sm:w-auto grid grid-cols-4 sm:inline-flex p-0.5 rounded-full text-[11px] sm:text-xs shrink-0"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <button
              onClick={() => selectTab('quotas')}
              className="px-1.5 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
              style={
                activeTab === 'quotas'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <Zap className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>额度池</span>
            </button>
            <button
              onClick={() => selectTab('history')}
              className="px-1.5 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
              style={
                activeTab === 'history'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <TrendingDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>消耗曲线</span>
            </button>
            <button
              onClick={() => selectTab('requests')}
              className="px-1.5 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
              style={
                activeTab === 'requests'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <Terminal className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>模型请求</span>
            </button>
            <button
              onClick={() => selectTab('usage')}
              className="px-1.5 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
              style={
                activeTab === 'usage'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <BarChart3 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>用量分析</span>
            </button>
          </div>
        </div>

        {/* Row 2: Subtitle Badges (Left) + Quota-Pool Action Buttons (Right) */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 min-h-[34px]">
          <div className="text-xs flex flex-wrap items-center gap-2" style={{ color: 'var(--muted)' }}>
            <span>Gemini · WorkBuddy · Claude · Codex · Magpie 实时监控</span>
            <span
              onClick={() => {
                setSettingsTab('sync');
                setSettingsDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[11px] font-medium cursor-pointer transition hover:opacity-85"
              style={{ background: 'rgba(16,185,129,0.12)', color: '#10B981' }}
              title="多端自动云同步至私有服务端，点击配置登录密码锁"
            >
              <Shield className="w-3 h-3" />
              <span>{authStatus.locked ? '私有云同步 · 已加锁' : '私有云同步'}</span>
            </span>
            {schedulerCfg?.enabled && (
              <span
                onClick={() => {
                  setSettingsTab('scheduler');
                  setSettingsDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[11px] font-medium cursor-pointer transition hover:opacity-85"
                style={{ background: 'rgba(99,102,241,0.14)', color: '#6366F1' }}
                title={schedulerCfg.lastPollSummary || 'VPS 24小时后台巡检运行中'}
              >
                <Server className="w-3 h-3" />
                <span>24h 巡检中 ({schedulerCfg.intervalMin}m)</span>
              </span>
            )}
            {prefs.globalProxy && (
              <span
                onClick={() => setSettingsDrawerOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[11px] font-mono-code cursor-pointer"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                title="已开启全局出站代理，点击修改"
              >
                <Globe className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                <span>代理已启用</span>
              </span>
            )}
          </div>

          {activeTab === 'quotas' && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs shrink-0">
              {/* Auto-Poll Pill */}
              <div
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs"
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span style={{ color: 'var(--muted)' }}>轮询</span>
                <select
                  value={prefs.intervalSec}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, intervalSec: Number(e.target.value) }))
                  }
                  className="bg-transparent font-mono-code font-semibold text-xs leading-normal py-0 m-0 focus:outline-none cursor-pointer"
                  style={{ color: 'var(--fg)' }}
                >
                  <option value={0}>关闭</option>
                  <option value={30}>30s</option>
                  <option value={60}>1m</option>
                  <option value={300}>5m</option>
                  <option value={900}>15m</option>
                </select>
                {nextPollAt && prefs.intervalSec > 0 && (
                  <PollCountdown nextPollAt={nextPollAt} />
                )}
              </div>

              {hasRefreshableOAuth && (
                <button
                  onClick={() => handleBatchPreRefreshOAuth(false)}
                  disabled={preRefreshingOAuth}
                  className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-50"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border-strong)',
                  }}
                  title="一键预续期全部含 Refresh Token 的 OAuth 账号（Gemini / WorkBuddy）"
                >
                  {preRefreshingOAuth ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                  )}
                  <span>预续期</span>
                </button>
              )}

              {hasAnyWorkbuddy && (
                <button
                  onClick={handleBatchCheckinAll}
                  disabled={checkingInAll}
                  className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border-strong)',
                  }}
                  title="一键执行全部国内版 WorkBuddy 每日签到"
                >
                  {checkingInAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CalendarCheck className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                  <span>全量签到</span>
                </button>
              )}

              <button
                onClick={() => {
                  setLoginModalTab('workbuddy');
                  setWbLoginOpen(true);
                  setWbLoginSession(null);
                  setGeminiLoginSession(null);
                }}
                className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-85"
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-strong)',
                }}
                title="支持 WorkBuddy 扫码/网页登录 与 Gemini Google OAuth 自动跳转回调登录"
              >
                <QrCode className="w-3.5 h-3.5" style={{ color: '#E04F33' }} />
                <span>一键登录</span>
              </button>

              <button
                onClick={() => setBatchModalOpen(true)}
                className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-85"
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>批量导入</span>
              </button>

              <button
                onClick={() => handleRefreshAll(false)}
                disabled={refreshingAll}
                className="px-3.5 py-1.5 rounded-full font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition hover:opacity-90 min-w-[106px] whitespace-nowrap tabular-nums"
                style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              >
                {refreshingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="tabular-nums">{batchProgress ? `刷新 ${batchProgress}` : '全部刷新'}</span>
              </button>

              <button
                onClick={() => openNewAccountModal('gemini-oauth')}
                className="px-3.5 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90"
                style={{ background: 'var(--accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>添加账号</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {activeTab === 'usage' ? (
        <Suspense fallback={<div className="py-16 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}><Loader2 className="w-4 h-4 animate-spin" /><span>加载用量统计...</span></div>}>
          <MagpieUsagePanel
            defaultBaseUrl={
              accounts.find((a) => a.provider === 'magpie')?.config?.baseUrl ||
              'http://127.0.0.1:3425'
            }
            globalProxy={prefs.globalProxy}
            localAccounts={accounts}
            onNotify={onNotify}
          />
        </Suspense>
      ) : activeTab === 'history' ? (
        <Suspense fallback={<div className="py-16 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}><Loader2 className="w-4 h-4 animate-spin" /><span>加载历史记录...</span></div>}>
          <QuotaHistoryPanel
            defaultBaseUrl={
              accounts.find((a) => a.provider === 'magpie')?.config?.baseUrl ||
              'http://127.0.0.1:3425'
            }
            globalProxy={prefs.globalProxy}
            localAccounts={accounts}
            warnThreshold={prefs.warnThreshold}
            onNotify={onNotify}
          />
        </Suspense>
      ) : activeTab === 'requests' ? (
        <Suspense fallback={<div className="py-16 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}><Loader2 className="w-4 h-4 animate-spin" /><span>加载请求明细...</span></div>}>
          <ModelRequestsPanel
            defaultBaseUrl={
              accounts.find((a) => a.provider === 'magpie')?.config?.baseUrl ||
              'http://127.0.0.1:3425'
            }
            globalProxy={prefs.globalProxy}
            onNotify={onNotify}
          />
        </Suspense>
      ) : (
        <>
      {/* 4 KPI Aggregation Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <LumenCard className="rounded-3xl p-4 space-y-1.5 min-h-[104px]" lift={false}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
            <span>托管账号池</span>
            <Activity className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
          </div>
          <div className="text-2xl font-bold font-mono-code tabular-nums">
            {accounts.length}
            <span className="text-xs font-normal ml-1.5" style={{ color: 'var(--muted)' }}>
              个账号
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono-code tabular-nums">
            <span style={{ color: '#10B981' }}>● {onlineCount} 正常</span>
            {alertCount > 0 && (
              <span style={{ color: '#F59E0B' }}>▲ {alertCount} 预警/异常</span>
            )}
          </div>
        </LumenCard>

        <LumenCard className="rounded-3xl p-4 space-y-1.5 min-h-[104px]" lift={false}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
            <span>Gemini 池平均余量</span>
            <Sparkles className="w-3.5 h-3.5" style={{ color: '#6366F1' }} />
          </div>
          <div className="text-2xl font-bold font-mono-code tabular-nums">
            {geminiAvgPct !== null ? formatQuotaPct(geminiAvgPct) : '—'}
          </div>
          <div className="text-[11px] font-mono-code tabular-nums truncate" style={{ color: 'var(--muted)' }}>
            {earliestGeminiReset
              ? `最快重置：${formatCountdown(earliestGeminiReset, nowMs)}`
              : geminiAccounts.length > 0
              ? `${geminiAccounts.length} 个账号满额待用`
              : '支持 OAuth / AI Studio Key'}
          </div>
        </LumenCard>

        <LumenCard className="rounded-3xl p-4 space-y-1.5 min-h-[104px]" lift={false}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
            <span>WorkBuddy 积分池</span>
            <Zap className="w-3.5 h-3.5" style={{ color: '#E04F33' }} />
          </div>
          <div className="text-2xl font-bold font-mono-code tabular-nums truncate">
            {wbAccounts.length > 0 ? wbTotalRemain.toLocaleString() : '—'}
            {wbTotalSize > 0 && (
              <span className="text-[11px] font-normal ml-1" style={{ color: 'var(--muted)' }}>
                / {wbTotalSize.toLocaleString()}
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono-code tabular-nums truncate">
            {wbTotalExpiring > 0 ? (
              <span style={{ color: '#F59E0B' }}>
                🔥 7日临期：{wbTotalExpiring.toLocaleString()} 积分
              </span>
            ) : (
              <span style={{ color: 'var(--muted)' }}>
                {wbAccounts.length > 0
                  ? `${wbAccounts.length} 个号/池实时在线`
                  : '支持扫码添加与整池同步'}
              </span>
            )}
          </div>
        </LumenCard>

        <LumenCard className="rounded-3xl p-4 space-y-1.5 min-h-[104px]" lift={false}>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
            <span>预警红线标尺</span>
            <AlertTriangle className="w-3.5 h-3.5" style={{ color: '#F59E0B' }} />
          </div>
          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 pt-0.5">
            {[10, 20, 30, 50].map((v) => (
              <button
                key={v}
                onClick={() => setPrefs((p) => ({ ...p, warnThreshold: v }))}
                className="px-2 sm:px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-mono-code font-semibold cursor-pointer transition"
                style={
                  prefs.warnThreshold === v
                    ? { background: 'var(--accent)', color: '#FFFFFF' }
                    : { background: 'var(--surface-subtle)', color: 'var(--fg)' }
                }
              >
                {v}%
              </button>
            ))}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
            低于 {prefs.warnThreshold}% 预警
            {protectedCount > 0 ? ` · 🛡️ ${protectedCount} 个已触发保护` : ' · 支持单号独立保护线'}
          </div>
        </LumenCard>
      </div>

      {/* ACTIVE ACCOUNT SNAPSHOT + SMART BEST RELAY DUAL BAR (Inspired by Antigravity-Manager) */}
      {accounts.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          {/* Left: Current Active Main Account */}
          {(() => {
            const act = activeAccount;
            if (!act) return null;
            const actMeta = PROVIDER_META[act.provider] || PROVIDER_META.workbuddy;
            const actSt = getEffectiveStatus(act, prefs.warnThreshold);
            const actRes = act.lastResult;
            const actSummary = actRes?.summary;
            const actPct =
              typeof actSummary?.remainingPct === 'number'
                ? actSummary.remainingPct
                : null;
            const actThresh = getEffectiveThreshold(act, prefs.warnThreshold);
            const actBusy = refreshingIds.has(act.id);
            const actTesting = liveTestingIds.has(act.id);
            const actTokHealth = getTokenHealth(act, nowMs);
            const actExportSnippets = buildActiveExportSnippets(act, apiToken);

            const actActiveReset = getActiveResetIso(act);
            return (
              <LumenCard
                className="rounded-2xl px-4 py-3 min-h-[76px] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 relative"
                lift={false}
                style={{
                  borderColor: 'color-mix(in srgb, var(--accent) 34%, var(--border))',
                  overflow: 'visible',
                  zIndex: activeExportMenuOpen ? 35 : undefined,
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-2xl shrink-0 flex items-center justify-center text-sm font-bold relative"
                    style={{ background: `${actMeta.color}18`, color: actMeta.color }}
                  >
                    {actMeta.icon}
                    <Star
                      className="w-3 h-3 absolute -top-1 -right-1 fill-amber-400 text-amber-500"
                    />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-nowrap min-w-0">
                      <span
                        className="text-[10px] font-bold px-1.5 py-0.2 rounded uppercase tracking-wider shrink-0"
                        style={{
                          background: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                          color: 'var(--accent)',
                        }}
                      >
                        当前主力
                      </span>
                      <span className="font-bold truncate min-w-0" title={act.name}>{act.name}</span>
                      <SubscriptionBadge acct={act} />
                      <span
                        className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full shrink-0 whitespace-nowrap"
                        style={{ background: actSt.bg, color: actSt.color }}
                      >
                        {actSt.label}
                      </span>
                      {actTokHealth && (
                        <span
                          className="text-[10px] font-mono-code tabular-nums px-1.5 py-0.2 rounded-full shrink-0 whitespace-nowrap hidden 2xl:inline-block"
                          style={{ background: actTokHealth.bg, color: actTokHealth.color }}
                          title={actTokHealth.label}
                        >
                          {actTokHealth.shortLabel}
                        </span>
                      )}
                      {act.lastLiveTest && (
                        <span
                          className="text-[10px] font-mono-code tabular-nums font-semibold px-1.5 py-0.2 rounded-full shrink-0 whitespace-nowrap hidden 2xl:inline-block"
                          style={{
                            background: act.lastLiveTest.ok
                              ? 'rgba(16,185,129,0.13)'
                              : 'rgba(239,68,68,0.14)',
                            color: act.lastLiveTest.ok ? '#10B981' : '#EF4444',
                          }}
                          title={`最近实测：${act.lastLiveTest.message}`}
                        >
                          {act.lastLiveTest.ok
                            ? `⚡ ${act.lastLiveTest.ttftMs}ms`
                            : `❌ ${act.lastLiveTest.status || '异常'}`}
                        </span>
                      )}
                    </div>
                    <div
                      className="text-[11px] font-mono-code tabular-nums flex items-center gap-2 whitespace-nowrap truncate"
                      style={{ color: 'var(--muted)' }}
                    >
                      {actRes?.ok && actSummary ? (
                        <>
                          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--fg)' }}>
                            {actPct !== null && (
                              <QuotaRing pct={actPct} warnThreshold={actThresh} size={14} />
                            )}
                            {actSummary.displayText
                              ? actSummary.displayText
                              : actSummary.unit === '%'
                              ? `${formatQuotaPct(actPct)} left`
                              : `${Number(actSummary.remainingValue ?? 0).toLocaleString()} ${actSummary.unit}`}
                          </span>
                          {actActiveReset ? (
                            <span>· {formatCountdown(actActiveReset, nowMs)} 重置</span>
                          ) : actSummary.unit === '%' && actPct >= 100 ? (
                            <span>· 满额待用</span>
                          ) : null}
                        </>
                      ) : (
                        <span>
                          {hasCredentials(act)
                            ? actRes?.message || '点击右侧刷新实时额度'
                            : '尚未配置凭证'}
                        </span>
                      )}
                      {act.protectThreshold > 0 && (
                        <span style={{ color: '#D97706' }}>· 🛡️ 保护线 {act.protectThreshold}%</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {hasCredentials(act) && (
                    <button
                      onClick={() => liveTestOneAccount(act)}
                      disabled={actTesting}
                      className="px-2 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-50"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="实测真实推理连通与首字耗时 (TTFT)"
                    >
                      {actTesting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Radio className="w-3 h-3 text-emerald-500" />
                      )}
                      <span>实测</span>
                    </button>
                  )}
                  {hasCredentials(act) && (
                    <button
                      onClick={() => probeOneAccount(act)}
                      disabled={actBusy}
                      className="p-1.5 rounded-full cursor-pointer transition hover:opacity-80"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="刷新主力账号实时额度"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${actBusy ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  {actRes && (
                    <button
                      onClick={() => setInspectAcct(act)}
                      className="px-2.5 py-1 rounded-full font-medium cursor-pointer transition hover:opacity-85"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      详情
                    </button>
                  )}
                  {actExportSnippets.length > 0 && (
                    <div className="relative">
                      <button
                        onClick={() => setActiveExportMenuOpen((v) => !v)}
                        className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                        title="一键复制主力号 CLI 环境变量、凭证 JSON 或接力 API"
                      >
                        <Terminal className="w-3 h-3" />
                        <span className="hidden sm:inline">导出用法</span>
                        <ChevronDown className="w-3 h-3 opacity-70" />
                      </button>
                      {activeExportMenuOpen && (
                        <div
                          className="absolute right-0 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-2xl p-2 shadow-xl z-40 space-y-1"
                          style={{
                            background: 'var(--surface-solid)',
                            border: '1px solid var(--border-strong)',
                          }}
                        >
                          <div className="px-2 py-1 flex items-center justify-between text-[11px]">
                            <span className="font-bold">快捷接力导出 · {act.name}</span>
                            <button
                              onClick={() => setActiveExportMenuOpen(false)}
                              className="p-0.5 rounded cursor-pointer"
                              style={{ color: 'var(--muted)' }}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {actExportSnippets.map((item) => (
                            <button
                              key={item.id}
                              onClick={async () => {
                                const ok = await copyToClipboard(item.text);
                                setActiveExportMenuOpen(false);
                                onNotify(ok ? `已${item.label}` : '复制失败，请手动复制');
                              }}
                              className="w-full text-left px-2.5 py-2 rounded-xl transition hover:opacity-85 cursor-pointer space-y-0.5"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <div className="font-semibold text-[11px] flex items-center justify-between gap-2">
                                <span>{item.label}</span>
                                <Copy className="w-3 h-3 opacity-60 shrink-0" />
                              </div>
                              <div
                                className="text-[10px] font-mono-code truncate"
                                style={{ color: 'var(--muted)' }}
                              >
                                {item.desc}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </LumenCard>
            );
          })()}

          {/* Right: Smart Best Relay Recommendation */}
          <LumenCard
            className="rounded-2xl px-4 py-3 min-h-[76px] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
            lift={false}
            style={
              bestRelayAccount
                ? {
                    background: 'rgba(16, 185, 129, 0.06)',
                    borderColor: 'rgba(16, 185, 129, 0.24)',
                  }
                : undefined
            }
          >
            {bestRelayAccount && bestRelayEntry ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-2xl shrink-0 flex flex-col items-center justify-center font-mono-code tabular-nums font-bold leading-none"
                    style={{
                      background: 'rgba(16, 185, 129, 0.14)',
                      color: '#10B981',
                    }}
                    title="综合推荐分（剩余额度 + 订阅等级 + 临期/重置紧迫度，自动排除触发保护账号）"
                  >
                    <span className="text-[9px] opacity-80">SCORE</span>
                    <span className="text-xs mt-0.5">{bestRelayEntry.scoreInfo.score}</span>
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-nowrap overflow-hidden">
                      <span
                        className="text-[10px] font-bold px-1.5 py-0.2 rounded shrink-0 whitespace-nowrap"
                        style={{
                          background: 'rgba(16,185,129,0.16)',
                          color: '#059669',
                        }}
                      >
                        ⚡ 最佳接力推荐
                      </span>
                      <span className="font-bold truncate max-w-[160px] lg:max-w-[260px]">
                        {bestRelayAccount.name}
                      </span>
                      <SubscriptionBadge acct={bestRelayAccount} />
                    </div>
                    <div
                      className="text-[11px] font-mono-code truncate"
                      style={{ color: 'var(--muted)' }}
                    >
                      {bestRelayEntry.scoreInfo.reason}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => handleSetActiveAccount(bestRelayAccount)}
                    className="px-3 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90 whitespace-nowrap"
                    style={{ background: '#10B981' }}
                  >
                    <span>切换为主力 →</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-2xl shrink-0 flex items-center justify-center"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold">⚡ 智能接力推荐引擎</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                      {activeAccountScore?.eligible
                        ? `当前主力综合分 ${activeAccountScore.score} 已是全池最优（添加/探测更多账号后自动排位）`
                        : '探测 2 个以上有效账号后，自动按余量、临期积分与保护线推荐最佳接力号'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleRefreshAll(false)}
                  disabled={refreshingAll}
                  className="px-3 py-1.5 rounded-full font-medium cursor-pointer shrink-0 transition hover:opacity-85"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  全部探测
                </button>
              </>
            )}
          </LumenCard>
        </div>
      )}

      {/* Filter Pills + Tag Filter + Search + Sort + 3-Way View Switcher + CSV Export */}
      <LumenCard
        className="rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs"
        lift={false}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `全部 (${accounts.length})` },
            { id: 'gemini', label: '✦ Gemini' },
            { id: 'workbuddy', label: '⚡ WorkBuddy' },
            { id: 'coding', label: '✳ Claude / Codex / Copilot' },
            { id: 'magpie', label: '🐦 Magpie' },
            { id: 'balance', label: '💳 余额' },
            { id: 'alerts', label: `⚠️ 预警 (${alertCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterGroup(tab.id)}
              className="px-3 py-1 rounded-full font-medium cursor-pointer transition"
              style={
                filterGroup === tab.id
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
              }
            >
              {tab.label}
            </button>
          ))}

          {allUsedTags.length > 0 && (
            <select
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
              className="px-2.5 py-1 rounded-full text-xs font-medium focus:outline-none cursor-pointer"
              style={{
                background: filterTag
                  ? 'color-mix(in srgb, var(--accent) 14%, var(--surface-subtle))'
                  : 'var(--surface-subtle)',
                border: filterTag
                  ? '1px solid color-mix(in srgb, var(--accent) 45%, transparent)'
                  : '1px solid var(--border)',
                color: filterTag ? 'var(--accent)' : 'var(--fg)',
              }}
              title="按自定义分组标签筛选"
            >
              <option value="">🏷 全部标签</option>
              {allUsedTags.map((t) => (
                <option key={t} value={t}>
                  🏷 {t}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜账号 / 标签 / 订阅..."
              className="pl-7 pr-3 py-1 rounded-full text-xs focus:outline-none w-36 sm:w-44"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="px-3 py-1 rounded-full text-xs font-medium focus:outline-none cursor-pointer"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
          >
            <option value="smart">Smart · 临期/快重置优先</option>
            <option value="score">综合推荐分最高优先</option>
            <option value="lowest">余量最低优先</option>
            <option value="highest">余量最高优先</option>
            <option value="default">按默认顺序</option>
          </select>

          <button
            onClick={() => handleExportCsv(false)}
            className="px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
            title="导出当前列表的 UTF-8 配额快照 CSV 报表（可直接用 Excel 打开，不含任何密钥）"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>导出 CSV</span>
          </button>

          {/* 3-Way View Layout Switcher: Card Grid / Comparison Matrix / Compact List */}
          <div
            className="inline-flex p-0.5 rounded-full gap-0.5"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {[
              { id: 'grid', icon: LayoutGrid, label: '卡片', title: '卡片详情视图' },
              { id: 'matrix', icon: Table2, label: '矩阵', title: '多账号横向配额对比矩阵（Gemini / Argon / Claude / 积分同屏对比）' },
              { id: 'table', icon: List, label: '列表', title: '紧凑列表视图' },
            ].map((mode) => {
              const IconComp = mode.icon;
              const isAct = prefs.viewLayout === mode.id;
              return (
                <button
                  key={mode.id}
                  onClick={() => setPrefs((p) => ({ ...p, viewLayout: mode.id }))}
                  className="px-2.5 py-1 rounded-full cursor-pointer transition inline-flex items-center gap-1 font-medium text-[11px]"
                  style={
                    isAct
                      ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                      : { color: 'var(--muted)' }
                  }
                  title={mode.title}
                >
                  <IconComp className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </LumenCard>

      {/* MULTI-SELECT BATCH OPERATIONS TOOLBAR (Feature 3) */}
      {selectedIds.size > 0 && (
        <LumenCard
          className="rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs relative"
          lift={false}
          style={{
            background: 'color-mix(in srgb, var(--accent) 7%, var(--surface-solid))',
            borderColor: 'color-mix(in srgb, var(--accent) 35%, var(--border))',
            overflow: 'visible',
            zIndex: batchTagMenuOpen ? 35 : undefined,
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold" style={{ color: 'var(--accent)' }}>
              已选中 {selectedIds.size} 个账号
            </span>
            <button
              onClick={toggleSelectAllVisible}
              className="px-2.5 py-1 rounded-full font-medium cursor-pointer"
              style={{ background: 'var(--surface-solid)' }}
            >
              {allVisibleSelected ? '取消全选可见' : `全选可见 (${visibleAccounts.length})`}
            </button>
            {alertCount > 0 && (
              <button
                onClick={selectFaultyAccounts}
                className="px-2.5 py-1 rounded-full font-medium cursor-pointer"
                style={{ background: 'rgba(245,158,11,0.14)', color: '#D97706' }}
              >
                勾选异常/保护号 ({alertCount})
              </button>
            )}
            <button
              onClick={clearSelection}
              className="text-[11px] hover:underline cursor-pointer"
              style={{ color: 'var(--muted)' }}
            >
              清空选择
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={handleBatchRefreshSelected}
              disabled={refreshingAll}
              className="px-2.5 py-1 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--accent)' }}
            >
              <RefreshCw className={`w-3 h-3 ${refreshingAll ? 'animate-spin' : ''}`} />
              <span>刷新选中</span>
            </button>
            <button
              onClick={() => handleBatchPreRefreshOAuth(true)}
              disabled={preRefreshingOAuth}
              className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--surface-solid)' }}
              title="对选中账号中含 Refresh Token 的 OAuth 号执行预续期"
            >
              <KeyRound className="w-3 h-3 text-amber-500" />
              <span>预续期</span>
            </button>
            <button
              onClick={() => handleBatchToggleEnabled(true)}
              className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface-solid)' }}
            >
              <PlayCircle className="w-3 h-3 text-emerald-500" />
              <span>启用</span>
            </button>
            <button
              onClick={() => handleBatchToggleEnabled(false)}
              className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface-solid)' }}
            >
              <PauseCircle className="w-3 h-3" />
              <span>暂停</span>
            </button>

            <div className="relative">
              <button
                onClick={() => setBatchTagMenuOpen((v) => !v)}
                className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface-solid)' }}
              >
                <Tag className="w-3 h-3" />
                <span>打标签</span>
              </button>
              {batchTagMenuOpen && (
                <div
                  className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-2xl p-3 shadow-xl z-30 space-y-2"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold">批量添加 / 移除标签</span>
                    <button
                      onClick={() => setBatchTagMenuOpen(false)}
                      className="p-0.5 rounded cursor-pointer"
                      style={{ color: 'var(--muted)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(new Set([...PRESET_ACCOUNT_TAGS, ...allUsedTags])).map((tag) => (
                      <button
                        key={tag}
                        onClick={() => handleBatchApplyTag(tag)}
                        className="px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer transition hover:opacity-80"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        # {tag}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      value={customTagInput}
                      onChange={(e) => setCustomTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleBatchApplyTag(customTagInput);
                        }
                      }}
                      placeholder="新标签名..."
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg text-[11px] focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    />
                    <button
                      onClick={() => handleBatchApplyTag(customTagInput)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent)' }}
                    >
                      应用
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => handleExportCsv(true)}
              className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface-solid)' }}
            >
              <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
              <span>CSV</span>
            </button>
            <button
              onClick={handleBatchExportSanitizedJson}
              className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface-solid)' }}
              title="导出选中账号的脱敏 JSON 快照（不含任何密钥/Token）"
            >
              <FileJson className="w-3 h-3" />
              <span>脱敏 JSON</span>
            </button>

            {!batchDeleteConfirm ? (
              <button
                onClick={() => setBatchDeleteConfirm(true)}
                className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer text-red-500"
                style={{ background: 'rgba(239,68,68,0.12)' }}
              >
                <Trash2 className="w-3 h-3" />
                <span>删除选中</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1">
                <button
                  onClick={handleBatchDeleteSelected}
                  className="px-2.5 py-1 rounded-full font-bold text-white cursor-pointer bg-red-500"
                >
                  确认删除 ({selectedIds.size})
                </button>
                <button
                  onClick={() => setBatchDeleteConfirm(false)}
                  className="px-2 py-1 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-solid)' }}
                >
                  取消
                </button>
              </div>
            )}
          </div>
        </LumenCard>
      )}

      {/* ACCOUNTS DISPLAY: GRID, MULTI-ACCOUNT COMPARISON MATRIX, OR COMPACT LIST */}
      {visibleAccounts.length === 0 ? (
        <LumenCard className="rounded-3xl p-10 text-center space-y-3" lift={false}>
          <div className="text-sm font-bold">当前筛选下暂无监控账号</div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            {filterTag
              ? `标签「${filterTag}」下暂无匹配账号，可清空标签筛选或为账号打上该标签。`
              : '可点击右上角「一键登录」、「批量导入」或「添加账号」接入你的多账号池。'}
          </p>
          {filterTag && (
            <button
              onClick={() => setFilterTag('')}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              清空标签筛选
            </button>
          )}
        </LumenCard>
      ) : prefs.viewLayout === 'matrix' ? (
        /* FEATURE 1: MULTI-ACCOUNT QUOTA COMPARISON MATRIX VIEW */
        <LumenCard className="rounded-3xl overflow-hidden" lift={false}>
          <div className="overflow-x-auto lumen-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr
                  className="text-[11px]"
                  style={{
                    background: 'var(--surface-subtle)',
                    color: 'var(--muted)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <th
                    className="py-3 pl-4 pr-2 w-8 md:sticky md:left-0 z-10"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <button
                      onClick={toggleSelectAllVisible}
                      className="p-0.5 rounded cursor-pointer flex items-center"
                      title={allVisibleSelected ? '取消全选' : '全选当前列表'}
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th
                    className="py-3 px-2 font-semibold min-w-[140px] sm:min-w-[200px] md:sticky md:left-9 z-10"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    账号 / 标签
                  </th>
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[124px]">订阅类型</th>
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[120px]">Gemini 配额</th>
                  {hasArgonColumn && (
                    <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[112px]">Argon 独立池</th>
                  )}
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[120px]">Claude / GPT</th>
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[108px]">积分 / 余额</th>
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[116px]">最近重置</th>
                  <th className="py-3 px-2.5 font-semibold whitespace-nowrap w-[166px]">推荐分 &amp; 保护</th>
                  <th className="py-3 pl-2 pr-4 font-semibold text-right whitespace-nowrap w-[148px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map((acct) => {
                  const meta = PROVIDER_META[acct.provider] || PROVIDER_META.workbuddy;
                  const effThresh = getEffectiveThreshold(acct, prefs.warnThreshold);
                  const st = getEffectiveStatus(acct, prefs.warnThreshold);
                  const scoreInfo = computeAccountScore(acct, prefs.warnThreshold, nowMs);
                  const cells = matrixCellsMap.get(acct.id) || extractMatrixCells(acct, nowMs);
                  const isSelected = selectedIds.has(acct.id);
                  const isActive = acct.id === effectiveActiveId;
                  const isRefreshing = refreshingIds.has(acct.id);
                  const isLiveTesting = liveTestingIds.has(acct.id);
                  const tokHealth = getTokenHealth(acct, nowMs);
                  const res = acct.lastResult;
                  const stickyRowBg = isSelected
                    ? 'color-mix(in srgb, var(--accent) 8%, var(--surface-solid))'
                    : isActive
                    ? 'color-mix(in srgb, var(--accent) 4%, var(--surface-solid))'
                    : 'var(--surface-solid)';

                  return (
                    <tr
                      key={acct.id}
                      className={acct.enabled === false ? 'opacity-55' : ''}
                      style={{
                        borderBottom: '1px solid var(--border)',
                        background: isSelected
                          ? 'color-mix(in srgb, var(--accent) 8%, transparent)'
                          : isActive
                          ? 'color-mix(in srgb, var(--accent) 4%, transparent)'
                          : 'transparent',
                      }}
                    >
                      <td
                        className="py-3 pl-4 pr-2 align-middle md:sticky md:left-0 z-10"
                        style={{ background: stickyRowBg }}
                      >
                        <button
                          onClick={() => toggleSelectAccount(acct.id)}
                          className="p-0.5 rounded cursor-pointer flex items-center"
                          style={{ color: isSelected ? 'var(--accent)' : 'var(--muted)' }}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      <td
                        className="py-3 px-2 align-middle md:sticky md:left-9 z-10"
                        style={{ background: stickyRowBg }}
                      >
                        <div className="flex items-center gap-1.5 flex-nowrap">
                          <span className="shrink-0" style={{ color: meta.color }}>{meta.icon}</span>
                          <span className="font-bold truncate max-w-[155px] lg:max-w-[260px]" title={acct.name}>{acct.name}</span>
                          {isActive && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.2 rounded-full inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap"
                              style={{
                                background: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                                color: 'var(--accent)',
                              }}
                            >
                              ★ 主力
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {(acct.tags || []).map((t) => (
                            <button
                              key={t}
                              onClick={() => setFilterTag((cur) => (cur === t ? '' : t))}
                              className="text-[10px] px-1.5 py-0.2 rounded-full cursor-pointer transition hover:opacity-80"
                              style={{
                                background:
                                  filterTag === t
                                    ? 'var(--accent)'
                                    : 'var(--surface-subtle)',
                                color: filterTag === t ? '#fff' : 'var(--muted)',
                              }}
                              title="点击按此标签筛选"
                            >
                              #{t}
                            </button>
                          ))}
                          {(!acct.tags || acct.tags.length === 0) && acct.note && (
                            <span
                              className="text-[10px] truncate max-w-[165px] lg:max-w-[280px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              {acct.note}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-2.5 align-middle">
                        <SubscriptionBadge acct={acct} />
                      </td>

                      <td className="py-3 px-2.5 align-middle">
                        <MatrixPoolCell items={cells.geminiItems} warnThreshold={effThresh} />
                      </td>

                      {hasArgonColumn && (
                        <td className="py-3 px-2.5 align-middle">
                          <MatrixPoolCell items={cells.argonItems} warnThreshold={effThresh} />
                        </td>
                      )}

                      <td className="py-3 px-2.5 align-middle">
                        <MatrixPoolCell items={cells.claudeItems} warnThreshold={effThresh} />
                      </td>

                      <td className="py-3 px-2.5 align-middle font-mono-code tabular-nums">
                        {cells.creditText ? (
                          <div>
                            <div className="font-semibold text-[11px] whitespace-nowrap">
                              {cells.creditText}
                            </div>
                            {cells.creditSub && (
                              <div
                                className="text-[10px] whitespace-nowrap"
                                style={{
                                  color: cells.creditSub.includes('临期')
                                    ? '#D97706'
                                    : 'var(--muted)',
                                }}
                              >
                                {cells.creditSub}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            —
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-2.5 align-middle font-mono-code tabular-nums text-[11px] whitespace-nowrap">
                        {cells.earliestReset ? (
                          <div className="space-y-0.5">
                            <div>{formatCountdown(cells.earliestReset, nowMs)}</div>
                            {res?.summary?.pace && <PaceBadge pace={res.summary.pace} />}
                          </div>
                        ) : res?.ok &&
                          res.summary?.unit === '%' &&
                          (res.summary?.minRemainingPct ?? res.summary?.remainingPct ?? 100) >= 100 ? (
                          <span style={{ color: 'var(--muted)' }}>满额待用</span>
                        ) : (
                          <span style={{ color: 'var(--muted)' }}>—</span>
                        )}
                      </td>

                      <td className="py-3 px-2.5 align-middle">
                        <div className="flex flex-col items-start gap-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
                              style={{ background: st.bg, color: st.color }}
                            >
                              {st.label}
                            </span>
                            {scoreInfo.eligible && (
                              <span
                                className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded-full"
                                style={{
                                  background:
                                    scoreInfo.score >= 80
                                      ? 'rgba(16,185,129,0.14)'
                                      : 'var(--surface-subtle)',
                                  color:
                                    scoreInfo.score >= 80 ? '#059669' : 'var(--muted)',
                                }}
                                title={`综合推荐分：${scoreInfo.score} (${scoreInfo.reason})`}
                              >
                                {scoreInfo.score}分
                              </span>
                            )}
                          </div>
                          {acct.protectThreshold > 0 && st.code !== 'protected' && (
                            <span
                              className="text-[10px] font-mono-code"
                              style={{ color: 'var(--muted)' }}
                            >
                              🛡️ 保护线 {acct.protectThreshold}%
                            </span>
                          )}
                          {(tokHealth || acct.lastLiveTest) && (
                            <div className="flex flex-wrap items-center gap-1">
                              {tokHealth && (
                                <span
                                  className="text-[10px] font-mono-code px-1.5 py-0.2 rounded-full whitespace-nowrap"
                                  style={{ background: tokHealth.bg, color: tokHealth.color }}
                                  title={tokHealth.label}
                                >
                                  {tokHealth.shortLabel}
                                </span>
                              )}
                              {acct.lastLiveTest && (
                                <span
                                  className="text-[10px] font-mono-code font-semibold px-1.5 py-0.2 rounded-full whitespace-nowrap"
                                  style={{
                                    background: acct.lastLiveTest.ok
                                      ? 'rgba(16,185,129,0.13)'
                                      : 'rgba(239,68,68,0.14)',
                                    color: acct.lastLiveTest.ok ? '#10B981' : '#EF4444',
                                  }}
                                  title={`最近实测：${acct.lastLiveTest.message}`}
                                >
                                  {acct.lastLiveTest.ok
                                    ? `⚡ ${acct.lastLiveTest.ttftMs}ms`
                                    : `❌ ${acct.lastLiveTest.status || '异常'}`}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="py-3 pl-2 pr-4 align-middle">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => handleSetActiveAccount(acct)}
                            className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                            style={{ background: 'var(--surface-subtle)' }}
                            title={isActive ? '当前主力账号' : '设为当前主力账号'}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isActive ? 'fill-amber-400 text-amber-500' : ''
                              }`}
                            />
                          </button>
                          {hasCredentials(acct) && (
                            <button
                              onClick={() => liveTestOneAccount(acct)}
                              disabled={isLiveTesting}
                              className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80 disabled:opacity-50"
                              style={{ background: 'var(--surface-subtle)' }}
                              title="实测真实推理连通与 TTFT 首字耗时"
                            >
                              {isLiveTesting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Radio className="w-3.5 h-3.5 text-emerald-500" />
                              )}
                            </button>
                          )}
                          <button
                            onClick={() => probeOneAccount(acct)}
                            disabled={isRefreshing}
                            className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                            style={{ background: 'var(--surface-subtle)' }}
                            title="刷新此账号实时额度"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                            />
                          </button>
                          {res && (
                            <button
                              onClick={() => setInspectAcct(acct)}
                              className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                              style={{ background: 'var(--surface-subtle)' }}
                              title="查看详细配额与报文"
                            >
                              <Terminal className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setSmartPasteText('');
                              setShowSecret(false);
                              setEditorTagInput('');
                              setEditingAcct({
                                ...acct,
                                tags: Array.isArray(acct.tags) ? [...acct.tags] : [],
                                protectThreshold: Number(acct.protectThreshold || 0),
                                config: { ...acct.config },
                              });
                            }}
                            className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                            style={{ background: 'var(--surface-subtle)' }}
                            title="编辑标签、保护线与凭证"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </LumenCard>
      ) : prefs.viewLayout === 'table' ? (
        /* HIGH-DENSITY COMPACT LIST TABLE VIEW */
        <LumenCard className="rounded-3xl overflow-hidden" lift={false}>
          <div className="overflow-x-auto lumen-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr
                  className="text-[11px]"
                  style={{
                    background: 'var(--surface-subtle)',
                    color: 'var(--muted)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <th className="py-3 pl-4 pr-1 w-8">
                    <button
                      onClick={toggleSelectAllVisible}
                      className="p-0.5 rounded cursor-pointer flex items-center"
                      title={allVisibleSelected ? '取消全选' : '全选当前列表'}
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-3 font-semibold">状态</th>
                  <th className="py-3 px-3 font-semibold">账号名称 / 标签</th>
                  <th className="py-3 px-3 font-semibold">订阅类型</th>
                  <th className="py-3 px-3 font-semibold min-w-[200px]">主余量 &amp; 进度</th>
                  <th className="py-3 px-3 font-semibold">重置 / 临期</th>
                  <th className="py-3 px-3 font-semibold">配速</th>
                  <th className="py-3 px-4 font-semibold text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map((acct) => {
                  const meta = PROVIDER_META[acct.provider] || PROVIDER_META.workbuddy;
                  const effThresh = getEffectiveThreshold(acct, prefs.warnThreshold);
                  const st = getEffectiveStatus(acct, prefs.warnThreshold);
                  const res = acct.lastResult;
                  const summary = res?.summary;
                  const pct =
                    typeof summary?.remainingPct === 'number'
                      ? summary.remainingPct
                      : 100;
                  const isRefreshing = refreshingIds.has(acct.id);
                  const isSelected = selectedIds.has(acct.id);
                  const isActive = acct.id === effectiveActiveId;

                  return (
                    <tr
                      key={acct.id}
                      className={`transition hover:opacity-95 ${
                        acct.enabled === false ? 'opacity-55' : ''
                      }`}
                      style={{
                        borderBottom: '1px solid var(--border)',
                        background: isSelected
                          ? 'color-mix(in srgb, var(--accent) 8%, transparent)'
                          : 'transparent',
                      }}
                    >
                      <td className="py-3 pl-4 pr-1">
                        <button
                          onClick={() => toggleSelectAccount(acct.id)}
                          className="p-0.5 rounded cursor-pointer flex items-center"
                          style={{ color: isSelected ? 'var(--accent)' : 'var(--muted)' }}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
                          style={{ background: st.bg, color: st.color }}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold flex items-center gap-1.5 flex-wrap">
                          <span style={{ color: meta.color }}>{meta.icon}</span>
                          <span>{acct.name}</span>
                          {isActive && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.2 rounded-full"
                              style={{
                                background: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                                color: 'var(--accent)',
                              }}
                            >
                              ★ 主力
                            </span>
                          )}
                          {acct.checkedInDate === todayStr && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600">
                              已签
                            </span>
                          )}
                        </div>
                        {(acct.tags?.length > 0 || acct.note) && (
                          <div className="flex flex-wrap items-center gap-1 mt-0.5">
                            {(acct.tags || []).map((t) => (
                              <button
                                key={t}
                                onClick={() => setFilterTag((cur) => (cur === t ? '' : t))}
                                className="text-[10px] px-1.5 py-0.2 rounded-full cursor-pointer"
                                style={{
                                  background:
                                    filterTag === t
                                      ? 'var(--accent)'
                                      : 'var(--surface-subtle)',
                                  color: filterTag === t ? '#fff' : 'var(--muted)',
                                }}
                              >
                                #{t}
                              </button>
                            ))}
                            {acct.note && (
                              <span
                                className="text-[11px] truncate max-w-[180px]"
                                style={{ color: 'var(--muted)' }}
                              >
                                {acct.note}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <SubscriptionBadge acct={acct} />
                      </td>
                      <td className="py-3 px-3">
                        {res?.ok && summary ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between font-mono-code tabular-nums text-[11px]">
                              <span className="font-semibold">
                                {summary.displayText
                                  ? summary.displayText
                                  : summary.unit === '%'
                                  ? formatQuotaPct(pct)
                                  : `${Number(summary.remainingValue ?? 0).toLocaleString()} ${summary.unit}`}
                              </span>
                              <span style={{ color: 'var(--muted)' }}>{formatQuotaPct(pct)}</span>
                            </div>
                            <div
                              className="relative h-1.5 rounded-full overflow-hidden"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(0, Math.min(100, pct))}%`,
                                  background: barColor(pct, effThresh),
                                }}
                              />
                              <span
                                className="absolute top-0 bottom-0 w-0.5 opacity-60"
                                style={{
                                  left: `${effThresh}%`,
                                  background: 'var(--fg)',
                                }}
                                title={`红线阈值 ${effThresh}%`}
                              />
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--muted)' }}>
                            {hasCredentials(acct) ? res?.message || '待刷新' : '待填凭证'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono-code tabular-nums text-[11px] whitespace-nowrap">
                        {summary?.expiringValue > 0 ? (
                          <span style={{ color: '#D97706' }}>
                            🔥 临期 {summary.expiringValue.toLocaleString()}
                          </span>
                        ) : getActiveResetIso(acct) ? (
                          formatCountdown(getActiveResetIso(acct), nowMs)
                        ) : res?.ok && summary?.unit === '%' && pct >= 100 ? (
                          <span style={{ color: 'var(--muted)' }}>满额待用</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono-code text-[11px]">
                        {summary?.pace ? (
                          <PaceBadge pace={summary.pace} />
                        ) : (
                          <span style={{ color: 'var(--muted)' }}>—</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => handleSetActiveAccount(acct)}
                            className="p-1.5 rounded-lg cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                            title={isActive ? '当前主力账号' : '设为当前主力账号'}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isActive ? 'fill-amber-400 text-amber-500' : ''
                              }`}
                            />
                          </button>
                          {acct.provider === 'workbuddy' &&
                            acct.config?.realm !== 'global' &&
                            hasCredentials(acct) && (
                              <button
                                onClick={() => handleWorkbuddyCheckin(acct)}
                                className="p-1.5 rounded-lg cursor-pointer"
                                style={{ background: 'var(--surface-subtle)' }}
                                title="每日签到"
                              >
                                <CalendarCheck className="w-3.5 h-3.5 text-emerald-500" />
                              </button>
                            )}
                          <button
                            onClick={() => probeOneAccount(acct)}
                            disabled={isRefreshing}
                            className="p-1.5 rounded-lg cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                            title="刷新"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                            />
                          </button>
                          {res && (
                            <button
                              onClick={() => setInspectAcct(acct)}
                              className="p-1.5 rounded-lg cursor-pointer"
                              style={{ background: 'var(--surface-subtle)' }}
                              title="详细配额桶与报文"
                            >
                              <Terminal className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setSmartPasteText('');
                              setShowSecret(false);
                              setEditorTagInput('');
                              setEditingAcct({
                                ...acct,
                                tags: Array.isArray(acct.tags) ? [...acct.tags] : [],
                                protectThreshold: Number(acct.protectThreshold || 0),
                                config: { ...acct.config },
                              });
                            }}
                            className="p-1.5 rounded-lg cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                            title="编辑"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => toggleAccountEnabled(acct.id)}
                            className="p-1.5 rounded-lg cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                            title={acct.enabled === false ? '启用监控' : '暂停监控'}
                          >
                            {acct.enabled === false ? (
                              <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <PauseCircle className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            onClick={() => handleDeleteAccount(acct.id)}
                            className="p-1.5 rounded-lg cursor-pointer hover:text-red-500"
                            style={{ background: 'var(--surface-subtle)' }}
                            title="删除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </LumenCard>
      ) : (
        /* RICH BENTO CARD GRID VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleAccounts.map((acct) => {
            const meta = PROVIDER_META[acct.provider] || PROVIDER_META.workbuddy;
            const effThresh = getEffectiveThreshold(acct, prefs.warnThreshold);
            const st = getEffectiveStatus(acct, prefs.warnThreshold);
            const res = acct.lastResult;
            const isRefreshing = refreshingIds.has(acct.id);
            const isLiveTesting = liveTestingIds.has(acct.id);
            const isCheckingIn = checkingInIds.has(acct.id);
            const configured = hasCredentials(acct);
            const tokHealth = getTokenHealth(acct, nowMs);
            const summary = res?.summary;
            const buckets = res?.buckets || [];
            const isSelected = selectedIds.has(acct.id);
            const isActive = acct.id === effectiveActiveId;

            const hist = acct.history || [];
            const deltaVal =
              hist.length >= 2
                ? Math.round(
                    (Number(hist[hist.length - 1].value || 0) -
                      Number(hist[0].value || 0)) *
                      10
                  ) / 10
                : null;

            return (
              <LumenCard
                key={acct.id}
                className={`rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3.5 ${
                  acct.enabled === false ? 'opacity-60' : ''
                }`}
                style={
                  isSelected
                    ? {
                        borderColor: 'var(--accent)',
                        background: 'color-mix(in srgb, var(--accent) 5%, var(--surface-solid))',
                      }
                    : isActive
                    ? {
                        borderColor: 'color-mix(in srgb, var(--accent) 36%, var(--border))',
                      }
                    : undefined
                }
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <button
                      onClick={() => toggleSelectAccount(acct.id)}
                      className="mt-2 p-0.5 rounded cursor-pointer shrink-0 transition hover:opacity-80"
                      style={{ color: isSelected ? 'var(--accent)' : 'var(--muted)' }}
                      title={isSelected ? '取消选中' : '勾选以批量操作'}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 opacity-60 hover:opacity-100" />
                      )}
                    </button>
                    <div
                      className="w-9 h-9 rounded-2xl shrink-0 flex items-center justify-center text-sm font-bold"
                      style={{
                        background: `${meta.color}18`,
                        color: meta.color,
                      }}
                    >
                      {meta.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold truncate">{acct.name}</h3>
                        {isActive && (
                          <span
                            className="text-[10px] font-bold px-1.5 py-0.2 rounded-full shrink-0"
                            style={{
                              background: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                              color: 'var(--accent)',
                            }}
                          >
                            ★ 主力
                          </span>
                        )}
                        <SubscriptionBadge acct={acct} />
                      </div>
                      <div
                        className="text-[11px] truncate mt-0.5"
                        style={{ color: 'var(--muted)' }}
                      >
                        {acct.note ||
                          acct.config?.uid ||
                          acct.config?.projectId ||
                          acct.config?.baseUrl ||
                          meta.label}
                      </div>
                      {(acct.tags?.length > 0 ||
                        acct.protectThreshold > 0 ||
                        tokHealth ||
                        acct.lastLiveTest) && (
                        <div className="flex flex-wrap items-center gap-1 mt-1.5">
                          {(acct.tags || []).map((t) => (
                            <button
                              key={t}
                              onClick={() => setFilterTag((cur) => (cur === t ? '' : t))}
                              className="text-[10px] px-1.5 py-0.2 rounded-full cursor-pointer transition hover:opacity-80"
                              style={{
                                background:
                                  filterTag === t
                                    ? 'var(--accent)'
                                    : 'var(--surface-subtle)',
                                color: filterTag === t ? '#fff' : 'var(--muted)',
                              }}
                              title="点击按此标签筛选"
                            >
                              #{t}
                            </button>
                          ))}
                          {acct.protectThreshold > 0 && (
                            <span
                              className="text-[10px] font-mono-code px-1.5 py-0.2 rounded-full inline-flex items-center gap-0.5"
                              style={{
                                background:
                                  st.code === 'protected'
                                    ? 'rgba(245,158,11,0.18)'
                                    : 'var(--surface-subtle)',
                                color:
                                  st.code === 'protected' ? '#D97706' : 'var(--muted)',
                              }}
                              title="单账号独立额度保护阈值"
                            >
                              🛡️ ≤{acct.protectThreshold}%
                            </span>
                          )}
                          {tokHealth && (
                            <span
                              className="text-[10px] font-mono-code px-1.5 py-0.2 rounded-full"
                              style={{ background: tokHealth.bg, color: tokHealth.color }}
                              title={tokHealth.label}
                            >
                              {tokHealth.shortLabel}
                            </span>
                          )}
                          {acct.lastLiveTest && (
                            <span
                              className="text-[10px] font-mono-code font-semibold px-1.5 py-0.2 rounded-full"
                              style={{
                                background: acct.lastLiveTest.ok
                                  ? 'rgba(16,185,129,0.13)'
                                  : 'rgba(239,68,68,0.14)',
                                color: acct.lastLiveTest.ok ? '#10B981' : '#EF4444',
                              }}
                              title={`最近实测：${acct.lastLiveTest.message}`}
                            >
                              {acct.lastLiveTest.ok
                                ? `⚡ ${acct.lastLiveTest.ttftMs}ms`
                                : `❌ ${acct.lastLiveTest.status || '异常'}`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {acct.checkedInDate === todayStr && (
                      <span
                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                        style={{
                          background: 'rgba(16,185,129,0.14)',
                          color: '#10B981',
                        }}
                      >
                        已签
                      </span>
                    )}
                    <span
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                      style={{ background: st.bg, color: st.color }}
                    >
                      {st.label}
                    </span>
                  </div>
                </div>

                {/* Main Metric & Buckets */}
                {res?.ok && summary ? (
                  <div className="space-y-3">
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="text-2xl font-bold font-mono-code tabular-nums tracking-tight">
                            {summary.displayText
                              ? summary.displayText
                              : summary.unit === '%'
                              ? formatQuotaPct(summary.remainingPct ?? 0)
                              : Number(summary.remainingValue ?? 0).toLocaleString()}
                          </span>
                          {!summary.displayText && summary.unit !== '%' && (
                            <span
                              className="text-xs font-mono-code tabular-nums"
                              style={{ color: 'var(--muted)' }}
                            >
                              {summary.totalValue
                                ? `/ ${Number(summary.totalValue).toLocaleString()} ${summary.unit}`
                                : summary.unit}
                            </span>
                          )}
                          {deltaVal !== null && deltaVal !== 0 && (
                            <span
                              className="text-[11px] font-mono-code tabular-nums px-1.5 py-0.2 rounded"
                              style={{
                                background:
                                  deltaVal < 0
                                    ? 'rgba(239,68,68,0.12)'
                                    : 'rgba(16,185,129,0.12)',
                                color: deltaVal < 0 ? '#EF4444' : '#10B981',
                              }}
                            >
                              {deltaVal > 0 ? `+${deltaVal}` : deltaVal}
                            </span>
                          )}
                          <PaceBadge pace={summary.pace} />
                        </div>

                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono-code tabular-nums">
                          {summary.expiringValue > 0 && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full"
                              style={{
                                background: 'rgba(245,158,11,0.14)',
                                color: '#D97706',
                              }}
                            >
                              <Flame className="w-3 h-3" />
                              <span>临期 {summary.expiringValue.toLocaleString()}</span>
                            </span>
                          )}
                          {getActiveResetIso(acct) ? (
                            <span
                              className="inline-flex items-center gap-1"
                              style={{ color: 'var(--muted)' }}
                            >
                              <Clock className="w-3 h-3" />
                              <span>
                                {acct.provider === 'workbuddy' ? '最近到期 ' : '重置 '}
                                {formatCountdown(getActiveResetIso(acct), nowMs)}
                              </span>
                            </span>
                          ) : summary.unit === '%' && (summary.remainingPct ?? 0) >= 100 ? (
                            <span style={{ color: 'var(--muted)' }}>满额待用</span>
                          ) : null}
                        </div>
                      </div>

                      <MiniSparkline
                        points={hist}
                        color={barColor(summary.remainingPct, effThresh)}
                      />
                    </div>

                    {buckets.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <QuotaUsageList
                          buckets={buckets}
                          provider={acct.provider}
                          nowMs={nowMs}
                          warnThreshold={effThresh}
                          compact
                        />
                        <button
                          onClick={() => setInspectAcct(acct)}
                          className="w-full py-1.5 rounded-xl text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition hover:opacity-90"
                          style={{
                            background: 'var(--surface-subtle)',
                            color: 'var(--muted)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span>查看配额详情 →</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className="p-3.5 rounded-2xl text-xs space-y-2"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {!configured ? (
                      <>
                        <div style={{ color: 'var(--muted)' }}>
                          尚未配置账号凭证，可
                          {acct.provider === 'workbuddy'
                            ? '扫码登录或'
                            : acct.provider === 'gemini-oauth'
                            ? 'OAuth 跳转登录或'
                            : ''}
                          粘贴/拖入凭证 JSON。
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => {
                              setSmartPasteText('');
                              setShowSecret(false);
                              setEditorTagInput('');
                              setEditingAcct({
                                ...acct,
                                tags: Array.isArray(acct.tags) ? [...acct.tags] : [],
                                protectThreshold: Number(acct.protectThreshold || 0),
                                config: { ...acct.config },
                              });
                            }}
                            className="px-3 py-1 rounded-full font-semibold text-white cursor-pointer"
                            style={{ background: 'var(--accent)' }}
                          >
                            填入凭证 →
                          </button>
                          {acct.provider === 'workbuddy' && (
                            <button
                              onClick={() => {
                                setLoginModalTab('workbuddy');
                                setWbLoginOpen(true);
                                setWbLoginSession(null);
                              }}
                              className="px-3 py-1 rounded-full font-medium cursor-pointer"
                              style={{ background: 'var(--surface-solid)' }}
                            >
                              扫码登录
                            </button>
                          )}
                          {acct.provider === 'gemini-oauth' && (
                            <button
                              onClick={() => {
                                setLoginModalTab('gemini');
                                setWbLoginOpen(true);
                                setGeminiLoginSession(null);
                              }}
                              className="px-3 py-1 rounded-full font-medium cursor-pointer"
                              style={{ background: 'var(--surface-solid)' }}
                            >
                              OAuth 登录
                            </button>
                          )}
                        </div>
                      </>
                    ) : res && !res.ok ? (
                      <>
                        <div className="text-red-500 font-mono-code break-all line-clamp-2">
                          {res.message || `HTTP ${res.status}`}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => probeOneAccount(acct)}
                            className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
                            style={{ background: 'var(--surface-solid)' }}
                          >
                            重试
                          </button>
                          {!prefs.globalProxy && (
                            <button
                              onClick={() => setSettingsDrawerOpen(true)}
                              className="text-[11px] underline cursor-pointer"
                              style={{ color: 'var(--accent)' }}
                            >
                              配代理
                            </button>
                          )}
                          <button
                            onClick={() => setInspectAcct(acct)}
                            className="text-[11px] underline cursor-pointer"
                            style={{ color: 'var(--muted)' }}
                          >
                            查看报文
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--muted)' }}>凭证已就绪，点击探测实时额度</span>
                        <button
                          onClick={() => probeOneAccount(acct)}
                          disabled={isRefreshing}
                          className="px-3 py-1 rounded-full font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent)' }}
                        >
                          立即探测
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Card Footer */}
                <div
                  className="pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  style={{
                    borderTop: '1px solid var(--border)',
                    color: 'var(--muted)',
                  }}
                >
                  <span className="font-mono-code truncate">
                    {formatRelativeTime(res?.checkedAt, nowMs)}
                    {res?.ms ? ` · ${res.ms}ms` : ''}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    {acct.provider === 'workbuddy' &&
                      acct.config?.realm !== 'global' &&
                      configured && (
                        <button
                          onClick={() => handleWorkbuddyCheckin(acct)}
                          disabled={isCheckingIn}
                          className="px-2 py-1 rounded-lg inline-flex items-center gap-1 font-medium cursor-pointer transition hover:opacity-85"
                          style={{
                            background: 'var(--surface-subtle)',
                            color: 'var(--fg)',
                          }}
                          title="WorkBuddy 每日签到"
                        >
                          {isCheckingIn ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <CalendarCheck className="w-3 h-3 text-emerald-500" />
                          )}
                          <span>签到</span>
                        </button>
                      )}

                    {acct.provider === 'workbuddy' && configured && (
                      <button
                        onClick={() => exportWorkbuddyAuthJson(acct)}
                        className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                        style={{ background: 'var(--surface-subtle)' }}
                        title="导出标准 workbuddy-<uid>.json 文件"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      onClick={() => handleSetActiveAccount(acct)}
                      className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                      style={{ background: 'var(--surface-subtle)' }}
                      title={isActive ? '当前主力账号' : '设为当前活跃主力账号'}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          isActive ? 'fill-amber-400 text-amber-500' : ''
                        }`}
                      />
                    </button>

                    {configured && (
                      <button
                        onClick={() => liveTestOneAccount(acct)}
                        disabled={isLiveTesting}
                        className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80 disabled:opacity-50"
                        style={{ background: 'var(--surface-subtle)' }}
                        title="实测真实推理连通与首字耗时 (TTFT)"
                      >
                        {isLiveTesting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Radio className="w-3.5 h-3.5 text-emerald-500" />
                        )}
                      </button>
                    )}

                    <button
                      onClick={() => probeOneAccount(acct)}
                      disabled={isRefreshing}
                      className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="刷新此账号实时额度"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                      />
                    </button>

                    {res && (
                      <button
                        onClick={() => setInspectAcct(acct)}
                        className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                        style={{ background: 'var(--surface-subtle)' }}
                        title="查看详细配额桶与原始 JSON 报文"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setSmartPasteText('');
                        setShowSecret(false);
                        setEditorTagInput('');
                        setEditingAcct({
                          ...acct,
                          tags: Array.isArray(acct.tags) ? [...acct.tags] : [],
                          protectThreshold: Number(acct.protectThreshold || 0),
                          config: { ...acct.config },
                        });
                      }}
                      className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="编辑账号配置、标签与独立保护线"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>

                    <button
                      onClick={() => toggleAccountEnabled(acct.id)}
                      className="p-1.5 rounded-lg cursor-pointer transition hover:opacity-80"
                      style={{ background: 'var(--surface-subtle)' }}
                      title={acct.enabled === false ? '恢复启用' : '暂停轮询与调度'}
                    >
                      {acct.enabled === false ? (
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <PauseCircle className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      onClick={() => handleDeleteAccount(acct.id)}
                      className="p-1.5 rounded-lg cursor-pointer transition hover:text-red-500"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </LumenCard>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* MODAL 1: UNIFIED ONE-CLICK OAUTH LOGIN (WORKBUDDY + GEMINI GOOGLE OAUTH AUTO-REDIRECT) */}
      {wbLoginOpen &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
            onClick={() => {
              cancelGeminiOAuthIfActive();
              setWbLoginOpen(false);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-3xl p-6 space-y-4 shadow-2xl text-xs max-h-[88vh] overflow-y-auto lumen-scroll"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold">浏览器一键 OAuth 授权登录</h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    自动打开官方授权页并在完成后回调写入账号池（凭证仅存本机浏览器）
                  </p>
                </div>
                <button
                  onClick={() => {
                    cancelGeminiOAuthIfActive();
                    setWbLoginOpen(false);
                  }}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Platform Switcher Tabs */}
              <div
                className="grid grid-cols-2 p-1 rounded-2xl gap-1"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setLoginModalTab('workbuddy')}
                  className="py-2 rounded-xl font-semibold cursor-pointer transition"
                  style={
                    loginModalTab === 'workbuddy'
                      ? { background: 'var(--fg)', color: 'var(--bg)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  🟠 WorkBuddy 扫码 / 网页
                </button>
                <button
                  type="button"
                  onClick={() => setLoginModalTab('gemini')}
                  className="py-2 rounded-xl font-semibold cursor-pointer transition"
                  style={
                    loginModalTab === 'gemini'
                      ? { background: 'var(--fg)', color: 'var(--bg)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  ✨ Gemini Google OAuth
                </button>
              </div>

              {loginModalTab === 'workbuddy' ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">选择账号所属域：</span>
                    <div
                      className="inline-flex p-0.5 rounded-full"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      {[
                        { id: 'cn', label: '国内版 (codebuddy.cn)' },
                        { id: 'global', label: '国际版 (workbuddy.ai)' },
                      ].map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setWbLoginRealm(r.id);
                            setWbLoginSession(null);
                          }}
                          className="px-3 py-1 rounded-full font-medium cursor-pointer"
                          style={
                            wbLoginRealm === r.id
                              ? { background: 'var(--fg)', color: 'var(--bg)' }
                              : { color: 'var(--muted)' }
                          }
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!wbLoginSession ? (
                    <button
                      onClick={() => startWbOAuthFlow(wbLoginRealm)}
                      className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer transition hover:opacity-90"
                      style={{ background: 'var(--accent)' }}
                    >
                      生成授权链接并打开登录页 ↗
                    </button>
                  ) : wbLoginSession.loading ? (
                    <div
                      className="p-5 rounded-2xl flex items-center justify-center gap-2"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{wbLoginSession.statusText}</span>
                    </div>
                  ) : wbLoginSession.error ? (
                    <div className="p-4 rounded-2xl space-y-2" style={{ background: 'rgba(239,68,68,0.1)' }}>
                      <div className="text-red-500 font-mono-code break-all">
                        {wbLoginSession.error}
                      </div>
                      <button
                        onClick={() => startWbOAuthFlow(wbLoginRealm)}
                        className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer"
                        style={{ background: 'var(--accent)' }}
                      >
                        重试
                      </button>
                    </div>
                  ) : (
                    <div
                      className="p-4 rounded-2xl space-y-3"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="flex items-center gap-2 font-semibold text-emerald-600">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{wbLoginSession.statusText}</span>
                      </div>
                      <div className="font-mono-code text-[11px] break-all p-2.5 rounded-xl" style={{ background: 'var(--surface-solid)' }}>
                        {wbLoginSession.authUrl}
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={wbLoginSession.authUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 py-2 rounded-full font-semibold text-white text-center"
                          style={{ background: 'var(--accent)' }}
                        >
                          再次打开授权页 ↗
                        </a>
                        <button
                          onClick={async () => {
                            const ok = await copyToClipboard(wbLoginSession.authUrl);
                            onNotify(ok ? '授权链接已复制' : '复制失败，请长按链接手动复制');
                          }}
                          className="px-3.5 py-2 rounded-full font-medium cursor-pointer"
                          style={{ background: 'var(--surface-solid)' }}
                        >
                          复制链接
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                /* GEMINI GOOGLE OAUTH AUTO-REDIRECT + LOCAL CLI IMPORT */
                <div className="space-y-3.5">
                  {/* Method A: 1-Click Local Gemini CLI Import */}
                  <div
                    className="p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-2.5"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-bold">方式一：一键导入本机 Gemini CLI 登录态</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                        已在本机运行过 <code className="font-mono-code">gemini</code> 登录？直接读取{' '}
                        <code className="font-mono-code">~/.gemini/oauth_creds.json</code>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportLocalGeminiCli(false)}
                      disabled={geminiImportingLocal}
                      className="px-3.5 py-1.5 rounded-full font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                    >
                      {geminiImportingLocal ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileJson className="w-3.5 h-3.5" />
                      )}
                      <span>一键读取本机凭证</span>
                    </button>
                  </div>

                  {/* Method B: Sub2API-Style Browser Redirect Google OAuth (Fixed Callback + Loopback PKCE) */}
                  <div
                    className="p-4 rounded-2xl space-y-3"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">方式二：Sub2API 同款浏览器跳转 Google OAuth</span>
                      {(geminiHasEnvClient || Boolean(prefs.googleClientId?.trim())) && (
                        <button
                          type="button"
                          onClick={() => setGeminiEditClientOpen((v) => !v)}
                          className="text-[11px] font-medium px-2 py-0.5 rounded-full cursor-pointer"
                          style={{ background: 'rgba(16,185,129,0.14)', color: '#10B981' }}
                        >
                          {geminiHasEnvClient ? '已读 .env.local 凭据' : '已存本机 Client'} ·{' '}
                          {geminiEditClientOpen ? '收起' : '修改'}
                        </button>
                      )}
                    </div>

                    {/* Channel Type + Callback Mode Selectors (Matches Sub2API flow) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="space-y-1">
                        <span style={{ color: 'var(--muted)' }}>授权通道类型</span>
                        <div
                          className="grid grid-cols-2 p-0.5 rounded-xl"
                          style={{ background: 'var(--surface-solid)' }}
                        >
                          {[
                            { id: 'code_assist', label: 'Google One / Code Assist' },
                            { id: 'ai_studio', label: 'AI Studio' },
                          ].map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setGeminiOAuthType(t.id)}
                              className="py-1 px-1.5 rounded-lg font-medium cursor-pointer truncate"
                              style={
                                geminiOAuthType === t.id
                                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                                  : { color: 'var(--muted)' }
                              }
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <span style={{ color: 'var(--muted)' }}>回调方式</span>
                        <div
                          className="grid grid-cols-2 p-0.5 rounded-xl"
                          style={{ background: 'var(--surface-solid)' }}
                        >
                          {[
                            { id: 'fixed', label: '固定回调 (Web/Sub2API)' },
                            { id: 'loopback', label: '随机回环 (Desktop)' },
                          ].map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setGeminiCallbackMode(m.id)}
                              className="py-1 px-1.5 rounded-lg font-medium cursor-pointer truncate"
                              style={
                                geminiCallbackMode === m.id
                                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                                  : { color: 'var(--muted)' }
                              }
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {geminiCallbackMode === 'fixed' && (
                      <div
                        className="px-3 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[11px] font-mono-code"
                        style={{ background: 'var(--surface-solid)' }}
                      >
                        <span className="truncate" style={{ color: 'var(--muted)' }}>
                          回调 URI：
                          <b style={{ color: 'var(--fg)' }}>
                            {typeof window !== 'undefined'
                              ? `${window.location.origin}/api/oauth/google/callback`
                              : 'http://localhost:5173/api/oauth/google/callback'}
                          </b>
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            const u = `${window.location.origin}/api/oauth/google/callback`;
                            const ok = await copyToClipboard(u);
                            onNotify(
                              ok
                                ? '已复制固定回调 URI（填入 Google OAuth 重定向 URI 即可）'
                                : '复制失败，请手动选中复制'
                            );
                          }}
                          className="px-2 py-0.5 rounded-full font-sans shrink-0 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          复制
                        </button>
                      </div>
                    )}

                    {/* Optional Project ID (Just like Sub2API) */}
                    <div>
                      <input
                        value={geminiProjectId}
                        onChange={(e) => setGeminiProjectId(e.target.value)}
                        placeholder="GCP Project ID（选填，留空自动探测；部分 Google One 账号可手动指定）"
                        className="w-full px-3 py-1.5 rounded-xl font-mono-code text-[11px] focus:outline-none"
                        style={{
                          background: 'var(--surface-solid)',
                          border: '1px solid var(--border)',
                        }}
                      />
                    </div>

                    {/* Client ID & Secret inputs (auto-collapsed once saved or provided via .env.local!) */}
                    {(!geminiHasEnvClient && !prefs.googleClientId?.trim()) ||
                    geminiEditClientOpen ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block mb-1 text-[11px] font-medium">
                              OAuth Client ID {!geminiHasEnvClient && '*'}
                            </label>
                            <input
                              value={prefs.googleClientId || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPrefs((p) => ({ ...p, googleClientId: val }));
                                if (geminiLoginSession?.error) setGeminiLoginSession(null);
                              }}
                              placeholder={
                                geminiHasEnvClient
                                  ? '已由 .env.local 提供（可留空）'
                                  : '复用 Sub2API 或新建 Client ID'
                              }
                              className="w-full px-3 py-1.5 rounded-xl font-mono-code text-[11px] focus:outline-none"
                              style={{
                                background: 'var(--surface-solid)',
                                border: '1px solid var(--border-strong)',
                              }}
                            />
                          </div>
                          <div>
                            <label className="block mb-1 text-[11px] font-medium">
                              OAuth Client Secret
                            </label>
                            <input
                              type={showSecret ? 'text' : 'password'}
                              value={prefs.googleClientSecret || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPrefs((p) => ({ ...p, googleClientSecret: val }));
                                if (geminiLoginSession?.error) setGeminiLoginSession(null);
                              }}
                              placeholder={
                                geminiHasEnvClient ? '已由 .env.local 提供' : 'GOCSPX-...'
                              }
                              className="w-full px-3 py-1.5 rounded-xl font-mono-code text-[11px] focus:outline-none"
                              style={{
                                background: 'var(--surface-solid)',
                                border: '1px solid var(--border)',
                              }}
                            />
                          </div>
                        </div>

                        <details
                          className="rounded-xl px-3 py-2 text-[11px]"
                          style={{
                            background: 'var(--surface-solid)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <summary
                            className="cursor-pointer font-medium select-none"
                            style={{ color: 'var(--muted)' }}
                          >
                            📖 复用 Sub2API 同款凭据 / 新建免费 Client ID（仅需配置一次）
                          </summary>
                          <ol
                            className="mt-2 space-y-1 list-decimal list-inside leading-relaxed"
                            style={{ color: 'var(--muted)' }}
                          >
                            <li>
                              如果你已在 VPS 的 <b>Sub2API</b> 配过 <code className="font-mono-code">GEMINI_OAUTH_CLIENT_ID</code>，直接复用同一对凭据（写进本机 <code className="font-mono-code">.env.local</code> 或填在上方），并在 Google 凭据的「已获授权的重定向 URI」里加上上方固定回调 URI。
                            </li>
                            <li>
                              新建凭据：打开{' '}
                              <a
                                href="https://console.cloud.google.com/apis/credentials"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline"
                                style={{ color: 'var(--accent)' }}
                              >
                                Google Cloud 凭据页
                              </a>
                              ，建一个 <b>Web 应用</b>（填上方固定回调 URI）或 <b>桌面应用</b>（选「随机回环」免填 URI），并把你的多个 Gmail 加到「OAuth 同意屏幕 → 测试用户」。
                            </li>
                            <li>
                              填完一次后输入框自动折叠隐藏，之后每次点下方按钮即可像 Sub2API 一样直接浏览器跳转登录并毫秒级回写！
                            </li>
                          </ol>
                        </details>
                      </>
                    ) : null}

                    {!geminiLoginSession ? (
                      <button
                        type="button"
                        onClick={() => startGeminiOAuthFlow()}
                        className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer transition hover:opacity-90"
                        style={{ background: 'var(--accent)' }}
                      >
                        🌐 浏览器跳转 Google 登录（自动回调写入） ↗
                      </button>
                    ) : geminiLoginSession.loading ? (
                      <div
                        className="p-4 rounded-xl flex items-center justify-center gap-2"
                        style={{ background: 'var(--surface-solid)' }}
                      >
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{geminiLoginSession.statusText}</span>
                      </div>
                    ) : geminiLoginSession.error ? (
                      <div
                        className="p-3.5 rounded-xl space-y-2"
                        style={{ background: 'rgba(239,68,68,0.1)' }}
                      >
                        <div className="text-red-500 text-[11px] leading-relaxed break-words">
                          {geminiLoginSession.error}
                        </div>
                        <button
                          type="button"
                          onClick={() => startGeminiOAuthFlow()}
                          className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent)' }}
                        >
                          重新发起授权跳转
                        </button>
                      </div>
                    ) : (
                      <div
                        className="p-3.5 rounded-xl space-y-2.5"
                        style={{ background: 'var(--surface-solid)' }}
                      >
                        <div className="flex items-center gap-2 font-semibold text-emerald-600">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>{geminiLoginSession.statusText}</span>
                        </div>
                        <div
                          className="text-[11px] font-mono-code break-all"
                          style={{ color: 'var(--muted)' }}
                        >
                          回调监听：{geminiLoginSession.redirectUri}
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={geminiLoginSession.authUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 py-2 rounded-full font-semibold text-white text-center"
                            style={{ background: 'var(--accent)' }}
                          >
                            再次打开 Google 授权页 ↗
                          </a>
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await copyToClipboard(geminiLoginSession.authUrl);
                              onNotify(
                                ok ? 'Google 授权链接已复制' : '复制失败，请右键「再次打开」复制链接'
                              );
                            }}
                            className="px-3 py-2 rounded-full font-medium cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            复制链接
                          </button>
                        </div>

                        {/* Fallback if browser blocked localhost callback */}
                        <div
                          className="pt-2 space-y-1.5"
                          style={{ borderTop: '1px solid var(--border)' }}
                        >
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            若浏览器跳转后无法访问 127.0.0.1，可把地址栏完整 URL 或 code 粘贴到此处手动完成：
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              value={geminiManualCode}
                              onChange={(e) => setGeminiManualCode(e.target.value)}
                              placeholder="http://127.0.0.1:xxxx/oauth2callback?code=..."
                              className="flex-1 px-2.5 py-1.5 rounded-xl font-mono-code text-[11px] focus:outline-none"
                              style={{
                                background: 'var(--surface-subtle)',
                                border: '1px solid var(--border)',
                              }}
                            />
                            <button
                              type="button"
                              disabled={geminiExchanging || !geminiManualCode.trim()}
                              onClick={submitManualGeminiCode}
                              className="px-3 py-1.5 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-40"
                              style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                            >
                              {geminiExchanging ? '换取中...' : '提交'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>,
          portalTarget
        )}

      {/* MODAL 2: ADD / EDIT ACCOUNT (All 9 Providers + Per-Account Proxy) */}
      {editingAcct &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
            onClick={() => setEditingAcct(null)}
          >
            <form
              onSubmit={handleSaveAccount}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-3xl shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <div
                className="shrink-0 px-6 py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <h3 className="text-base font-bold">配置监控账号 / 面板源</h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    支持 9 类真实上游协议与单账号独立代理（凭证仅存本机浏览器）
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingAcct(null)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-4 sm:p-6 space-y-4">
                {/* 9-Provider Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(PROVIDER_META).map(([key, info]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setEditingAcct((prev) => ({
                          ...prev,
                          provider: key,
                          config: {
                            ...prev.config,
                            ...(key === 'workbuddy' ? { realm: prev.config?.realm || 'cn' } : {}),
                            ...(key === 'magpie' && !prev.config?.baseUrl
                              ? { baseUrl: 'http://127.0.0.1:3425' }
                              : {}),
                            ...(key === 'gateway-balance' && !prev.config?.subtype
                              ? { subtype: 'deepseek' }
                              : {}),
                          },
                        }))
                      }
                      className="p-2.5 rounded-2xl text-left cursor-pointer transition"
                      style={{
                        background:
                          editingAcct.provider === key
                            ? `${info.color}16`
                            : 'var(--surface-subtle)',
                        border: `1px solid ${
                          editingAcct.provider === key ? info.color : 'transparent'
                        }`,
                      }}
                    >
                      <div className="font-bold flex items-center gap-1.5 truncate">
                        <span style={{ color: info.color }}>{info.icon}</span>
                        <span className="truncate">{info.label}</span>
                      </div>
                    </button>
                  ))}
                </div>

                <div className="text-[11px] px-1" style={{ color: 'var(--muted)' }}>
                  {PROVIDER_META[editingAcct.provider]?.desc}
                </div>

                {/* Smart Auto-Paste Box */}
                <div
                  className="p-3 rounded-2xl space-y-1.5"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <FileJson className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    <span>智能粘贴自动拆解（支持嵌套 auth.json / oauth_creds / .credentials.json）</span>
                  </div>
                  <textarea
                    rows={2}
                    value={smartPasteText}
                    onChange={(e) => applySmartPaste(e.target.value)}
                    placeholder="在此粘贴任意 JSON 凭证文件内容或 AIza... / gho_... Token，自动识别类型并填入下方表单"
                    className="w-full p-2 rounded-xl font-mono-code text-[11px] focus:outline-none resize-none"
                    style={{
                      background: 'var(--surface-solid)',
                      border: '1px solid var(--border)',
                    }}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1 font-medium">账号备注名称 *</label>
                    <input
                      required
                      value={editingAcct.name}
                      onChange={(e) =>
                        setEditingAcct({ ...editingAcct, name: e.target.value })
                      }
                      placeholder="例如：Gemini 美区主号 / WB-01"
                      className="w-full px-3 py-2 rounded-xl focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">备注标签</label>
                    <input
                      value={editingAcct.note || ''}
                      onChange={(e) =>
                        setEditingAcct({ ...editingAcct, note: e.target.value })
                      }
                      placeholder="选填"
                      className="w-full px-3 py-2 rounded-xl focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    />
                  </div>
                </div>

                {/* Provider Specific Fields */}
                {editingAcct.provider === 'workbuddy' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">所属区域（Realm）</span>
                      <div
                        className="inline-flex p-0.5 rounded-full"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        {[
                          { id: 'cn', label: '国内版 CN' },
                          { id: 'global', label: '国际版 Global' },
                        ].map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() =>
                              setEditingAcct({
                                ...editingAcct,
                                config: { ...editingAcct.config, realm: r.id },
                              })
                            }
                            className="px-3 py-1 rounded-full font-medium cursor-pointer"
                            style={
                              (editingAcct.config?.realm || 'cn') === r.id
                                ? { background: 'var(--fg)', color: 'var(--bg)' }
                                : { color: 'var(--muted)' }
                            }
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block mb-1 font-medium">Access Token *</label>
                      <div className="relative">
                        <input
                          type={showSecret ? 'text' : 'password'}
                          value={editingAcct.config?.accessToken || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, accessToken: e.target.value },
                            })
                          }
                          placeholder="WorkBuddy accessToken"
                          className="w-full pl-3 pr-9 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border-strong)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSecret((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 cursor-pointer"
                        >
                          {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block mb-1 font-medium">Refresh Token (自动续期)</label>
                        <input
                          type={showSecret ? 'text' : 'password'}
                          value={editingAcct.config?.refreshToken || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, refreshToken: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">UID (X-User-Id)</label>
                        <input
                          value={editingAcct.config?.uid || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, uid: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">Enterprise ID</label>
                        <input
                          value={editingAcct.config?.enterpriseId || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, enterpriseId: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {editingAcct.provider === 'wb-panel' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block mb-1 font-medium">
                        WorkBuddy-Manager 面板或 workbuddy2api 地址 *
                      </label>
                      <input
                        value={editingAcct.config?.baseUrl || ''}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, baseUrl: e.target.value },
                          })
                        }
                        placeholder="https://wb.example.com 或 http://127.0.0.1:8080/status"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium">面板管理员账号（如对接 Manager）</label>
                        <input
                          value={editingAcct.config?.username || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, username: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">面板管理员密码</label>
                        <input
                          type={showSecret ? 'text' : 'password'}
                          value={editingAcct.config?.password || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, password: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {editingAcct.provider === 'gemini-oauth' && (
                  <div className="space-y-3">
                    {/* Quick Auto-Redirect OAuth & Local CLI Import Strip */}
                    <div
                      className="p-3 rounded-2xl flex flex-wrap items-center justify-between gap-2"
                      style={{
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="font-bold" style={{ color: 'var(--fg)' }}>
                          不想手填 Token？支持浏览器自动跳转授权或一键读取本机凭证
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          若下方已填 Client ID，点击左侧按钮将直接打开 Google 登录并自动回调写入
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const cid = (
                              editingAcct.config?.clientId ||
                              prefs.googleClientId ||
                              ''
                            ).trim();
                            const csec = (
                              editingAcct.config?.clientSecret ||
                              prefs.googleClientSecret ||
                              ''
                            ).trim();
                            setEditingAcct(null);
                            setLoginModalTab('gemini');
                            setWbLoginOpen(true);
                            setGeminiLoginSession(null);
                            if (cid) {
                              startGeminiOAuthFlow({
                                clientIdOverride: cid,
                                clientSecretOverride: csec,
                              });
                            }
                          }}
                          className="px-3 py-1.5 rounded-full font-semibold text-white cursor-pointer transition hover:opacity-90"
                          style={{ background: 'var(--accent)' }}
                        >
                          🌐 浏览器跳转登录 ↗
                        </button>
                        <button
                          type="button"
                          onClick={() => handleImportLocalGeminiCli(true)}
                          disabled={geminiImportingLocal}
                          className="px-3 py-1.5 rounded-full font-semibold cursor-pointer"
                          style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
                        >
                          {geminiImportingLocal ? '读取中...' : '📂 读本机 CLI 凭证'}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block mb-1 font-medium">OAuth Access Token (ya29...)</label>
                      <input
                        type={showSecret ? 'text' : 'password'}
                        value={editingAcct.config?.accessToken || ''}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, accessToken: e.target.value },
                          })
                        }
                        placeholder="ya29....（若填了 Refresh Token 可自动续期）"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium">Refresh Token</label>
                        <input
                          type={showSecret ? 'text' : 'password'}
                          value={editingAcct.config?.refreshToken || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, refreshToken: e.target.value },
                            })
                          }
                          placeholder="1//0g..."
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">Project ID（留空自动发现）</label>
                        <input
                          value={editingAcct.config?.projectId || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, projectId: e.target.value },
                            })
                          }
                          placeholder="自动发现"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium">OAuth Client ID</label>
                        <input
                          value={editingAcct.config?.clientId || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, clientId: e.target.value },
                            })
                          }
                          placeholder="xxx.apps.googleusercontent.com"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium">OAuth Client Secret</label>
                        <input
                          type={showSecret ? 'text' : 'password'}
                          value={editingAcct.config?.clientSecret || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, clientSecret: e.target.value },
                            })
                          }
                          placeholder="GOCSPX-..."
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {editingAcct.provider === 'gemini-apikey' && (
                  <div>
                    <label className="block mb-1 font-medium">Gemini API Key (AIza...) *</label>
                    <input
                      type={showSecret ? 'text' : 'password'}
                      value={editingAcct.config?.apiKey || ''}
                      onChange={(e) =>
                        setEditingAcct({
                          ...editingAcct,
                          config: { ...editingAcct.config, apiKey: e.target.value },
                        })
                      }
                      placeholder="AIzaSy..."
                      className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>
                )}

                {['claude-oauth', 'codex-oauth', 'copilot'].includes(
                  editingAcct.provider
                ) && (
                  <div className="space-y-3">
                    <div>
                      <label className="block mb-1 font-medium">
                        {editingAcct.provider === 'claude-oauth'
                          ? 'Claude OAuth Access Token (sk-ant-oat01-...)'
                          : editingAcct.provider === 'codex-oauth'
                          ? 'ChatGPT / Codex Access Token'
                          : 'GitHub Copilot OAuth Token (gho_... / ghu_...)'}
                      </label>
                      <input
                        type={showSecret ? 'text' : 'password'}
                        value={editingAcct.config?.accessToken || ''}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, accessToken: e.target.value },
                          })
                        }
                        placeholder="粘贴 Token 或上方直接粘贴对应 CLI JSON 文件"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                    </div>
                    {editingAcct.provider === 'codex-oauth' && (
                      <div>
                        <label className="block mb-1 font-medium">
                          ChatGPT Account ID（Team/Enterprise 选填）
                        </label>
                        <input
                          value={editingAcct.config?.accountId || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, accountId: e.target.value },
                            })
                          }
                          placeholder="选填"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {editingAcct.provider === 'magpie' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 font-medium">Magpie 地址 *</label>
                      <input
                        value={editingAcct.config?.baseUrl || 'http://127.0.0.1:3425'}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, baseUrl: e.target.value },
                          })
                        }
                        placeholder="http://127.0.0.1:3425"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium">Bearer Token（选填）</label>
                      <input
                        type={showSecret ? 'text' : 'password'}
                        value={editingAcct.config?.apiKey || ''}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, apiKey: e.target.value },
                          })
                        }
                        placeholder="无鉴权留空"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                      />
                    </div>
                  </div>
                )}

                {editingAcct.provider === 'gateway-balance' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block mb-1 font-medium">余额平台类型</label>
                      <select
                        value={editingAcct.config?.subtype || 'deepseek'}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, subtype: e.target.value },
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                          color: 'var(--fg)',
                        }}
                      >
                        <option value="deepseek">DeepSeek 官方余额 (/user/balance)</option>
                        <option value="moonshot">Moonshot Kimi 余额 (/v1/users/me/balance)</option>
                        <option value="siliconflow">SiliconFlow 硅基流动 (/v1/user/info)</option>
                        <option value="openrouter">OpenRouter Key 限额 (/api/v1/key)</option>
                        <option value="newapi">OneAPI / NewAPI 中转站 (/v1/dashboard/billing)</option>
                        <option value="custom">自定义 JSON 状态 URL (兼容 credit.sh -json)</option>
                      </select>
                    </div>
                    {['newapi', 'custom'].includes(editingAcct.config?.subtype) && (
                      <div>
                        <label className="block mb-1 font-medium">端点 URL *</label>
                        <input
                          value={editingAcct.config?.baseUrl || ''}
                          onChange={(e) =>
                            setEditingAcct({
                              ...editingAcct,
                              config: { ...editingAcct.config, baseUrl: e.target.value },
                            })
                          }
                          placeholder="https://your-gateway.example.com"
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border-strong)',
                          }}
                        />
                      </div>
                    )}
                    <div>
                      <label className="block mb-1 font-medium">API Key</label>
                      <input
                        type={showSecret ? 'text' : 'password'}
                        value={editingAcct.config?.apiKey || ''}
                        onChange={(e) =>
                          setEditingAcct({
                            ...editingAcct,
                            config: { ...editingAcct.config, apiKey: e.target.value },
                          })
                        }
                        placeholder="sk-..."
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Feature 3: Custom Group Tags */}
                <div
                  className="pt-3 space-y-2"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <label className="block font-medium flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    <span>自定义分组标签（多选，支持按标签筛选与批量管理）</span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(
                      new Set([
                        ...PRESET_ACCOUNT_TAGS,
                        ...(Array.isArray(editingAcct.tags) ? editingAcct.tags : []),
                      ])
                    ).map((tag) => {
                      const active = (editingAcct.tags || []).includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            const prev = Array.isArray(editingAcct.tags)
                              ? editingAcct.tags
                              : [];
                            const next = active
                              ? prev.filter((t) => t !== tag)
                              : [...prev, tag];
                            setEditingAcct({ ...editingAcct, tags: next });
                          }}
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition"
                          style={
                            active
                              ? { background: 'var(--accent)', color: '#fff' }
                              : {
                                  background: 'var(--surface-subtle)',
                                  color: 'var(--muted)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          {active ? `✓ #${tag}` : `#${tag}`}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={editorTagInput}
                      onChange={(e) => setEditorTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = editorTagInput.trim().slice(0, 16);
                          if (!clean) return;
                          const prev = Array.isArray(editingAcct.tags)
                            ? editingAcct.tags
                            : [];
                          if (!prev.includes(clean)) {
                            setEditingAcct({ ...editingAcct, tags: [...prev, clean] });
                          }
                          setEditorTagInput('');
                        }
                      }}
                      placeholder="输入自定义标签后回车添加（如：高频写码 / 团队共用）"
                      className="flex-1 px-3 py-1.5 rounded-xl text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = editorTagInput.trim().slice(0, 16);
                        if (!clean) return;
                        const prev = Array.isArray(editingAcct.tags)
                          ? editingAcct.tags
                          : [];
                        if (!prev.includes(clean)) {
                          setEditingAcct({ ...editingAcct, tags: [...prev, clean] });
                        }
                        setEditorTagInput('');
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      添加标签
                    </button>
                  </div>
                </div>

                {/* Feature 4: Per-Account Quota Protection Threshold */}
                <div className="space-y-1.5">
                  <label className="block font-medium flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                    <span>单账号独立额度保护红线</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { val: 0, label: `跟随全局 (${prefs.warnThreshold}%)` },
                      { val: 5, label: '5%' },
                      { val: 10, label: '10%' },
                      { val: 15, label: '15%' },
                      { val: 20, label: '20%' },
                      { val: 30, label: '30%' },
                      { val: 50, label: '50%' },
                    ].map((opt) => {
                      const cur = Number(editingAcct.protectThreshold || 0);
                      const isSel = cur === opt.val;
                      return (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() =>
                            setEditingAcct({ ...editingAcct, protectThreshold: opt.val })
                          }
                          className="px-2.5 py-1 rounded-full text-[11px] font-mono-code font-semibold cursor-pointer transition"
                          style={
                            isSel
                              ? {
                                  background: opt.val > 0 ? '#D97706' : 'var(--fg)',
                                  color: opt.val > 0 ? '#fff' : 'var(--bg)',
                                }
                              : {
                                  background: 'var(--surface-subtle)',
                                  color: 'var(--muted)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    设定制订保护线后，任意配额池低于该比例将触发「🛡️ 触发保护」提醒，并自动移出智能最佳接力推荐队列。
                  </p>
                </div>

                {/* Per-Account Independent Outbound Proxy */}
                <div>
                  <label className="block mb-1 font-medium" style={{ color: 'var(--muted)' }}>
                    单账号独立出口代理（选填，留空则走全局代理或直连）
                  </label>
                  <input
                    value={editingAcct.config?.proxy || ''}
                    onChange={(e) =>
                      setEditingAcct({
                        ...editingAcct,
                        config: { ...editingAcct.config, proxy: e.target.value },
                      })
                    }
                    placeholder="http://127.0.0.1:7890 或 http://user:pass@ip:port"
                    className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  />
                </div>
              </div>

              <div
                className="shrink-0 px-6 py-3.5 flex items-center justify-end gap-2"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <button
                  type="button"
                  onClick={() => setEditingAcct(null)}
                  className="px-4 py-2 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-full font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent)' }}
                >
                  保存并探测
                </button>
              </div>
            </form>
          </div>,
          portalTarget
        )}

      {/* MODAL 3: BATCH FILE DROP + MULTI-LINE IMPORT */}
      {batchModalOpen &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
            onClick={() => setBatchModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-3xl p-6 space-y-4 shadow-2xl text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold">批量导入多账号（文件拖拽 / 文本解析）</h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    自动识别嵌套/扁平 WorkBuddy auth.json、Gemini oauth_creds、Claude .credentials、Codex auth.json
                  </p>
                </div>
                <button
                  onClick={() => setBatchModalOpen(false)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Multi-File Drop Zone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className="p-4 rounded-2xl border-2 border-dashed flex items-center justify-center gap-2.5 cursor-pointer transition hover:opacity-85"
                style={{
                  borderColor: 'var(--border-strong)',
                  background: 'var(--surface-subtle)',
                }}
              >
                <FolderUp className="w-5 h-5" style={{ color: 'var(--accent)' }} />
                <div>
                  <div className="font-bold">点击选择或拖入多个 .json 凭证文件（支持一次选 20+ 个）</div>
                  <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    例如直接把 WorkBuddy-Proxy/auths/*.json 或 oauth_creds.json 批量拖进来
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="font-medium">或粘贴 JSON / 逐行 Token（默认类型）：</span>
                <select
                  value={batchDefaultType}
                  onChange={(e) => setBatchDefaultType(e.target.value)}
                  className="px-2.5 py-1 rounded-full focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                    color: 'var(--fg)',
                  }}
                >
                  <option value="workbuddy">WorkBuddy</option>
                  <option value="gemini-oauth">Gemini OAuth</option>
                  <option value="claude-oauth">Claude OAuth</option>
                  <option value="codex-oauth">Codex OAuth</option>
                </select>
              </div>

              <textarea
                rows={7}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={`支持以下任一文本格式：\n1) WorkBuddy credit.sh -json 完整输出\n2) JSON 数组（支持嵌套/扁平结构）\n3) 逐行导入: 备注名|Token|UID(选填)  或  备注名|AIza...`}
                className="w-full p-3.5 rounded-2xl font-mono-code text-[11px] leading-relaxed focus:outline-none resize-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setBatchModalOpen(false)}
                  className="px-4 py-2 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  取消
                </button>
                <button
                  onClick={handleConfirmBatchImport}
                  disabled={!batchText.trim()}
                  className="px-5 py-2 rounded-full font-semibold text-white cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--accent)' }}
                >
                  解析文本导入
                </button>
              </div>
            </div>
          </div>,
          portalTarget
        )}

      {/* MODAL 4: SLIDE-OVER SECURITY LOCK, CLOUD SYNC, 24x7 SCHEDULER, WEBHOOKS & TIMELINE DRAWER */}
      {settingsDrawerOpen &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] flex justify-end bg-black/30 backdrop-blur-[2px]"
            onClick={() => setSettingsDrawerOpen(false)}
          >
            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[440px] h-full flex flex-col shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                borderLeft: '1px solid var(--border-strong)',
              }}
            >
              {/* Drawer Header */}
              <div
                className="shrink-0 px-5 pt-4 pb-3 space-y-3"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold">云同步、安全锁与 24h 后台巡检</h3>
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                      多设备自动漫游 · 公网密码保护 · 手机 Webhook 推送
                    </p>
                  </div>
                  <button
                    onClick={() => setSettingsDrawerOpen(false)}
                    className="p-1.5 rounded-full cursor-pointer"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* 3-Tab Switcher */}
                <div
                  className="grid grid-cols-3 p-0.5 rounded-full gap-0.5 text-[11px]"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  {[
                    { id: 'sync', label: '🔒 安全与同步' },
                    { id: 'scheduler', label: '🤖 24h 巡检' },
                    { id: 'events', label: `📜 日志 (${events.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setSettingsTab(tab.id)}
                      className="py-1.5 rounded-full font-semibold cursor-pointer transition"
                      style={
                        settingsTab === tab.id
                          ? { background: 'var(--fg)', color: 'var(--bg)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5 space-y-5">
                {settingsTab === 'sync' && (
                  <>
                    {/* Feature 1A: Access Password Lock */}
                    <div
                      className="p-4 rounded-2xl space-y-3"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: authStatus.locked
                          ? '1px solid rgba(16,185,129,0.28)'
                          : '1px solid rgba(245,158,11,0.28)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold flex items-center gap-1.5">
                          {authStatus.locked ? (
                            <Lock className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5 text-amber-500" />
                          )}
                          <span>公网访问密码锁</span>
                        </div>
                        <span
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                          style={
                            authStatus.locked
                              ? { background: 'rgba(16,185,129,0.14)', color: '#10B981' }
                              : { background: 'rgba(245,158,11,0.14)', color: '#D97706' }
                          }
                        >
                          {authStatus.locked ? '已保护' : '未设密码'}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                        {authStatus.locked
                          ? '已开启登录锁屏与全 API 鉴权（Session Cookie 有效 30 天），可在下方修改密码或立即锁屏。'
                          : '建议部署在公网 VPS 时立即设置访问密码，防止未授权访问你的账号池与代理接口。'}
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          value={newLockPass}
                          onChange={(e) => setNewLockPass(e.target.value)}
                          placeholder={authStatus.locked ? '输入新密码（≥4位）' : '设置解锁密码（≥4位）'}
                          className="flex-1 px-3 py-1.5 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-solid)',
                            border: '1px solid var(--border-strong)',
                          }}
                        />
                        <button
                          onClick={handleSetLockPassword}
                          disabled={authBusy || newLockPass.trim().length < 4}
                          className="px-3 py-1.5 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-40"
                          style={{ background: 'var(--accent)' }}
                        >
                          {authStatus.locked ? '更新密码' : '启用锁屏'}
                        </button>
                      </div>
                      {authStatus.locked && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            onClick={handleLogoutLock}
                            className="flex-1 py-1.5 rounded-xl font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                            style={{ background: 'var(--surface-solid)' }}
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>立即锁定退出</span>
                          </button>
                          {!authStatus.hasEnvPassword && (
                            <button
                              onClick={handleDisableLockPassword}
                              disabled={authBusy}
                              className="px-3 py-1.5 rounded-xl font-medium text-red-500 cursor-pointer"
                              style={{ background: 'rgba(239,68,68,0.1)' }}
                            >
                              关闭密码锁
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Feature 1B: Cloud Sync & Relay API Token */}
                    <div className="space-y-2.5">
                      <div className="font-bold flex items-center gap-1.5">
                        <Cloud className="w-3.5 h-3.5 text-emerald-500" />
                        <span>服务端云同步与接力 API</span>
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        账号池、标签、保护线与 AI 测联配置已自动持久化至 VPS 本地私有文件（600 权限），换浏览器或手机打开自动恢复。
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleForcePullCloud}
                          className="flex-1 py-2 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>从服务端拉取</span>
                        </button>
                        <button
                          onClick={handleForcePushCloud}
                          className="flex-1 py-2 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>强制推送云端</span>
                        </button>
                      </div>

                      {/* Programmatic Relay API Token */}
                      <div
                        className="p-3 rounded-2xl space-y-1.5"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[11px]">
                            只读接力 API Token (GET /api/relay/active)
                          </span>
                          <button
                            onClick={handleRotateApiToken}
                            className="text-[10px] hover:underline cursor-pointer"
                            style={{ color: 'var(--accent)' }}
                          >
                            重新生成
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <code
                            className="flex-1 px-2.5 py-1 rounded-lg font-mono-code text-[11px] truncate"
                            style={{ background: 'var(--surface-solid)' }}
                          >
                            {apiToken || '加载中...'}
                          </code>
                          {apiToken && (
                            <button
                              onClick={async () => {
                                const ok = await copyToClipboard(apiToken);
                                onNotify(ok ? '已复制接力 API Token' : '复制失败，请手动选中复制');
                              }}
                              className="p-1.5 rounded-lg cursor-pointer"
                              style={{ background: 'var(--surface-solid)' }}
                              title="复制 Token"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Global Outbound HTTP Proxy */}
                    <div className="space-y-2">
                      <div className="font-bold flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>全局出站 HTTP 代理</span>
                      </div>
                      <input
                        value={prefs.globalProxy || ''}
                        onChange={(e) =>
                          setPrefs((p) => ({ ...p, globalProxy: e.target.value }))
                        }
                        placeholder="例如 http://127.0.0.1:7890（留空为直连）"
                        className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {[
                          { label: 'Clash (7890)', val: 'http://127.0.0.1:7890' },
                          { label: 'Verge/Mihomo (7897)', val: 'http://127.0.0.1:7897' },
                          { label: 'v2rayN (10809)', val: 'http://127.0.0.1:10809' },
                          { label: '清空直连', val: '' },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setPrefs((p) => ({ ...p, globalProxy: preset.val }))
                            }
                            className="px-2.5 py-1 rounded-full cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Browser Desktop Notification */}
                    <div
                      className="p-3.5 rounded-2xl flex items-center justify-between gap-3"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                          <span>浏览器桌面弹窗通知</span>
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          网页打开时触发红线或限流弹出系统提醒
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(prefs.desktopNotify)}
                        onChange={async (e) => {
                          const next = e.target.checked;
                          if (next) {
                            if (typeof window !== 'undefined' && !window.isSecureContext) {
                              onNotify(
                                '当前为 HTTP 公网 IP，浏览器禁止桌面弹窗；请在「24h 巡检」配置 Telegram/飞书/Bark 推送'
                              );
                              return;
                            }
                            if (typeof Notification !== 'undefined') {
                              const perm = await Notification.requestPermission();
                              if (perm !== 'granted') {
                                onNotify('浏览器通知权限未开启');
                                return;
                              }
                            }
                          }
                          setPrefs((p) => ({ ...p, desktopNotify: next }));
                        }}
                        className="accent-[var(--accent)] cursor-pointer"
                      />
                    </div>

                    {/* Local Backup / CSV / Sanitized Export */}
                    <div className="space-y-2">
                      <div className="font-bold">导入导出与报表快照</div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={exportQuotaBackup}
                          className="flex-1 py-2 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--accent)' }}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>全量备份 (.json)</span>
                        </button>
                        <button
                          onClick={() => backupInputRef.current?.click()}
                          className="flex-1 py-2 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>从 JSON 恢复</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleExportCsv(false)}
                          className="flex-1 py-2 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                          <span>配额快照 (.csv)</span>
                        </button>
                        <button
                          onClick={handleBatchExportSanitizedJson}
                          className="flex-1 py-2 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <FileJson className="w-3.5 h-3.5" />
                          <span>脱敏快照 (.json)</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {settingsTab === 'scheduler' && (
                  <>
                    {/* Feature 2A: 24x7 VPS Background Quota Polling */}
                    <div
                      className="p-4 rounded-2xl space-y-3"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-bold flex items-center gap-1.5">
                            <Server className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                            <span>VPS 24×7 后台定时巡检</span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            关闭浏览器也持续采集消耗曲线并检测保护线/429
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(schedulerCfg.enabled)}
                          onChange={(e) =>
                            setSchedulerCfg((s) => ({ ...s, enabled: e.target.checked }))
                          }
                          className="accent-[var(--accent)] cursor-pointer w-4 h-4"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          巡检频率：
                        </span>
                        {[5, 15, 30, 60].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setSchedulerCfg((s) => ({ ...s, intervalMin: m }))}
                            className="px-2.5 py-1 rounded-full text-[11px] font-mono-code font-semibold cursor-pointer"
                            style={
                              Number(schedulerCfg.intervalMin) === m
                                ? { background: 'var(--fg)', color: 'var(--bg)' }
                                : { background: 'var(--surface-solid)', color: 'var(--muted)' }
                            }
                          >
                            {m} 分钟
                          </button>
                        ))}
                      </div>

                      {schedulerCfg.lastPollSummary && (
                        <div
                          className="text-[11px] font-mono-code px-2.5 py-1.5 rounded-xl"
                          style={{ background: 'var(--surface-solid)', color: 'var(--muted)' }}
                        >
                          上次巡检：{formatRelativeTime(schedulerCfg.lastPollAt, nowMs)} ·{' '}
                          {schedulerCfg.lastPollSummary}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRunServerScheduler('poll')}
                        disabled={schedulerBusy}
                        className="w-full py-1.5 rounded-xl font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        style={{ background: 'var(--surface-solid)' }}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${schedulerBusy ? 'animate-spin' : ''}`} />
                        <span>立即执行一次服务端巡检</span>
                      </button>
                    </div>

                    {/* Feature 2B: WorkBuddy Daily Auto Check-in */}
                    <div
                      className="p-4 rounded-2xl space-y-2.5"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-bold flex items-center gap-1.5">
                            <CalendarCheck className="w-3.5 h-3.5 text-emerald-500" />
                            <span>WorkBuddy 每日自动签到</span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            每天按北京时间自动签到全部国内版 WB 账号
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(schedulerCfg.autoCheckin)}
                          onChange={(e) =>
                            setSchedulerCfg((s) => ({ ...s, autoCheckin: e.target.checked }))
                          }
                          className="accent-[var(--accent)] cursor-pointer w-4 h-4"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            签到时间：
                          </span>
                          {[8, 9, 10, 12].map((hr) => (
                            <button
                              key={hr}
                              type="button"
                              onClick={() => setSchedulerCfg((s) => ({ ...s, checkinHour: hr }))}
                              className="px-2 py-0.5 rounded-full text-[11px] font-mono-code cursor-pointer"
                              style={
                                Number(schedulerCfg.checkinHour ?? 8) === hr
                                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                                  : { background: 'var(--surface-solid)', color: 'var(--muted)' }
                              }
                            >
                              {String(hr).padStart(2, '0')}:00
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRunServerScheduler('checkin')}
                          disabled={schedulerBusy}
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer"
                          style={{ background: 'var(--surface-solid)' }}
                        >
                          立即签到
                        </button>
                      </div>
                      {schedulerCfg.lastCheckinSummary && (
                        <div className="text-[11px] font-mono-code" style={{ color: 'var(--muted)' }}>
                          记录：{schedulerCfg.lastCheckinSummary}
                        </div>
                      )}
                    </div>

                    {/* Feature 2C: Multi-Channel Phone Alert Webhooks */}
                    <div className="space-y-3">
                      <div className="font-bold flex items-center gap-1.5">
                        <Send className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>手机告警推送通道（填哪几个推哪几个）</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          value={schedulerCfg.webhooks?.telegramBotToken || ''}
                          onChange={(e) =>
                            setSchedulerCfg((s) => ({
                              ...s,
                              webhooks: { ...s.webhooks, telegramBotToken: e.target.value },
                            }))
                          }
                          placeholder="Telegram Bot Token"
                          className="px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                        <input
                          value={schedulerCfg.webhooks?.telegramChatId || ''}
                          onChange={(e) =>
                            setSchedulerCfg((s) => ({
                              ...s,
                              webhooks: { ...s.webhooks, telegramChatId: e.target.value },
                            }))
                          }
                          placeholder="Telegram Chat ID"
                          className="px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      </div>

                      {[
                        { key: 'feishuUrl', placeholder: '飞书机器人 Webhook URL (https://open.feishu.cn/...)' },
                        { key: 'dingtalkUrl', placeholder: '钉钉机器人 Webhook URL (https://oapi.dingtalk.com/...)' },
                        { key: 'wecomUrl', placeholder: '企业微信机器人 Webhook URL' },
                        { key: 'barkUrl', placeholder: 'Bark iOS 推送地址 (https://api.day.app/你的Key)' },
                        { key: 'customUrl', placeholder: '自定义 JSON POST Webhook URL' },
                      ].map((field) => (
                        <input
                          key={field.key}
                          value={schedulerCfg.webhooks?.[field.key] || ''}
                          onChange={(e) =>
                            setSchedulerCfg((s) => ({
                              ...s,
                              webhooks: { ...s.webhooks, [field.key]: e.target.value },
                            }))
                          }
                          placeholder={field.placeholder}
                          className="w-full px-3 py-2 rounded-xl font-mono-code focus:outline-none"
                          style={{
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                          }}
                        />
                      ))}

                      {/* Trigger Conditions & Cooldown */}
                      <div
                        className="p-3 rounded-2xl space-y-2"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="flex flex-wrap gap-3 text-[11px]">
                          {[
                            { key: 'notifyProtected', label: '🛡️ 触发保护线' },
                            { key: 'notifyLow', label: '⚠️ 低额预警' },
                            { key: 'notifyError', label: '🚨 429/失效' },
                            { key: 'notifyExpiring', label: '🔥 7日临期积分' },
                          ].map((chk) => (
                            <label key={chk.key} className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={schedulerCfg.webhooks?.[chk.key] !== false}
                                onChange={(e) =>
                                  setSchedulerCfg((s) => ({
                                    ...s,
                                    webhooks: { ...s.webhooks, [chk.key]: e.target.checked },
                                  }))
                                }
                                className="accent-[var(--accent)]"
                              />
                              <span>{chk.label}</span>
                            </label>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span style={{ color: 'var(--muted)' }}>同类告警冷却防刷屏：</span>
                          {[30, 60, 180].map((cm) => (
                            <button
                              key={cm}
                              type="button"
                              onClick={() =>
                                setSchedulerCfg((s) => ({
                                  ...s,
                                  webhooks: { ...s.webhooks, cooldownMin: cm },
                                }))
                              }
                              className="px-2 py-0.5 rounded-full font-mono-code cursor-pointer"
                              style={
                                Number(schedulerCfg.webhooks?.cooldownMin || 60) === cm
                                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                                  : { background: 'var(--surface-solid)', color: 'var(--muted)' }
                              }
                            >
                              {cm}分钟
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSaveScheduler}
                          disabled={schedulerBusy}
                          className="flex-1 py-2 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-50"
                          style={{ background: 'var(--accent)' }}
                        >
                          {schedulerBusy ? '保存中...' : '保存巡检与推送配置'}
                        </button>
                        <button
                          type="button"
                          onClick={handleTestWebhookNotify}
                          disabled={schedulerBusy}
                          className="px-3.5 py-2 rounded-xl font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>测试推送</span>
                        </button>
                      </div>

                      {Array.isArray(testNotifyResults) && testNotifyResults.length > 0 && (
                        <div className="space-y-1">
                          {testNotifyResults.map((r, i) => (
                            <div
                              key={`${r.channel}-${i}`}
                              className="px-3 py-1.5 rounded-xl flex items-center justify-between text-[11px]"
                              style={{
                                background: r.ok
                                  ? 'rgba(16,185,129,0.12)'
                                  : 'rgba(239,68,68,0.12)',
                                color: r.ok ? '#10B981' : '#EF4444',
                              }}
                            >
                              <span className="font-semibold">{r.channel}</span>
                              <span className="font-mono-code">{r.message}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}

                {settingsTab === 'events' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">告警、巡检与续期/签到时间线 ({events.length})</span>
                      {events.length > 0 && (
                        <button
                          onClick={() => setEvents([])}
                          className="text-[11px] hover:underline cursor-pointer"
                          style={{ color: 'var(--muted)' }}
                        >
                          清空
                        </button>
                      )}
                    </div>

                    {events.length === 0 ? (
                      <div
                        className="py-8 text-center rounded-2xl"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                      >
                        暂无预警、自动巡检或续期记录
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {events.map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2.5 rounded-xl space-y-0.5"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="font-semibold"
                                style={{
                                  color:
                                    ev.level === 'error'
                                      ? '#EF4444'
                                      : ev.level === 'warn'
                                      ? '#D97706'
                                      : 'var(--fg)',
                                }}
                              >
                                {ev.title}
                              </span>
                              <span
                                className="font-mono-code text-[10px] shrink-0"
                                style={{ color: 'var(--muted)' }}
                              >
                                {formatRelativeTime(ev.ts, nowMs)}
                              </span>
                            </div>
                            {ev.detail && (
                              <div
                                className="text-[11px] font-mono-code break-all"
                                style={{ color: 'var(--muted)' }}
                              >
                                {ev.detail}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </div>,
          portalTarget
        )}

      {/* MODAL 5: UPGRADED QUOTA CAPSULE DETAIL PANEL & RAW JSON INSPECTOR */}
      {inspectAcct &&
        portalTarget &&
        createPortal(
          (() => {
            const liveAcct =
              accounts.find((x) => x.id === inspectAcct.id) || inspectAcct;
            const liveMeta = PROVIDER_META[liveAcct.provider] || PROVIDER_META.workbuddy;
            const liveSt = getEffectiveStatus(liveAcct, prefs.warnThreshold);
            const liveBuckets = liveAcct.lastResult?.buckets || [];
            const liveIsBusy = refreshingIds.has(liveAcct.id);
            const liveIdx = accounts.findIndex((x) => x.id === liveAcct.id);
            const nextAcct =
              accounts.length > 1
                ? accounts[(liveIdx + 1 + accounts.length) % accounts.length]
                : null;

            return (
              <div
                className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
                onClick={() => setInspectAcct(null)}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-3xl shadow-2xl overflow-hidden text-xs"
                  style={{
                    background: 'var(--surface-solid)',
                    color: 'var(--fg)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  {/* Crisp Account Header */}
                  <div
                    className="shrink-0 px-4 sm:px-6 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3"
                    style={{ borderBottom: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <span
                        className="w-9 h-9 rounded-2xl flex items-center justify-center text-sm font-bold shrink-0"
                        style={{
                          background: `${liveMeta.color}18`,
                          color: liveMeta.color,
                        }}
                      >
                        {liveMeta.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-base font-bold truncate">
                            {liveAcct.name}
                          </h3>
                          <SubscriptionBadge acct={liveAcct} />
                          <span
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                            style={{ background: liveSt.bg, color: liveSt.color }}
                          >
                            {liveSt.label}
                          </span>
                        </div>
                        <p
                          className="text-[11px] font-mono-code mt-0.5 truncate"
                          style={{ color: 'var(--muted)' }}
                        >
                          {liveAcct.lastResult?.message || '尚未拉取实时配额'}
                          {liveAcct.lastResult?.checkedAt
                            ? ` · ${formatRelativeTime(liveAcct.lastResult.checkedAt, nowMs)}`
                            : ''}
                          {liveAcct.lastResult?.ms
                            ? ` · ${liveAcct.lastResult.ms}ms`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleSetActiveAccount(liveAcct)}
                        className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85"
                        style={
                          liveAcct.id === effectiveActiveId
                            ? {
                                background: 'color-mix(in srgb, var(--accent) 14%, transparent)',
                                color: 'var(--accent)',
                              }
                            : { background: 'var(--surface-subtle)' }
                        }
                        title="设为当前活跃主力账号"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            liveAcct.id === effectiveActiveId
                              ? 'fill-amber-400 text-amber-500'
                              : ''
                          }`}
                        />
                        <span>{liveAcct.id === effectiveActiveId ? '当前主力' : '设为主力'}</span>
                      </button>
                      {hasCredentials(liveAcct) && (
                        <button
                          onClick={() => probeOneAccount(liveAcct)}
                          disabled={liveIsBusy}
                          className="px-3 py-1.5 rounded-full font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          style={{ background: 'var(--accent)', color: '#fff' }}
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${liveIsBusy ? 'animate-spin' : ''}`}
                          />
                          <span>{liveIsBusy ? '探测中...' : '刷新配额'}</span>
                        </button>
                      )}
                      {liveAcct.provider === 'workbuddy' &&
                        liveAcct.config?.refreshToken && (
                          <button
                            onClick={async () => {
                              const resp = await fetch('/api/quota-probe', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  provider: 'workbuddy',
                                  action: 'refresh',
                                  config: liveAcct.config,
                                  globalProxy: prefs.globalProxy,
                                }),
                              });
                              const r = await resp.json();
                              if (r.ok && r.refreshedWb) {
                                setAccounts((prev) =>
                                  prev.map((x) =>
                                    x.id === liveAcct.id
                                      ? { ...x, config: { ...x.config, ...r.refreshedWb } }
                                      : x
                                  )
                                );
                              }
                              onNotify(r.message || '已执行续期');
                            }}
                            className="px-3 py-1.5 rounded-full font-semibold cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            手动续期
                          </button>
                        )}
                      <button
                        onClick={() => setInspectAcct(null)}
                        className="p-1.5 rounded-full cursor-pointer"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Body: Clean Grouped Usage Rings + Collapsible Model/JSON Details */}
                  <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-6 space-y-4">
                    {liveBuckets.length > 0 ? (
                      <QuotaUsageList
                        buckets={liveBuckets}
                        provider={liveAcct.provider}
                        nowMs={nowMs}
                        warnThreshold={getEffectiveThreshold(liveAcct, prefs.warnThreshold)}
                        showHeader
                      />
                    ) : (
                      <div
                        className="py-8 rounded-2xl text-center space-y-2.5"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="font-semibold" style={{ color: 'var(--muted)' }}>
                          当前账号暂无细分配额数据
                        </div>
                        {hasCredentials(liveAcct) && (
                          <button
                            onClick={() => probeOneAccount(liveAcct)}
                            disabled={liveIsBusy}
                            className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
                            style={{ background: 'var(--accent)' }}
                          >
                            立即探测实时配额
                          </button>
                        )}
                      </div>
                    )}

                    {(liveAcct.lastResult?.modelBuckets || []).length > 0 && (
                      <details
                        className="rounded-2xl overflow-hidden"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <summary className="px-4 py-2.5 cursor-pointer select-none font-semibold text-xs">
                          展开底层各模型明细 ({liveAcct.lastResult.modelBuckets.length})
                        </summary>
                        <div className="px-4 pb-3 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono-code text-[11px]">
                          {liveAcct.lastResult.modelBuckets.map((mb) => (
                            <div
                              key={mb.id}
                              className="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2"
                              style={{ background: 'var(--surface-solid)' }}
                            >
                              <span className="truncate">{mb.modelId}</span>
                              <span className="shrink-0" style={{ color: 'var(--muted)' }}>
                                {mb.remainingPct}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}

                    {liveAcct.lastResult?.raw && (
                      <details
                        className="rounded-2xl overflow-hidden"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <summary className="px-4 py-2.5 flex items-center justify-between cursor-pointer select-none font-semibold">
                          <span>查看原始返回 JSON 报文</span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.preventDefault();
                              const ok = await copyToClipboard(liveAcct.lastResult.raw);
                              onNotify(ok ? '原始报文已复制' : '复制失败，请手动选中复制');
                            }}
                            className="px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 font-normal cursor-pointer"
                            style={{ background: 'var(--surface-solid)' }}
                          >
                            <Copy className="w-3 h-3" />
                            <span>复制 JSON</span>
                          </button>
                        </summary>
                        <pre
                          className="px-4 pb-4 pt-1 overflow-auto max-h-60 lumen-scroll font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                          style={{ color: 'var(--muted)' }}
                        >
                          {liveAcct.lastResult.raw}
                        </pre>
                      </details>
                    )}
                  </div>

                  {/* Bottom Account Switcher Bar (Inspired by Reference Screenshot) */}
                  {accounts.length > 1 && (
                    <div
                      className="shrink-0 px-6 py-3 flex flex-wrap items-center justify-between gap-2.5"
                      style={{
                        borderTop: '1px solid var(--border)',
                        background: 'var(--surface-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 overflow-x-auto lumen-scroll max-w-[75%] py-0.5">
                        {accounts.map((candidate) => {
                          const active = candidate.id === liveAcct.id;
                          const cSt = getEffectiveStatus(candidate, prefs.warnThreshold);
                          return (
                            <button
                              key={candidate.id}
                              onClick={() => setInspectAcct(candidate)}
                              className="px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition"
                              style={
                                active
                                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                                  : {
                                      background: 'var(--surface-solid)',
                                      color: 'var(--fg)',
                                      border: '1px solid var(--border)',
                                    }
                              }
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ background: cSt.color }}
                              />
                              <span className="max-w-[120px] truncate">{candidate.name}</span>
                            </button>
                          );
                        })}
                      </div>

                      {nextAcct && (
                        <button
                          onClick={() => setInspectAcct(nextAcct)}
                          className="px-3.5 py-1.5 rounded-xl font-semibold cursor-pointer shrink-0 transition hover:opacity-85"
                          style={{
                            background: 'var(--surface-solid)',
                            border: '1px solid var(--border-strong)',
                          }}
                        >
                          切换账号 →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })(),
          portalTarget
        )}
    </section>
  );
}
