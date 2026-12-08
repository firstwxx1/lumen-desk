import React, { useState, useEffect } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Braces,
  Check,
  Clock,
  ExternalLink,
  Flame,
  KeyRound,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Table2,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import LumenCard from './LumenCard';
import ToolEmblem, { normalizeUrl } from './ToolEmblem';
import { SEARCH_ENGINES } from '../data/defaultData';
import { AMBIENT_TRACKS, ambientEngine } from '../utils/audioAmbient';

export default function AtelierView({
  siteConfig,
  tools,
  articles,
  todos,
  quickMemo,
  onChangeMemo,
  onToggleTodo,
  onAddTodo,
  onDeleteTodo,
  onVisitTool,
  onOpenToolDetail,
  onSwitchView,
  onOpenMiniTool,
  onOpenAiLab,
  onOpenQuota,
  onOpenArticle,
  onNotify,
}) {
  // Feature 6: Live AI Quota Health Digest embedded on Home Workbench
  const readQuotaSnapshot = () => {
    try {
      const accts = JSON.parse(localStorage.getItem('lumen_quota_accounts_v2') || '[]');
      const prefs = JSON.parse(localStorage.getItem('lumen_quota_prefs_v2') || '{}');
      return {
        accounts: Array.isArray(accts) ? accts : [],
        warnThreshold: Number(prefs?.warnThreshold || 20),
        activeAccountId: prefs?.activeAccountId || '',
      };
    } catch {
      return { accounts: [], warnThreshold: 20, activeAccountId: '' };
    }
  };
  const [quotaDigest, setQuotaDigest] = useState(readQuotaSnapshot);
  const [digestRefreshing, setDigestRefreshing] = useState(false);

  useEffect(() => {
    const syncDigest = () => setQuotaDigest(readQuotaSnapshot());
    window.addEventListener('lumen-cloud-hydrated', syncDigest);
    window.addEventListener('storage', syncDigest);
    return () => {
      window.removeEventListener('lumen-cloud-hydrated', syncDigest);
      window.removeEventListener('storage', syncDigest);
    };
  }, []);

  const handleQuickServerPoll = async () => {
    setDigestRefreshing(true);
    try {
      const resp = await fetch('/api/scheduler/run-now', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'poll' }),
      });
      const res = await resp.json();
      if (res?.ok && Array.isArray(res.quota?.accounts)) {
        localStorage.setItem('lumen_quota_accounts_v2', JSON.stringify(res.quota.accounts));
        setQuotaDigest(readQuotaSnapshot());
        if (onNotify) onNotify(res.summary || '已完成全池额度巡检');
      } else if (onNotify) {
        onNotify(res?.message || '已触发刷新');
      }
    } catch {
      if (onNotify) onNotify('刷新失败，请进入「额度」页检查网络与代理');
    } finally {
      setDigestRefreshing(false);
    }
  };

  const digestStats = (() => {
    const list = quotaDigest.accounts;
    const warn = quotaDigest.warnThreshold;
    let online = 0;
    let alerts = 0;
    let protectedCnt = 0;
    let expiringTotal = 0;
    let earliestReset = null;

    list.forEach((a) => {
      if (a.enabled === false) return;
      const res = a.lastResult;
      if (!res) return;
      if (!res.ok) {
        alerts += 1;
        return;
      }
      const pct = res.summary?.minRemainingPct ?? res.summary?.remainingPct ?? 100;
      const customProt = Number(a.protectThreshold || 0);
      if (pct <= 0) alerts += 1;
      else if (customProt > 0 && pct <= customProt) {
        protectedCnt += 1;
        alerts += 1;
      } else if (pct <= warn) {
        alerts += 1;
      } else {
        online += 1;
      }
      if (Number(res.summary?.expiringValue || 0) > 0) {
        expiringTotal += Number(res.summary.expiringValue);
      }
      if (res.summary?.nextResetAt) {
        const ts = new Date(res.summary.nextResetAt).getTime();
        if (!Number.isNaN(ts) && ts > Date.now() && (!earliestReset || ts < earliestReset)) {
          earliestReset = ts;
        }
      }
    });

    const active =
      list.find((a) => a.id === quotaDigest.activeAccountId) ||
      list.find((a) => a.enabled !== false && a.lastResult?.ok) ||
      list[0] ||
      null;

    let resetLabel = '';
    if (earliestReset) {
      const mins = Math.max(1, Math.round((earliestReset - Date.now()) / 60_000));
      const d = Math.floor(mins / 1440);
      const h = Math.floor((mins % 1440) / 60);
      const m = mins % 60;
      resetLabel = d > 0 ? `${d}天${h}h` : h > 0 ? `${h}h${m}m` : `${m}m`;
    }

    return {
      total: list.length,
      online,
      alerts,
      protectedCnt,
      expiringTotal,
      resetLabel,
      active,
    };
  })();
  const deckCandidates = tools.filter((t) => t.deck).slice(0, 5);
  const deckTools = deckCandidates.length > 0 ? deckCandidates : tools.slice(0, 5);

  const [activeDeckId, setActiveDeckId] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('lumen_atelier_ui') || '{}').activeDeckId;
      if (saved && deckTools.some((t) => t.id === saved)) return saved;
    } catch {
      // ignore
    }
    return deckTools[1]?.id || deckTools[0]?.id || '';
  });

  // Multi-Engine Quick Search Bar State
  const [engineId, setEngineId] = useState('local');
  const [heroSearch, setHeroSearch] = useState('');

  // Speed Dial Sort Mode: 'top' | 'recent' | 'deck'
  const [dialMode, setDialMode] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('lumen_atelier_ui') || '{}').dialMode || 'top';
    } catch {
      return 'top';
    }
  });

  // Right Card Tab: 'todo' | 'memo'
  const [noteTab, setNoteTab] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('lumen_atelier_ui') || '{}').noteTab || 'todo';
    } catch {
      return 'todo';
    }
  });
  const [newTodoText, setNewTodoText] = useState('');

  useEffect(() => {
    try {
      sessionStorage.setItem(
        'lumen_atelier_ui',
        JSON.stringify({ activeDeckId, dialMode, noteTab })
      );
    } catch {
      // ignore
    }
  }, [activeDeckId, dialMode, noteTab]);

  useEffect(() => {
    if (!deckTools.some((t) => t.id === activeDeckId) && deckTools[0]) {
      setActiveDeckId(deckTools[0].id);
    }
  }, [tools, activeDeckId]);

  const focused = deckTools.find((t) => t.id === activeDeckId) || deckTools[0];

  // Vinyl Ambient & Pomodoro State
  const [playingAudio, setPlayingAudio] = useState(false);
  const [trackIndex, setTrackIndex] = useState(0);
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    if (!timerRunning) return undefined;
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    return () => {
      ambientEngine.stop();
    };
  }, []);

  const toggleVinyl = () => {
    if (playingAudio) {
      ambientEngine.stop();
      setPlayingAudio(false);
    } else {
      ambientEngine.start(AMBIENT_TRACKS[trackIndex].id);
      setPlayingAudio(true);
    }
  };

  const cycleTrack = () => {
    const nextIdx = (trackIndex + 1) % AMBIENT_TRACKS.length;
    setTrackIndex(nextIdx);
    ambientEngine.start(AMBIENT_TRACKS[nextIdx].id);
    setPlayingAudio(true);
  };

  const applyPresetMinutes = (mins) => {
    setTimerRunning(false);
    setFocusMinutes(mins);
    setSecondsLeft(mins * 60);
  };

  const formatClock = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const activeEngine =
    SEARCH_ENGINES.find((e) => e.id === engineId) || SEARCH_ENGINES[0];

  const localHits =
    engineId === 'local' && heroSearch.trim()
      ? tools
          .filter((t) => {
            const q = heroSearch.trim().toLowerCase();
            return (
              t.name.toLowerCase().includes(q) ||
              (t.domain || '').toLowerCase().includes(q) ||
              (t.cat || '').toLowerCase().includes(q) ||
              (t.verdict || '').toLowerCase().includes(q)
            );
          })
          .slice(0, 5)
      : [];

  const handleEngineSearchSubmit = (e) => {
    e.preventDefault();
    const q = heroSearch.trim();
    if (!q) return;
    if (engineId === 'local') {
      if (localHits[0]) {
        onOpenToolDetail(localHits[0].id);
        setHeroSearch('');
      }
      return;
    }
    window.open(
      `${activeEngine.url}${encodeURIComponent(q)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const speedDialTools = [...tools]
    .sort((a, b) => {
      if (dialMode === 'top') return (b.clicks || 0) - (a.clicks || 0);
      if (dialMode === 'recent') return (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
      return Number(Boolean(b.deck)) - Number(Boolean(a.deck));
    })
    .slice(0, 6);

  const todoDoneCount = todos.filter((t) => t.done).length;
  const todoPercent = todos.length ? Math.round((todoDoneCount / todos.length) * 100) : 0;

  const handleAddTodoSubmit = (e) => {
    e.preventDefault();
    if (!newTodoText.trim()) return;
    onAddTodo(newTodoText.trim());
    setNewTodoText('');
  };

  const midOffset = (deckTools.length - 1) / 2;

  return (
    <div className="space-y-9">
      {/* Multi-Engine Aggregate Omnibox (Start-Page Powerhouse) */}
      <section className="relative z-20">
        <LumenCard className="rounded-3xl p-3 sm:p-4 space-y-2.5 overflow-visible" lift={false}>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {SEARCH_ENGINES.map((eng) => (
              <button
                key={eng.id}
                type="button"
                onClick={() => setEngineId(eng.id)}
                className="px-3 py-1 rounded-full font-medium transition cursor-pointer"
                style={
                  engineId === eng.id
                    ? { background: 'var(--fg)', color: 'var(--bg)' }
                    : { color: 'var(--muted)' }
                }
              >
                {eng.name}
              </button>
            ))}
          </div>

          <form onSubmit={handleEngineSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--accent)' }}
              />
              <input
                type="text"
                value={heroSearch}
                onChange={(e) => setHeroSearch(e.target.value)}
                placeholder={activeEngine.placeholder}
                className="w-full pl-10 pr-4 py-2.5 rounded-2xl text-xs sm:text-sm focus:outline-none"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--fg)',
                }}
              />
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-2xl text-xs font-semibold text-white shrink-0 cursor-pointer transition hover:opacity-90"
              style={{ background: 'var(--accent)' }}
            >
              {engineId === 'local' ? '直达' : `${activeEngine.name} 搜索 ↗`}
            </button>
          </form>

          {/* Instant Local Hits Dropdown */}
          {localHits.length > 0 && (
            <div
              className="p-2 rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {localHits.map((t) => (
                <div
                  key={t.id}
                  onClick={() => {
                    onOpenToolDetail(t.id);
                    setHeroSearch('');
                  }}
                  className="p-2.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer transition hover:opacity-90"
                  style={{ background: 'var(--surface-solid)' }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ToolEmblem tool={t} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{t.name}</div>
                      <div
                        className="text-xs font-mono-code truncate"
                        style={{ color: 'var(--muted)' }}
                      >
                        {t.domain}
                      </div>
                    </div>
                  </div>
                  <a
                    href={normalizeUrl(t.url || t.domain)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.stopPropagation();
                      onVisitTool(t.id);
                    }}
                    className="p-1.5 rounded-lg"
                    style={{ color: 'var(--accent)' }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              ))}
            </div>
          )}
        </LumenCard>
      </section>

      {/* Hero Split: Sculptural Editorial + 60fps Holographic Fan Card Deck */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-medium"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <span
              className="w-2 h-2 rounded-full animate-pulse"
              style={{ background: 'var(--accent)' }}
            />
            <span>CURATED WORKBENCH · 收录 {tools.length} 款工具 · 百宝箱 &amp; AI 测联</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.15]">
            {siteConfig.heroTitleLine1}
            <br />
            {siteConfig.heroTitleLine2}
            <br />
            <span
              className="font-serif-display italic font-normal"
              style={{ color: 'var(--accent)' }}
            >
              {siteConfig.heroHighlight}
            </span>
          </h1>

          <p
            className="text-sm sm:text-base leading-relaxed max-w-lg"
            style={{ color: 'var(--muted)' }}
          >
            {siteConfig.heroDescription}
          </p>

          {/* Active Card Live Dossier Strip */}
          {focused && (
            <LumenCard className="rounded-3xl p-5 space-y-3" lift={false}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <ToolEmblem tool={focused} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-bold truncate">{focused.name}</span>
                      {focused.shortcut && (
                        <span
                          className="text-xs px-2 py-0.5 rounded-full font-mono-code shrink-0"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          {focused.shortcut}
                        </span>
                      )}
                    </div>
                    <div
                      className="text-xs font-mono-code truncate"
                      style={{ color: 'var(--muted)' }}
                    >
                      {focused.domain} · 已直达 {focused.clicks || 0} 次
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => onOpenToolDetail(focused.id)}
                    className="px-3.5 py-2 rounded-full text-xs font-medium transition cursor-pointer hover:opacity-85"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                  >
                    读评测
                  </button>
                  <a
                    href={normalizeUrl(focused.url || focused.domain)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onVisitTool(focused.id)}
                    className="px-4 py-2 rounded-full text-xs font-semibold text-white shadow-sm transition hover:opacity-90 inline-flex items-center gap-1"
                    style={{ background: 'var(--accent)' }}
                  >
                    <span>直达</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                {focused.verdict}
              </p>
            </LumenCard>
          )}
        </div>

        {/* Right Interactive Holographic Fan Card Deck */}
        <div className="lg:col-span-6 flex flex-col items-center overflow-hidden sm:overflow-visible">
          <div className="fan-stage relative w-full h-[280px] sm:h-[372px] pt-2 sm:pt-3 flex items-center justify-center">
            {deckTools.map((t, idx) => {
              const offset = idx - midOffset;
              const isSelected = focused && t.id === focused.id;
              const baseAngle = isSelected ? 0 : offset * 8.5;
              const hoverAngle = isSelected ? 0 : offset * 13.5;
              const baseX = offset * 38;
              const hoverX = offset * 64;
              const baseY = Math.abs(offset) * 7;
              const hoverY = Math.abs(offset) * 11;
              const liftY = isSelected ? -26 : 0;
              const scale = isSelected ? 1.06 : 0.96;
              const zIndex = isSelected ? 30 : 10 + idx;

              return (
                <div
                  key={t.id}
                  onClick={() => setActiveDeckId(t.id)}
                  className="fan-card p-5 flex flex-col justify-between"
                  style={{
                    zIndex,
                    borderColor: isSelected ? t.color || 'var(--accent)' : 'var(--border-strong)',
                    '--base-x': `${baseX}px`,
                    '--hover-x': `${hoverX}px`,
                    '--base-y': `${baseY}px`,
                    '--hover-y': `${hoverY}px`,
                    '--base-rot': `${baseAngle}deg`,
                    '--hover-rot': `${hoverAngle}deg`,
                    '--lift-y': `${liftY}px`,
                    '--scale': scale,
                  }}
                >
                  <div className="space-y-3">
                    <div
                      className="flex items-center justify-between text-xs font-mono-code"
                      style={{ color: 'var(--muted)' }}
                    >
                      <span>{t.serial || `NO.00${idx + 1}`}</span>
                      <span
                        className="px-2 py-0.5 rounded-full text-xs truncate max-w-[96px]"
                        style={{
                          background: `${t.color || '#E04F33'}18`,
                          color: t.color || 'var(--accent)',
                        }}
                      >
                        {t.cat}
                      </span>
                    </div>
                    <div className="pt-2">
                      <ToolEmblem tool={t} size="md" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold tracking-tight truncate">{t.name}</h3>
                      <div
                        className="text-xs font-mono-code mt-0.5 truncate"
                        style={{ color: 'var(--muted)' }}
                      >
                        {t.domain}
                      </div>
                    </div>
                    <p
                      className="text-xs leading-relaxed line-clamp-3"
                      style={{ color: 'var(--muted)' }}
                    >
                      {t.verdict}
                    </p>
                  </div>

                  <div
                    className="pt-3 flex items-center justify-between text-xs font-mono-code"
                    style={{ borderTop: '1px solid var(--border)' }}
                  >
                    <span className="truncate">{t.pricing}</span>
                    <span style={{ color: t.color || 'var(--accent)', fontWeight: 700 }}>
                      PICK ✦
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div
            className="text-xs font-mono-code flex items-center gap-2"
            style={{ color: 'var(--muted)' }}
          >
            <span>← 悬停展开扇形牌阵 · 点击卡牌提至台前 →</span>
          </div>
        </div>
      </section>

      {/* One-Click Built-in Mini-Toolbox, AI Lab & Quota Radar Quick Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { id: 'ai-lab', label: 'AI 测联 & 对话', icon: Bot, color: '#E04F33', action: 'ai' },
          { id: 'quota', label: 'AI 额度雷达', icon: Activity, color: '#0EA5E9', action: 'quota' },
          { id: 'vps-scripts', label: 'IP 体检 & 脚本', icon: Radar, color: '#10B981' },
          { id: 'json', label: 'JSON 格式化', icon: Braces, color: '#F97316' },
          { id: 'codec', label: 'JWT & Base64', icon: Terminal, color: '#6366F1' },
          { id: 'snippets', label: '我的命令片段', icon: Sparkles, color: '#F59E0B' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <LumenCard
              key={item.id}
              onClick={() =>
                item.action === 'ai'
                  ? onOpenAiLab && onOpenAiLab()
                  : item.action === 'quota'
                  ? onOpenQuota && onOpenQuota()
                  : onOpenMiniTool(item.id)
              }
              className="cursor-pointer rounded-2xl px-3.5 py-3 flex items-center gap-2.5"
            >
              <span
                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                style={{ background: `${item.color}18`, color: item.color }}
              >
                <Icon className="w-4 h-4" />
              </span>
              <span className="text-xs font-bold truncate">{item.label}</span>
            </LumenCard>
          );
        })}
      </section>

      {/* Feature 6: Live AI Quota Health Digest Strip on Home Workbench */}
      {digestStats.total > 0 && (
        <LumenCard
          className="rounded-3xl px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
          lift={false}
        >
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <span
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: 'rgba(14,165,233,0.14)', color: '#0EA5E9' }}
              >
                <Activity className="w-4 h-4" />
              </span>
              <div>
                <div className="font-bold flex items-center gap-1.5">
                  <span>AI 账号额度健康快报</span>
                  <span
                    className="text-[10px] font-mono-code px-1.5 py-0.2 rounded-full"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                  >
                    {digestStats.online}/{digestStats.total} 在线
                  </span>
                </div>
                <div
                  className="text-[11px] font-mono-code flex flex-wrap items-center gap-2 mt-0.5"
                  style={{ color: 'var(--muted)' }}
                >
                  {digestStats.active && (
                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--fg)' }}>
                      <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                      <span className="font-semibold truncate max-w-[140px]">
                        {digestStats.active.name}
                      </span>
                      {digestStats.active.lastResult?.ok && digestStats.active.lastResult?.summary && (
                        <span style={{ color: '#10B981' }}>
                          {digestStats.active.lastResult.summary.displayText ||
                            (digestStats.active.lastResult.summary.unit === '%'
                              ? `${digestStats.active.lastResult.summary.remainingPct ?? 0}%`
                              : `${Number(
                                  digestStats.active.lastResult.summary.remainingValue ?? 0
                                ).toLocaleString()} ${
                                  digestStats.active.lastResult.summary.unit || ''
                                }`)}
                        </span>
                      )}
                    </span>
                  )}
                  {digestStats.alerts > 0 && (
                    <span className="inline-flex items-center gap-1" style={{ color: '#D97706' }}>
                      {digestStats.protectedCnt > 0 ? (
                        <ShieldAlert className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      <span>
                        {digestStats.alerts} 项预警
                        {digestStats.protectedCnt > 0 ? ` (含${digestStats.protectedCnt}保护)` : ''}
                      </span>
                    </span>
                  )}
                  {digestStats.expiringTotal > 0 && (
                    <span className="inline-flex items-center gap-1" style={{ color: '#D97706' }}>
                      <Flame className="w-3 h-3" />
                      <span>临期 {digestStats.expiringTotal.toLocaleString()}</span>
                    </span>
                  )}
                  {digestStats.resetLabel && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>最快重置 {digestStats.resetLabel}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleQuickServerPoll}
              disabled={digestRefreshing}
              className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-85 disabled:opacity-50"
              style={{ background: 'var(--surface-subtle)' }}
              title="触发服务端刷新全池账号额度"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${digestRefreshing ? 'animate-spin' : ''}`} />
              <span>一键刷新</span>
            </button>
            <button
              onClick={() => onOpenQuota && onOpenQuota('matrix')}
              className="px-3.5 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-90"
              style={{ background: 'var(--accent)' }}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>对比矩阵 →</span>
            </button>
          </div>
        </LumenCard>
      )}

      {/* Signature Workbench Bento Trio: Vinyl Focus Pod + Smart Speed Dial + Todo/Memo */}
      <section className="grid grid-cols-1 md:grid-cols-12 gap-5">
        {/* Vinyl Ambient Focus Capsule */}
        <LumenCard className="md:col-span-4 rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>黑胶白噪音专注舱</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleVinyl}
                className="p-1 rounded-full cursor-pointer"
                title={playingAudio ? '静音环境声' : '开启真实白噪音'}
                style={{ color: 'var(--accent)' }}
              >
                {playingAudio ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 opacity-60" />
                )}
              </button>
              <div className="flex items-end gap-0.5 h-3.5">
                {[0, 0.2, 0.4].map((delay, i) => (
                  <span
                    key={i}
                    className={`w-1 bg-current rounded-full h-full ${
                      playingAudio ? 'eq-bar' : 'opacity-25'
                    }`}
                    style={{ color: 'var(--accent)', animationDelay: `${delay}s` }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={toggleVinyl}
              title="点击播放 / 暂停合成白噪音"
              className="relative w-16 h-16 rounded-full shrink-0 flex items-center justify-center shadow-md cursor-pointer"
              style={{
                background:
                  'radial-gradient(circle, var(--accent) 0%, #18181B 32%, #27272A 34%, #09090B 100%)',
              }}
            >
              <div
                className={`${
                  playingAudio ? 'vinyl-spinning' : ''
                } w-full h-full rounded-full flex items-center justify-center border border-white/15`}
              >
                <span className="w-4 h-4 rounded-full bg-white/90 flex items-center justify-center text-xs text-black font-bold">
                  ♪
                </span>
              </div>
            </button>

            <div className="min-w-0 flex-1">
              <div className="text-xs font-mono-code" style={{ color: 'var(--muted)' }}>
                {playingAudio ? 'PLAYING · WEB AUDIO' : 'CLICK RECORD TO PLAY'}
              </div>
              <div className="text-sm font-bold truncate mt-0.5">
                {AMBIENT_TRACKS[trackIndex].name}
              </div>
              <button
                onClick={cycleTrack}
                className="text-xs mt-1 underline underline-offset-4 cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                切换声景 ↻
              </button>
            </div>
          </div>

          <div
            className="p-3.5 rounded-2xl flex items-center justify-between gap-2"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <div>
              <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted)' }}>
                <span>专注</span>
                {[15, 25, 45].map((m) => (
                  <button
                    key={m}
                    onClick={() => applyPresetMinutes(m)}
                    className="px-1.5 py-0.5 rounded font-mono-code cursor-pointer transition"
                    style={{
                      background: focusMinutes === m ? 'var(--surface-solid)' : 'transparent',
                      color: focusMinutes === m ? 'var(--fg)' : 'var(--muted)',
                    }}
                  >
                    {m}m
                  </button>
                ))}
              </div>
              <div className="text-xl font-bold font-mono-code mt-0.5">
                {formatClock(secondsLeft)}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => applyPresetMinutes(focusMinutes)}
                title="重置计时"
                className="p-2 rounded-full cursor-pointer transition hover:opacity-80"
                style={{ background: 'var(--surface-solid)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setTimerRunning((r) => !r)}
                className="px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer"
                style={{ background: 'var(--fg)', color: 'var(--bg)' }}
              >
                {timerRunning ? '暂停' : '开始'}
              </button>
            </div>
          </div>
        </LumenCard>

        {/* Smart High-Frequency Speed Dial Matrix */}
        <LumenCard className="md:col-span-5 rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              {[
                { id: 'top', label: '常用 🔥' },
                { id: 'recent', label: '最近 🕒' },
                { id: 'deck', label: '置顶 ★' },
              ].map((m) => (
                <button
                  key={m.id}
                  onClick={() => setDialMode(m.id)}
                  className="px-2.5 py-1 rounded-full font-medium cursor-pointer transition"
                  style={
                    dialMode === m.id
                      ? { background: 'var(--fg)', color: 'var(--bg)' }
                      : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => onSwitchView('vault')}
              style={{ color: 'var(--accent)' }}
              className="font-medium hover:underline cursor-pointer"
            >
              全部 ({tools.length}) →
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {speedDialTools.map((t) => (
              <div
                key={t.id}
                onClick={() => onOpenToolDetail(t.id)}
                className="group cursor-pointer p-2.5 rounded-2xl flex items-center justify-between gap-2 transition hover:opacity-90"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ToolEmblem tool={t} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{t.name}</div>
                    <div
                      className="text-xs font-mono-code truncate flex items-center gap-1"
                      style={{ color: 'var(--muted)' }}
                    >
                      <Flame className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />
                      <span>{t.clicks || 0}</span>
                    </div>
                  </div>
                </div>
                <a
                  href={normalizeUrl(t.url || t.domain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onVisitTool(t.id);
                  }}
                  title={`新窗口打开 ${t.name}`}
                  className="p-1.5 rounded-lg opacity-60 group-hover:opacity-100 transition shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ))}
          </div>
        </LumenCard>

        {/* Dual-Tab Card: Daily Todo Checklist + Inspiration Scratchpad */}
        <LumenCard className="md:col-span-3 rounded-3xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs">
            <div
              className="flex items-center p-0.5 rounded-full"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <button
                onClick={() => setNoteTab('todo')}
                className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition"
                style={{
                  background: noteTab === 'todo' ? 'var(--surface-solid)' : 'transparent',
                }}
              >
                待办 {todoPercent}%
              </button>
              <button
                onClick={() => setNoteTab('memo')}
                className="px-2.5 py-1 rounded-full font-semibold cursor-pointer transition"
                style={{
                  background: noteTab === 'memo' ? 'var(--surface-solid)' : 'transparent',
                }}
              >
                便签
              </button>
            </div>
            <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
              {noteTab === 'todo' ? `${todoDoneCount}/${todos.length}` : 'AUTO'}
            </span>
          </div>

          {noteTab === 'todo' ? (
            <div className="space-y-2.5 flex-1 flex flex-col justify-between">
              {/* Thin Progress Bar */}
              <div
                className="h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${todoPercent}%`, background: 'var(--accent)' }}
                />
              </div>

              <div className="space-y-1.5 max-h-32 overflow-y-auto pr-0.5 text-xs">
                {todos.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2 group"
                  >
                    <button
                      onClick={() => onToggleTodo(item.id)}
                      className="flex items-start gap-2 text-left cursor-pointer flex-1 min-w-0"
                    >
                      <span
                        className="mt-0.5 w-4 h-4 rounded-md shrink-0 flex items-center justify-center text-white transition"
                        style={{
                          background: item.done ? 'var(--accent)' : 'transparent',
                          border: `1.5px solid ${
                            item.done ? 'var(--accent)' : 'var(--border-strong)'
                          }`,
                        }}
                      >
                        {item.done && <Check className="w-3 h-3" />}
                      </span>
                      <span
                        className={`leading-snug ${
                          item.done ? 'line-through opacity-50' : ''
                        }`}
                      >
                        {item.text}
                      </span>
                    </button>
                    <button
                      onClick={() => onDeleteTodo(item.id)}
                      className="opacity-65 sm:opacity-0 sm:group-hover:opacity-70 hover:text-red-500 cursor-pointer shrink-0 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                    </button>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddTodoSubmit} className="flex gap-1.5">
                <input
                  value={newTodoText}
                  onChange={(e) => setNewTodoText(e.target.value)}
                  placeholder="添加今日待办..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-xs focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
                <button
                  type="submit"
                  className="p-1.5 rounded-xl text-white cursor-pointer shrink-0"
                  style={{ background: 'var(--accent)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          ) : (
            <textarea
              value={quickMemo}
              onChange={(e) => onChangeMemo(e.target.value)}
              rows={6}
              placeholder="随手记录待测试的新网站或灵感..."
              className="w-full rounded-2xl p-3 text-xs leading-relaxed focus:outline-none resize-none flex-1"
              style={{
                background: 'var(--surface-subtle)',
                color: 'var(--fg)',
                border: '1px solid var(--border)',
              }}
            />
          )}
        </LumenCard>
      </section>

      {/* Featured Deep-Dive Essays & Tool Reviews */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
              FIELD NOTES &amp; JOURNAL
            </div>
            <h2 className="text-xl font-bold tracking-tight mt-0.5">近期评测长文与工具手记</h2>
          </div>
          <button
            onClick={() => onSwitchView('journal')}
            className="text-xs font-medium hover:underline cursor-pointer"
            style={{ color: 'var(--muted)' }}
          >
            进入评测长文室 / 写新文章 →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {articles.slice(0, 2).map((post, i) => (
            <LumenCard
              key={post.id}
              as="article"
              onClick={() => onOpenArticle(post.id)}
              className="cursor-pointer rounded-3xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-3">
                <div
                  className="flex items-center justify-between text-xs font-mono-code"
                  style={{ color: 'var(--muted)' }}
                >
                  <span>ESSAY 0{i + 1}</span>
                  <span>{post.category}</span>
                </div>
                <h3 className="text-lg font-bold leading-snug line-clamp-2">{post.title}</h3>
                <p
                  className="text-xs leading-relaxed line-clamp-3"
                  style={{ color: 'var(--muted)' }}
                >
                  {post.summary}
                </p>
              </div>
              <div
                className="flex items-center justify-between pt-3 text-xs font-medium"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
                  {post.date}
                </span>
                <span style={{ color: 'var(--accent)' }}>阅读全文 →</span>
              </div>
            </LumenCard>
          ))}

          {tools[0] && (
            <LumenCard
              as="article"
              onClick={() => onOpenToolDetail(tools[0].id)}
              className="cursor-pointer rounded-3xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-3">
                <div
                  className="flex items-center justify-between text-xs font-mono-code"
                  style={{ color: 'var(--muted)' }}
                >
                  <span>MOST VISITED</span>
                  <span>{tools[0].cat}</span>
                </div>
                <h3 className="text-lg font-bold leading-snug">
                  {tools[0].name}：{tools[0].verdict}
                </h3>
                <p
                  className="text-xs leading-relaxed line-clamp-3"
                  style={{ color: 'var(--muted)' }}
                >
                  {tools[0].story}
                </p>
              </div>
              <div
                className="flex items-center justify-between pt-3 text-xs font-medium"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
                  {tools[0].domain}
                </span>
                <span style={{ color: 'var(--accent)' }}>查看工具卡 →</span>
              </div>
            </LumenCard>
          )}
        </div>
      </section>
    </div>
  );
}
