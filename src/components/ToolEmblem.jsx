import React, { useState, useEffect } from 'react';

export function extractDomain(rawUrl = '') {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split('/')[0].replace(/^www\./i, '');
  }
}

export function normalizeUrl(rawUrl = '') {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'https://';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const VECTOR_ICON_OPTIONS = [
  { key: 'favicon', label: '自动抓取网站图标 (Favicon)' },
  { key: 'komari', label: '定制矢量 · 探针雷达' },
  { key: 'nodehub', label: '定制矢量 · 节点星网' },
  { key: 'gateway', label: '定制矢量 · AI 网关' },
  { key: 'toolbox', label: '定制矢量 · 运维终端' },
  { key: 'panel', label: '定制矢量 · 面板中枢' },
  { key: 'bot', label: '定制矢量 · 智能机器人' },
  { key: 'quant', label: '定制矢量 · 量化曲线' },
  { key: 'cloudflare', label: '定制矢量 · 边缘云朵' },
  { key: 'custom', label: '定制矢量 · 星芒精选' },
];

function VectorSvg({ iconKey, sizeClass }) {
  switch (iconKey) {
    case 'komari':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#10B981" fillOpacity="0.14" />
          <circle cx="18" cy="18" r="9.5" stroke="#10B981" strokeWidth="1.8" fill="none" strokeDasharray="3 2" />
          <circle cx="18" cy="18" r="4.5" fill="#10B981" />
          <path d="M18 18l6.5-5.5" stroke="#059669" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'nodehub':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#6366F1" fillOpacity="0.14" />
          <path d="M11 23l7-12 7 12H11z" stroke="#6366F1" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
          <circle cx="18" cy="11" r="2.8" fill="#6366F1" />
          <circle cx="11" cy="23" r="2.8" fill="#818CF8" />
          <circle cx="25" cy="23" r="2.8" fill="#818CF8" />
        </svg>
      );
    case 'gateway':
    case 'raycast':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#EF4444" fillOpacity="0.14" />
          <path
            d="M19.5 7L10 20h7.5L16 29l10-13.5h-7.5L19.5 7z"
            fill="#EF4444"
            stroke="#DC2626"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'toolbox':
    case 'obsidian':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#8B5CF6" fillOpacity="0.15" />
          <rect x="8.5" y="10" width="19" height="16" rx="3.5" fill="#8B5CF6" fillOpacity="0.2" stroke="#8B5CF6" strokeWidth="1.8" />
          <path d="M12.5 16l3.5 2.5-3.5 2.5M18 21h5" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'panel':
    case 'linear':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#0EA5E9" fillOpacity="0.14" />
          <rect x="9" y="9" width="7.5" height="7.5" rx="2" fill="#0EA5E9" />
          <rect x="19.5" y="9" width="7.5" height="7.5" rx="2" fill="#38BDF8" />
          <rect x="9" y="19.5" width="7.5" height="7.5" rx="2" fill="#38BDF8" />
          <rect x="19.5" y="19.5" width="7.5" height="7.5" rx="2" fill="#0284C7" />
        </svg>
      );
    case 'bot':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#EC4899" fillOpacity="0.14" />
          <rect x="9.5" y="12" width="17" height="13" rx="4" fill="#EC4899" fillOpacity="0.88" />
          <circle cx="14.5" cy="18.5" r="1.8" fill="#FFFFFF" />
          <circle cx="21.5" cy="18.5" r="1.8" fill="#FFFFFF" />
          <path d="M18 8.5v3.5" stroke="#EC4899" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'quant':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#F59E0B" fillOpacity="0.16" />
          <path d="M9 24l6-6 4.5 3.5L27 12" stroke="#D97706" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="27" cy="12" r="2.2" fill="#F59E0B" />
        </svg>
      );
    case 'cloudflare':
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#F97316" fillOpacity="0.15" />
          <path
            d="M25.5 23.5H12a4.5 4.5 0 01-.7-8.95A6.5 6.5 0 0124 13.5a4.5 4.5 0 011.5 10z"
            fill="#F97316"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 36 36" className={sizeClass}>
          <rect width="36" height="36" rx="10" fill="#F59E0B" fillOpacity="0.16" />
          <path
            d="M18 8l2.9 6.2 6.8.8-5 4.7 1.3 6.8L18 23.2l-6 3.3 1.3-6.8-5-4.7 6.8-.8L18 8z"
            fill="#F59E0B"
          />
        </svg>
      );
  }
}

export default function ToolEmblem({ tool, size = 'md' }) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const domain = tool?.domain || extractDomain(tool?.url || '');
  const sizeClass = size === 'lg' ? 'w-11 h-11' : size === 'sm' ? 'w-8 h-8' : 'w-9 h-9';

  useEffect(() => {
    setSourceIndex(0);
  }, [domain, tool?.iconMode, tool?.iconKey]);

  const useVector =
    tool?.iconMode === 'vector' && tool?.iconKey && tool.iconKey !== 'favicon';

  if (useVector) {
    return <VectorSvg iconKey={tool.iconKey} sizeClass={sizeClass} />;
  }

  const faviconCandidates = domain
    ? [
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
        `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`,
      ]
    : [];

  if (domain && sourceIndex < faviconCandidates.length) {
    return (
      <div
        className={`${sizeClass} rounded-[10px] flex items-center justify-center shrink-0 overflow-hidden p-1.5`}
        style={{
          background: `${tool?.color || '#6366F1'}16`,
          border: `1px solid ${tool?.color || '#6366F1'}28`,
        }}
      >
        <img
          src={faviconCandidates[sourceIndex]}
          alt={tool?.name || domain}
          className="w-full h-full object-contain rounded-sm"
          loading="lazy"
          onError={() => setSourceIndex((i) => i + 1)}
        />
      </div>
    );
  }

  const initial = (tool?.name || domain || '✦').trim().charAt(0).toUpperCase();
  const badgeColor = tool?.color || '#E04F33';

  return (
    <div
      className={`${sizeClass} rounded-[10px] flex items-center justify-center shrink-0 font-bold text-sm`}
      style={{
        background: `${badgeColor}18`,
        color: badgeColor,
        border: `1px solid ${badgeColor}33`,
      }}
    >
      {initial}
    </div>
  );
}
