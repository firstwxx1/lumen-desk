import React, { useState, useEffect, useRef } from 'react';
import {
  BookmarkPlus,
  Copy,
  Download,
  ExternalLink,
  Flame,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import LumenCard from './LumenCard';
import ToolEmblem, { normalizeUrl } from './ToolEmblem';

export default function VaultView({
  tools,
  onVisitTool,
  onCopyUrl,
  onOpenToolDetail,
  onOpenAddTool,
  onEditTool,
  onDeleteTool,
  onToggleDeck,
  onExportBackup,
  onImportBackupJson,
  onImportBookmarksFile,
  onResetDefault,
}) {
  const [query, setQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('lumen_vault_ui') || '{}').selectedCat || '全部';
    } catch {
      return '全部';
    }
  });
  const [sortBy, setSortBy] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('lumen_vault_ui') || '{}').sortBy || 'default';
    } catch {
      return 'default';
    }
  }); // 'default' | 'clicks' | 'recent' | 'name'
  const [viewMode, setViewMode] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('lumen_vault_ui') || '{}').viewMode || 'grid';
    } catch {
      return 'grid';
    }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(
        'lumen_vault_ui',
        JSON.stringify({ selectedCat, sortBy, viewMode })
      );
    } catch {
      // ignore
    }
  }, [selectedCat, sortBy, viewMode]);

  const bookmarkInputRef = useRef(null);
  const jsonInputRef = useRef(null);

  const cats = ['全部', ...Array.from(new Set(tools.map((t) => t.cat).filter(Boolean)))];

  const q = query.trim().toLowerCase();
  const filtered = tools
    .filter((t) => {
      const matchCat = selectedCat === '全部' || t.cat === selectedCat;
      const matchQ =
        !q ||
        t.name.toLowerCase().includes(q) ||
        (t.domain || '').toLowerCase().includes(q) ||
        (t.verdict || '').toLowerCase().includes(q) ||
        (t.cat || '').toLowerCase().includes(q);
      return matchCat && matchQ;
    })
    .sort((a, b) => {
      if (sortBy === 'clicks') return (b.clicks || 0) - (a.clicks || 0);
      if (sortBy === 'recent') return (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN');
      return 0;
    });

  const handleBookmarkChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onImportBookmarksFile(text);
    e.target.value = '';
  };

  const handleJsonChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    onImportBackupJson(text);
    e.target.value = '';
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
            CURATED VAULT &amp; BOOKMARKS
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">
            全量工具与宝藏网站库
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            自动记录点击频次，支持按常用度排序、一键复制网址、导入浏览器书签与恢复 JSON 备份。
          </p>
        </div>

        <input
          ref={bookmarkInputRef}
          type="file"
          accept=".html,.htm"
          className="hidden"
          onChange={handleBookmarkChange}
        />
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={handleJsonChange}
        />

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => bookmarkInputRef.current?.click()}
            className="px-3.5 py-2 rounded-full font-medium inline-flex items-center gap-1.5 transition cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
          >
            <BookmarkPlus className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span>导入书签 (.html)</span>
          </button>

          <button
            onClick={onExportBackup}
            className="px-3.5 py-2 rounded-full font-medium inline-flex items-center gap-1.5 transition cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出备份</span>
          </button>

          <button
            onClick={() => jsonInputRef.current?.click()}
            className="px-3.5 py-2 rounded-full font-medium inline-flex items-center gap-1.5 transition cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>恢复 JSON</span>
          </button>

          <button
            onClick={onResetDefault}
            title="恢复初始默认数据"
            className="p-2 rounded-full transition cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={onOpenAddTool}
            className="px-4 py-2 rounded-full font-semibold text-white inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition hover:opacity-90"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>收录新网站</span>
          </button>
        </div>
      </div>

      {/* Filter, Sort & Search Strip */}
      <LumenCard className="rounded-3xl p-4 space-y-3" lift={false}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="检索工具名称、域名、分类或使用评价..."
              className="w-full pl-10 pr-4 py-2 rounded-full text-xs focus:outline-none"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
                color: 'var(--fg)',
              }}
            />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-3 py-1.5 rounded-full focus:outline-none cursor-pointer"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border)',
                color: 'var(--fg)',
              }}
            >
              <option value="default">排序：默认收录</option>
              <option value="clicks">排序：最常使用 🔥</option>
              <option value="recent">排序：最近访问 🕒</option>
              <option value="name">排序：按名称 A-Z</option>
            </select>

            <span className="font-mono-code hidden sm:inline" style={{ color: 'var(--muted)' }}>
              {filtered.length}/{tools.length}
            </span>

            <div
              className="flex items-center p-1 rounded-full"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <button
                onClick={() => setViewMode('grid')}
                className="p-1.5 rounded-full transition cursor-pointer"
                style={{
                  background: viewMode === 'grid' ? 'var(--surface-solid)' : 'transparent',
                }}
                title="卡片视图"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className="p-1.5 rounded-full transition cursor-pointer"
                style={{
                  background: viewMode === 'list' ? 'var(--surface-solid)' : 'transparent',
                }}
                title="紧凑清单视图"
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {cats.map((c) => (
            <button
              key={c}
              onClick={() => setSelectedCat(c)}
              className="px-3.5 py-1.5 rounded-full font-medium transition cursor-pointer"
              style={
                selectedCat === c
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : {
                      background: 'var(--surface-solid)',
                      border: '1px solid var(--border)',
                      color: 'var(--muted)',
                    }
              }
            >
              {c}
            </button>
          ))}
        </div>
      </LumenCard>

      {filtered.length === 0 ? (
        <LumenCard className="rounded-3xl p-12 text-center space-y-3" lift={false}>
          <div className="text-base font-bold">没有找到匹配的工具或网站</div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            尝试清空搜索词、切换分类，或者直接收录一个新网站。
          </p>
          <button
            onClick={() => {
              setQuery('');
              setSelectedCat('全部');
            }}
            className="px-4 py-2 rounded-full text-xs font-semibold cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            重置筛选条件
          </button>
        </LumenCard>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((t) => (
            <LumenCard
              key={t.id}
              onClick={() => onOpenToolDetail(t.id)}
              className="cursor-pointer rounded-3xl p-5 flex flex-col justify-between gap-4 group"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <ToolEmblem tool={t} size="md" />
                    <div className="min-w-0">
                      <h3 className="text-base font-bold truncate">{t.name}</h3>
                      <div
                        className="text-xs font-mono-code truncate"
                        style={{ color: 'var(--muted)' }}
                      >
                        {t.domain}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => onCopyUrl(normalizeUrl(t.url || t.domain), t.name)}
                      title="复制链接"
                      className="p-1.5 rounded-full opacity-60 hover:opacity-100 transition cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onToggleDeck(t.id)}
                      title={t.deck ? '移出首页扇形牌阵' : '加入首页扇形主力牌阵'}
                      className="p-1.5 rounded-full transition cursor-pointer"
                      style={{
                        color: t.deck ? '#F59E0B' : 'var(--muted)',
                        background: t.deck ? 'rgba(245, 158, 11, 0.14)' : 'transparent',
                      }}
                    >
                      <Star className="w-3.5 h-3.5" fill={t.deck ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      onClick={() => onEditTool(t)}
                      title="编辑工具"
                      className="p-1.5 rounded-full opacity-60 hover:opacity-100 transition cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDeleteTool(t.id)}
                      title="删除工具"
                      className="p-1.5 rounded-full opacity-60 hover:opacity-100 hover:text-red-500 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <p
                  className="text-xs leading-relaxed line-clamp-2"
                  style={{ color: 'var(--muted)' }}
                >
                  {t.verdict}
                </p>
              </div>

              <div
                className="flex items-center justify-between pt-3 text-xs"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="px-2.5 py-0.5 rounded-full font-semibold truncate"
                    style={{
                      background: `${t.color || '#E04F33'}18`,
                      color: t.color || 'var(--accent)',
                    }}
                  >
                    {t.cat}
                  </span>
                  <span
                    className="font-mono-code inline-flex items-center gap-0.5 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  >
                    <Flame className="w-3 h-3" style={{ color: 'var(--accent)' }} />
                    {t.clicks || 0}
                  </span>
                </div>

                <a
                  href={normalizeUrl(t.url || t.domain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onVisitTool(t.id);
                  }}
                  className="inline-flex items-center gap-1 font-semibold shrink-0 hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <span>直达</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </LumenCard>
          ))}
        </div>
      ) : (
        <LumenCard className="rounded-3xl overflow-hidden divide-y" lift={false}>
          {filtered.map((t) => (
            <div
              key={t.id}
              onClick={() => onOpenToolDetail(t.id)}
              className="cursor-pointer px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs transition hover:opacity-90"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-3 min-w-[220px] flex-1">
                <ToolEmblem tool={t} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold truncate">{t.name}</span>
                    <span
                      className="font-mono-code truncate"
                      style={{ color: 'var(--muted)' }}
                    >
                      {t.domain}
                    </span>
                  </div>
                  <div className="truncate mt-0.5" style={{ color: 'var(--muted)' }}>
                    {t.verdict}
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-2 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <span
                  className="px-2.5 py-0.5 rounded-full font-medium"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  {t.cat}
                </span>
                <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
                  🔥 {t.clicks || 0}
                </span>
                <button
                  onClick={() => onCopyUrl(normalizeUrl(t.url || t.domain), t.name)}
                  className="p-1.5 rounded-full opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onToggleDeck(t.id)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ color: t.deck ? '#F59E0B' : 'var(--muted)' }}
                >
                  <Star className="w-3.5 h-3.5" fill={t.deck ? 'currentColor' : 'none'} />
                </button>
                <button
                  onClick={() => onEditTool(t)}
                  className="p-1.5 rounded-full opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <a
                  href={normalizeUrl(t.url || t.domain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onVisitTool(t.id)}
                  className="px-3 py-1 rounded-full font-semibold text-white inline-flex items-center gap-1"
                  style={{ background: 'var(--accent)' }}
                >
                  <span>打开</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </LumenCard>
      )}
    </section>
  );
}
