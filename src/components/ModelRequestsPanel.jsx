import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Filter,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import LumenCard from './LumenCard';
import { copyToClipboard } from '../utils/clipboard';

function fmtCompact(num) {
  const n = Number(num || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(2)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

function fmtDuration(ms) {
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

function computeTtftStats(values) {
  const valid = values
    .map((v) => Number(v || 0))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const avg = valid.reduce((s, x) => s + x, 0) / valid.length;
  const p50 = valid[Math.floor(valid.length / 2)];
  return {
    count: valid.length,
    avg,
    p50,
    min: valid[0],
    max: valid[valid.length - 1],
  };
}

function fmtTimeStamp(isoStr) {
  if (!isoStr) return { time: '—', date: '' };
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return { time: String(isoStr).slice(11, 19), date: '' };
  const pad = (x) => String(x).padStart(2, '0');
  return {
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    date: `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
  };
}

function prettyMaybeJson(str) {
  if (!str) return '';
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch {
    return String(str);
  }
}

function getRowStatusBadge(row) {
  const status = Number(row.status || 0);
  if (row.err || row.error || status >= 400) {
    return {
      label: status >= 400 ? `HTTP ${status}` : 'ERROR',
      color: '#EF4444',
      bg: 'rgba(239,68,68,0.14)',
      isErr: true,
    };
  }
  if (row.canceled) {
    return {
      label: 'CANCELED',
      color: '#F59E0B',
      bg: 'rgba(245,158,11,0.14)',
      isErr: false,
    };
  }
  if (status >= 200 && status < 300) {
    return {
      label: `${status} OK`,
      color: '#10B981',
      bg: 'rgba(16,185,129,0.14)',
      isErr: false,
    };
  }
  // Local harness log (status === 0, source === 'log')
  return {
    label: row.source === 'log' ? 'LOCAL' : 'OK',
    color: '#6366F1',
    bg: 'rgba(99,102,241,0.13)',
    isErr: false,
  };
}

export default function ModelRequestsPanel({
  defaultBaseUrl = 'http://127.0.0.1:3425',
  globalProxy = '',
  onNotify,
}) {
  // Source: 'magpie' (all local/routed agent traffic) | 'local' (Antigravity plugin + workbench proxy)
  const [source, setSource] = useState(() => {
    try {
      return localStorage.getItem('lumen_telemetry_source_v1') === 'local'
        ? 'local'
        : 'magpie';
    } catch {
      return 'magpie';
    }
  });
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [period, setPeriod] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_req_period');
      if (['today', '7d', '30d', 'all'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return '30d';
  });
  const [limit, setLimit] = useState(() => {
    try {
      const saved = Number(sessionStorage.getItem('lumen_req_limit'));
      if ([30, 50, 100].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 50;
  });
  const [offset, setOffset] = useState(0);

  // Filters
  const [agentFilter, setAgentFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [onlyRetried, setOnlyRetried] = useState(false);

  // Auto-tail polling (0 | 3 | 5 | 10 sec), persisted in localStorage
  const [tailSec, setTailSec] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('lumen_req_tail_sec_v1'));
      if ([0, 3, 5, 10].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 0;
  });

  const updateTailSec = (nextSec) => {
    const safe = [0, 3, 5, 10].includes(Number(nextSec)) ? Number(nextSec) : 0;
    setTailSec(safe);
    try {
      localStorage.setItem('lumen_req_tail_sec_v1', String(safe));
    } catch {
      // ignore
    }
    if (safe > 0) {
      fetchRef.current?.({ silent: true, nextOffset: offset });
    }
  };

  // Data state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [magpieData, setMagpieData] = useState(null);
  const [localRows, setLocalRows] = useState([]);
  const [localSubSource, setLocalSubSource] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_req_subsource');
      if (['', 'antigravity', 'gemini-cli', 'gemini-oauth', 'claude-cli', 'proxy'].includes(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return '';
  }); // '' | 'antigravity' | 'gemini-cli' | 'gemini-oauth' | 'claude-cli' | 'proxy'
  const [localMeta, setLocalMeta] = useState({
    total: 0,
    allTotal: 0,
    antigravityCount: 0,
    geminiCliCount: 0,
    geminiOAuthCount: 0,
    claudeCliCount: 0,
    proxyCount: 0,
  });
  const [selectedRow, setSelectedRow] = useState(null);

  const fetchRef = useRef(null);
  const userPickedSourceRef = useRef(false);

  const switchSource = (nextSource, manual = false) => {
    if (manual) userPickedSourceRef.current = true;
    setError('');
    setSource(nextSource);
    try {
      localStorage.setItem('lumen_telemetry_source_v1', nextSource);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    try {
      sessionStorage.setItem('lumen_req_period', period);
      sessionStorage.setItem('lumen_req_limit', String(limit));
      sessionStorage.setItem('lumen_req_subsource', localSubSource);
    } catch {
      // ignore
    }
  }, [period, limit, localSubSource]);

  const loadMagpieRequests = async ({ silent = false, nextOffset = offset } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'magpie',
          action: 'magpie_requests',
          config: {
            baseUrl,
            period,
            limit,
            offset: nextOffset,
            agent: agentFilter,
            providerFilter,
            q: appliedQuery,
            failed: onlyErrors,
            retried: onlyRetried,
          },
          globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok || !res.data) {
        if (!userPickedSourceRef.current) {
          switchSource('local', false);
          return;
        }
        setError(res.message || '无法拉取 Magpie 模型请求记录');
        return;
      }
      setMagpieData(res.data);
    } catch (err) {
      if (!userPickedSourceRef.current) {
        switchSource('local', false);
        return;
      }
      setError(err?.message || String(err));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const loadLocalProxyRequests = async ({ silent = false, nextOffset = offset } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('limit', String(limit));
      qs.set('offset', String(nextOffset));
      if (localSubSource) qs.set('source', localSubSource);
      if (appliedQuery.trim()) qs.set('q', appliedQuery.trim());
      if (onlyErrors) qs.set('failed', '1');
      const resp = await fetch(`/api/ai-requests?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const json = await resp.json();
      const rows = Array.isArray(json?.rows) ? json.rows : [];
      setLocalRows(rows);
      setLocalMeta({
        total: Number(json?.total ?? rows.length),
        allTotal: Number(json?.allTotal ?? json?.total ?? rows.length),
        antigravityCount: Number(json?.antigravityCount ?? 0),
        geminiCliCount: Number(json?.geminiCliCount ?? 0),
        geminiOAuthCount: Number(json?.geminiOAuthCount ?? 0),
        claudeCliCount: Number(json?.claudeCliCount ?? 0),
        proxyCount: Number(json?.proxyCount ?? 0),
      });
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Preload persisted /api/ai-requests count on mount
  useEffect(() => {
    loadLocalProxyRequests({ silent: true, nextOffset: 0 });
  }, []);

  const refreshCurrent = (opts = {}) => {
    if (source === 'magpie') return loadMagpieRequests(opts);
    return loadLocalProxyRequests(opts);
  };
  fetchRef.current = refreshCurrent;

  useEffect(() => {
    setOffset(0);
    if (source === 'magpie') {
      loadMagpieRequests({ nextOffset: 0 });
    } else {
      loadLocalProxyRequests({ nextOffset: 0 });
    }
  }, [
    source,
    localSubSource,
    period,
    limit,
    agentFilter,
    providerFilter,
    appliedQuery,
    onlyErrors,
    onlyRetried,
  ]);

  useEffect(() => {
    if (offset <= 0) return;
    if (source === 'magpie') {
      loadMagpieRequests({ nextOffset: offset });
    } else {
      loadLocalProxyRequests({ nextOffset: offset });
    }
  }, [offset]);

  // Live auto-tail interval
  useEffect(() => {
    if (!tailSec || tailSec <= 0) return undefined;
    const id = setInterval(() => {
      fetchRef.current?.({ silent: true, nextOffset: offset });
    }, tailSec * 1000);
    return () => clearInterval(id);
  }, [tailSec, offset]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') setSelectedRow(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rawMagpieRows = Array.isArray(magpieData?.rows) ? magpieData.rows : [];
  // Magpie already filters failed=1 on the server (including 4xx/5xx/errors/timeouts)
  const filteredMagpieRows = rawMagpieRows;

  const filteredLocalRows = localRows;

  const totalMagpie = Number(magpieData?.total || 0);
  const totalLocal = Number(localMeta.total || 0);
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(totalMagpie / limit));
  const totalLocalPages = Math.max(1, Math.ceil(totalLocal / limit));

  const currentTtftStats =
    source === 'magpie'
      ? computeTtftStats(
          filteredMagpieRows.map((r) => r.ttft_ms || r.first_text_ms || 0)
        )
      : computeTtftStats(filteredLocalRows.map((r) => r.ttftMs || 0));
  const currentRowCount =
    source === 'magpie' ? filteredMagpieRows.length : filteredLocalRows.length;

  const agentOptions = Array.isArray(magpieData?.agents) ? magpieData.agents : [];
  const providerOptions = Array.isArray(magpieData?.providers)
    ? magpieData.providers.filter((p) => !p.deleted)
    : [];

  const portalTarget =
    typeof document !== 'undefined'
      ? document.getElementById('lumen-root') || document.body
      : null;

  return (
    <div className="space-y-4 text-xs">
      {/* Top Source Switcher + Live Tail + Refresh Controls */}
      <LumenCard
        className="rounded-2xl px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        lift={false}
      >
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div
            className="inline-flex flex-wrap max-w-full p-0.5 rounded-2xl sm:rounded-full"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <button
              onClick={() => switchSource('magpie', true)}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold cursor-pointer transition whitespace-nowrap"
              style={
                source === 'magpie'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              🐦 Magpie 请求流{totalMagpie > 0 ? ` (${totalMagpie.toLocaleString()})` : ''}
            </button>
            <button
              onClick={() => switchSource('local', true)}
              className="px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold cursor-pointer transition whitespace-nowrap"
              style={
                source === 'local'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              🚀 反重力 & 工作台 ({localMeta.allTotal.toLocaleString()})
            </button>
          </div>

          {source === 'magpie' && (
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') loadMagpieRequests({ nextOffset: 0 });
              }}
              placeholder="http://127.0.0.1:3425"
              className="px-3 py-1 rounded-full font-mono-code text-xs w-44 focus:outline-none hidden sm:block"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Live Auto-Tail 1-Click Segmented Capsule (Zero flaky native select, persisted) */}
          <div
            className="inline-flex items-center gap-1.5 pl-3 pr-1 py-0.5 rounded-full text-xs"
            style={{
              background: 'var(--surface-subtle)',
              border: tailSec > 0 ? '1px solid rgba(16,185,129,0.45)' : '1px solid var(--border)',
            }}
          >
            <Radio
              className={`w-3.5 h-3.5 shrink-0 ${tailSec > 0 ? 'animate-pulse text-emerald-500' : ''}`}
              style={tailSec > 0 ? undefined : { color: 'var(--muted)' }}
            />
            <span
              className="whitespace-nowrap"
              style={{ color: tailSec > 0 ? '#10B981' : 'var(--muted)' }}
            >
              实时追踪
            </span>
            <div className="inline-flex items-center gap-0.5">
              {[
                { v: 0, label: '关' },
                { v: 3, label: '3s' },
                { v: 5, label: '5s' },
                { v: 10, label: '10s' },
              ].map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => updateTailSec(opt.v)}
                  className="px-2 py-0.5 rounded-full font-mono-code font-semibold text-[11px] cursor-pointer transition whitespace-nowrap"
                  style={
                    tailSec === opt.v
                      ? opt.v > 0
                        ? { background: '#10B981', color: '#FFFFFF' }
                        : { background: 'var(--surface-solid)', color: 'var(--fg)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {source === 'local' && localMeta.allTotal > 0 && (
            <button
              onClick={async () => {
                const qs = localSubSource ? `?source=${encodeURIComponent(localSubSource)}` : '';
                await fetch(`/api/ai-requests${qs}`, {
                  method: 'DELETE',
                  credentials: 'same-origin',
                });
                loadLocalProxyRequests({ nextOffset: 0 });
                onNotify &&
                  onNotify(
                    localSubSource === 'antigravity'
                      ? '已清空反重力插件遥测记录'
                      : localSubSource === 'gemini-cli'
                      ? '已清空 Gemini CLI 请求记录'
                      : localSubSource === 'gemini-oauth'
                      ? '已清空 Gemini 额度池请求记录'
                      : localSubSource === 'claude-cli'
                      ? '已清空 Claude CLI 请求记录'
                      : localSubSource === 'proxy'
                      ? '已清空工作台 API 测联请求记录'
                      : '已清空所有本地与反重力请求记录'
                  );
              }}
              className="px-3 py-1.5 rounded-full inline-flex items-center gap-1 cursor-pointer hover:text-red-500"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          )}

          <button
            onClick={() => refreshCurrent({ nextOffset: offset })}
            disabled={loading}
            className="px-3.5 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>刷新</span>
          </button>
        </div>
      </LumenCard>

      {/* Filter Toolbar */}
      <LumenCard
        className="rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        lift={false}
      >
        <div className="flex flex-wrap items-center gap-2">
          {source === 'magpie' && (
            <>
              <div
                className="inline-flex p-0.5 rounded-full"
                style={{ background: 'var(--surface-subtle)' }}
              >
                {[
                  { id: 'today', label: '今日' },
                  { id: '7d', label: '7天' },
                  { id: '30d', label: '30天' },
                  { id: 'all', label: '全部' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setPeriod(p.id)}
                    className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
                    style={
                      period === p.id
                        ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <select
                value={agentFilter}
                onChange={(e) => setAgentFilter(e.target.value)}
                className="px-2.5 py-1 rounded-full focus:outline-none cursor-pointer"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  color: 'var(--fg)',
                }}
              >
                <option value="">全部客户端</option>
                {agentOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || a.id}
                  </option>
                ))}
              </select>

              <select
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
                className="px-2.5 py-1 rounded-full focus:outline-none cursor-pointer max-w-[160px]"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  color: 'var(--fg)',
                }}
              >
                <option value="">全部路由渠道</option>
                {providerOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || p.id}
                  </option>
                ))}
              </select>
            </>
          )}

          {source === 'local' && (
            <div
              className="inline-flex flex-wrap p-0.5 rounded-2xl sm:rounded-full gap-0.5"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {[
                { id: '', label: `全部 (${localMeta.allTotal.toLocaleString()})` },
                {
                  id: 'antigravity',
                  label: `🚀 反重力桌面端 (${localMeta.antigravityCount.toLocaleString()})`,
                },
                {
                  id: 'gemini-cli',
                  label: `✨ Gemini CLI (${localMeta.geminiCliCount.toLocaleString()})`,
                },
                {
                  id: 'gemini-oauth',
                  label: `✦ Gemini 额度池 (${localMeta.geminiOAuthCount.toLocaleString()})`,
                },
                ...(localMeta.claudeCliCount > 0 || localSubSource === 'claude-cli'
                  ? [
                      {
                        id: 'claude-cli',
                        label: `🤖 Claude CLI (${localMeta.claudeCliCount.toLocaleString()})`,
                      },
                    ]
                  : []),
                {
                  id: 'proxy',
                  label: `🔌 API 测联 (${localMeta.proxyCount.toLocaleString()})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id || 'all'}
                  onClick={() => setLocalSubSource(tab.id)}
                  className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition whitespace-nowrap"
                  style={
                    localSubSource === tab.id
                      ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={() => setOnlyErrors((v) => !v)}
            className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition"
            style={
              onlyErrors
                ? { background: 'rgba(239,68,68,0.16)', color: '#EF4444' }
                : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
            }
          >
            <AlertCircle className="w-3 h-3" />
            <span>仅看异常</span>
          </button>

          {source === 'magpie' && (
            <button
              onClick={() => setOnlyRetried((v) => !v)}
              className="px-2.5 py-1 rounded-full font-medium cursor-pointer transition"
              style={
                onlyRetried
                  ? { background: 'rgba(245,158,11,0.16)', color: '#D97706' }
                  : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
              }
            >
              仅看重试
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedQuery(searchInput.trim());
          }}
          className="flex items-center gap-1.5"
        >
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜模型 / Session / Host (回车)"
              className="pl-7 pr-7 py-1 rounded-full text-xs focus:outline-none w-52 sm:w-60"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
            {(searchInput || appliedQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setAppliedQuery('');
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-2.5 py-1 rounded-full font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <Filter className="w-3.5 h-3.5" />
          </button>
        </form>
      </LumenCard>

      {/* REQUEST STREAM TABLE */}
      {source === 'magpie' && error ? (
        <LumenCard className="rounded-3xl p-8 text-center space-y-2.5" lift={false}>
          <div className="text-sm font-bold text-red-500">未检测到 Magpie 日志接口</div>
          <p className="font-mono-code" style={{ color: 'var(--muted)' }}>
            {error}
          </p>
          <button
            onClick={() => switchSource('local', true)}
            className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            切换到「反重力 &amp; 工作台」查看已记录的请求 →
          </button>
        </LumenCard>
      ) : source === 'magpie' ? (
        <LumenCard className="rounded-3xl overflow-hidden" lift={false}>
          {currentTtftStats && (
            <div
              className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
              style={{
                background: 'var(--surface-subtle)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1 font-sans font-semibold">
                  <Zap className="w-3.5 h-3.5" style={{ color: '#F59E0B' }} />
                  <span>当前页首字耗时 (TTFT)：</span>
                </span>
                <span>
                  平均{' '}
                  <b style={{ color: getTtftColor(currentTtftStats.avg) }}>
                    {fmtDuration(currentTtftStats.avg)}
                  </b>
                </span>
                <span>
                  中位 P50{' '}
                  <b style={{ color: getTtftColor(currentTtftStats.p50) }}>
                    {fmtDuration(currentTtftStats.p50)}
                  </b>
                </span>
                <span style={{ color: 'var(--muted)' }}>
                  最快{' '}
                  <b style={{ color: '#10B981' }}>
                    {fmtDuration(currentTtftStats.min)}
                  </b>{' '}
                  · 最慢{' '}
                  <b style={{ color: getTtftColor(currentTtftStats.max) }}>
                    {fmtDuration(currentTtftStats.max)}
                  </b>
                </span>
              </div>
              <span style={{ color: 'var(--muted)' }}>
                有效采样 {currentTtftStats.count}/{currentRowCount} 条
              </span>
            </div>
          )}
          {/* Mobile Card List (< md) */}
          <div className="md:hidden divide-y" style={{ borderColor: 'var(--border)' }}>
            {filteredMagpieRows.length === 0 ? (
              <div className="py-10 px-4 text-center" style={{ color: 'var(--muted)' }}>
                {loading ? '正在加载请求记录...' : '当前筛选条件下暂无模型请求记录'}
              </div>
            ) : (
              filteredMagpieRows.map((row, idx) => {
                const badge = getRowStatusBadge(row);
                const ts = fmtTimeStamp(row.t);
                const inTok = Number(row.in || 0);
                const outTok = Number(row.out || 0);
                const cacheRead = Number(row.cache_read || 0);
                const cacheWriteTotal =
                  Number(row.cache_write || 0) + Number(row.cache_write_1h || 0);
                const totalIn = inTok + cacheRead + cacheWriteTotal;
                const hitPct =
                  totalIn > 0 && cacheRead > 0 ? Math.round((cacheRead / totalIn) * 100) : 0;
                const ttftVal = Number(row.ttft_ms || row.first_text_ms || 0);
                const flowMs = Number(row.flow_ms || 0);
                const decodeMs =
                  flowMs > 0 ? flowMs : Math.max(0, Number(row.ms || 0) - ttftVal);
                const tps =
                  outTok >= 5 && decodeMs >= 150
                    ? `${Math.round(outTok / (decodeMs / 1000))} tok/s`
                    : '';
                return (
                  <div
                    key={`m-${row.rid || row.route_id || row.t}-${idx}`}
                    onClick={() => setSelectedRow({ type: 'magpie', row })}
                    className="p-3.5 space-y-2 cursor-pointer active:opacity-80 transition"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded-md shrink-0"
                          style={{ background: badge.bg, color: badge.color }}
                        >
                          {badge.label}
                        </span>
                        <span className="font-semibold truncate">
                          {row.agentName || row.agent || 'Unknown'}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono-code shrink-0" style={{ color: 'var(--muted)' }}>
                        {ts.time}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code font-semibold text-xs truncate">
                        {row.served || row.model || '—'}
                      </span>
                      {typeof row.cost === 'number' && (
                        <span className="font-mono-code font-semibold text-[11px] shrink-0">
                          ${row.cost.toFixed(4)}
                        </span>
                      )}
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code"
                      style={{ color: 'var(--muted)' }}
                    >
                      <span>
                        {fmtCompact(inTok)} / <b style={{ color: 'var(--fg)' }}>{fmtCompact(outTok)}</b>
                        {cacheRead > 0 ? ` · 缓存 ${hitPct}%` : ''}
                      </span>
                      <span>
                        首字 <b style={{ color: getTtftColor(ttftVal) }}>{fmtDuration(ttftVal)}</b>
                      </span>
                      <span>
                        耗时 <b style={{ color: 'var(--fg)' }}>{fmtDuration(row.ms)}</b>
                        {tps ? ` (${tps})` : ''}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto max-h-[calc(100dvh-428px)] min-h-[320px] lumen-scroll">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10">
                <tr
                  className="text-[11px]"
                  style={{
                    background: 'var(--surface-subtle)',
                    color: 'var(--muted)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <th className="py-2.5 px-4 font-semibold">时间 &amp; 状态</th>
                  <th className="py-2.5 px-3 font-semibold">客户端 &amp; 路由渠道</th>
                  <th className="py-2.5 px-3 font-semibold">模型 &amp; 协议</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Token (入/出/缓存)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">首字耗时</th>
                  <th className="py-2.5 px-3 font-semibold text-right">总耗时 / 速度</th>
                  <th className="py-2.5 px-4 font-semibold text-right">费用</th>
                </tr>
              </thead>
              <tbody>
                {filteredMagpieRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-10 text-center"
                      style={{ color: 'var(--muted)' }}
                    >
                      {loading ? '正在加载请求记录...' : '当前筛选条件下暂无模型请求记录'}
                    </td>
                  </tr>
                ) : (
                  filteredMagpieRows.map((row, idx) => {
                    const badge = getRowStatusBadge(row);
                    const ts = fmtTimeStamp(row.t);
                    const inTok = Number(row.in || 0);
                    const outTok = Number(row.out || 0);
                    const cacheRead = Number(row.cache_read || 0);
                    const cacheWriteTotal =
                      Number(row.cache_write || 0) + Number(row.cache_write_1h || 0);
                    const totalIn = inTok + cacheRead + cacheWriteTotal;
                    const hitPct =
                      totalIn > 0 && cacheRead > 0
                        ? Math.round((cacheRead / totalIn) * 100)
                        : 0;
                    const ttftVal = Number(row.ttft_ms || row.first_text_ms || 0);
                    const firstTextVal = Number(row.first_text_ms || 0);
                    const showFirstTextSub =
                      firstTextVal > 0 &&
                      Number(row.ttft_ms || 0) > 0 &&
                      Math.abs(firstTextVal - Number(row.ttft_ms)) > 150;
                    const flowMs = Number(row.flow_ms || 0);
                    const decodeMs =
                      flowMs > 0
                        ? flowMs
                        : Math.max(0, Number(row.ms || 0) - ttftVal);
                    const tps =
                      outTok >= 5 && decodeMs >= 150
                        ? `${Math.round(outTok / (decodeMs / 1000))} tok/s`
                        : '';
                    const isRetried =
                      Number(row.tries || 0) > 1 ||
                      Number(row.retried_ms || 0) > 0 ||
                      Boolean(row.retried);

                    return (
                      <tr
                        key={`${row.rid || row.route_id || row.t}-${idx}`}
                        onClick={() => setSelectedRow({ type: 'magpie', row })}
                        className="cursor-pointer transition hover:opacity-90"
                        style={{ borderBottom: '1px solid var(--border)' }}
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded-md"
                              style={{ background: badge.bg, color: badge.color }}
                            >
                              {badge.label}
                            </span>
                            <span className="font-mono-code font-medium">
                              {ts.time}
                            </span>
                          </div>
                          <div
                            className="text-[10px] font-mono-code mt-0.5 flex items-center gap-1.5"
                            style={{ color: 'var(--muted)' }}
                          >
                            <span>{ts.date}</span>
                            {row.stop && (
                              <span
                                className="px-1 rounded"
                                style={{ background: 'var(--surface-subtle)' }}
                              >
                                {row.stop}
                              </span>
                            )}
                            {isRetried && (
                              <span
                                className="px-1 rounded font-semibold"
                                style={{
                                  background: 'rgba(245,158,11,0.14)',
                                  color: '#D97706',
                                }}
                              >
                                重试{Number(row.tries || 0) > 1 ? ` ×${row.tries}` : ''}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="font-semibold truncate max-w-[180px]">
                            {row.agentName || row.agent || 'Unknown'}
                          </div>
                          <div
                            className="text-[11px] font-mono-code truncate max-w-[200px]"
                            style={{ color: 'var(--muted)' }}
                          >
                            {row.providerName || row.provider}
                            {row.account
                              ? ` · ${row.account}`
                              : row.host
                              ? ` · ${row.host}`
                              : ''}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 font-mono-code font-semibold">
                            <span className="truncate max-w-[220px]">
                              {row.served || row.model || '—'}
                            </span>
                            {row.effort && (
                              <span
                                className="text-[10px] font-normal px-1.5 py-0.2 rounded shrink-0"
                                style={{
                                  background: 'var(--accent-soft)',
                                  color: 'var(--accent)',
                                }}
                              >
                                {row.effort}
                              </span>
                            )}
                          </div>
                          <div
                            className="text-[10px] font-mono-code truncate max-w-[250px] mt-0.5"
                            style={{ color: 'var(--muted)' }}
                          >
                            {row.ep || (row.session ? `session: ${row.session.slice(0, 12)}…` : row.req || '')}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          <div>
                            <span>{fmtCompact(inTok)}</span>
                            <span style={{ color: 'var(--muted)' }}> / </span>
                            <span className="font-semibold">{fmtCompact(outTok)}</span>
                          </div>
                          {cacheRead > 0 && (
                            <div className="text-[10px]" style={{ color: '#0EA5E9' }}>
                              缓存 {fmtCompact(cacheRead)} ({hitPct}%)
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          <div
                            className="font-bold"
                            style={{ color: getTtftColor(ttftVal) }}
                            title="首字耗时 (Time To First Token)"
                          >
                            {fmtDuration(ttftVal)}
                          </div>
                          {showFirstTextSub && (
                            <div
                              className="text-[10px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              正文 {fmtDuration(firstTextVal)}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          <div className="font-semibold">
                            {fmtDuration(row.ms)}
                          </div>
                          {tps && (
                            <div
                              className="text-[10px]"
                              style={{ color: '#10B981' }}
                            >
                              {tps}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono-code whitespace-nowrap">
                          <div className="font-semibold">
                            {typeof row.cost === 'number'
                              ? `$${row.cost.toFixed(4)}`
                              : '—'}
                          </div>
                          {row.credits > 0 && (
                            <div
                              className="text-[10px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              {Number(row.credits).toFixed(2)} cr
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div
            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            style={{
              borderTop: '1px solid var(--border)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div className="flex items-center gap-2 font-mono-code" style={{ color: 'var(--muted)' }}>
              <span>
                共 {totalMagpie.toLocaleString()} 条请求 · 第 {currentPage} / {totalPages} 页
              </span>
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="px-2 py-0.5 rounded-full focus:outline-none cursor-pointer"
                style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
              >
                <option value={30}>30 / 页</option>
                <option value={50}>50 / 页</option>
                <option value={100}>100 / 页</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                disabled={offset <= 0}
                onClick={() => setOffset((o) => Math.max(0, o - limit))}
                className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--surface-solid)' }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>上一页</span>
              </button>
              <button
                disabled={offset + limit >= totalMagpie}
                onClick={() => setOffset((o) => o + limit)}
                className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--surface-solid)' }}
              >
                <span>下一页</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </LumenCard>
      ) : (
        /* LOCAL WORKBENCH /api/ai-proxy REQUEST INSPECTOR TABLE */
        <LumenCard className="rounded-3xl overflow-hidden" lift={false}>
          {currentTtftStats && (
            <div
              className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
              style={{
                background: 'var(--surface-subtle)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1 font-sans font-semibold">
                  <Zap className="w-3.5 h-3.5" style={{ color: '#F59E0B' }} />
                  <span>工作台实测首字耗时 (TTFT)：</span>
                </span>
                <span>
                  平均{' '}
                  <b style={{ color: getTtftColor(currentTtftStats.avg) }}>
                    {fmtDuration(currentTtftStats.avg)}
                  </b>
                </span>
                <span style={{ color: 'var(--muted)' }}>
                  最快{' '}
                  <b style={{ color: '#10B981' }}>
                    {fmtDuration(currentTtftStats.min)}
                  </b>{' '}
                  · 最慢{' '}
                  <b style={{ color: getTtftColor(currentTtftStats.max) }}>
                    {fmtDuration(currentTtftStats.max)}
                  </b>
                </span>
              </div>
              <span style={{ color: 'var(--muted)' }}>
                本页 {currentRowCount} 条 · 共 {totalLocal.toLocaleString()} 条记录
              </span>
            </div>
          )}
          {/* Mobile Card List (< md) */}
          <div className="md:hidden divide-y" style={{ borderColor: 'var(--border)' }}>
            {filteredLocalRows.length === 0 ? (
              <div className="py-10 px-4 text-center" style={{ color: 'var(--muted)' }}>
                暂无反重力插件或工作台代理请求记录 —— 启用反重力统计插件或在「🤖 AI 测联」发起测连通、Ping、竞速或对话后将自动持久化记录于此
              </div>
            ) : (
              filteredLocalRows.map((row) => {
                const ts = fmtTimeStamp(row.t);
                const rowSrc = row.source || 'proxy';
                const isAg = rowSrc === 'antigravity';
                const isGemCli = rowSrc === 'gemini-cli';
                const isGemOAuth = rowSrc === 'gemini-oauth';
                const isClaudeCli = rowSrc === 'claude-cli';
                const srcBadge = isAg
                  ? { label: '🚀 反重力', bg: 'var(--accent-soft)', color: 'var(--accent)' }
                  : isGemCli
                  ? { label: '✨ Gemini CLI', bg: 'rgba(37,99,235,0.14)', color: '#2563EB' }
                  : isGemOAuth
                  ? { label: '✦ Gemini 额度', bg: 'rgba(99,102,241,0.14)', color: '#6366F1' }
                  : isClaudeCli
                  ? { label: '🤖 Claude CLI', bg: 'rgba(217,119,6,0.14)', color: '#D97706' }
                  : { label: row.method || 'POST', bg: 'var(--surface-subtle)', color: 'var(--fg)' };
                const inTok = Number(row.inputTokens || 0);
                const outTok = Number(row.outputTokens || 0);
                const cacheTok = Number(row.cacheReadTokens || 0);
                const hitPct =
                  inTok + cacheTok > 0 ? Math.round((cacheTok / (inTok + cacheTok)) * 100) : 0;
                const localTps =
                  row.decodeMs > 0 && outTok > 0
                    ? `${(outTok / (row.decodeMs / 1000)).toFixed(1)} tok/s`
                    : null;
                const toolsList = Array.isArray(row.tools) ? row.tools : [];
                const targetLabel =
                  isAg || isGemCli || isClaudeCli
                    ? row.workspace || row.host || '默认'
                    : isGemOAuth
                    ? row.workspace || row.host || 'Gemini 额度池'
                    : row.url || '';

                return (
                  <div
                    key={`ml-${row.id}`}
                    onClick={() => setSelectedRow({ type: 'local', row })}
                    className="p-3.5 space-y-1.5 cursor-pointer active:opacity-80 transition"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded-md shrink-0"
                          style={{
                            background: row.ok
                              ? 'rgba(16,185,129,0.14)'
                              : 'rgba(239,68,68,0.14)',
                            color: row.ok ? '#10B981' : '#EF4444',
                          }}
                        >
                          {isAg ? (row.ok ? 'DONE' : 'ERR') : row.status}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold shrink-0"
                          style={{ background: srcBadge.bg, color: srcBadge.color }}
                        >
                          {srcBadge.label}
                        </span>
                        {targetLabel && (
                          <span className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                            {targetLabel}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono-code shrink-0" style={{ color: 'var(--muted)' }}>
                        {ts.time}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code font-semibold text-xs truncate">
                        {row.model || '—'}
                      </span>
                      {toolsList.length > 0 && (
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-code shrink-0"
                          style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                        >
                          🔧 {toolsList[0]}
                          {toolsList.length > 1 ? ` +${toolsList.length - 1}` : ''}
                        </span>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-code"
                      style={{ color: 'var(--muted)' }}
                    >
                      {(inTok > 0 || outTok > 0 || cacheTok > 0) && (
                        <span>
                          {fmtCompact(inTok)} / <b style={{ color: 'var(--fg)' }}>{fmtCompact(outTok)}</b>
                        </span>
                      )}
                      {isAg ? (
                        inTok + cacheTok > 0 && (
                          <span>
                            缓存{' '}
                            <b
                              style={{
                                color:
                                  hitPct >= 80
                                    ? '#10B981'
                                    : hitPct >= 40
                                    ? '#0EA5E9'
                                    : '#F59E0B',
                              }}
                            >
                              {hitPct}%
                            </b>
                          </span>
                        )
                      ) : (
                        row.ttftMs > 0 && (
                          <span>
                            首字 <b style={{ color: getTtftColor(row.ttftMs) }}>{fmtDuration(row.ttftMs)}</b>
                          </span>
                        )
                      )}
                      <span>
                        耗时 <b style={{ color: 'var(--fg)' }}>{fmtDuration(row.ms)}</b>
                        {localTps ? ` (${localTps})` : ''}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto max-h-[calc(100dvh-428px)] min-h-[320px] lumen-scroll">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10">
                <tr
                  className="text-[11px]"
                  style={{
                    background: 'var(--surface-subtle)',
                    color: 'var(--muted)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <th className="py-2.5 px-4 font-semibold">时间 &amp; 状态</th>
                  <th className="py-2.5 px-3 font-semibold">来源 &amp; 模型</th>
                  <th className="py-2.5 px-3 font-semibold">会话 / 目标</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Token (入/出)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    {localSubSource === 'antigravity'
                      ? '缓存命中率'
                      : ['proxy', 'gemini-oauth', 'gemini-cli', 'claude-cli'].includes(localSubSource)
                      ? '首字耗时 (TTFT)'
                      : '首字 / 命中率'}
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">总耗时 / 速度</th>
                  <th className="py-2.5 px-4 font-semibold text-right">工具 / 体积</th>
                </tr>
              </thead>
              <tbody>
                {filteredLocalRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="py-10 text-center"
                      style={{ color: 'var(--muted)' }}
                    >
                      暂无反重力插件或工作台代理请求记录 —— 启用反重力统计插件或在「🤖 AI 测联」发起测连通、Ping、竞速或对话后将自动持久化记录于此
                    </td>
                  </tr>
                ) : (
                  filteredLocalRows.map((row) => {
                    const ts = fmtTimeStamp(row.t);
                    const rowSrc = row.source || 'proxy';
                    const isAg = rowSrc === 'antigravity';
                    const isGemCli = rowSrc === 'gemini-cli';
                    const isGemOAuth = rowSrc === 'gemini-oauth';
                    const isClaudeCli = rowSrc === 'claude-cli';
                    const srcBadge = isAg
                      ? { label: '🚀 反重力', bg: 'var(--accent-soft)', color: 'var(--accent)' }
                      : isGemCli
                      ? { label: '✨ Gemini CLI', bg: 'rgba(37,99,235,0.14)', color: '#2563EB' }
                      : isGemOAuth
                      ? { label: '✦ Gemini 额度', bg: 'rgba(99,102,241,0.14)', color: '#6366F1' }
                      : isClaudeCli
                      ? { label: '🤖 Claude CLI', bg: 'rgba(217,119,6,0.14)', color: '#D97706' }
                      : { label: row.method || 'POST', bg: 'var(--surface-subtle)', color: 'var(--fg)' };
                    const inTok = Number(row.inputTokens || 0);
                    const outTok = Number(row.outputTokens || 0);
                    const cacheTok = Number(row.cacheReadTokens || 0);
                    const hitPct =
                      inTok + cacheTok > 0
                        ? Math.round((cacheTok / (inTok + cacheTok)) * 100)
                        : 0;
                    const localTps =
                      row.decodeMs > 0 && outTok > 0
                        ? `${(outTok / (row.decodeMs / 1000)).toFixed(1)} tok/s`
                        : null;
                    const toolsList = Array.isArray(row.tools) ? row.tools : [];
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedRow({ type: 'local', row })}
                        className="cursor-pointer transition hover:opacity-90"
                        style={{ borderBottom: '1px solid var(--border)' }}
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-[10px] font-mono-code font-bold px-1.5 py-0.5 rounded-md"
                              style={{
                                background: row.ok
                                  ? 'rgba(16,185,129,0.14)'
                                  : 'rgba(239,68,68,0.14)',
                                color: row.ok ? '#10B981' : '#EF4444',
                              }}
                            >
                              {isAg ? (row.ok ? 'DONE' : 'ERR') : row.status}
                            </span>
                            <div>
                              <div className="font-mono-code">{ts.time}</div>
                              <div
                                className="text-[10px] font-mono-code"
                                style={{ color: 'var(--muted)' }}
                              >
                                {ts.date}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-code">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold shrink-0"
                              style={{
                                background: srcBadge.bg,
                                color: srcBadge.color,
                              }}
                            >
                              {srcBadge.label}
                            </span>
                            <span className="font-semibold truncate max-w-[200px]">
                              {row.model}
                            </span>
                          </div>
                        </td>
                        <td
                          className="py-2.5 px-3 font-mono-code text-[11px] max-w-[260px]"
                          style={{ color: 'var(--muted)' }}
                        >
                          {isAg || isGemCli || isClaudeCli ? (
                            <div className="truncate">
                              <span style={{ color: 'var(--fg)' }}>
                                {row.workspace || row.host || '默认'}
                              </span>
                              {row.session && (
                                <span className="ml-1.5 opacity-75">
                                  #{row.session.slice(0, 8)}
                                  {row.stepIndex !== undefined ? `·s${row.stepIndex}` : ''}
                                </span>
                              )}
                            </div>
                          ) : isGemOAuth ? (
                            <div className="truncate" style={{ color: 'var(--fg)' }}>
                              {row.workspace || row.host || 'Gemini 额度池'}
                            </div>
                          ) : (
                            <div className="truncate">{row.url}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          {inTok > 0 || outTok > 0 || cacheTok > 0 ? (
                            <div>
                              <span>{fmtCompact(inTok)}</span>
                              <span style={{ color: 'var(--muted)' }}> / </span>
                              <span className="font-semibold">{fmtCompact(outTok)}</span>
                            </div>
                          ) : (
                            <span style={{ color: 'var(--muted)' }}>—</span>
                          )}
                          {isAg ? (
                            inTok + outTok + cacheTok > 0 && (
                              <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                                合计 {fmtCompact(inTok + outTok + cacheTok)}
                              </div>
                            )
                          ) : (
                            cacheTok > 0 && (
                              <div className="text-[10px]" style={{ color: '#0EA5E9' }}>
                                缓存 {fmtCompact(cacheTok)} ({hitPct}%)
                              </div>
                            )
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          {isAg ? (
                            <>
                              <div
                                className="font-bold"
                                style={{
                                  color:
                                    inTok + cacheTok <= 0 || cacheTok <= 0
                                      ? 'var(--muted)'
                                      : hitPct >= 80
                                      ? '#10B981'
                                      : hitPct >= 40
                                      ? '#0EA5E9'
                                      : '#F59E0B',
                                }}
                                title={`缓存读取 ${cacheTok.toLocaleString()} / 总输入 ${(
                                  inTok + cacheTok
                                ).toLocaleString()}`}
                              >
                                {inTok + cacheTok > 0
                                  ? `${((cacheTok / (inTok + cacheTok)) * 100).toFixed(1)}%`
                                  : '—'}
                              </div>
                              <div
                                className="text-[10px]"
                                style={{ color: cacheTok > 0 ? '#0EA5E9' : 'var(--muted)' }}
                              >
                                {cacheTok > 0 ? `缓存 ${fmtCompact(cacheTok)}` : '无缓存'}
                              </div>
                            </>
                          ) : (
                            <>
                              <div
                                className="font-bold"
                                style={{ color: getTtftColor(row.ttftMs) }}
                              >
                                {fmtDuration(row.ttftMs)}
                              </div>
                              <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                                {row.isStream ? '流式首字' : '整包响应'}
                              </div>
                            </>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          <div className="font-semibold">{fmtDuration(row.ms)}</div>
                          {localTps && (
                            <div className="text-[10px]" style={{ color: '#10B981' }}>
                              {localTps}
                            </div>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-4 text-right font-mono-code whitespace-nowrap"
                          style={{ color: 'var(--muted)' }}
                        >
                          {isAg || ((isGemCli || isClaudeCli) && toolsList.length > 0) ? (
                            toolsList.length > 0 ? (
                              <span
                                className="px-2 py-0.5 rounded-full text-[10px]"
                                style={{
                                  background: 'var(--surface-subtle)',
                                  color: 'var(--fg)',
                                }}
                                title={toolsList.join(', ')}
                              >
                                🔧 {toolsList[0]}
                                {toolsList.length > 1 ? ` +${toolsList.length - 1}` : ''}
                              </span>
                            ) : (
                              <span className="text-[10px]">纯回复</span>
                            )
                          ) : (
                            <>↑{fmtBytes(row.reqBytes)} / ↓{fmtBytes(row.respBytes)}</>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Local / Antigravity Pagination Footer */}
          <div
            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            style={{
              borderTop: '1px solid var(--border)',
              background: 'var(--surface-subtle)',
            }}
          >
            <div
              className="flex items-center gap-2 font-mono-code"
              style={{ color: 'var(--muted)' }}
            >
              <span>
                共 {totalLocal.toLocaleString()} 条记录 · 第 {currentPage} / {totalLocalPages} 页
              </span>
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="px-2 py-0.5 rounded-full focus:outline-none cursor-pointer"
                style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
              >
                <option value={30}>30 / 页</option>
                <option value={50}>50 / 页</option>
                <option value={100}>100 / 页</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                disabled={offset <= 0}
                onClick={() => setOffset((o) => Math.max(0, o - limit))}
                className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--surface-solid)' }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>上一页</span>
              </button>
              <button
                disabled={offset + limit >= totalLocal}
                onClick={() => setOffset((o) => o + limit)}
                className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--surface-solid)' }}
              >
                <span>下一页</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </LumenCard>
      )}

      {/* SLIDE-OVER REQUEST TRACE INSPECTOR DRAWER (Portaled cleanly above header & dock) */}
      {selectedRow &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] flex justify-end bg-black/30 backdrop-blur-[2px]"
            onClick={() => setSelectedRow(null)}
          >
            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[540px] h-full flex flex-col shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                borderLeft: '1px solid var(--border-strong)',
              }}
            >
              <div
                className="shrink-0 px-5 py-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                    <h3 className="text-sm font-bold truncate">
                      {selectedRow.row.served || selectedRow.row.model || '模型请求详情'}
                    </h3>
                  </div>
                  <div
                    className="text-[11px] font-mono-code truncate mt-0.5"
                    style={{ color: 'var(--muted)' }}
                  >
                    {selectedRow.row.t}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedRow(null)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5 space-y-4">
                {selectedRow.type === 'magpie' ? (
                  <>
                    {/* Timing Waterfall Bar */}
                    {selectedRow.row.ms > 0 && (
                      <div
                        className="p-3.5 rounded-2xl space-y-2"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                            <span>请求耗时瀑布</span>
                          </span>
                          <span className="font-mono-code">
                            总计 {fmtDuration(selectedRow.row.ms)}
                          </span>
                        </div>
                        {(() => {
                          const total = Math.max(1, Number(selectedRow.row.ms));
                          const retriedMs = Math.min(total, Number(selectedRow.row.retried_ms || 0));
                          const sent = Math.min(total, Number(selectedRow.row.sent_ms || 0));
                          const ownSent = Math.max(0, sent - retriedMs);
                          const ttft = Math.min(total, Number(selectedRow.row.ttft_ms || 0));
                          const wait = Math.max(0, ttft - sent);
                          const decode = Math.max(0, total - ttft);
                          const flowMs = Number(selectedRow.row.flow_ms || 0);
                          return (
                            <>
                              <div className="h-2.5 rounded-full overflow-hidden flex">
                                {retriedMs > 0 && (
                                  <div
                                    style={{
                                      width: `${(retriedMs / total) * 100}%`,
                                      background: '#EF4444',
                                    }}
                                    title={`重试耗时 ${fmtDuration(retriedMs)}`}
                                  />
                                )}
                                {ownSent > 0 && (
                                  <div
                                    style={{
                                      width: `${(ownSent / total) * 100}%`,
                                      background: '#0EA5E9',
                                    }}
                                    title={`本次上传发送 ${fmtDuration(ownSent)}`}
                                  />
                                )}
                                {wait > 0 && (
                                  <div
                                    style={{
                                      width: `${(wait / total) * 100}%`,
                                      background: '#F59E0B',
                                    }}
                                    title={`首字思考等待 ${fmtDuration(wait)}`}
                                  />
                                )}
                                {decode > 0 && (
                                  <div
                                    style={{
                                      width: `${(decode / total) * 100}%`,
                                      background: '#10B981',
                                    }}
                                    title={`流式解码 ${fmtDuration(decode)}`}
                                  />
                                )}
                              </div>
                              <div
                                className="flex flex-wrap gap-3 text-[11px] font-mono-code"
                                style={{ color: 'var(--muted)' }}
                              >
                                {retriedMs > 0 && (
                                  <span>
                                    <b style={{ color: '#EF4444' }}>●</b> 重试 {fmtDuration(retriedMs)}
                                  </span>
                                )}
                                {ownSent > 0 && (
                                  <span>
                                    <b style={{ color: '#0EA5E9' }}>●</b> 发送 {fmtDuration(ownSent)}
                                  </span>
                                )}
                                <span>
                                  <b style={{ color: '#F59E0B' }}>●</b> 首字耗时 (TTFT) {fmtDuration(ttft)}
                                </span>
                                <span>
                                  <b style={{ color: '#10B981' }}>●</b> 解码 {fmtDuration(decode)}
                                  {flowMs > 0 ? ` (有效流 ${fmtDuration(flowMs)})` : ''}
                                </span>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {/* Payload Anatomy if up_parts exists */}
                    {selectedRow.row.up_bytes > 0 && (
                      <div
                        className="p-3.5 rounded-2xl space-y-2"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="flex items-center justify-between font-bold">
                          <span>上行 / 下行请求体量</span>
                          <span className="font-mono-code">
                            ↑{fmtBytes(selectedRow.row.up_bytes)} / ↓
                            {fmtBytes(selectedRow.row.down_bytes)}
                          </span>
                        </div>
                        {selectedRow.row.up_parts && (
                          <div className="flex flex-wrap gap-2 text-[11px] font-mono-code">
                            {Object.entries(selectedRow.row.up_parts).map(([k, v]) => (
                              <span
                                key={k}
                                className="px-2 py-0.5 rounded-full"
                                style={{ background: 'var(--surface-solid)' }}
                              >
                                {k}: {fmtBytes(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Metadata Grid + Filter By Session Shortcut */}
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      {[
                        ['客户端 Agent', selectedRow.row.agentName || selectedRow.row.agent],
                        ['路由渠道', selectedRow.row.providerName || selectedRow.row.provider],
                        ['账号 / Host', selectedRow.row.account || selectedRow.row.host || '—'],
                        ['请求协议映射', selectedRow.row.ep || selectedRow.row.source || '—'],
                        ['请求模型', selectedRow.row.req || selectedRow.row.model || '—'],
                        ['实返模型', selectedRow.row.served || '—'],
                        [
                          '首字耗时 / 总耗时',
                          `${fmtDuration(selectedRow.row.ttft_ms || selectedRow.row.first_text_ms)} / ${fmtDuration(selectedRow.row.ms)}`,
                        ],
                        ['输入 / 输出', `${fmtCompact(selectedRow.row.in)} / ${fmtCompact(selectedRow.row.out)}`],
                        ['缓存读 / 写', `${fmtCompact(selectedRow.row.cache_read)} / ${fmtCompact(selectedRow.row.cache_write)}`],
                        ['停止原因 / Effort', `${selectedRow.row.stop || '—'} / ${selectedRow.row.effort || '—'}`],
                        ['等值费用', typeof selectedRow.row.cost === 'number' ? `$${selectedRow.row.cost.toFixed(5)}` : '—'],
                      ].map(([k, v]) => (
                        <div
                          key={k}
                          className="p-2.5 rounded-xl"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <div style={{ color: 'var(--muted)' }}>{k}</div>
                          <div className="font-mono-code font-semibold truncate mt-0.5">
                            {v}
                          </div>
                        </div>
                      ))}
                    </div>

                    {selectedRow.row.session && (
                      <div
                        className="p-3 rounded-2xl flex items-center justify-between gap-2"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            归属会话 Session ID
                          </div>
                          <div className="font-mono-code truncate">
                            {selectedRow.row.session}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            const sid = selectedRow.row.session;
                            setSearchInput(sid);
                            setAppliedQuery(sid);
                            setSelectedRow(null);
                            onNotify && onNotify('已筛选该会话全部请求');
                          }}
                          className="px-3 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          style={{ background: 'var(--accent)' }}
                        >
                          <span>仅看此会话</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Full Raw Trace JSON */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">完整请求 Trace JSON</span>
                        <button
                          onClick={async () => {
                            const ok = await copyToClipboard(
                              JSON.stringify(selectedRow.row, null, 2)
                            );
                            onNotify &&
                              onNotify(ok ? '已复制完整请求 JSON' : '复制失败，请手动复制');
                          }}
                          className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </button>
                      </div>
                      <pre
                        className="p-3 rounded-2xl overflow-auto max-h-64 lumen-scroll font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        {JSON.stringify(selectedRow.row, null, 2)}
                      </pre>
                    </div>
                  </>
                ) : selectedRow.row.source === 'antigravity' ? (
                  /* Antigravity Direct-Login Telemetry Inspector */
                  <>
                    <div
                      className="p-4 rounded-2xl space-y-2.5 text-[11px]"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className="px-2 py-0.5 rounded-full font-semibold"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                        >
                          🚀 Antigravity 直连插件遥测
                        </span>
                        <span
                          className="font-mono-code font-bold px-2 py-0.5 rounded-full"
                          style={{
                            background: selectedRow.row.ok
                              ? 'rgba(16,185,129,0.14)'
                              : 'rgba(239,68,68,0.14)',
                            color: selectedRow.row.ok ? '#10B981' : '#EF4444',
                          }}
                        >
                          {selectedRow.row.ok ? 'DONE' : 'ERROR'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 font-mono-code pt-1">
                        <div>
                          <div style={{ color: 'var(--muted)' }}>输入 Token</div>
                          <div className="text-sm font-bold">
                            {Number(selectedRow.row.inputTokens || 0).toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: 'var(--muted)' }}>输出 Token</div>
                          <div className="text-sm font-bold">
                            {Number(selectedRow.row.outputTokens || 0).toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: 'var(--muted)' }}>缓存读取 (Cache)</div>
                          <div className="text-sm font-bold" style={{ color: '#0EA5E9' }}>
                            {Number(selectedRow.row.cacheReadTokens || 0).toLocaleString()}
                            {selectedRow.row.inputTokens + selectedRow.row.cacheReadTokens > 0
                              ? ` (${Math.round(
                                  (Number(selectedRow.row.cacheReadTokens || 0) /
                                    (Number(selectedRow.row.inputTokens || 0) +
                                      Number(selectedRow.row.cacheReadTokens || 0))) *
                                    100
                                )}%)`
                              : ''}
                          </div>
                        </div>
                        <div>
                          <div style={{ color: 'var(--muted)' }}>响应耗时</div>
                          <div className="text-sm font-bold">
                            {fmtDuration(selectedRow.row.ms)}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div
                      className="p-4 rounded-2xl space-y-2 text-[11px] font-mono-code"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="flex justify-between gap-2">
                        <span style={{ color: 'var(--muted)' }}>工作区</span>
                        <span className="font-semibold">
                          {selectedRow.row.workspace || 'Antigravity 直连'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span style={{ color: 'var(--muted)' }}>会话 ID</span>
                        <span className="truncate max-w-[280px]">
                          {selectedRow.row.session || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span style={{ color: 'var(--muted)' }}>步骤编号</span>
                        <span>
                          {selectedRow.row.stepIndex !== undefined
                            ? `Step #${selectedRow.row.stepIndex}`
                            : '—'}
                        </span>
                      </div>
                      {selectedRow.row.terminationReason && (
                        <div className="flex justify-between gap-2">
                          <span style={{ color: 'var(--muted)' }}>结束状态</span>
                          <span>{selectedRow.row.terminationReason}</span>
                        </div>
                      )}
                    </div>

                    {Array.isArray(selectedRow.row.tools) && selectedRow.row.tools.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-bold">
                          本轮调用工具 ({selectedRow.row.tools.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedRow.row.tools.map((toolName, i) => (
                            <span
                              key={`${toolName}-${i}`}
                              className="px-2.5 py-1 rounded-full font-mono-code text-[11px]"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              🔧 {toolName}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div
                      className="px-3.5 py-2.5 rounded-2xl text-[11px]"
                      style={{
                        background: 'var(--surface-subtle)',
                        color: 'var(--muted)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      🔒 隐私保护：反重力统计插件仅上报模型、精确 Token、缓存命中、耗时与工具名，不上传任何对话正文、思考过程或文件内容。
                    </div>
                  </>
                ) : (
                  /* Local /api/ai-proxy Request & Response Body Inspector */
                  <>
                    <div
                      className="p-3.5 rounded-2xl space-y-2 font-mono-code text-[11px]"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold break-all">
                          {selectedRow.row.source === 'gemini-cli'
                            ? `✨ Gemini CLI · ${selectedRow.row.workspace || '默认'}`
                            : selectedRow.row.source === 'gemini-oauth'
                            ? `✦ Gemini 额度池 · ${selectedRow.row.workspace || selectedRow.row.host || '自动选号'}`
                            : selectedRow.row.source === 'claude-cli'
                            ? `🤖 Claude CLI · ${selectedRow.row.workspace || '默认'}`
                            : `${selectedRow.row.method} ${selectedRow.row.url}`}
                        </span>
                        {(selectedRow.row.inputTokens > 0 || selectedRow.row.outputTokens > 0) && (
                          <span style={{ color: 'var(--muted)' }}>
                            ↑{fmtCompact(selectedRow.row.inputTokens)} / ↓{fmtCompact(selectedRow.row.outputTokens)}
                            {selectedRow.row.cacheReadTokens > 0
                              ? ` · 缓存 ${fmtCompact(selectedRow.row.cacheReadTokens)}`
                              : ''}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5" style={{ color: 'var(--muted)' }}>
                        <span>HTTP {selectedRow.row.status}</span>
                        <span>
                          首字耗时{' '}
                          <b style={{ color: getTtftColor(selectedRow.row.ttftMs) }}>
                            {fmtDuration(selectedRow.row.ttftMs)}
                          </b>
                        </span>
                        <span>
                          总耗时 <b style={{ color: 'var(--fg)' }}>{fmtDuration(selectedRow.row.ms)}</b>
                        </span>
                        {selectedRow.row.session && (
                          <span>Session: {selectedRow.row.session.slice(0, 12)}</span>
                        )}
                        {selectedRow.row.reqId && <span>ReqID: {selectedRow.row.reqId}</span>}
                      </div>
                      {Array.isArray(selectedRow.row.tools) && selectedRow.row.tools.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {selectedRow.row.tools.map((tName, idx) => (
                            <span
                              key={`${tName}-${idx}`}
                              className="px-2 py-0.5 rounded-full text-[10px]"
                              style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
                            >
                              🔧 {tName}
                            </span>
                          ))}
                        </div>
                      )}
                      {selectedRow.row.ms > 0 && (() => {
                        const total = Math.max(1, Number(selectedRow.row.ms));
                        const ttft = Math.min(total, Number(selectedRow.row.ttftMs || 0));
                        const decode = Math.max(0, total - ttft);
                        return (
                          <div className="space-y-1.5 pt-1">
                            <div className="h-2 rounded-full overflow-hidden flex">
                              {ttft > 0 && (
                                <div
                                  style={{
                                    width: `${(ttft / total) * 100}%`,
                                    background: '#F59E0B',
                                  }}
                                  title={`首字耗时 ${fmtDuration(ttft)}`}
                                />
                              )}
                              {decode > 0 && (
                                <div
                                  style={{
                                    width: `${(decode / total) * 100}%`,
                                    background: '#10B981',
                                  }}
                                  title={`流式解码 ${fmtDuration(decode)}`}
                                />
                              )}
                            </div>
                            <div className="flex flex-wrap gap-3 text-[10px]" style={{ color: 'var(--muted)' }}>
                              <span>
                                <b style={{ color: '#F59E0B' }}>●</b> 首字耗时 (TTFT) {fmtDuration(ttft)}
                              </span>
                              <span>
                                <b style={{ color: '#10B981' }}>●</b> 后续解码 {fmtDuration(decode)}
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">请求体 Request Payload（已自动脱敏鉴权头）</span>
                        {selectedRow.row.reqPreview && (
                          <button
                            onClick={async () => {
                              const ok = await copyToClipboard(selectedRow.row.reqPreview);
                              onNotify && onNotify(ok ? '请求体已复制' : '复制失败');
                            }}
                            className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Copy className="w-3 h-3" />
                            <span>复制</span>
                          </button>
                        )}
                      </div>
                      <pre
                        className="p-3 rounded-2xl overflow-auto max-h-56 lumen-scroll font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        {selectedRow.row.reqPreview
                          ? prettyMaybeJson(selectedRow.row.reqPreview)
                          : '(无请求体，如 GET /models)'}
                      </pre>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">响应体 Response Preview</span>
                        {selectedRow.row.respPreview && (
                          <button
                            onClick={async () => {
                              const ok = await copyToClipboard(selectedRow.row.respPreview);
                              onNotify && onNotify(ok ? '响应体已复制' : '复制失败');
                            }}
                            className="px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Copy className="w-3 h-3" />
                            <span>复制</span>
                          </button>
                        )}
                      </div>
                      <pre
                        className="p-3 rounded-2xl overflow-auto max-h-72 lumen-scroll font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        {prettyMaybeJson(selectedRow.row.respPreview) || '(空响应)'}
                      </pre>
                    </div>
                  </>
                )}
              </div>
            </aside>
          </div>,
          portalTarget
        )}
    </div>
  );
}
