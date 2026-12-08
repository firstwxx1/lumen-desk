import React, { useState, useMemo } from 'react';
import {
  Activity,
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Radar,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import LumenCard from './LumenCard';
import {
  VPS_SCRIPTS,
  VPS_SCRIPT_CATEGORIES,
  resolveScriptCommand,
} from '../data/vpsScripts';

function RiskPill({ label, active, danger = false }) {
  const style = active
    ? danger
      ? { background: 'rgba(239,68,68,0.14)', color: '#EF4444', border: '1px solid rgba(239,68,68,0.28)' }
      : { background: 'rgba(245,158,11,0.14)', color: '#D97706', border: '1px solid rgba(245,158,11,0.28)' }
    : { background: 'rgba(16,185,129,0.11)', color: '#10B981', border: '1px solid rgba(16,185,129,0.24)' };
  return (
    <span
      className="px-2 py-0.5 rounded-full text-[11px] font-mono-code font-medium inline-flex items-center gap-1"
      style={style}
    >
      <span>{active ? (danger ? '✕' : '●') : '✓'}</span>
      <span>{label}</span>
    </span>
  );
}

export default function IpQualityHub({ onCopy, onSaveToSnippets }) {
  // Online Multi-Source IP Quality Inspector State
  const [ipInput, setIpInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState('');
  const [ipReport, setIpReport] = useState(null);

  // Curated VPS Script Library State
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const [proxyUrl, setProxyUrl] = useState('');
  const [showAdvancedParams, setShowAdvancedParams] = useState(false);
  const [selectedVariants, setSelectedVariants] = useState({});
  const [copiedId, setCopiedId] = useState(null);

  const runOnlineCheck = async ({ mode = 'target', customTarget } = {}) => {
    const q = customTarget !== undefined ? customTarget : ipInput.trim();
    const effectiveMode = mode === 'target' && !q ? 'client' : mode;
    setInspecting(true);
    setInspectError('');
    try {
      const resp = await fetch('/api/ip-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          mode: effectiveMode,
          target: effectiveMode === 'target' ? q : '',
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.message || `检测失败 (HTTP ${resp.status})`);
      }
      setIpReport(data);
      if (effectiveMode !== 'target' && data.ip && !ipInput.trim()) {
        setIpInput(data.ip);
      }
    } catch (err) {
      setInspectError(err?.message || '请求失败，请检查网络连接');
    } finally {
      setInspecting(false);
    }
  };

  const handleCopyScript = async (script, cmd) => {
    await onCopy(cmd, `已复制「${script.name}」命令`);
    setCopiedId(script.id);
    setTimeout(() => setCopiedId((cur) => (cur === script.id ? null : cur)), 1500);
  };

  const filteredScripts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return VPS_SCRIPTS.filter((s) => {
      const catOk = category === '全部' || s.category === category;
      if (!catOk) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.author.toLowerCase().includes(q) ||
        s.desc.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        (s.tags || []).some((t) => t.toLowerCase().includes(q)) ||
        s.variants.some((v) => v.cmd.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  const activeTargetIpForScripts = ipReport?.ip || (ipInput.trim() || '');

  return (
    <div className="space-y-5 text-xs">
      {/* PART 1: Online Multi-Source IP Quality & Risk Inspector */}
      <LumenCard className="rounded-3xl p-4 sm:p-5 space-y-4" lift={false}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0"
              style={{ background: 'rgba(16,185,129,0.14)', color: '#10B981' }}
            >
              <Radar className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm sm:text-base font-bold">在线 IP 纯净度与风险速查</h2>
                <span
                  className="text-[10px] font-mono-code px-2 py-0.5 rounded-full"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  4 源交叉验证
                </span>
              </div>
              <p className="text-[11px] sm:text-xs truncate" style={{ color: 'var(--muted)' }}>
                聚合 ipquery · proxycheck · ip-api · ipapi.is + PTR 反查，实时识别机房 / VPN / 代理 / 广播 IP 与风险分
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={inspecting}
              onClick={() => runOnlineCheck({ mode: 'client' })}
              className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-50"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
                color: 'var(--fg)',
              }}
              title="检测你当前浏览器访问工作台的出口 IP"
            >
              <Globe className="w-3.5 h-3.5 text-emerald-500" />
              <span>测我当前 IP</span>
            </button>
            <button
              type="button"
              disabled={inspecting}
              onClick={() => runOnlineCheck({ mode: 'server' })}
              className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-50"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
                color: 'var(--fg)',
              }}
              title="检测当前工作台所在服务器的公网出口 IP"
            >
              <Server className="w-3.5 h-3.5 text-sky-500" />
              <span>测本机服务器 IP</span>
            </button>
          </div>
        </div>

        {/* Input & Action Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runOnlineCheck({ mode: ipInput.trim() ? 'target' : 'client' });
          }}
          className="flex flex-wrap sm:flex-nowrap items-center gap-2"
        >
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              value={ipInput}
              onChange={(e) => setIpInput(e.target.value)}
              placeholder="输入任意 IPv4 / IPv6 或域名（如 1.1.1.1 / example.com，留空查当前 IP）"
              className="w-full pl-9 pr-8 py-2 rounded-2xl font-mono-code text-xs focus:outline-none"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
                color: 'var(--fg)',
              }}
            />
            {ipInput && (
              <button
                type="button"
                onClick={() => setIpInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={inspecting}
            className="px-4 py-2 rounded-2xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition hover:opacity-90 disabled:opacity-50 shrink-0 w-full sm:w-auto"
            style={{ background: 'var(--accent)' }}
          >
            {inspecting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5" />
            )}
            <span>{inspecting ? '多源探测中...' : '立即体检'}</span>
          </button>
        </form>

        {inspectError && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/25 text-red-500 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{inspectError}</span>
          </div>
        )}

        {/* Live IP Quality Report Card */}
        {ipReport && (
          <div
            className="rounded-2xl p-3.5 sm:p-4 space-y-3.5"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border-strong)',
            }}
          >
            {/* Header Summary Row */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className="px-2.5 py-1 rounded-xl font-mono-code text-sm sm:text-base font-bold"
                  style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
                >
                  {ipReport.ip}
                </span>
                <span
                  className="px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1"
                  style={{
                    background: `${ipReport.risk.gradeColor}1a`,
                    color: ipReport.risk.gradeColor,
                  }}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {ipReport.risk.grade} · 风险分 {ipReport.risk.compositeScore}/100
                  </span>
                </span>
                <span
                  className="px-2 py-0.5 rounded-full font-medium"
                  style={{ background: 'var(--surface-solid)', color: 'var(--fg)' }}
                >
                  {ipReport.classification.ipTypeLabel}
                </span>
                {!ipReport.geo.crossCheckConsistent && (
                  <span
                    className="px-2 py-0.5 rounded-full font-semibold"
                    style={{ background: 'rgba(245,158,11,0.16)', color: '#D97706' }}
                    title="不同 IP 数据库返回的国家/地区不一致，常见于广播/Anycast IP"
                  >
                    ⚠ 疑似广播 IP ({ipReport.geo.uniqueCodes.join(' / ')})
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
                  {ipReport.elapsedMs}ms
                </span>
                <button
                  type="button"
                  onClick={() => onCopy(ipReport.ip, `已复制 IP：${ipReport.ip}`)}
                  className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'var(--surface-solid)' }}
                >
                  <Copy className="w-3 h-3" />
                  <span>复制 IP</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCopy(
                      `nexttrace ${ipReport.ip}`,
                      `已复制路由追踪命令：nexttrace ${ipReport.ip}`
                    )
                  }
                  className="px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'var(--surface-solid)', color: 'var(--accent)' }}
                >
                  <Terminal className="w-3 h-3" />
                  <span>追踪路由</span>
                </button>
              </div>
            </div>

            {/* 4 Key Metadata Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl space-y-0.5" style={{ background: 'var(--surface-solid)' }}>
                <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                  归属地区 &amp; 时区
                </div>
                <div className="font-bold truncate">
                  {ipReport.geo.countryCode ? `[${ipReport.geo.countryCode}] ` : ''}
                  {ipReport.geo.country}
                  {ipReport.geo.city ? ` · ${ipReport.geo.city}` : ''}
                </div>
                <div className="text-[10px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                  {ipReport.geo.region || ipReport.geo.timezone || '—'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl space-y-0.5" style={{ background: 'var(--surface-solid)' }}>
                <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                  ASN &amp; 运营商 / 组织
                </div>
                <div className="font-bold font-mono-code truncate">
                  {ipReport.network.asn || '—'}
                  {ipReport.network.asName ? ` (${ipReport.network.asName})` : ''}
                </div>
                <div className="text-[10px] truncate" style={{ color: 'var(--muted)' }}>
                  {ipReport.network.org || ipReport.network.isp || '—'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl space-y-0.5" style={{ background: 'var(--surface-solid)' }}>
                <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                  PTR 反解 &amp; CIDR 网段
                </div>
                <div className="font-bold font-mono-code truncate" title={ipReport.network.ptr || '无 PTR'}>
                  {ipReport.network.ptr || '无 PTR 记录'}
                </div>
                <div className="text-[10px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                  {ipReport.network.cidr || (ipReport.resolvedFrom ? `域名：${ipReport.resolvedFrom}` : `IPv${ipReport.ipVersion}`)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl space-y-0.5" style={{ background: 'var(--surface-solid)' }}>
                <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                  多库风险分对比
                </div>
                <div className="font-bold font-mono-code truncate">
                  ipquery: {ipReport.risk.ipqueryScore ?? '—'} · pc: {ipReport.risk.proxycheckScore ?? '—'}
                </div>
                <div className="text-[10px] truncate" style={{ color: 'var(--muted)' }}>
                  {ipReport.network.company || '多源实时聚合'}
                </div>
              </div>
            </div>

            {/* Risk Flag Matrix */}
            <div className="flex flex-wrap items-center gap-1.5">
              <RiskPill label={ipReport.risk.flags.datacenter ? '机房 IP' : '非机房'} active={ipReport.risk.flags.datacenter} />
              <RiskPill label={ipReport.risk.flags.proxy ? '代理标记' : '无代理标记'} active={ipReport.risk.flags.proxy} danger />
              <RiskPill label={ipReport.risk.flags.vpn ? 'VPN 出口' : '非 VPN'} active={ipReport.risk.flags.vpn} danger />
              <RiskPill label={ipReport.risk.flags.tor ? 'Tor 节点' : '非 Tor'} active={ipReport.risk.flags.tor} danger />
              <RiskPill label={ipReport.risk.flags.mobile ? '移动网络' : '固定宽带/机房'} active={false} />
              {ipReport.risk.flags.bogon && <RiskPill label="Bogon 异常段" active danger />}
            </div>

            {/* Per-Source Verification Bar */}
            <div
              className="pt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              {ipReport.sources.map((src) => (
                <div
                  key={src.name}
                  className="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 min-w-0"
                  style={{ background: 'var(--surface-solid)' }}
                >
                  <span className="font-mono-code font-semibold shrink-0">{src.name}</span>
                  <span
                    className="truncate font-mono-code text-[10px]"
                    style={{ color: src.ok ? 'var(--muted)' : '#EF4444' }}
                    title={src.detail}
                  >
                    {src.detail}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </LumenCard>

      {/* PART 2: Curated VPS Inspection & Ops One-Click Script Library */}
      <div className="space-y-3.5">
        {/* Category Pills + Search + Optional Proxy Param Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {VPS_SCRIPT_CATEGORIES.map((cat) => {
              const count =
                cat === '全部'
                  ? VPS_SCRIPTS.length
                  : VPS_SCRIPTS.filter((s) => s.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className="px-3 py-1.5 rounded-full font-medium cursor-pointer transition inline-flex items-center gap-1"
                  style={
                    category === cat
                      ? { background: 'var(--fg)', color: 'var(--bg)' }
                      : { background: 'var(--surface)', border: '1px solid var(--border)' }
                  }
                >
                  <span>{cat}</span>
                  <span className="text-[10px] font-mono-code opacity-70">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search
                className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--muted)' }}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜 IPQuality / 回程 / 解锁 / YABS..."
                className="w-full sm:w-56 pl-8 pr-3 py-1.5 rounded-full focus:outline-none"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => setShowAdvancedParams((v) => !v)}
              className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition shrink-0"
              style={
                showAdvancedParams || proxyUrl
                  ? { background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent)' }
                  : { background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--fg)' }
              }
              title="为支持代理出口的脚本自动注入 -x 参数（如检测 mihomo / socks5 落地质量）"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>代理参数{proxyUrl ? ' ●' : ''}</span>
            </button>
          </div>
        </div>

        {/* Optional Global Proxy / Target Injection Strip */}
        {showAdvancedParams && (
          <LumenCard className="rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5" lift={false}>
            <span className="font-semibold shrink-0" style={{ color: 'var(--accent)' }}>
              出口代理自动拼装 (-x)：
            </span>
            <input
              value={proxyUrl}
              onChange={(e) => setProxyUrl(e.target.value)}
              placeholder="例如 socks5://127.0.0.1:7890 或 http://user:pass@198.51.100.10:8080"
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-xl font-mono-code text-xs focus:outline-none"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border-strong)',
              }}
            />
            {proxyUrl && (
              <button
                type="button"
                onClick={() => setProxyUrl('')}
                className="px-2.5 py-1 rounded-full cursor-pointer"
                style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
              >
                清空代理
              </button>
            )}
            <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
              填入后，IPQuality、双栈速查与 AI 连通脚本会自动带入 `-x` 代理参数
            </span>
          </LumenCard>
        )}

        {/* Script Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredScripts.map((script) => {
            const activeVarId = selectedVariants[script.id] || script.variants[0]?.id;
            const resolvedCmd = resolveScriptCommand(script, {
              variantId: activeVarId,
              proxyUrl,
              targetIp: activeTargetIpForScripts,
            });
            const isCopied = copiedId === script.id;

            return (
              <LumenCard
                key={script.id}
                className="rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3"
                lift={false}
              >
                <div className="space-y-2.5">
                  {/* Top Meta Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
                          style={{
                            background: `${script.color}18`,
                            color: script.color,
                          }}
                        >
                          {script.category}
                        </span>
                        {script.badge && (
                          <span
                            className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                            style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                          >
                            {script.badge}
                          </span>
                        )}
                        {proxyUrl && script.supportsProxy && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full font-mono-code font-semibold"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            已带代理 -x
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold mt-1.5 leading-snug">{script.name}</h3>
                    </div>

                    {script.repo && (
                      <a
                        href={script.repo}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-full opacity-65 hover:opacity-100 transition shrink-0"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                        title={`查看开源仓库：${script.author}`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {/* Description */}
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                    {script.desc}
                  </p>

                  {/* Interactive Flag / Variant Switcher */}
                  {script.variants.length > 1 && (
                    <div className="flex flex-wrap gap-1">
                      {script.variants.map((v) => {
                        const isSel = activeVarId === v.id;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() =>
                              setSelectedVariants((prev) => ({ ...prev, [script.id]: v.id }))
                            }
                            className="px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition"
                            style={
                              isSel
                                ? { background: script.color, color: '#FFFFFF' }
                                : {
                                    background: 'var(--surface-subtle)',
                                    color: 'var(--fg)',
                                    border: '1px solid var(--border)',
                                  }
                            }
                          >
                            {v.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Live Generated Command Block */}
                  <pre
                    className="p-3 rounded-2xl font-mono-code text-[11px] sm:text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap break-all select-all"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {resolvedCmd}
                  </pre>

                  {/* Tags & Practical Note */}
                  {script.note && (
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                      💡 {script.note}
                    </p>
                  )}
                </div>

                {/* Card Footer Actions */}
                <div
                  className="pt-2.5 flex flex-wrap items-center justify-between gap-2"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <div className="flex flex-wrap items-center gap-1">
                    {(script.tags || []).slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="text-[10px] px-2 py-0.5 rounded-full font-mono-code"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onSaveToSnippets && (
                      <button
                        type="button"
                        onClick={() =>
                          onSaveToSnippets({
                            id: `snip-${script.id}-${Date.now()}`,
                            title: script.name,
                            category: `VPS · ${script.category}`,
                            lang: 'bash',
                            content: resolvedCmd,
                            note: script.note || script.desc,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85"
                        style={{
                          background: 'var(--surface-subtle)',
                          color: 'var(--fg)',
                        }}
                        title="将当前带参数的命令保存到「我的片段」云同步收藏"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">存片段</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyScript(script, resolvedCmd)}
                      className="px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                      style={{
                        background: isCopied ? '#10B981' : 'var(--fg)',
                        color: isCopied ? '#FFFFFF' : 'var(--bg)',
                      }}
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>一键复制</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </LumenCard>
            );
          })}
        </div>
      </div>
    </div>
  );
}
