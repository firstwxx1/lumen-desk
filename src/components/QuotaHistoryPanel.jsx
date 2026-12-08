import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  RefreshCw,
  Search,
  TrendingDown,
  Zap,
} from 'lucide-react';
import LumenCard from './LumenCard';

const LINE_PALETTE = [
  '#F97316', // orange
  '#6366F1', // indigo
  '#10B981', // emerald
  '#0EA5E9', // sky
  '#EC4899', // pink
  '#A855F7', // purple
];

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

function fmtDateShort(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function fmtDateFull(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtDurationHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return '—';
  const mins = Math.round(hours * 60);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const days = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${days}天 ${remH}h` : `${days}天`;
}

function fmtBurnRate(pctPerHour) {
  if (!Number.isFinite(pctPerHour) || pctPerHour <= 0.001) return '0%/h';
  if (pctPerHour >= 1) return `-${pctPerHour.toFixed(1)}%/h`;
  const perDay = pctPerHour * 24;
  if (perDay >= 0.5) return `-${perDay.toFixed(1)}%/天`;
  return `-${pctPerHour.toFixed(2)}%/h`;
}

/**
 * Segment chronological quota points into distinct reset cycles.
 * Splits when `resetsAt` shifts by >15m OR when `left` jumps upward by >8% (recharge/reset).
 */
function segmentCycles(rawPoints) {
  const pts = (rawPoints || [])
    .map((p) => {
      const ts = new Date(p.at || p.ts).getTime();
      const left = Number(p.left ?? p.pct);
      const resetTs = p.resetsAt ? new Date(p.resetsAt).getTime() : null;
      const startTs = p.start ? new Date(p.start).getTime() : null;
      return {
        ts,
        left: Number.isFinite(left) ? Math.max(0, Math.min(100, left)) : 0,
        resetsAt: p.resetsAt || null,
        resetTs: Number.isFinite(resetTs) ? resetTs : null,
        startTs: Number.isFinite(startTs) ? startTs : null,
      };
    })
    .filter((p) => Number.isFinite(p.ts))
    .sort((a, b) => a.ts - b.ts);

  if (pts.length === 0) return [];

  const cycles = [];
  let current = [pts[0]];

  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const resetChanged =
      prev.resetTs &&
      cur.resetTs &&
      Math.abs(cur.resetTs - prev.resetTs) > 15 * 60_000;
    const jumpedUp = cur.left - prev.left > 8;
    const resetOccurredBetween =
      prev.resetTs && cur.ts > prev.resetTs + 60_000 && !cur.resetTs;

    if (resetChanged || jumpedUp || resetOccurredBetween) {
      cycles.push(current);
      current = [cur];
    } else {
      current.push(cur);
    }
  }
  cycles.push(current);

  return cycles.map((cPts, idx) => {
    let peak = cPts[0].left;
    let minLeft = cPts[0].left;
    let dropSum = 0;
    let activeDropMs = 0;

    for (let i = 0; i < cPts.length; i++) {
      if (cPts[i].left > peak) peak = cPts[i].left;
      if (cPts[i].left < minLeft) minLeft = cPts[i].left;
      if (i > 0) {
        const dt = cPts[i].ts - cPts[i - 1].ts;
        const dLeft = cPts[i - 1].left - cPts[i].left;
        if (dLeft > 0 && dt > 0) {
          dropSum += dLeft;
          // Cap any single gap at 12h so long offline pauses don't distort active burn rate
          activeDropMs += Math.min(dt, 12 * 3600_000);
        }
      }
    }

    const first = cPts[0];
    const last = cPts[cPts.length - 1];
    const resetPt = [...cPts].reverse().find((p) => p.resetTs);
    const totalDrop = Math.max(0, peak - last.left);

    // Recent active slope: prefer last active declining span within this cycle
    let recentRatePerHour = 0;
    if (cPts.length >= 2 && totalDrop > 0.1) {
      // Find the last point where left was higher than last.left, walking back up to 6h or 12 points
      let anchorIdx = cPts.length - 1;
      for (let i = cPts.length - 2; i >= 0; i--) {
        if (cPts[i].left > last.left + 0.05) {
          anchorIdx = i;
          // Keep walking back within same active burst (up to 6h window & 15 pts)
          if (
            cPts.length - 1 - i >= 12 ||
            last.ts - cPts[i].ts >= 6 * 3600_000
          ) {
            break;
          }
        } else if (anchorIdx < cPts.length - 1) {
          break;
        }
      }
      const spanHours = (last.ts - cPts[anchorIdx].ts) / 3600_000;
      const spanDrop = cPts[anchorIdx].left - last.left;
      if (spanHours >= 0.03 && spanDrop > 0.05) {
        recentRatePerHour = spanDrop / spanHours;
      } else if (activeDropMs >= 60_000 && dropSum > 0.05) {
        recentRatePerHour = dropSum / (activeDropMs / 3600_000);
      }
    }

    const activeRatePerHour =
      activeDropMs >= 60_000 && dropSum > 0.05
        ? dropSum / (activeDropMs / 3600_000)
        : recentRatePerHour;

    return {
      index: idx,
      points: cPts,
      startTs: first.ts,
      endTs: last.ts,
      resetTs: resetPt?.resetTs || null,
      resetsAt: resetPt?.resetsAt || null,
      peak,
      minLeft,
      endLeft: last.left,
      totalDrop,
      exhausted: minLeft <= 0.5,
      recentRatePerHour,
      activeRatePerHour,
    };
  });
}

/**
 * Compute burn analytics + depletion time forecast for a single quota line.
 */
function analyzeLine(rawPoints, focusCycleIdx = null) {
  const cycles = segmentCycles(rawPoints);
  const allPoints = cycles.flatMap((c) => c.points);
  if (allPoints.length === 0) {
    return {
      cycles: [],
      allPoints: [],
      latest: null,
      activeCycle: null,
      histAvgRatePerHour: 0,
      exhaustedCount: 0,
      forecast: {
        kind: 'empty',
        badge: '无数据',
        color: 'var(--muted)',
        headline: '暂无历史采样点',
        detail: '',
        depleteTs: null,
        projectedResetLeft: null,
        ratePerHour: 0,
      },
    };
  }

  const targetCycle =
    focusCycleIdx !== null && cycles[focusCycleIdx]
      ? cycles[focusCycleIdx]
      : cycles[cycles.length - 1];

  const burningCycles = cycles.filter(
    (c) => c.totalDrop >= 2 && c.activeRatePerHour > 0.02
  );
  const histAvgRatePerHour =
    burningCycles.length > 0
      ? burningCycles.reduce((s, c) => s + c.activeRatePerHour, 0) /
        burningCycles.length
      : 0;
  const exhaustedCount = cycles.filter((c) => c.exhausted).length;
  const latest = targetCycle.points[targetCycle.points.length - 1];
  const now = Date.now();
  const isHistoricalWindow = targetCycle.resetTs
    ? targetCycle.resetTs < now
    : now - targetCycle.endTs > 48 * 3600_000;

  const rate = targetCycle.recentRatePerHour || targetCycle.activeRatePerHour || 0;
  let forecast;

  if (targetCycle.endLeft <= 0.5) {
    const waitHours =
      targetCycle.resetTs && targetCycle.resetTs > now
        ? (targetCycle.resetTs - now) / 3600_000
        : 0;
    forecast = {
      kind: 'exhausted',
      badge: '已触顶 0%',
      color: '#EF4444',
      headline:
        waitHours > 0
          ? `已耗尽 · ${fmtDurationHours(waitHours)}后重置`
          : isHistoricalWindow
          ? '该周期已耗尽触顶'
          : '已耗尽 (0%)',
      detail: targetCycle.resetTs
        ? `重置时间：${fmtDateShort(targetCycle.resetTs)}`
        : '等待下个配额周期恢复',
      depleteTs: targetCycle.endTs,
      projectedResetLeft: 0,
      ratePerHour: rate,
    };
  } else if (rate > 0.05) {
    const hoursToZero = targetCycle.endLeft / rate;
    const depleteTs = targetCycle.endTs + hoursToZero * 3600_000;
    const willHitBeforeReset =
      targetCycle.resetTs && depleteTs < targetCycle.resetTs;
    const hoursUntilReset = targetCycle.resetTs
      ? Math.max(0, (targetCycle.resetTs - targetCycle.endTs) / 3600_000)
      : null;
    const projectedResetLeft =
      hoursUntilReset !== null
        ? Math.max(0, Math.round((targetCycle.endLeft - rate * hoursUntilReset) * 10) / 10)
        : null;

    if (willHitBeforeReset) {
      const earlyHours = (targetCycle.resetTs - depleteTs) / 3600_000;
      forecast = {
        kind: 'will_deplete',
        badge: isHistoricalWindow ? '复盘 · 会提前触顶' : '预计提前触顶',
        color: '#F59E0B',
        headline: isHistoricalWindow
          ? `按当时烧速 ${fmtDurationHours(hoursToZero)} 后触顶`
          : `预计 ${fmtDateShort(depleteTs)} 触顶（约 ${fmtDurationHours(hoursToZero)}）`,
        detail: `比重置 (${fmtDateShort(targetCycle.resetTs)}) 提前 ${fmtDurationHours(
          earlyHours
        )}`,
        depleteTs,
        projectedResetLeft: 0,
        ratePerHour: rate,
      };
    } else if (targetCycle.resetTs) {
      forecast = {
        kind: 'safe',
        badge: isHistoricalWindow ? '复盘 · 周期安全' : '周期内充裕',
        color: '#10B981',
        headline: isHistoricalWindow
          ? `周期安全 · 末次余量 ${targetCycle.endLeft.toFixed(1)}%`
          : `重置前预计仍余 ~${projectedResetLeft}%`,
        detail: `重置时间 ${fmtDateShort(targetCycle.resetTs)} · 按当前烧速可撑 ${fmtDurationHours(
          hoursToZero
        )}`,
        depleteTs,
        projectedResetLeft,
        ratePerHour: rate,
      };
    } else {
      forecast = {
        kind: hoursToZero <= 24 ? 'will_deplete' : 'burning',
        badge: hoursToZero <= 24 ? '持续消耗' : '平稳消耗',
        color: hoursToZero <= 24 ? '#F59E0B' : '#0EA5E9',
        headline: `按当前烧速约 ${fmtDurationHours(hoursToZero)} 用完`,
        detail: `预计耗尽时间：${fmtDateShort(depleteTs)}`,
        depleteTs,
        projectedResetLeft: null,
        ratePerHour: rate,
      };
    }
  } else {
    const estFullHours =
      histAvgRatePerHour > 0.05 ? targetCycle.endLeft / histAvgRatePerHour : null;
    forecast = {
      kind: 'idle',
      badge: targetCycle.endLeft >= 99.5 ? '满血待机' : '当前平稳',
      color: '#10B981',
      headline:
        targetCycle.endLeft >= 99.5
          ? '余量 100% · 暂未产生消耗'
          : `当前余量 ${targetCycle.endLeft.toFixed(1)}% · 近期无下降`,
      detail: estFullHours
        ? `参考历史活跃均速 ${fmtBurnRate(
            histAvgRatePerHour
          )}，满载约可撑 ${fmtDurationHours(estFullHours)}`
        : allPoints.length < 2
        ? '再累积 1 次以上轮询采样即可自动计算消耗速率'
        : '暂无明显下降趋势',
      depleteTs: null,
      projectedResetLeft: targetCycle.endLeft,
      ratePerHour: 0,
    };
  }

  return {
    cycles,
    allPoints,
    latest,
    activeCycle: targetCycle,
    histAvgRatePerHour,
    exhaustedCount,
    forecast,
  };
}

export default function QuotaHistoryPanel({
  defaultBaseUrl = 'http://127.0.0.1:3425',
  globalProxy = '',
  localAccounts = [],
  warnThreshold = 20,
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
  const [rangeKey, setRangeKey] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_hist_range');
      if (['24h', '7d', '30d', 'all'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'all';
  }); // '24h' | '7d' | '30d' | 'all'
  useEffect(() => {
    try {
      sessionStorage.setItem('lumen_hist_range', rangeKey);
    } catch {
      // ignore
    }
  }, [rangeKey]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [magpieRaw, setMagpieRaw] = useState([]);

  const [selectedAcctKey, setSelectedAcctKey] = useState('');
  const [selectedLineName, setSelectedLineName] = useState('');
  const [cycleMode, setCycleMode] = useState('range'); // 'range' | 'cycle'
  const [selectedCycleIdx, setSelectedCycleIdx] = useState(null);
  const [tableQuery, setTableQuery] = useState('');
  const [hoverIdx, setHoverIdx] = useState(null);

  const svgRef = useRef(null);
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

  const fetchMagpieHistory = async (silent = false) => {
    setLoading(true);
    setError('');
    try {
      const resp = await fetch('/api/quota-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'magpie',
          action: 'magpie_quotas_history',
          config: { baseUrl, days: 0 },
          globalProxy,
        }),
      });
      const res = await resp.json();
      if (!res.ok) {
        if (silent && !userPickedSourceRef.current) {
          switchSource('local', false);
          return;
        }
        setError(res.message || '未能拉取 Magpie 历史额度记录');
        return;
      }
      const list = Array.isArray(res.data) ? res.data : [];
      setMagpieRaw(list);
      if (
        silent &&
        !userPickedSourceRef.current &&
        list.length === 0 &&
        localAccounts.some(
          (a) => (Array.isArray(a.history) && a.history.length > 0) || a.lastResult?.ok
        )
      ) {
        switchSource('local', false);
      }
      if (!silent && onNotify) {
        onNotify(`已同步 ${list.length} 个账号的历史额度曲线`);
      }
    } catch (err) {
      if (silent && !userPickedSourceRef.current) {
        switchSource('local', false);
        return;
      }
      setError(err?.message || String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (source === 'magpie') {
      fetchMagpieHistory(true);
    }
  }, [source]);

  // Normalize both Magpie history and Local browser poll snapshots into one clean model
  const normalizedAccounts = useMemo(() => {
    if (source === 'magpie') {
      return (magpieRaw || []).map((acc, idx) => {
        const provider = acc.provider || 'unknown';
        const user = acc.user || acc.name || `账号 #${idx + 1}`;
        return {
          key: `mg:${provider}:${user}`,
          provider,
          providerLabel: PROVIDER_LABELS[provider] || provider,
          user,
          lines: (acc.lines || []).map((l) => ({
            name: l.name || '主配额',
            points: Array.isArray(l.points) ? l.points : [],
          })),
        };
      });
    }

    // Local monitored accounts from QuotaMonitorView
    return (localAccounts || [])
      .filter((a) => (a.history && a.history.length > 0) || a.lastResult?.ok)
      .map((a) => {
        const pts =
          Array.isArray(a.history) && a.history.length > 0
            ? a.history.map((h) => ({
                at: new Date(h.ts).toISOString(),
                left: Number(h.pct ?? 0),
                resetsAt: h.resetsAt || a.lastResult?.summary?.nextResetAt || null,
              }))
            : a.lastResult?.ok
            ? [
                {
                  at: new Date(a.lastResult.checkedAt || Date.now()).toISOString(),
                  left: Number(a.lastResult.summary?.remainingPct ?? 100),
                  resetsAt: a.lastResult.summary?.nextResetAt || null,
                },
              ]
            : [];
        return {
          key: `loc:${a.id}`,
          provider: a.provider,
          providerLabel: PROVIDER_LABELS[a.provider] || a.provider,
          user: a.name,
          lines: [
            {
              name: a.lastResult?.summary?.tier || '主配额余量',
              points: pts,
            },
          ],
        };
      });
  }, [source, magpieRaw, localAccounts]);

  // Range cutoff timestamp
  const cutoffTs = useMemo(() => {
    const now = Date.now();
    if (rangeKey === '24h') return now - 24 * 3600_000;
    if (rangeKey === '7d') return now - 7 * 24 * 3600_000;
    if (rangeKey === '30d') return now - 30 * 24 * 3600_000;
    return 0;
  }, [rangeKey]);

  // Flattened analyzed rows for all accounts x lines (for overview table + smart default selection)
  const allLineSummaries = useMemo(() => {
    const rows = [];
    for (const acc of normalizedAccounts) {
      for (const line of acc.lines) {
        const filteredPts = cutoffTs
          ? line.points.filter((p) => new Date(p.at).getTime() >= cutoffTs)
          : line.points;
        const ptsToUse = filteredPts.length > 0 ? filteredPts : line.points;
        const analysis = analyzeLine(ptsToUse, null);
        rows.push({
          acctKey: acc.key,
          provider: acc.provider,
          providerLabel: acc.providerLabel,
          user: acc.user,
          lineName: line.name,
          totalRawPoints: line.points.length,
          inRangePoints: filteredPts.length,
          analysis,
        });
      }
    }
    // Sort: highest urgency first, then richest point count
    const urgencyRank = {
      will_deplete: 0,
      exhausted: 1,
      burning: 2,
      safe: 3,
      idle: 4,
      empty: 5,
    };
    return rows.sort((a, b) => {
      const ua = urgencyRank[a.analysis.forecast.kind] ?? 9;
      const ub = urgencyRank[b.analysis.forecast.kind] ?? 9;
      if (ua !== ub) return ua - ub;
      return b.totalRawPoints - a.totalRawPoints;
    });
  }, [normalizedAccounts, cutoffTs]);

  // Auto-select the richest active account & line whenever data loads or source switches
  useEffect(() => {
    if (normalizedAccounts.length === 0) {
      setSelectedAcctKey('');
      setSelectedLineName('');
      return;
    }
    const stillExists = normalizedAccounts.some((a) => a.key === selectedAcctKey);
    if (!stillExists) {
      // Pick the account with the most historical points (e.g. Claude 5h or CodeArts)
      const best = [...allLineSummaries].sort(
        (a, b) => b.totalRawPoints - a.totalRawPoints
      )[0];
      if (best) {
        setSelectedAcctKey(best.acctKey);
        setSelectedLineName(best.lineName);
      } else {
        setSelectedAcctKey(normalizedAccounts[0].key);
        setSelectedLineName(normalizedAccounts[0].lines[0]?.name || '');
      }
      setCycleMode('range');
      setSelectedCycleIdx(null);
      setHoverIdx(null);
    }
  }, [normalizedAccounts, selectedAcctKey, allLineSummaries]);

  const currentAccount = useMemo(
    () =>
      normalizedAccounts.find((a) => a.key === selectedAcctKey) ||
      normalizedAccounts[0] ||
      null,
    [normalizedAccounts, selectedAcctKey]
  );

  const currentLine = useMemo(() => {
    if (!currentAccount) return null;
    return (
      currentAccount.lines.find((l) => l.name === selectedLineName) ||
      currentAccount.lines[0] ||
      null
    );
  }, [currentAccount, selectedLineName]);

  const rangedLinePoints = useMemo(() => {
    if (!currentLine) return [];
    if (!cutoffTs) return currentLine.points;
    const sub = currentLine.points.filter(
      (p) => new Date(p.at).getTime() >= cutoffTs
    );
    return sub.length > 0 ? sub : currentLine.points;
  }, [currentLine, cutoffTs]);

  const fullAnalysis = useMemo(
    () =>
      analyzeLine(
        rangedLinePoints,
        cycleMode === 'cycle' ? selectedCycleIdx : null
      ),
    [rangedLinePoints, cycleMode, selectedCycleIdx]
  );

  const activeCycleList = fullAnalysis.cycles;
  const displayedCycles = useMemo(() => {
    if (
      cycleMode === 'cycle' &&
      selectedCycleIdx !== null &&
      activeCycleList[selectedCycleIdx]
    ) {
      return [activeCycleList[selectedCycleIdx]];
    }
    return activeCycleList;
  }, [cycleMode, selectedCycleIdx, activeCycleList]);

  const displayedPoints = useMemo(
    () => displayedCycles.flatMap((c) => c.points),
    [displayedCycles]
  );

  // Chart geometry (SVG coordinate system: 880 x 268)
  const chartGeom = useMemo(() => {
    const W = 880;
    const H = 268;
    const padL = 44;
    const padR = 22;
    const padT = 18;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    if (displayedPoints.length === 0) {
      return { W, H, padL, padR, padT, padB, plotW, plotH, empty: true };
    }

    let minTs = displayedPoints[0].ts;
    let maxTs = displayedPoints[displayedPoints.length - 1].ts;
    const targetCycle = fullAnalysis.activeCycle;
    const fc = fullAnalysis.forecast;

    // Determine optional forecast projection endpoint (only when actively declining & endLeft > 0)
    let forecastEnd = null;
    let resetMarkerTs = null;
    const isRisk = fc.kind === 'will_deplete' || fc.kind === 'exhausted';
    if (
      targetCycle &&
      targetCycle.endLeft > 0.5 &&
      fc.ratePerHour > 0.05 &&
      fc.depleteTs &&
      fc.depleteTs > targetCycle.endTs
    ) {
      const actualSpan = Math.max(20 * 60_000, maxTs - minTs);
      // In focused single-cycle view allow wider extension so depletion at 0% is clearly visible
      const maxExtendRatio = cycleMode === 'cycle' ? 1.45 : 0.4;
      const maxExtendTs = maxTs + actualSpan * maxExtendRatio;
      const targetTs =
        targetCycle.resetTs &&
        targetCycle.resetTs > targetCycle.endTs &&
        targetCycle.resetTs < fc.depleteTs
          ? targetCycle.resetTs
          : fc.depleteTs;

      if (targetTs <= maxExtendTs) {
        const endY =
          targetTs === fc.depleteTs
            ? 0
            : Math.max(
                0,
                targetCycle.endLeft -
                  fc.ratePerHour * ((targetTs - targetCycle.endTs) / 3600_000)
              );
        forecastEnd = {
          ts: targetTs,
          left: endY,
          hitsZero: endY <= 0.5,
          isRisk: isRisk || endY <= 0.5,
        };
        maxTs = Math.max(maxTs, targetTs);
      } else {
        // Still project partway toward maxExtendTs so slope is visually legible
        const clampedLeft = Math.max(
          0,
          targetCycle.endLeft -
            fc.ratePerHour * ((maxExtendTs - targetCycle.endTs) / 3600_000)
        );
        forecastEnd = {
          ts: maxExtendTs,
          left: clampedLeft,
          hitsZero: clampedLeft <= 0.5,
          isRisk: isRisk || clampedLeft <= 0.5,
          truncated: true,
        };
        maxTs = maxExtendTs;
      }

      if (
        targetCycle.resetTs &&
        targetCycle.resetTs >= minTs &&
        targetCycle.resetTs <= maxTs
      ) {
        resetMarkerTs = targetCycle.resetTs;
      }
    }

    if (maxTs <= minTs) {
      minTs -= 1800_000;
      maxTs += 1800_000;
    }

    const xOf = (ts) => padL + ((ts - minTs) / (maxTs - minTs)) * plotW;
    const yOf = (left) => padT + (1 - Math.max(0, Math.min(100, left)) / 100) * plotH;

    // Build per-cycle SVG paths (breaks cleanly on resets instead of false diagonal lines)
    const segments = displayedCycles.map((c) => {
      const coords = c.points.map((p) => ({
        x: xOf(p.ts),
        y: yOf(p.left),
        pt: p,
      }));
      const lineD = coords
        .map((cPt, i) => `${i === 0 ? 'M' : 'L'}${cPt.x.toFixed(1)},${cPt.y.toFixed(1)}`)
        .join(' ');
      const areaD =
        coords.length >= 2
          ? `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${(
              padT + plotH
            ).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
          : '';
      return { cycle: c, coords, lineD, areaD };
    });

    const flatCoords = segments.flatMap((s) => s.coords);

    // 5 clean X-axis time ticks
    const tickCount = 5;
    const xTicks = Array.from({ length: tickCount }, (_, i) => {
      const ratio = i / (tickCount - 1);
      const ts = minTs + ratio * (maxTs - minTs);
      return { x: xOf(ts), label: fmtDateShort(ts) };
    });

    const lastCoord = flatCoords[flatCoords.length - 1] || null;
    const forecastLine =
      forecastEnd && lastCoord
        ? {
            x1: lastCoord.x,
            y1: lastCoord.y,
            x2: xOf(forecastEnd.ts),
            y2: yOf(forecastEnd.left),
            hitsZero: forecastEnd.hitsZero,
            isRisk: forecastEnd.isRisk,
            color: forecastEnd.isRisk ? '#EF4444' : '#10B981',
            label: forecastEnd.isRisk
              ? `预计触顶 ${fmtDateShort(fc.depleteTs)}`
              : `重置前仍余 ~${forecastEnd.left.toFixed(0)}%`,
          }
        : null;

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      empty: false,
      minTs,
      maxTs,
      xOf,
      yOf,
      segments,
      flatCoords,
      xTicks,
      forecastLine,
      resetMarkerX: resetMarkerTs ? xOf(resetMarkerTs) : null,
      warnY: yOf(warnThreshold),
    };
  }, [displayedPoints, displayedCycles, fullAnalysis, warnThreshold, cycleMode]);

  const handleSvgMouseMove = (e) => {
    if (!svgRef.current || chartGeom.empty || !chartGeom.flatCoords?.length) return;
    const clientX =
      typeof e.clientX === 'number'
        ? e.clientX
        : e.touches?.[0]?.clientX ?? e.changedTouches?.[0]?.clientX;
    if (typeof clientX !== 'number') return;
    const rect = svgRef.current.getBoundingClientRect();
    const mouseX = ((clientX - rect.left) / rect.width) * chartGeom.W;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < chartGeom.flatCoords.length; i++) {
      const d = Math.abs(chartGeom.flatCoords[i].x - mouseX);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const hoveredCoord =
    hoverIdx !== null && chartGeom.flatCoords?.[hoverIdx]
      ? chartGeom.flatCoords[hoverIdx]
      : null;
  const prevHoveredCoord =
    hoverIdx !== null && hoverIdx > 0 && chartGeom.flatCoords?.[hoverIdx - 1]
      ? chartGeom.flatCoords[hoverIdx - 1]
      : null;

  const filteredTableRows = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    if (!q) return allLineSummaries;
    return allLineSummaries.filter(
      (r) =>
        r.user.toLowerCase().includes(q) ||
        r.providerLabel.toLowerCase().includes(q) ||
        r.lineName.toLowerCase().includes(q)
    );
  }, [allLineSummaries, tableQuery]);

  const totalPointsAll = useMemo(
    () => allLineSummaries.reduce((s, r) => s + r.totalRawPoints, 0),
    [allLineSummaries]
  );

  const lineColor = useMemo(() => {
    if (!currentAccount || !currentLine) return LINE_PALETTE[0];
    const idx = currentAccount.lines.findIndex((l) => l.name === currentLine.name);
    return LINE_PALETTE[Math.max(0, idx) % LINE_PALETTE.length];
  }, [currentAccount, currentLine]);

  return (
    <div className="space-y-4 text-xs">
      {/* Top Source + Range + Refresh Bar */}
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
              🐦 Magpie 曲线 ({magpieRaw.length})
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
              💾 巡检快照 ({localAccounts.filter((a) => a.history?.length || a.lastResult?.ok).length})
            </button>
          </div>

          {source === 'magpie' && (
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchMagpieHistory(false);
              }}
              placeholder="http://127.0.0.1:3425"
              className="px-3 py-1 rounded-full font-mono-code text-xs w-44 focus:outline-none hidden sm:block"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          )}

          <span className="font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
            共 {totalPointsAll.toLocaleString()} 个历史采样点
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex p-0.5 rounded-full"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {[
              { id: '24h', label: '24h' },
              { id: '7d', label: '7天' },
              { id: '30d', label: '30天' },
              { id: 'all', label: '全部历史' },
            ].map((r) => (
              <button
                key={r.id}
                onClick={() => {
                  setRangeKey(r.id);
                  setCycleMode('range');
                  setSelectedCycleIdx(null);
                  setHoverIdx(null);
                }}
                className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition"
                style={
                  rangeKey === r.id
                    ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {r.label}
              </button>
            ))}
          </div>

          {source === 'magpie' && (
            <button
              onClick={() => fetchMagpieHistory(false)}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>同步</span>
            </button>
          )}
        </div>
      </LumenCard>

      {source === 'magpie' && error ? (
        <LumenCard className="rounded-3xl p-8 text-center space-y-2.5" lift={false}>
          <div className="text-sm font-bold text-red-500">未检测到 Magpie 历史接口</div>
          <p className="font-mono-code" style={{ color: 'var(--muted)' }}>
            {error}
          </p>
          <button
            onClick={() => switchSource('local', true)}
            className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            切换到「巡检探测快照」查看本工作台历史曲线 →
          </button>
        </LumenCard>
      ) : normalizedAccounts.length === 0 ? (
        <LumenCard className="rounded-3xl p-10 text-center space-y-2" lift={false}>
          <div className="text-sm font-bold">
            {loading
              ? '正在读取历史额度曲线...'
              : source === 'local'
              ? '本机尚无多点额度探测快照'
              : '未读取到历史额度采样点'}
          </div>
          <p style={{ color: 'var(--muted)' }}>
            {source === 'local'
              ? '在「额度池」添加 WorkBuddy / Gemini / Claude 账号并开启定时轮询（如 5m），每次探测都会自动沉淀为历史曲线用于耗尽预测。'
              : `请确认 Magpie 正在运行于 ${baseUrl}`}
          </p>
        </LumenCard>
      ) : (
        <>
          {/* Account Switcher Pill Ribbon */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lumen-scroll">
            {normalizedAccounts.map((acc) => {
              const isSelected = currentAccount?.key === acc.key;
              const ptsCount = acc.lines.reduce((s, l) => s + l.points.length, 0);
              const latestPt = acc.lines[0]?.points?.[acc.lines[0].points.length - 1];
              const leftVal = latestPt ? Number(latestPt.left) : null;
              return (
                <button
                  key={acc.key}
                  onClick={() => {
                    setSelectedAcctKey(acc.key);
                    const richestLine = [...acc.lines].sort(
                      (a, b) => b.points.length - a.points.length
                    )[0];
                    setSelectedLineName(richestLine?.name || acc.lines[0]?.name || '');
                    setCycleMode('range');
                    setSelectedCycleIdx(null);
                    setHoverIdx(null);
                  }}
                  className="px-3 py-1.5 rounded-full inline-flex items-center gap-2 shrink-0 cursor-pointer transition"
                  style={
                    isSelected
                      ? {
                          background: 'var(--fg)',
                          color: 'var(--bg)',
                          fontWeight: 600,
                        }
                      : {
                          background: 'var(--surface)',
                          border: '1px solid var(--border)',
                          color: 'var(--fg)',
                        }
                  }
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      background:
                        leftVal === null
                          ? '#94A3B8'
                          : leftVal <= 0.5
                          ? '#EF4444'
                          : leftVal <= warnThreshold
                          ? '#F59E0B'
                          : '#10B981',
                    }}
                  />
                  <span>{acc.providerLabel}</span>
                  <span className="font-mono-code opacity-80 max-w-[140px] truncate">
                    {acc.user}
                  </span>
                  <span className="font-mono-code text-[10px] opacity-65">
                    ({ptsCount})
                  </span>
                </button>
              );
            })}
          </div>

          {/* 4 Forecast & Burn KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div
                className="flex items-center justify-between text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>最新配额余量</span>
                <Zap className="w-3.5 h-3.5" style={{ color: lineColor }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {fullAnalysis.latest ? `${fullAnalysis.latest.left.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                {fullAnalysis.latest
                  ? `末次采样 ${fmtDateShort(fullAnalysis.latest.ts)}`
                  : '无采样'}
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div
                className="flex items-center justify-between text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>当前 / 历史活跃烧速</span>
                <Flame className="w-3.5 h-3.5" style={{ color: '#F97316' }} />
              </div>
              <div
                className="text-xl font-bold font-mono-code"
                style={{
                  color:
                    fullAnalysis.forecast.ratePerHour > 15
                      ? '#EF4444'
                      : fullAnalysis.forecast.ratePerHour > 5
                      ? '#F59E0B'
                      : 'var(--fg)',
                }}
              >
                {fullAnalysis.forecast.ratePerHour > 0.05
                  ? fmtBurnRate(fullAnalysis.forecast.ratePerHour)
                  : fullAnalysis.histAvgRatePerHour > 0.05
                  ? fmtBurnRate(fullAnalysis.histAvgRatePerHour)
                  : '平稳'}
              </div>
              <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                {fullAnalysis.forecast.ratePerHour > 0.05
                  ? `历史均速 ${fmtBurnRate(fullAnalysis.histAvgRatePerHour)}`
                  : '当前未见下降，显示历史均速'}
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div
                className="flex items-center justify-between text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>耗尽时间预测</span>
                {fullAnalysis.forecast.kind === 'safe' ||
                fullAnalysis.forecast.kind === 'idle' ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5"
                    style={{ color: '#10B981' }}
                  />
                ) : (
                  <AlertTriangle
                    className="w-3.5 h-3.5"
                    style={{ color: fullAnalysis.forecast.color }}
                  />
                )}
              </div>
              <div
                className="text-sm font-bold leading-snug pt-0.5 truncate"
                style={{ color: fullAnalysis.forecast.color }}
                title={fullAnalysis.forecast.headline}
              >
                {fullAnalysis.forecast.headline}
              </div>
              <div
                className="text-[11px] truncate"
                style={{ color: 'var(--muted)' }}
                title={fullAnalysis.forecast.detail}
              >
                {fullAnalysis.forecast.detail || '—'}
              </div>
            </LumenCard>

            <LumenCard className="rounded-3xl p-3.5 space-y-1" lift={false}>
              <div
                className="flex items-center justify-between text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <span>历史重置周期</span>
                <Clock className="w-3.5 h-3.5" style={{ color: '#6366F1' }} />
              </div>
              <div className="text-xl font-bold font-mono-code">
                {activeCycleList.length} 周期
              </div>
              <div className="text-[11px] font-mono-code" style={{ color: 'var(--muted)' }}>
                触顶 {fullAnalysis.exhaustedCount} 次 · 共{' '}
                {rangedLinePoints.length} 点
              </div>
            </LumenCard>
          </div>

          {/* Main Interactive SVG Burn Curve + Forecast Chart */}
          <LumenCard className="rounded-3xl p-5 space-y-3.5" lift={false}>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <TrendingDown className="w-4 h-4 shrink-0" style={{ color: lineColor }} />
                <span className="font-bold text-sm truncate">
                  {currentAccount?.providerLabel} · {currentAccount?.user}
                </span>

                {/* Line Selector Pills (e.g. 5 hours / 7 days / Credits) */}
                {currentAccount && currentAccount.lines.length > 0 && (
                  <div
                    className="inline-flex flex-wrap p-0.5 rounded-full gap-0.5"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    {currentAccount.lines.map((l, idx) => {
                      const active = currentLine?.name === l.name;
                      const dotColor = LINE_PALETTE[idx % LINE_PALETTE.length];
                      return (
                        <button
                          key={l.name}
                          onClick={() => {
                            setSelectedLineName(l.name);
                            setCycleMode('range');
                            setSelectedCycleIdx(null);
                            setHoverIdx(null);
                          }}
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                          style={
                            active
                              ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                              : { color: 'var(--muted)' }
                          }
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ background: dotColor }}
                          />
                          <span>{l.name}</span>
                          <span className="font-mono-code opacity-60">
                            ({l.points.length})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cycle Zoom Switcher (Full Timeline vs Zoom Single Cycle) */}
              {activeCycleList.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <div
                    className="inline-flex p-0.5 rounded-full"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <button
                      onClick={() => {
                        setCycleMode('range');
                        setSelectedCycleIdx(null);
                        setHoverIdx(null);
                      }}
                      className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
                      style={
                        cycleMode === 'range'
                          ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      全时段曲线
                    </button>
                    <button
                      onClick={() => {
                        setCycleMode('cycle');
                        // Default to the latest cycle that actually had meaningful burn
                        const latestBurning = [...activeCycleList]
                          .reverse()
                          .find((c) => c.totalDrop >= 2);
                        setSelectedCycleIdx(
                          latestBurning
                            ? latestBurning.index
                            : activeCycleList.length - 1
                        );
                        setHoverIdx(null);
                      }}
                      className="px-2.5 py-1 rounded-full font-semibold cursor-pointer"
                      style={
                        cycleMode === 'cycle'
                          ? { background: 'var(--surface-solid)', color: 'var(--fg)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      聚焦单周期
                    </button>
                  </div>

                  {cycleMode === 'cycle' && (
                    <select
                      value={selectedCycleIdx ?? activeCycleList.length - 1}
                      onChange={(e) => {
                        setSelectedCycleIdx(Number(e.target.value));
                        setHoverIdx(null);
                      }}
                      className="px-2.5 py-1 rounded-full font-mono-code focus:outline-none cursor-pointer max-w-[230px]"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border)',
                        color: 'var(--fg)',
                      }}
                    >
                      {[...activeCycleList].reverse().map((c) => (
                        <option key={c.index} value={c.index}>
                          #{c.index + 1} · {fmtDateShort(c.startTs)} (-{c.totalDrop.toFixed(0)}%)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Hover Readout Strip (Fixed Single-Line Height) */}
            <div
              className="px-3.5 py-2 rounded-2xl min-h-[34px] flex items-center justify-between gap-2 text-[11px] font-mono-code overflow-hidden"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {hoveredCoord ? (
                <>
                  <div className="flex items-center gap-3 min-w-0 truncate">
                    <span className="font-semibold shrink-0" style={{ color: 'var(--fg)' }}>
                      {fmtDateFull(hoveredCoord.pt.ts)}
                    </span>
                    <span className="shrink-0">
                      剩余{' '}
                      <b style={{ color: lineColor }}>
                        {hoveredCoord.pt.left.toFixed(2)}%
                      </b>
                    </span>
                    {prevHoveredCoord && (
                      <span className="shrink-0" style={{ color: 'var(--muted)' }}>
                        变化{' '}
                        <b
                          style={{
                            color:
                              hoveredCoord.pt.left < prevHoveredCoord.pt.left
                                ? '#F97316'
                                : hoveredCoord.pt.left > prevHoveredCoord.pt.left
                                ? '#10B981'
                                : 'var(--muted)',
                          }}
                        >
                          {hoveredCoord.pt.left >= prevHoveredCoord.pt.left ? '+' : ''}
                          {(
                            hoveredCoord.pt.left - prevHoveredCoord.pt.left
                          ).toFixed(2)}
                          %
                        </b>
                      </span>
                    )}
                    {hoveredCoord.pt.resetsAt && (
                      <span className="truncate hidden md:inline" style={{ color: 'var(--muted)' }}>
                        窗口重置：{fmtDateShort(hoveredCoord.pt.resetsAt)}
                      </span>
                    )}
                  </div>
                  <span className="hidden lg:inline shrink-0" style={{ color: 'var(--muted)' }}>
                    移动鼠标查看任意历史点位
                  </span>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-3 min-w-0 truncate">
                    <span className="shrink-0">
                      <b style={{ color: lineColor }}>━━</b> 实际余量曲线
                    </span>
                    {chartGeom.forecastLine && (
                      <span className="shrink-0">
                        <b style={{ color: chartGeom.forecastLine.color }}>┅┅</b>{' '}
                        {chartGeom.forecastLine.isRisk ? '耗尽风险预测' : '安全余量预测'}
                      </span>
                    )}
                    <span className="shrink-0">
                      <b style={{ color: '#F59E0B' }}>┄┄</b> 预警线 ({warnThreshold}%)
                    </span>
                    {chartGeom.resetMarkerX && (
                      <span className="shrink-0 hidden sm:inline">
                        <b style={{ color: '#0EA5E9' }}>┆</b> 窗口重置线
                      </span>
                    )}
                  </div>
                  <span className="hidden lg:inline shrink-0" style={{ color: 'var(--muted)' }}>
                    悬停曲线查看精确时间与单步掉电量
                  </span>
                </>
              )}
            </div>

            {/* Responsive SVG Chart */}
            {chartGeom.empty ? (
              <div
                className="h-56 flex items-center justify-center rounded-2xl"
                style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
              >
                当前范围暂无采样点
              </div>
            ) : (
              <div className="w-full overflow-x-auto lumen-scroll">
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                  className="w-full min-w-[540px] h-auto select-none cursor-crosshair"
                  onMouseMove={handleSvgMouseMove}
                  onMouseLeave={() => setHoverIdx(null)}
                  onTouchStart={handleSvgMouseMove}
                  onTouchMove={handleSvgMouseMove}
                >
                  <defs>
                    <linearGradient id="quotaBurnArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={lineColor} stopOpacity="0.02" />
                    </linearGradient>
                  </defs>

                  {/* Horizontal Y Gridlines (0, 25, 50, 75, 100%) */}
                  {[0, 25, 50, 75, 100].map((val) => {
                    const y = chartGeom.yOf(val);
                    return (
                      <g key={val}>
                        <line
                          x1={chartGeom.padL}
                          y1={y}
                          x2={chartGeom.W - chartGeom.padR}
                          y2={y}
                          stroke="var(--border)"
                          strokeWidth="1"
                        />
                        <text
                          x={chartGeom.padL - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          fontSize="10"
                          fontFamily="monospace"
                          fill="var(--muted)"
                        >
                          {val}%
                        </text>
                      </g>
                    );
                  })}

                  {/* Warning Threshold Dashed Line */}
                  <line
                    x1={chartGeom.padL}
                    y1={chartGeom.warnY}
                    x2={chartGeom.W - chartGeom.padR}
                    y2={chartGeom.warnY}
                    stroke="#F59E0B"
                    strokeOpacity="0.55"
                    strokeWidth="1.2"
                    strokeDasharray="4 4"
                  />

                  {/* Reset Boundary Vertical Line (if visible inside forecast window) */}
                  {chartGeom.resetMarkerX && (
                    <g>
                      <line
                        x1={chartGeom.resetMarkerX}
                        y1={chartGeom.padT}
                        x2={chartGeom.resetMarkerX}
                        y2={chartGeom.padT + chartGeom.plotH}
                        stroke="#0EA5E9"
                        strokeWidth="1.4"
                        strokeDasharray="4 3"
                      />
                      <text
                        x={chartGeom.resetMarkerX - 4}
                        y={chartGeom.padT + 12}
                        textAnchor="end"
                        fontSize="10"
                        fontFamily="monospace"
                        fill="#0EA5E9"
                      >
                        重置线
                      </text>
                    </g>
                  )}

                  {/* Reset-Jump Subtle Vertical Connectors Between Cycles */}
                  {chartGeom.segments.map((seg, i) => {
                    if (i === 0) return null;
                    const prevEnd =
                      chartGeom.segments[i - 1].coords[
                        chartGeom.segments[i - 1].coords.length - 1
                      ];
                    const curStart = seg.coords[0];
                    if (!prevEnd || !curStart) return null;
                    return (
                      <line
                        key={`jump-${i}`}
                        x1={prevEnd.x}
                        y1={prevEnd.y}
                        x2={curStart.x}
                        y2={curStart.y}
                        stroke="var(--muted)"
                        strokeOpacity="0.28"
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                    );
                  })}

                  {/* Actual Historical Burn Segments (Area + Stroke + Dots for sparse curves) */}
                  {chartGeom.segments.map((seg, idx) => (
                    <g key={`seg-${idx}`}>
                      {seg.areaD && (
                        <path d={seg.areaD} fill="url(#quotaBurnArea)" />
                      )}
                      {seg.coords.length >= 2 ? (
                        <path
                          d={seg.lineD}
                          fill="none"
                          stroke={lineColor}
                          strokeWidth="2.2"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      ) : null}
                      {(chartGeom.flatCoords.length <= 60 ||
                        seg.coords.length === 1) &&
                        seg.coords.map((c, cIdx) => (
                          <circle
                            key={`pt-${idx}-${cIdx}`}
                            cx={c.x}
                            cy={c.y}
                            r={seg.coords.length === 1 ? 4 : 2.6}
                            fill={lineColor}
                          />
                        ))}
                    </g>
                  ))}

                  {/* Dashed Linear Depletion Forecast Projection */}
                  {chartGeom.forecastLine && (
                    <g>
                      <line
                        x1={chartGeom.forecastLine.x1}
                        y1={chartGeom.forecastLine.y1}
                        x2={chartGeom.forecastLine.x2}
                        y2={chartGeom.forecastLine.y2}
                        stroke={chartGeom.forecastLine.color}
                        strokeWidth="2"
                        strokeDasharray="6 4"
                      />
                      <circle
                        cx={chartGeom.forecastLine.x2}
                        cy={chartGeom.forecastLine.y2}
                        r="4"
                        fill={chartGeom.forecastLine.color}
                      />
                      <text
                        x={Math.min(
                          chartGeom.W - chartGeom.padR - 4,
                          chartGeom.forecastLine.x2
                        )}
                        y={
                          chartGeom.forecastLine.y2 > chartGeom.padT + 36
                            ? chartGeom.forecastLine.y2 - 24
                            : chartGeom.forecastLine.y2 + 18
                        }
                        textAnchor="end"
                        fontSize="10"
                        fontWeight="bold"
                        fontFamily="monospace"
                        fill={chartGeom.forecastLine.color}
                      >
                        {chartGeom.forecastLine.label}
                      </text>
                    </g>
                  )}

                  {/* Interactive Hover Crosshair */}
                  {hoveredCoord && (
                    <g>
                      <line
                        x1={hoveredCoord.x}
                        y1={chartGeom.padT}
                        x2={hoveredCoord.x}
                        y2={chartGeom.padT + chartGeom.plotH}
                        stroke="var(--fg)"
                        strokeOpacity="0.3"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={hoveredCoord.x}
                        cy={hoveredCoord.y}
                        r="5"
                        fill={lineColor}
                        stroke="var(--surface-solid)"
                        strokeWidth="2"
                      />
                    </g>
                  )}

                  {/* X-Axis Timestamps */}
                  {chartGeom.xTicks.map((t, i) => (
                    <text
                      key={i}
                      x={t.x}
                      y={chartGeom.H - 8}
                      textAnchor={
                        i === 0
                          ? 'start'
                          : i === chartGeom.xTicks.length - 1
                          ? 'end'
                          : 'middle'
                      }
                      fontSize="10"
                      fontFamily="monospace"
                      fill="var(--muted)"
                    >
                      {t.label}
                    </text>
                  ))}
                </svg>
              </div>
            )}
          </LumenCard>

          {/* All-Accounts Burn Rate & Depletion Risk Overview Table */}
          <LumenCard className="rounded-3xl overflow-hidden" lift={false}>
            <div
              className="px-5 py-3 flex flex-wrap items-center justify-between gap-2"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <div className="flex items-center gap-2 font-bold text-sm">
                <Activity className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>全账号消耗速率 &amp; 耗尽风险一览 ({filteredTableRows.length})</span>
              </div>

              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--muted)' }}
                />
                <input
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder="搜平台 / 账号 / 配额窗口..."
                  className="pl-7 pr-3 py-1 rounded-full text-xs focus:outline-none w-52"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 lumen-scroll">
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
                    <th className="py-2.5 px-4 font-semibold">平台 &amp; 账号</th>
                    <th className="py-2.5 px-3 font-semibold">配额窗口</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[130px]">最新余量</th>
                    <th className="py-2.5 px-3 font-semibold text-right">近期 / 历史烧速</th>
                    <th className="py-2.5 px-3 font-semibold">耗尽预测 / 风险</th>
                    <th className="py-2.5 px-4 font-semibold text-right">周期 / 触顶</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTableRows.map((row) => {
                    const isFocused =
                      currentAccount?.key === row.acctKey &&
                      currentLine?.name === row.lineName;
                    const left = row.analysis.latest?.left ?? 0;
                    const fc = row.analysis.forecast;
                    const displayRate =
                      fc.ratePerHour > 0.05
                        ? fmtBurnRate(fc.ratePerHour)
                        : row.analysis.histAvgRatePerHour > 0.05
                        ? `均 ${fmtBurnRate(row.analysis.histAvgRatePerHour)}`
                        : '—';

                    return (
                      <tr
                        key={`${row.acctKey}::${row.lineName}`}
                        onClick={() => {
                          setSelectedAcctKey(row.acctKey);
                          setSelectedLineName(row.lineName);
                          setCycleMode('range');
                          setSelectedCycleIdx(null);
                          setHoverIdx(null);
                        }}
                        className="cursor-pointer transition hover:opacity-90"
                        style={{
                          borderBottom: '1px solid var(--border)',
                          background: isFocused
                            ? 'var(--accent-soft)'
                            : 'transparent',
                        }}
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-semibold">{row.providerLabel}</div>
                          <div
                            className="text-[11px] font-mono-code truncate max-w-[200px]"
                            style={{ color: 'var(--muted)' }}
                          >
                            {row.user}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-code font-medium">
                          {row.lineName}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div
                              className="flex-1 h-1.5 rounded-full overflow-hidden"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(2, left)}%`,
                                  background:
                                    left <= 0.5
                                      ? '#EF4444'
                                      : left <= warnThreshold
                                      ? '#F59E0B'
                                      : '#10B981',
                                }}
                              />
                            </div>
                            <span className="font-mono-code font-semibold w-11 text-right">
                              {left.toFixed(0)}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-code whitespace-nowrap">
                          {displayRate}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold mr-1.5"
                            style={{
                              background: `${fc.color}20`,
                              color: fc.color,
                            }}
                          >
                            {fc.badge}
                          </span>
                          <span
                            className="text-[11px]"
                            style={{ color: 'var(--muted)' }}
                          >
                            {fc.headline}
                          </span>
                        </td>
                        <td
                          className="py-2.5 px-4 text-right font-mono-code whitespace-nowrap"
                          style={{ color: 'var(--muted)' }}
                        >
                          {row.analysis.cycles.length} 周期
                          {row.analysis.exhaustedCount > 0 && (
                            <span className="text-red-500 ml-1">
                              · {row.analysis.exhaustedCount} 触顶
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </LumenCard>
        </>
      )}
    </div>
  );
}
