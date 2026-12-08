import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  BarChart3,
  Cpu,
  Database,
  DollarSign,
  FileSpreadsheet,
  Gauge,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import LumenCard from './LumenCard';

const PROVIDER_LABELS = {
  claude: 'Claude',
  'claude-oauth': 'Claude OAuth',
  codearts: 'CodeArts',
  codex: 'Codex',
  'codex-oauth': 'Codex OAuth',
  copilot: 'Copilot',
  kiro: 'Kiro',
  zcode: 'ZCode',
  workbuddy: 'WorkBuddy',
  'gemini-oauth': 'Gemini OAuth',
  'gemini-apikey': 'Gemini Key',
  magpie: 'Magpie',
  'wb-panel': 'WB 面板',
  'gateway-balance': '余额网关',
};

function fmtCompact(num) {
  const n = Number(num || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

function fmtDuration(ms) {
  const n = Number(ms || 0);
  if (!n || n <= 0) return '—';
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)}ms`;
}

function fmtShortTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function getTtftColor(ms) {
  const n = Number(ms || 0);
  if (!n || n <= 0) return 'var(--muted)';
  if (n <= 1500) return '#10B981';
  if (n <= 5000) return '#F59E0B';
  return '#F97316';
}

function getPctColor(pct) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) return 'var(--muted)';
  const n = Number(pct);
  if (n <= 15) return '#EF4444';
  if (n <= 35) return '#F59E0B';
  return '#10B981';
}

function parseTimestampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (!val) return 0;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractHost(row) {
  if (row?.host) return row.host;
  try {
    return new URL(row?.url || '').host || 'direct';
  } catch {
    return 'direct';
  }
}

function makePeriodCutoff(period) {
  const now = Date.now();
  if (period === 'today') return now - 24 * 3600_000;
  if (period === '7d') return now - 7 * 86400_000;
  if (period === '30d') return now - 30 * 86400_000;
  return 0;
}

function buildBucketKey(ts, bucketType) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  if (bucketType === 'hour') {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
      d.getHours()
    )}:00`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildBucketLabel(key, bucketType) {
  if (bucketType === 'hour') {
    return key.slice(11, 16); // HH:00
  }
  return key.slice(5); // MM-DD
}

function createSkeletonBuckets(period, timestamps = []) {
  const bucketType = period === 'today' ? 'hour' : 'day';
  const now = Date.now();
  const keys = [];
  if (bucketType === 'hour') {
    for (let i = 23; i >= 0; i -= 1) {
      keys.push(buildBucketKey(now - i * 3600_000, 'hour'));
    }
  } else {
    let days = period === '7d' ? 7 : 30;
    if (period === 'all' && timestamps.length > 0) {
      const earliest = Math.min(...timestamps);
      const spanDays = Math.ceil((now - earliest) / 86400_000) + 1;
      days = Math.max(7, Math.min(30, spanDays));
    }
    for (let i = days - 1; i >= 0; i -= 1) {
      keys.push(buildBucketKey(now - i * 86400_000, 'day'));
    }
  }
  const map = new Map();
  keys.forEach((k) => {
    map.set(k, {
      key: k,
      label: buildBucketLabel(k, bucketType),
      calls: 0,
      errors: 0,
      input: 0,
      output: 0,
      cache_read: 0,
      cache_write: 0,
      cache_write_1h: 0,
      ttft_ms: 0,
      timed: 0,
      cost: 0,
      pctSum: 0,
      pctCount: 0,
    });
  });
  return { bucketType, map };
}

function buildLocalUsage(localLogs = [], localAccounts = [], period = '30d', subSource = '') {
  const cutoff = makePeriodCutoff(period);
  const filteredLogs = (localLogs || []).filter((r) => {
    if (subSource === 'antigravity' && (r?.source || 'proxy') !== 'antigravity') return false;
    if (subSource === 'proxy' && (r?.source || 'proxy') !== 'proxy') return false;
    const t = parseTimestampMs(r?.t);
    return !cutoff || t >= cutoff;
  });

  // Account pool summary
  let onlineAccounts = 0;
  let warningAccounts = 0;
  let pctSum = 0;
  let pctCount = 0;
  let totalSnapshots = 0;

  const accountRows = (localAccounts || []).map((a) => {
    const ok = Boolean(a?.lastResult?.ok);
    if (ok) onlineAccounts += 1;
    const rawPct = a?.lastResult?.summary?.remainingPct;
    const pct =
      typeof rawPct === 'number' && Number.isFinite(rawPct) ? Math.round(rawPct) : null;
    if (pct !== null) {
      pctSum += pct;
      pctCount += 1;
      if (pct <= 20) warningAccounts += 1;
    }
    const hist = Array.isArray(a?.history) ? a.history : [];
    totalSnapshots += hist.length;
    const tier = a?.lastResult?.summary?.tier || '';
    const providerLabel = PROVIDER_LABELS[a.provider] || a.provider || '账号';
    return {
      id: a.name || a.id,
      provider: tier ? `${providerLabel} · ${tier}` : providerLabel,
      calls: hist.length,
      errors: a?.lastResult && !ok ? 1 : 0,
      remainingPct: pct,
      balanceText: a?.lastResult?.summary?.balanceText || '',
      checkedAt: a?.lastResult?.checkedAt || null,
      statusOk: ok,
      hasResult: Boolean(a?.lastResult),
      errorMsg: a?.lastResult && !ok ? a.lastResult.message || '探测异常' : '',
      isLocalAccountRow: true,
    };
  });

  const poolStats = {
    total: accountRows.length,
    online: onlineAccounts,
    warning: warningAccounts,
    avgPct: pctCount > 0 ? Math.round(pctSum / pctCount) : null,
    totalSnapshots,
  };

  // Aggregate /api/ai-proxy request logs
  let calls = 0;
  let errors = 0;
  let input = 0;
  let output = 0;
  let cache_read = 0;
  let ttft_ms = 0;
  let timed = 0;
  let total_ms = 0;
  let ms_timed = 0;
  let decode_ms = 0;
  let decode_out = 0;
  let up_bytes = 0;
  let down_bytes = 0;

  const modelMap = new Map();
  const hostMap = new Map();
  const modeMap = new Map();
  const comboSet = new Set();

  const bump = (map, key, defaults, row) => {
    if (!map.has(key)) {
      map.set(key, {
        ...defaults,
        calls: 0,
        errors: 0,
        input: 0,
        output: 0,
        cache_read: 0,
        ttft_ms: 0,
        timed: 0,
        decode_ms: 0,
        decode_out: 0,
        cost: 0,
      });
    }
    const acc = map.get(key);
    acc.calls += 1;
    if (!row.ok) acc.errors += 1;
    acc.input += Number(row.inputTokens || 0);
    acc.output += Number(row.outputTokens || 0);
    acc.cache_read += Number(row.cacheReadTokens || 0);
    if (Number(row.ttftMs) > 0) {
      acc.ttft_ms += Number(row.ttftMs);
      acc.timed += 1;
    }
    if (Number(row.decodeMs) > 0 && Number(row.outputTokens) > 0) {
      acc.decode_ms += Number(row.decodeMs);
      acc.decode_out += Number(row.outputTokens);
    }
  };

  for (const row of filteredLogs) {
    calls += 1;
    if (!row.ok) errors += 1;
    const inT = Number(row.inputTokens || 0);
    const outT = Number(row.outputTokens || 0);
    const cacheT = Number(row.cacheReadTokens || 0);
    input += inT;
    output += outT;
    cache_read += cacheT;
    up_bytes += Number(row.reqBytes || 0);
    down_bytes += Number(row.respBytes || 0);
    if (Number(row.ttftMs) > 0) {
      ttft_ms += Number(row.ttftMs);
      timed += 1;
    }
    if (Number(row.ms) > 0) {
      total_ms += Number(row.ms);
      ms_timed += 1;
    }
    if (Number(row.decodeMs) > 0 && outT > 0) {
      decode_ms += Number(row.decodeMs);
      decode_out += outT;
    }

    const isAg = row.source === 'antigravity';
    const host = isAg
      ? row.workspace && row.workspace !== 'Antigravity 直连'
        ? `Antigravity · ${row.workspace}`
        : 'Antigravity 直连'
      : extractHost(row);
    const model = row.model || (isAg ? 'antigravity-default' : '(未指定模型)');
    const modeName = isAg
      ? Array.isArray(row.tools) && row.tools.length > 0
        ? '🚀 反重力 · 工具调用步'
        : '🚀 反重力 · 纯文本回复'
      : String(row.method || '').toUpperCase() === 'GET'
      ? '🤖 测联 · GET 列表/探活'
      : row.isStream
      ? '🤖 测联 · SSE 流式对话'
      : '🤖 测联 · 非流式 JSON';

    comboSet.add(isAg && row.session ? row.session : `${host}::${model}`);

    bump(
      modelMap,
      model,
      { id: model, model, provider: isAg ? 'Antigravity 插件' : row.method || 'POST', host },
      row
    );
    bump(
      hostMap,
      host,
      { id: host, account: host, provider: isAg ? 'Antigravity 直连' : 'AI 测联网关' },
      row
    );
    bump(
      modeMap,
      modeName,
      { id: modeName, name: modeName, provider: isAg ? 'Antigravity' : '工作台代理' },
      row
    );
  }

  // Time series: use request logs if present, else visualize quota probe snapshots so chart is immediately meaningful
  let seriesMode = 'requests';
  let bucket = period === 'today' ? 'hour' : 'day';
  let series = [];

  if (filteredLogs.length > 0) {
    const timestamps = filteredLogs.map((r) => parseTimestampMs(r.t) || Date.now());
    const { bucketType, map } = createSkeletonBuckets(period, timestamps);
    bucket = bucketType;
    for (const row of filteredLogs) {
      const k = buildBucketKey(parseTimestampMs(row.t) || Date.now(), bucketType);
      const b = map.get(k);
      if (!b) continue;
      b.calls += 1;
      if (!row.ok) b.errors += 1;
      b.input += Number(row.inputTokens || 0);
      b.output += Number(row.outputTokens || 0);
      b.cache_read += Number(row.cacheReadTokens || 0);
      if (Number(row.ttftMs) > 0) {
        b.ttft_ms += Number(row.ttftMs);
        b.timed += 1;
      }
    }
    series = Array.from(map.values());
  } else if (totalSnapshots > 0) {
    seriesMode = 'probes';
    const allProbePts = [];
    for (const a of localAccounts || []) {
      for (const h of a?.history || []) {
        const ts = parseTimestampMs(h?.ts);
        if (ts > 0) {
          allProbePts.push({ ts, pct: Number(h?.pct ?? 0) });
        }
      }
    }
    const rangedPts = cutoff ? allProbePts.filter((p) => p.ts >= cutoff) : allProbePts;
    const ptsToUse = rangedPts.length > 0 ? rangedPts : allProbePts;
    const { bucketType, map } = createSkeletonBuckets(
      period,
      ptsToUse.map((p) => p.ts)
    );
    bucket = bucketType;
    for (const p of ptsToUse) {
      const k = buildBucketKey(p.ts, bucketType);
      const b = map.get(k);
      if (!b) continue;
      b.calls += 1;
      if (Number.isFinite(p.pct)) {
        b.pctSum += p.pct;
        b.pctCount += 1;
      }
    }
    series = Array.from(map.values());
  }

  return {
    calls,
    errors,
    input,
    output,
    cache_read,
    cache_write: 0,
    cache_write_1h: 0,
    cache_unknown: 0,
    reasoning: 0,
    cost: 0,
    credits: 0,
    ttft_ms,
    timed,
    total_ms,
    ms_timed,
    decode_ms,
    decode_out,
    up_bytes,
    down_bytes,
    sessionCount: comboSet.size,
    bucket,
    seriesMode,
    series,
    models: Array.from(modelMap.values()),
    accounts: Array.from(hostMap.values()),
    agents: Array.from(modeMap.values()),
    providerKeys: accountRows,
    poolStats,
  };
}

export default function MagpieUsagePanel({
  defaultBaseUrl = 'http://127.0.0.1:3425',
  globalProxy = '',
  localAccounts = [],
  onNotify,
}) {
  const [source, setSource] = useState(() => {
    try {
      return localStorage.getItem('lumen_telemetry_source_v1') === 'local'
        ? 'local'
        : 'magpie';
    } catch {
      return 'magpie';
    }
  }); // 'magpie' | 'local'
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [period, setPeriod] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_usage_period');
      if (['today', '7d', '30d', 'all'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return '30d';
  }); // 'today' | '7d' | '30d' | 'all'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [magpieUsage, setMagpieUsage] = useState(null);
  const [localLogs, setLocalLogs] = useState([]);
  const [localSubSource, setLocalSubSource] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_usage_subsource');
      if (['', 'antigravity', 'proxy'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return '';
  }); // '' | 'antigravity' | 'proxy'

  const [chartMetric, setChartMetric] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_usage_metric');
      if (['cost', 'calls', 'tokens', 'ttft', 'cache'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'cost';
  }); // 'cost' | 'calls' | 'tokens' | 'ttft' | 'cache'
  const [hoverIdx, setHoverIdx] = useState(null);
  const [rankTab, setRankTab] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_usage_ranktab');
      if (['accounts', 'models', 'agents', 'keys'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'accounts';
  }); // 'accounts' | 'models' | 'agents' | 'keys'
  const [rankQuery, setRankQuery] = useState('');

  const userPickedSourceRef = useRef(false);
  const autoTabSetRef = useRef(
    (() => {
      try {
        return Boolean(sessionStorage.getItem('lumen_usage_ranktab'));
      } catch {
        return false;
      }
    })()
  );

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
      sessionStorage.setItem('lumen_usage_period', period);
      sessionStorage.setItem('lumen_usage_subsource', localSubSource);
      sessionStorage.setItem('lumen_usage_metric', chartMetric);
      sessionStorage.setItem('lumen_usage_ranktab', rankTab);
    } catch {
      // ignore
    }
  }, [period, localSubSource, chartMetric, rankTab]);

  const loadLocalLogs = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const resp = await fetch('/api/ai-requests?compact=1', { credentials: 'same-origin' });
      const json = await resp.json();
      setLocalLogs(Array.isArray(json?.rows) ? json.rows : []);
      if (!silent && onNotify) {
        onNotify(
          `已刷新反重力与工作台统计（共 ${Number(json?.rows?.length || 0).toLocaleString()} 条请求）`
        );
      }
    } catch {
      // ignore local fetch error in silent mode
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const fetchMagpieUsage = async (nextPeriod = period, silent = false) => {
    setLoading(true);
    setError('');
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'magpie',
          action: 'magpie_usage',
          config: { baseUrl, period: nextPeriod },
          globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok || !res.usage) {
        if (!userPickedSourceRef.current) {
          switchSource('local', false);
          return;
        }
        setError(res.message || '未能连接到 Magpie 用量接口');
        return;
      }
      setMagpieUsage(res.usage);
      setHoverIdx(null);
      if (!silent && onNotify) {
        onNotify(`已同步 Magpie ${nextPeriod} 用量分析`);
      }
    } catch (err) {
      if (!userPickedSourceRef.current) {
        switchSource('local', false);
        return;
      }
      setError(err?.message || String(err));
    } finally {
      setLoading(false);
    }
  };

  // Preload persisted /api/ai-requests on mount
  useEffect(() => {
    loadLocalLogs({ silent: true });
  }, []);

  useEffect(() => {
    if (source === 'magpie') {
      fetchMagpieUsage(period, true);
    } else {
      setHoverIdx(null);
    }
  }, [period, source]);

  const localUsage = useMemo(
    () => buildLocalUsage(localLogs, localAccounts, period, localSubSource),
    [localLogs, localAccounts, period, localSubSource]
  );

  // Pick the most populated default leaderboard tab when entering local mode
  useEffect(() => {
    if (source !== 'local') {
      autoTabSetRef.current = false;
      return;
    }
    if (!autoTabSetRef.current && (localUsage.calls > 0 || localAccounts.length > 0)) {
      if (localUsage.calls > 0) {
        autoTabSetRef.current = true;
        setRankTab('models');
        setChartMetric((prev) =>
          prev === 'cost' ? (localUsage.input + localUsage.output + localUsage.cache_read > 0 ? 'tokens' : 'calls') : prev
        );
      } else if (localAccounts.length > 0) {
        setRankTab('keys');
      }
    }
  }, [source, localUsage.calls, localUsage.input, localUsage.output, localUsage.cache_read, localAccounts.length]);

  const usage = source === 'magpie' ? magpieUsage : localUsage;
  const isLocal = source === 'local';
  const isProbeSeries = isLocal && usage?.seriesMode === 'probes';

  const totalCalls = Number(usage?.calls || 0);
  const totalErrors = Number(usage?.errors || 0);
  const successRate =
    totalCalls > 0
      ? (((totalCalls - totalErrors) / totalCalls) * 100).toFixed(1)
      : '100.0';
  const inputTok = Number(usage?.input || 0);
  const outputTok = Number(usage?.output || 0);
  const cacheReadTok = Number(usage?.cache_read || 0);
  const cacheWriteTok = Number(usage?.cache_write || 0);
  const cacheWrite1hTok = Number(usage?.cache_write_1h || 0);
  const cacheUnknownTok = Number(usage?.cache_unknown || 0);
  const reasoningTok = Number(usage?.reasoning || 0);
  const totalCacheWriteTok = cacheWriteTok + cacheWrite1hTok;
  const measurableInputTok = Math.max(0, inputTok - cacheUnknownTok);
  const totalPromptKnown = measurableInputTok + cacheReadTok + totalCacheWriteTok;
  const cacheHitPct =
    totalPromptKnown > 0
      ? ((cacheReadTok / totalPromptKnown) * 100).toFixed(1)
      : '0.0';
  const avgTtftMs =
    usage?.timed > 0 ? Number(usage.ttft_ms || 0) / Number(usage.timed) : 0;
  const avgStepMs =
    usage?.ms_timed > 0 ? Number(usage.total_ms || 0) / Number(usage.ms_timed) : 0;
  const showCacheHitCol = isLocal && avgTtftMs === 0;
  const avgTps =
    usage?.decode_ms > 0
      ? (Number(usage.decode_out || 0) / (Number(usage.decode_ms) / 1000)).toFixed(1)
      : null;

  const effectiveChartMetric =
    isLocal && chartMetric === 'cost'
      ? inputTok + outputTok + cacheReadTok > 0
        ? 'tokens'
        : 'calls'
      : showCacheHitCol && chartMetric === 'ttft'
      ? 'cache'
      : chartMetric;

  const series = Array.isArray(usage?.series) ? usage.series : [];
  const seriesValues = series.map((s) => {
    if (isProbeSeries) return Number(s.calls || 0);
    if (effectiveChartMetric === 'calls') return Number(s.calls || 0);
    if (effectiveChartMetric === 'cache') return Number(s.cache_read || 0);
    if (effectiveChartMetric === 'ttft') {
      return s.timed > 0 ? Number(s.ttft_ms || 0) / Number(s.timed) : 0;
    }
    if (effectiveChartMetric === 'tokens') {
      return (
        Number(s.input || 0) +
        Number(s.output || 0) +
        Number(s.cache_read || 0) +
        Number(s.cache_write || 0) +
        Number(s.cache_write_1h || 0)
      );
    }
    return Number(s.cost || 0);
  });
  const maxSeriesVal = Math.max(...seriesValues, 0.0001);
  const inspectedBucket =
    hoverIdx !== null && series[hoverIdx]
      ? series[hoverIdx]
      : series[series.length - 1] || null;

  // Leaderboard rows
  const rawList =
    rankTab === 'accounts'
      ? usage?.accounts || []
      : rankTab === 'models'
      ? usage?.models || []
      : rankTab === 'agents'
      ? usage?.agents || []
      : usage?.providerKeys || [];

  const sortedRows = [...rawList]
    .filter((r) => {
      if (!rankQuery.trim()) return true;
      const q = rankQuery.trim().toLowerCase();
      return (
        String(r.id || '').toLowerCase().includes(q) ||
        String(r.account || '').toLowerCase().includes(q) ||
        String(r.model || '').toLowerCase().includes(q) ||
        String(r.provider || '').toLowerCase().includes(q) ||
        String(r.host || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (isLocal && rankTab === 'keys') {
        const pa = a.remainingPct ?? -1;
        const pb = b.remainingPct ?? -1;
        if (pa !== pb) return pb - pa;
        return Number(b.calls || 0) - Number(a.calls || 0);
      }
      if (isLocal) {
        const tokA = Number(a.input || 0) + Number(a.output || 0) + Number(a.cache_read || 0);
        const tokB = Number(b.input || 0) + Number(b.output || 0) + Number(b.cache_read || 0);
        if (tokA !== tokB) return tokB - tokA;
        return Number(b.calls || 0) - Number(a.calls || 0);
      }
      return Number(b.cost || b.calls || 0) - Number(a.cost || a.calls || 0);
    });

  const maxRowCost = Math.max(...sortedRows.map((r) => Number(r.cost || 0)), 0.01);
  const maxRowCalls = Math.max(...sortedRows.map((r) => Number(r.calls || 0)), 1);

  const handleExportUsageCsv = () => {
    if (!usage || sortedRows.length === 0) {
      if (onNotify) onNotify('当前周期与维度下暂无可导出的统计记录');
      return;
    }
    const esc = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const d = new Date();
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

    let headers;
    let rows;
    const tabLabelMap = isLocal
      ? {
          accounts: '网关域名',
          models: '模型',
          agents: '请求类型',
          keys: '托管账号池',
        }
      : {
          accounts: '账号',
          models: '模型',
          agents: '客户端',
          keys: '渠道Key',
        };

    if (isLocal && rankTab === 'keys') {
      headers = ['账号名称', '平台/套餐', '探测状态', '剩余额度(%)', '余额文本', '历史快照数', '最近巡检时间'];
      rows = sortedRows.map((r) => [
        r.id,
        r.provider || '',
        r.hasResult ? (r.statusOk ? '正常' : r.errorMsg || '异常') : '未探测',
        r.remainingPct !== null && r.remainingPct !== undefined ? `${r.remainingPct}%` : '',
        r.balanceText || '',
        Number(r.calls || 0),
        fmtShortTime(r.checkedAt),
      ]);
    } else {
      headers = [
        tabLabelMap[rankTab] || '维度名称',
        '平台/主机',
        '调用次数',
        '异常次数',
        '输入Token',
        '输出Token',
        '缓存读取',
        showCacheHitCol ? '缓存命中率(%)' : '平均首字耗时(ms)',
        '生成速度(tok/s)',
        isLocal ? '调用占比(%)' : '等值费用(USD)',
      ];
      rows = sortedRows.map((r) => {
        const title =
          rankTab === 'accounts'
            ? r.account || r.id
            : rankTab === 'models'
            ? r.model || r.name || r.id
            : rankTab === 'agents'
            ? r.name || r.id
            : r.id;
        const sub =
          rankTab === 'accounts'
            ? r.provider || ''
            : rankTab === 'models'
            ? `${r.provider || ''}${r.host ? ` / ${r.host}` : ''}`
            : rankTab === 'keys'
            ? r.provider || ''
            : '';
        const col5Val = showCacheHitCol
          ? Number(r.input || 0) + Number(r.cache_read || 0) > 0
            ? `${(
                (Number(r.cache_read || 0) /
                  (Number(r.input || 0) + Number(r.cache_read || 0))) *
                100
              ).toFixed(1)}%`
            : ''
          : r.timed > 0 && r.ttft_ms > 0
          ? Math.round(Number(r.ttft_ms) / Number(r.timed))
          : '';
        const tps =
          r.decode_ms > 0
            ? (Number(r.decode_out || 0) / (Number(r.decode_ms) / 1000)).toFixed(1)
            : '';
        const tailCol = isLocal
          ? totalCalls > 0
            ? `${((Number(r.calls || 0) / totalCalls) * 100).toFixed(1)}%`
            : '0.0%'
          : Number(r.cost || 0).toFixed(4);
        return [
          title,
          sub,
          Number(r.calls || 0),
          Number(r.errors || 0),
          Number(r.input || 0),
          Number(r.output || 0),
          Number(r.cache_read || 0),
          col5Val,
          tps,
          tailCol,
        ];
      });
    }

    const csvBody =
      '\uFEFF' + [headers, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csvBody], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumen-usage-${source}-${period}-${rankTab}-${dateKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    if (onNotify) {
      onNotify(
        `已导出 ${sortedRows.length} 条用量明细 (${period} · ${tabLabelMap[rankTab] || rankTab})`
      );
    }
  };

  const handleSync = () => {
    if (source === 'magpie') {
      fetchMagpieUsage(period, false);
    } else {
      loadLocalLogs({ silent: false });
    }
  };

  const leaderboardTabs = isLocal
    ? [
        { id: 'models', label: `🧠 按模型 (${(usage?.models || []).length})` },
        { id: 'accounts', label: `🌐 按来源 / 工作区 (${(usage?.accounts || []).length})` },
        { id: 'agents', label: `⚡ 按调用类型 (${(usage?.agents || []).length})` },
        { id: 'keys', label: `🔑 托管账号池 (${(usage?.providerKeys || []).length})` },
      ]
    : [
        { id: 'accounts', label: `👤 按账号 (${(usage?.accounts || []).length})` },
        { id: 'models', label: `🧠 按模型 (${(usage?.models || []).length})` },
        { id: 'agents', label: `🛠 按客户端 (${(usage?.agents || []).length})` },
        { id: 'keys', label: `🔑 按渠道 Key (${(usage?.providerKeys || []).length})` },
      ];

  const poolStats = localUsage.poolStats;

  return (
    <div className="space-y-4">
      {/* Top Dual-Source & Time-Range Bar (stays 1 sleek row on desktop) */}
      <LumenCard
        className="rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        lift={false}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex p-0.5 rounded-full"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <button
              onClick={() => switchSource('magpie', true)}
              className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition whitespace-nowrap"
              style={
                source === 'magpie'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              🐦 Magpie
            </button>
            <button
              onClick={() => {
                switchSource('local', true);
                setChartMetric((prev) => (prev === 'cost' ? 'tokens' : prev));
              }}
              className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition whitespace-nowrap"
              style={
                source === 'local'
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { color: 'var(--muted)' }
              }
            >
              📊 反重力 &amp; 工作台
            </button>
          </div>

          {source === 'magpie' ? (
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchMagpieUsage(period, false);
              }}
              placeholder="http://127.0.0.1:3425"
              className="px-3 py-1 rounded-full font-mono-code text-xs w-40 focus:outline-none hidden sm:block"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          ) : (
            <div
              className="inline-flex p-0.5 rounded-full text-[11px]"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {[
                { id: '', label: '全部' },
                { id: 'antigravity', label: '🚀 反重力' },
                { id: 'proxy', label: '🤖 测联' },
              ].map((sub) => (
                <button
                  key={sub.id || 'all'}
                  onClick={() => setLocalSubSource(sub.id)}
                  className="px-2.5 py-0.5 rounded-full font-semibold cursor-pointer transition whitespace-nowrap"
                  style={
                    localSubSource === sub.id
                      ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  {sub.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex p-0.5 rounded-full"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {[
              { id: 'today', label: '24h' },
              { id: '7d', label: '7天' },
              { id: '30d', label: '30天' },
              { id: 'all', label: '全部' },
            ].map((p) => (
              <button
                key={p.id}
                onClick={() => setPeriod(p.id)}
                className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition whitespace-nowrap"
                style={
                  period === p.id
                    ? { background: 'var(--fg)', color: 'var(--bg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleExportUsageCsv}
            disabled={!usage || sortedRows.length === 0}
            className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-85 disabled:opacity-40 whitespace-nowrap"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
            title="导出当前周期与维度的 UTF-8 用量明细 CSV 报表"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>导出 CSV</span>
          </button>

          <button
            onClick={handleSync}
            disabled={loading}
            className="px-3 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            style={{ background: 'var(--accent)' }}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>同步</span>
          </button>
        </div>
      </LumenCard>

      {source === 'magpie' && error ? (
        <LumenCard className="rounded-3xl p-8 text-center space-y-3 text-xs" lift={false}>
          <div className="text-sm font-bold text-red-500">无法读取 Magpie 用量接口</div>
          <p className="font-mono-code" style={{ color: 'var(--muted)' }}>
            {error}（请确认本机或远端 Magpie 已运行于 {baseUrl}）
          </p>
          <button
            onClick={() => {
              switchSource('local', true);
              setChartMetric((prev) => (prev === 'cost' ? 'tokens' : prev));
            }}
            className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            切换到「反重力 &amp; 工作台统计」 →
          </button>
        </LumenCard>
      ) : !usage ? (
        <LumenCard className="rounded-3xl p-10 flex items-center justify-center gap-2 text-xs" lift={false}>
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>正在读取实时用量与成本明细...</span>
        </LumenCard>
      ) : (
        <>
          {totalCalls === 0 && (
            <div
              className="px-4 py-2.5 rounded-2xl text-[11px] flex flex-wrap items-center justify-between gap-2"
              style={{
                background: 'var(--surface-subtle)',
                color: 'var(--muted)',
                border: '1px solid var(--border)',
              }}
            >
              <span>
                {isLocal
                  ? '提示：当前周期内暂无「AI 测联」代理调用记录，下方已自动展示托管账号池与巡检采样统计；前往「🤖 AI 测联」发起测连通、Ping、竞速或对话后，请求量、Token、首字耗时与模型排行会自动持久化统计。'
                  : '说明：Magpie 用量聚合仅统计经由代理网关转发的请求；当前周期暂无代理转发记录（本机 IDE 直连会话日志可在「模型请求」中实时查看）。'}
              </span>
            </div>
          )}

          {/* 6 Telemetry KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>{isLocal ? '反重力 & 测联请求' : '总请求数'}</span>
                <Activity className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {totalCalls.toLocaleString()}
              </div>
              <div className="text-[11px] font-mono-code" style={{ color: '#10B981' }}>
                成功率 {successRate}% · 错 {totalErrors}
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>{isLocal ? '实测 Token (入/出)' : '非缓存入 / 输出'}</span>
                <Cpu className="w-3.5 h-3.5" style={{ color: '#6366F1' }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {fmtCompact(inputTok + outputTok)}
              </div>
              <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                入 {fmtCompact(inputTok)} · 出 {fmtCompact(outputTok)}
                {reasoningTok > 0 ? ` · 思 ${fmtCompact(reasoningTok)}` : ''}
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>缓存读取 (Cache)</span>
                <Database className="w-3.5 h-3.5" style={{ color: '#0EA5E9' }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {fmtCompact(cacheReadTok)}
              </div>
              <div
                className="text-[11px] font-mono-code truncate"
                style={{ color: '#0EA5E9' }}
                title={
                  cacheUnknownTok > 0
                    ? `已剔除未上报缓存渠道的 ${fmtCompact(cacheUnknownTok)} 输入 Token`
                    : undefined
                }
              >
                命中率 {cacheHitPct}%{!isLocal ? ` · 写 ${fmtCompact(totalCacheWriteTok)}` : ''}
              </div>
            </LumenCard>

            {isLocal ? (
              <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                  <span>托管账号池概览</span>
                  <ShieldCheck className="w-3.5 h-3.5" style={{ color: '#10B981' }} />
                </div>
                <div className="text-xl font-bold font-mono-code">
                  {poolStats.online}
                  <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                    /{poolStats.total} 在线
                  </span>
                </div>
                <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                  均余 {poolStats.avgPct !== null ? `${poolStats.avgPct}%` : '—'} ·{' '}
                  {poolStats.totalSnapshots} 快照
                </div>
              </LumenCard>
            ) : (
              <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                  <span>API 等值成本</span>
                  <DollarSign className="w-3.5 h-3.5" style={{ color: '#10B981' }} />
                </div>
                <div className="text-xl font-bold font-mono-code">
                  ${Number(usage.cost || 0).toFixed(2)}
                </div>
                <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                  积分消耗 {Number(usage.credits || 0).toFixed(1)}
                </div>
              </LumenCard>
            )}

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>{showCacheHitCol && avgStepMs > 0 ? '平均整轮耗时' : '平均首字耗时 (TTFT)'}</span>
                <Zap className="w-3.5 h-3.5" style={{ color: '#F59E0B' }} />
              </div>
              <div
                className="text-xl font-bold font-mono-code"
                style={{
                  color:
                    showCacheHitCol && avgStepMs > 0
                      ? 'var(--fg)'
                      : avgTtftMs > 0
                      ? getTtftColor(avgTtftMs)
                      : 'var(--fg)',
                }}
              >
                {showCacheHitCol && avgStepMs > 0
                  ? fmtDuration(avgStepMs)
                  : avgTtftMs > 0
                  ? fmtDuration(avgTtftMs)
                  : '—'}
              </div>
              <div className="text-[11px] font-mono-code" style={{ color: 'var(--muted)' }}>
                采样{' '}
                {Number(
                  showCacheHitCol && avgStepMs > 0 ? usage.ms_timed || 0 : usage.timed || 0
                ).toLocaleString()}{' '}
                次
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--muted)' }}>
                <span>平均生成吞吐</span>
                <Gauge className="w-3.5 h-3.5" style={{ color: '#EC4899' }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {avgTps ? `${avgTps}` : '—'}
                {avgTps && <span className="text-xs font-normal ml-1">tok/s</span>}
              </div>
              <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                ↑{fmtBytes(usage.up_bytes)} ↓{fmtBytes(usage.down_bytes)}
              </div>
            </LumenCard>
          </div>

          {/* Interactive Daily / Hourly Trend Bar Chart */}
          {series.length > 0 && (
            <LumenCard className="rounded-3xl p-5 space-y-3 text-xs" lift={false}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-bold flex items-center gap-1.5 text-sm shrink-0">
                    <BarChart3 className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>
                      {isProbeSeries
                        ? usage.bucket === 'hour'
                          ? '24 小时额度巡检采样分布'
                          : '每日额度巡检采样分布'
                        : usage.bucket === 'hour'
                        ? '24 小时分时趋势'
                        : '每日消耗与请求趋势'}
                    </span>
                  </span>
                  <span
                    className="font-mono-code text-[11px] hidden sm:inline truncate"
                    style={{ color: 'var(--muted)' }}
                  >
                    {isLocal
                      ? `共 ${localUsage.sessionCount} 会话`
                      : magpieUsage?.sessionCount !== undefined
                      ? `累计 ${magpieUsage.sessionCount} 会话`
                      : ''}
                  </span>
                </div>

                {isProbeSeries ? (
                  <span
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                  >
                    按巡检快照频次
                  </span>
                ) : (
                  <div
                    className="inline-flex flex-wrap max-w-full p-0.5 rounded-2xl sm:rounded-full text-[11px]"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {(isLocal
                      ? [
                          { id: 'calls', label: '按调用次数' },
                          { id: 'tokens', label: '按总 Token' },
                          showCacheHitCol
                            ? { id: 'cache', label: '按缓存读取' }
                            : { id: 'ttft', label: '按首字耗时' },
                        ]
                      : [
                          { id: 'cost', label: '按等值费用 ($)' },
                          { id: 'calls', label: '按调用次数' },
                          { id: 'tokens', label: '按总 Token' },
                        ]
                    ).map((m) => (
                      <button
                        key={m.id}
                        onClick={() => setChartMetric(m.id)}
                        className="px-2.5 py-1 rounded-full font-semibold cursor-pointer whitespace-nowrap"
                        style={
                          effectiveChartMetric === m.id
                            ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                            : { color: 'var(--muted)' }
                        }
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Dedicated Fixed-Height Hover Readout Strip (Zero Reflow Jitter) */}
              {inspectedBucket && (
                <div
                  className="px-3 py-1.5 rounded-xl min-h-[30px] flex items-center justify-between gap-2 text-[11px] font-mono-code overflow-hidden"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <span className="truncate">
                    {isProbeSeries ? (
                      <>
                        {inspectedBucket.label}：巡检 {inspectedBucket.calls || 0} 次
                        {inspectedBucket.pctCount > 0
                          ? ` · 均余 ${Math.round(
                              inspectedBucket.pctSum / inspectedBucket.pctCount
                            )}%`
                          : ''}
                      </>
                    ) : isLocal ? (
                      <>
                        {inspectedBucket.label}：{inspectedBucket.calls || 0} 次 · 入{' '}
                        {fmtCompact(inspectedBucket.input)} · 出{' '}
                        {fmtCompact(inspectedBucket.output)} · 缓存{' '}
                        {fmtCompact(inspectedBucket.cache_read)}
                      </>
                    ) : (
                      <>
                        {inspectedBucket.label}：{inspectedBucket.calls || 0} 次 · 入{' '}
                        {fmtCompact(inspectedBucket.input)} · 缓存{' '}
                        {fmtCompact(inspectedBucket.cache_read)} · $
                        {Number(inspectedBucket.cost || 0).toFixed(2)}
                      </>
                    )}
                  </span>
                  <span className="hidden md:inline shrink-0" style={{ color: 'var(--muted)' }}>
                    悬停柱条查看该时段明细
                  </span>
                </div>
              )}

              <div className="h-36 flex items-end gap-1 pt-2 pb-5 relative">
                {series.map((s, idx) => {
                  const val = seriesValues[idx];
                  const heightPct = Math.max(val > 0 ? 4 : 1, (val / maxSeriesVal) * 100);
                  const active = hoverIdx === idx;
                  const showTick =
                    series.length <= 12 || idx % Math.ceil(series.length / 8) === 0;
                  return (
                    <div
                      key={`${s.label}-${idx}`}
                      onMouseEnter={() => setHoverIdx(idx)}
                      onMouseLeave={() => setHoverIdx(null)}
                      className="flex-1 h-full flex flex-col justify-end items-center relative cursor-pointer min-w-0"
                    >
                      <div className="w-full h-full flex items-end">
                        <div
                          className="w-full rounded-t-md transition-all duration-200"
                          style={{
                            height: `${heightPct}%`,
                            background: active
                              ? 'var(--accent)'
                              : 'color-mix(in srgb, var(--accent) 55%, var(--surface-subtle))',
                          }}
                        />
                      </div>
                      {showTick && (
                        <span
                          className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[10px] font-mono-code whitespace-nowrap pointer-events-none"
                          style={{ color: 'var(--muted)' }}
                        >
                          {s.label}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </LumenCard>
          )}

          {/* 4-Way Breakdown Leaderboard Table */}
          <LumenCard className="rounded-3xl overflow-hidden text-xs" lift={false}>
            <div
              className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <div
                className="inline-flex flex-wrap p-0.5 rounded-full gap-0.5"
                style={{ background: 'var(--surface-subtle)' }}
              >
                {leaderboardTabs.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setRankTab(t.id)}
                    className="px-3 py-1 rounded-full font-semibold cursor-pointer transition"
                    style={
                      rankTab === t.id
                        ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--muted)' }}
                />
                <input
                  value={rankQuery}
                  onChange={(e) => setRankQuery(e.target.value)}
                  placeholder="筛选名称 / 模型 / 账号..."
                  className="pl-7 pr-3 py-1 rounded-full text-xs focus:outline-none w-48"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
              </div>
            </div>

            <div className="overflow-x-auto max-h-96 lumen-scroll">
              {isLocal && rankTab === 'keys' ? (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr
                      className="text-[11px]"
                      style={{
                        background: 'var(--surface-subtle)',
                        color: 'var(--muted)',
                        borderBottom: '1px solid var(--border)',
                      }}
                    >
                      <th className="py-2.5 px-4 font-semibold">托管账号 / 平台</th>
                      <th className="py-2.5 px-3 font-semibold text-center">探测状态</th>
                      <th className="py-2.5 px-3 font-semibold text-right">历史快照</th>
                      <th className="py-2.5 px-3 font-semibold text-right">最近巡检</th>
                      <th className="py-2.5 px-4 font-semibold min-w-[180px]">当前剩余额度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-8 text-center"
                          style={{ color: 'var(--muted)' }}
                        >
                          尚未添加托管账号，请在「额度池」中添加或导入账号
                        </td>
                      </tr>
                    ) : (
                      sortedRows.map((r, idx) => {
                        const pct = r.remainingPct;
                        const pctColor = getPctColor(pct);
                        return (
                          <tr
                            key={`${r.id}-${idx}`}
                            style={{ borderBottom: '1px solid var(--border)' }}
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-semibold truncate max-w-[260px]">{r.id}</div>
                              <div
                                className="text-[11px] font-mono-code truncate max-w-[260px]"
                                style={{ color: 'var(--muted)' }}
                              >
                                {r.provider}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <span
                                className="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold"
                                style={
                                  !r.hasResult
                                    ? {
                                        background: 'var(--surface-subtle)',
                                        color: 'var(--muted)',
                                      }
                                    : r.statusOk
                                    ? {
                                        background: 'rgba(16,185,129,0.14)',
                                        color: '#10B981',
                                      }
                                    : {
                                        background: 'rgba(239,68,68,0.14)',
                                        color: '#EF4444',
                                      }
                                }
                                title={r.errorMsg || undefined}
                              >
                                {!r.hasResult ? '未探测' : r.statusOk ? '正常在线' : '探测异常'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                              {Number(r.calls || 0).toLocaleString()} 点
                            </td>
                            <td
                              className="py-2.5 px-3 text-right font-mono-code text-[11px] whitespace-nowrap"
                              style={{ color: 'var(--muted)' }}
                            >
                              {fmtShortTime(r.checkedAt)}
                            </td>
                            <td className="py-2.5 px-4">
                              {pct !== null && pct !== undefined ? (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between font-mono-code text-[11px]">
                                    <span className="font-semibold" style={{ color: pctColor }}>
                                      {pct}%
                                    </span>
                                    {r.balanceText && (
                                      <span
                                        className="truncate max-w-[110px]"
                                        style={{ color: 'var(--muted)' }}
                                      >
                                        {r.balanceText}
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="h-1.5 rounded-full overflow-hidden"
                                    style={{ background: 'var(--surface-subtle)' }}
                                  >
                                    <div
                                      className="h-full rounded-full transition-all"
                                      style={{
                                        width: `${Math.max(2, Math.min(100, pct))}%`,
                                        background: pctColor,
                                      }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span
                                  className="font-mono-code text-[11px]"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {r.balanceText || '—'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr
                      className="text-[11px]"
                      style={{
                        background: 'var(--surface-subtle)',
                        color: 'var(--muted)',
                        borderBottom: '1px solid var(--border)',
                      }}
                    >
                      <th className="py-2.5 px-4 font-semibold">名称 / 归属</th>
                      <th className="py-2.5 px-3 font-semibold text-right">调用 / 错误</th>
                      <th className="py-2.5 px-3 font-semibold text-right">输入 / 输出</th>
                      <th className="py-2.5 px-3 font-semibold text-right">缓存读取</th>
                      <th className="py-2.5 px-3 font-semibold text-right">
                        {showCacheHitCol ? '缓存命中率' : '平均首字耗时'}
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right">生成速度</th>
                      <th className="py-2.5 px-4 font-semibold min-w-[160px]">
                        {isLocal ? '调用占比' : '等值费用占比'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-8 text-center"
                          style={{ color: 'var(--muted)' }}
                        >
                          {isLocal
                            ? '当前周期该维度暂无代理调用记录（在「🤖 AI 测联」测试对话或 Ping 后自动汇总）'
                            : '当前周期该维度暂无统计记录'}
                        </td>
                      </tr>
                    ) : (
                      sortedRows.slice(0, 50).map((r, idx) => {
                        const primaryTitle =
                          rankTab === 'accounts'
                            ? r.account || r.id
                            : rankTab === 'models'
                            ? r.model || r.name || r.id
                            : rankTab === 'agents'
                            ? r.name || r.id
                            : r.id;
                        const subTitle =
                          rankTab === 'accounts'
                            ? r.provider
                            : rankTab === 'models'
                            ? `${r.provider || ''}${r.host ? ` · ${r.host}` : ''}`
                            : rankTab === 'keys'
                            ? r.provider
                            : '';
                        const rowAvgTtftMs =
                          r.timed > 0 && r.ttft_ms > 0
                            ? Number(r.ttft_ms) / Number(r.timed)
                            : 0;
                        const rowTps =
                          r.decode_ms > 0
                            ? `${(Number(r.decode_out || 0) / (Number(r.decode_ms) / 1000)).toFixed(0)} tok/s`
                            : '—';
                        const costVal = Number(r.cost || 0);
                        const barPct = isLocal
                          ? Math.min(100, (Number(r.calls || 0) / maxRowCalls) * 100)
                          : Math.min(100, (costVal / maxRowCost) * 100);
                        const sharePct =
                          totalCalls > 0
                            ? ((Number(r.calls || 0) / totalCalls) * 100).toFixed(1)
                            : '0.0';

                        return (
                          <tr
                            key={`${r.id}-${idx}`}
                            style={{ borderBottom: '1px solid var(--border)' }}
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-semibold truncate max-w-[260px]">
                                {primaryTitle}
                              </div>
                              {subTitle && (
                                <div
                                  className="text-[11px] font-mono-code truncate max-w-[260px]"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {subTitle}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                              <span>{Number(r.calls || 0).toLocaleString()}</span>
                              {r.errors > 0 && (
                                <span className="text-red-500 ml-1 text-[11px]">
                                  ({r.errors}错)
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-code text-[11px] whitespace-nowrap">
                              {fmtCompact(r.input)} / {fmtCompact(r.output)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-code text-[11px] whitespace-nowrap">
                              {fmtCompact(r.cache_read)}
                            </td>
                            <td
                              className="py-2.5 px-3 text-right font-mono-code text-[11px] font-semibold whitespace-nowrap"
                              style={{
                                color: showCacheHitCol
                                  ? Number(r.input || 0) + Number(r.cache_read || 0) <= 0 ||
                                    Number(r.cache_read || 0) <= 0
                                    ? 'var(--muted)'
                                    : (Number(r.cache_read || 0) /
                                        (Number(r.input || 0) + Number(r.cache_read || 0))) *
                                        100 >=
                                      80
                                    ? '#10B981'
                                    : '#0EA5E9'
                                  : getTtftColor(rowAvgTtftMs),
                              }}
                            >
                              {showCacheHitCol
                                ? Number(r.input || 0) + Number(r.cache_read || 0) > 0
                                  ? `${(
                                      (Number(r.cache_read || 0) /
                                        (Number(r.input || 0) + Number(r.cache_read || 0))) *
                                      100
                                    ).toFixed(1)}%`
                                  : '—'
                                : fmtDuration(rowAvgTtftMs)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-code text-[11px] whitespace-nowrap">
                              {rowTps}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between font-mono-code text-[11px]">
                                  <span className="font-semibold">
                                    {isLocal ? `${sharePct}%` : `$${costVal.toFixed(2)}`}
                                  </span>
                                  {isLocal ? (
                                    <span style={{ color: 'var(--muted)' }}>
                                      {Number(r.calls || 0)} 次
                                    </span>
                                  ) : (
                                    r.credits > 0 && (
                                      <span style={{ color: 'var(--muted)' }}>
                                        {Number(r.credits).toFixed(1)} cr
                                      </span>
                                    )
                                  )}
                                </div>
                                <div
                                  className="h-1.5 rounded-full overflow-hidden"
                                  style={{ background: 'var(--surface-subtle)' }}
                                >
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${Math.max(2, barPct)}%`,
                                      background: 'var(--accent)',
                                    }}
                                  />
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </LumenCard>
        </>
      )}
    </div>
  );
}
