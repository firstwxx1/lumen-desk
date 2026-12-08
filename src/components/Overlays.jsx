import React, { useState, useEffect, useRef } from 'react';
import { ExternalLink, Pencil, Search, Star, X } from 'lucide-react';
import ToolEmblem, {
  extractDomain,
  normalizeUrl,
  VECTOR_ICON_OPTIONS,
} from './ToolEmblem';
import { VPS_SCRIPTS } from '../data/vpsScripts';

const COLOR_SWATCHES = [
  '#E04F33',
  '#EF4444',
  '#F97316',
  '#F59E0B',
  '#10B981',
  '#14B8A6',
  '#0EA5E9',
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
];

export function ToolDetailModal({ tool, onClose, onEdit, onToggleDeck, onVisitTool }) {
  if (!tool) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl p-6 sm:p-7 space-y-5 shadow-2xl"
        style={{
          background: 'var(--surface-solid)',
          color: 'var(--fg)',
          border: '1px solid var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-start justify-between gap-4 pb-4"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <ToolEmblem tool={tool} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xl font-bold truncate">{tool.name}</h3>
                <span
                  className="text-xs px-2.5 py-0.5 rounded-full font-semibold"
                  style={{
                    background: `${tool.color || '#E04F33'}18`,
                    color: tool.color || 'var(--accent)',
                  }}
                >
                  {tool.cat}
                </span>
              </div>
              <div
                className="text-xs font-mono-code mt-0.5 truncate"
                style={{ color: 'var(--muted)' }}
              >
                {normalizeUrl(tool.url || tool.domain)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => onToggleDeck(tool.id)}
              title={tool.deck ? '从首页扇形牌阵移除' : '加入首页扇形主力牌阵'}
              className="p-2 rounded-full cursor-pointer"
              style={{
                background: 'var(--surface-subtle)',
                color: tool.deck ? '#F59E0B' : 'var(--muted)',
              }}
            >
              <Star className="w-4 h-4" fill={tool.deck ? 'currentColor' : 'none'} />
            </button>
            <button
              onClick={() => {
                onClose();
                onEdit(tool);
              }}
              title="编辑信息"
              className="p-2 rounded-full cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-full cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-mono-code" style={{ color: 'var(--muted)' }}>
            一句话定位
          </div>
          <p className="text-sm font-medium leading-relaxed">{tool.verdict}</p>
        </div>

        {tool.story && (
          <div
            className="p-4 rounded-2xl space-y-1.5 text-xs leading-6"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <div className="font-bold">✍️ 个人使用备忘与避坑手记</div>
            <p style={{ color: 'var(--muted)' }}>{tool.story}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
            费用：{tool.pricing || '免费'} · 快捷方式：{tool.shortcut || 'Web'}
          </span>
          <a
            href={normalizeUrl(tool.url || tool.domain)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onVisitTool && onVisitTool(tool.id)}
            className="px-5 py-2.5 rounded-full font-semibold text-white shadow-md inline-flex items-center gap-1.5 hover:opacity-90 transition"
            style={{ background: 'var(--accent)' }}
          >
            <span>打开网站</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}

export function ToolFormModal({ initialTool, totalCount, onClose, onSave }) {
  const isEdit = Boolean(initialTool?.id);

  const [form, setForm] = useState(() => ({
    id: initialTool?.id || `tool-${Date.now()}`,
    serial: initialTool?.serial || `NO.${String(totalCount + 1).padStart(3, '0')}`,
    name: initialTool?.name || '',
    url: initialTool?.url || '',
    cat: initialTool?.cat || '效率工具',
    pricing: initialTool?.pricing || '免费',
    shortcut: initialTool?.shortcut || 'Web',
    color: initialTool?.color || '#E04F33',
    iconChoice:
      initialTool?.iconMode === 'vector' && initialTool?.iconKey
        ? initialTool.iconKey
        : 'favicon',
    deck: Boolean(initialTool?.deck),
    verdict: initialTool?.verdict || '',
    story: initialTool?.story || '',
  }));

  const previewDomain = extractDomain(form.url);
  const previewTool = {
    name: form.name || previewDomain || '新工具',
    url: form.url,
    domain: previewDomain,
    color: form.color,
    iconMode: form.iconChoice === 'favicon' ? 'favicon' : 'vector',
    iconKey: form.iconChoice,
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const domain = extractDomain(form.url) || 'example.com';
    onSave({
      id: form.id,
      serial: form.serial,
      name: form.name.trim() || domain,
      url: normalizeUrl(form.url || domain),
      domain,
      cat: form.cat.trim() || '未分类',
      pricing: form.pricing.trim() || '免费',
      shortcut: form.shortcut.trim() || 'Web',
      color: form.color,
      iconMode: form.iconChoice === 'favicon' ? 'favicon' : 'vector',
      iconKey: form.iconChoice,
      deck: form.deck,
      verdict: form.verdict.trim(),
      story: form.story.trim() || form.verdict.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl p-6 space-y-4 shadow-2xl my-auto"
        style={{
          background: 'var(--surface-solid)',
          color: 'var(--fg)',
          border: '1px solid var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">
            {isEdit ? '✎ 编辑工具档案' : '✦ 收录新工具 / 宝藏网站'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Automatic Favicon & Badge Preview Bar */}
        <div
          className="p-3.5 rounded-2xl flex items-center justify-between gap-3"
          style={{ background: 'var(--surface-subtle)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <ToolEmblem tool={previewTool} size="lg" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {previewTool.name}
              </div>
              <div
                className="text-xs font-mono-code truncate"
                style={{ color: 'var(--muted)' }}
              >
                {previewDomain ? `自动识别域名：${previewDomain}` : '输入网址将自动抓取高清图标'}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={form.deck}
              onChange={(e) => setForm({ ...form, deck: e.target.checked })}
              className="accent-[var(--accent)]"
            />
            <span>加入主力牌阵</span>
          </label>
        </div>

        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-medium">网址 URL *</label>
              <input
                required
                value={form.url}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  const dom = extractDomain(nextUrl);
                  setForm((prev) => ({
                    ...prev,
                    url: nextUrl,
                    name:
                      prev.name ||
                      (dom ? dom.split('.')[0].charAt(0).toUpperCase() + dom.split('.')[0].slice(1) : ''),
                  }));
                }}
                placeholder="https://arc.net 或 figma.com"
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">网站 / 工具名称 *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如：Figma"
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block mb-1 font-medium">分类标签</label>
              <input
                value={form.cat}
                onChange={(e) => setForm({ ...form, cat: e.target.value })}
                placeholder="设计协作"
                className="w-full px-3 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">费用模式</label>
              <input
                value={form.pricing}
                onChange={(e) => setForm({ ...form, pricing: e.target.value })}
                placeholder="免费 / 订阅"
                className="w-full px-3 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">快捷方式</label>
              <input
                value={form.shortcut}
                onChange={(e) => setForm({ ...form, shortcut: e.target.value })}
                placeholder="⌥ + Space"
                className="w-full px-3 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <label className="block mb-1 font-medium">图标样式</label>
              <select
                value={form.iconChoice}
                onChange={(e) => setForm({ ...form, iconChoice: e.target.value })}
                className="w-full px-3 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  color: 'var(--fg)',
                }}
              >
                {VECTOR_ICON_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block mb-1 font-medium">卡片主题色</label>
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                {COLOR_SWATCHES.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setForm({ ...form, color: c })}
                    className="w-5 h-5 rounded-full cursor-pointer transition"
                    style={{
                      background: c,
                      outline: form.color === c ? '2px solid var(--fg)' : 'none',
                      outlineOffset: '2px',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">一句话定位 *</label>
            <input
              required
              value={form.verdict}
              onChange={(e) => setForm({ ...form, verdict: e.target.value })}
              placeholder="用一句话概括它最核心的用途..."
              className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          </div>

          <div>
            <label className="block mb-1 font-medium">详细使用手记 / 避坑记录（选填）</label>
            <textarea
              rows={3}
              value={form.story}
              onChange={(e) => setForm({ ...form, story: e.target.value })}
              placeholder="记录你的个人配置心得、快捷键或同类替代对比..."
              className="w-full px-3.5 py-2 rounded-xl focus:outline-none resize-none"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          </div>
        </div>

        <button
          type="submit"
          className="w-full py-2.5 rounded-full text-xs font-semibold text-white shadow-md cursor-pointer transition hover:opacity-90"
          style={{ background: 'var(--accent)' }}
        >
          {isEdit ? '保存修改' : '立即加入我的工作台'}
        </button>
      </form>
    </div>
  );
}

export function SpotlightModal({
  open,
  tools,
  articles,
  snippets = [],
  onClose,
  onSelectTool,
  onSelectArticle,
  onOpenMiniTool,
  onOpenAiLab,
  onOpenQuota,
  onCopySnippet,
  onOpenAddTool,
  onChangeAura,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();

  const toolItems = tools
    .filter(
      (t) =>
        !q ||
        t.name.toLowerCase().includes(q) ||
        (t.domain || '').toLowerCase().includes(q) ||
        (t.cat || '').toLowerCase().includes(q)
    )
    .slice(0, 5)
    .map((t) => ({
      type: 'tool',
      id: t.id,
      title: t.name,
      sub: `${t.domain} · ${t.cat}`,
      tool: t,
      action: () => {
        onClose();
        onSelectTool(t.id);
      },
    }));

  const snippetItems = snippets
    .filter(
      (s) =>
        !q ||
        s.title.toLowerCase().includes(q) ||
        s.content.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
    )
    .slice(0, 3)
    .map((s) => ({
      type: 'snippet',
      id: s.id,
      title: `复制片段 · ${s.title}`,
      sub: `${s.category} · ${s.content.slice(0, 42)}`,
      action: () => {
        onCopySnippet && onCopySnippet(s.content, `已复制「${s.title}」`);
        onClose();
      },
    }));

  const vpsScriptItems = VPS_SCRIPTS.filter(
    (s) =>
      q &&
      (s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.desc.toLowerCase().includes(q) ||
        (s.tags || []).some((t) => t.toLowerCase().includes(q)) ||
        s.variants.some((v) => v.cmd.toLowerCase().includes(q)))
  )
    .slice(0, 4)
    .map((s) => {
      const cmd = s.variants[0]?.cmd || '';
      return {
        type: 'snippet',
        id: s.id,
        title: `复制脚本 · ${s.name}`,
        sub: `${s.category} · ${cmd.slice(0, 48)}`,
        action: () => {
          onCopySnippet && onCopySnippet(cmd, `已复制「${s.name}」命令`);
          onClose();
        },
      };
    });

  const miniToolItems = [
    { id: 'vps-scripts', title: '百宝箱 · IP 质量在线体检 & 16 款 VPS 实用脚本' },
    { id: 'json', title: '百宝箱 · JSON 格式化与校验' },
    { id: 'codec', title: '百宝箱 · Base64 / URL / JWT / SHA-256' },
    { id: 'time', title: '百宝箱 · Unix 时间戳转换' },
    { id: 'regex', title: '百宝箱 · 正则表达式实验室' },
    { id: 'password', title: '百宝箱 · 强密码 & UUID 生成' },
    { id: 'image', title: '百宝箱 · 本地离线图片压缩' },
    { id: 'color', title: '百宝箱 · 配色与对比度检测' },
    { id: 'text', title: '百宝箱 · 文本字数统计与清洗' },
  ]
    .filter((m) => !q || m.title.toLowerCase().includes(q))
    .slice(0, q ? 4 : 2)
    .map((m) => ({
      type: 'mini',
      id: `mini-${m.id}`,
      title: m.title,
      sub: m.id === 'vps-scripts' ? '多源 IP 风险速查 + IPQuality / 回程 / 解锁 / 跑分脚本' : '内置离线实用小工具',
      action: () => {
        onClose();
        onOpenMiniTool && onOpenMiniTool(m.id);
      },
    }));

  const articleItems = articles
    .filter((a) => !q || a.title.toLowerCase().includes(q))
    .slice(0, 2)
    .map((a) => ({
      type: 'article',
      id: a.id,
      title: a.title,
      sub: `评测志 · ${a.date}`,
      action: () => {
        onClose();
        onSelectArticle(a.id);
      },
    }));

  const quickCommands = [
    {
      type: 'quota',
      id: 'cmd-quota-radar',
      title: 'AI 账号额度与用量雷达 (Gemini / WorkBuddy / Magpie)',
      sub: '多账号实时余量、重置倒计时、临期积分、自动轮询与每日签到',
      keywords: 'quota 额度 余额 监控 gemini workbuddy magpie 积分 签到 用量',
      action: () => {
        onClose();
        onOpenQuota && onOpenQuota('quotas');
      },
    },
    {
      type: 'quota',
      id: 'cmd-model-requests',
      title: '实时模型请求日志 & 追踪检查器',
      sub: '查看 Magpie 全机模型请求流、TTFT 瀑布、缓存命中与工作台测联报文',
      keywords: 'requests 请求 日志 trace log 模型调用 magpie ttft 耗时 排查',
      action: () => {
        onClose();
        onOpenQuota && onOpenQuota('requests');
      },
    },
    {
      type: 'ai',
      id: 'cmd-ai-lab',
      title: 'AI 接口测联 & 流式对话实验室',
      sub: '测试 OpenAI / Anthropic API 连通性、拉取模型、TTFT 测速与实时对话',
      keywords: 'ai api chat llm openai claude anthropic 测试 联通 连通 对话 模型',
      action: () => {
        onClose();
        onOpenAiLab && onOpenAiLab();
      },
    },
    {
      type: 'cmd',
      id: 'cmd-add',
      title: '+ 收录新工具 / 宝藏网站',
      sub: '打开快速录入窗口',
      action: () => {
        onClose();
        onOpenAddTool();
      },
    },
    {
      type: 'cmd',
      id: 'cmd-porcelain',
      title: '切换氛围 · 日光白瓷',
      sub: '温暖米白光影主题',
      action: () => {
        onChangeAura('porcelain');
        onClose();
      },
    },
    {
      type: 'cmd',
      id: 'cmd-glacier',
      title: '切换氛围 · 薄荷冰川',
      sub: '清爽冰川青绿主题',
      action: () => {
        onChangeAura('glacier');
        onClose();
      },
    },
    {
      type: 'cmd',
      id: 'cmd-obsidian',
      title: '切换氛围 · 流金暗夜',
      sub: '静谧深色流金主题',
      action: () => {
        onChangeAura('obsidian');
        onClose();
      },
    },
  ].filter(
    (c) =>
      !q ||
      c.title.toLowerCase().includes(q) ||
      (c.keywords && c.keywords.toLowerCase().includes(q))
  );

  const allItems = [
    ...toolItems,
    ...miniToolItems,
    ...vpsScriptItems,
    ...snippetItems,
    ...articleItems,
    ...quickCommands,
  ];

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (allItems.length ? (i + 1) % allItems.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) =>
        allItems.length ? (i - 1 + allItems.length) % allItems.length : 0
      );
    } else if (e.key === 'Enter' && allItems[activeIndex]) {
      e.preventDefault();
      allItems[activeIndex].action();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-4 sm:pt-20 p-3 sm:p-4 bg-black/45 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl"
        style={{
          background: 'var(--surface-solid)',
          color: 'var(--fg)',
          border: '1px solid var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 flex items-center gap-3"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="搜索工具、评测文章，或输入命令（↑ ↓ 切换，Enter 执行）..."
            className="flex-1 bg-transparent text-sm focus:outline-none"
          />
          <kbd
            className="text-xs font-mono-code px-2 py-0.5 rounded"
            style={{ background: 'var(--surface-subtle)' }}
          >
            ESC
          </kbd>
        </div>

        <div className="max-h-[55dvh] sm:max-h-80 overflow-y-auto p-2.5 space-y-1 text-xs">
          {allItems.length === 0 ? (
            <div className="py-8 text-center" style={{ color: 'var(--muted)' }}>
              没有找到匹配的条目
            </div>
          ) : (
            allItems.map((item, idx) => (
              <button
                key={item.id}
                onClick={item.action}
                onMouseEnter={() => setActiveIndex(idx)}
                className="w-full p-2.5 rounded-2xl flex items-center justify-between gap-3 transition text-left cursor-pointer"
                style={{
                  background:
                    idx === activeIndex ? 'var(--surface-subtle)' : 'transparent',
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.tool ? (
                    <ToolEmblem tool={item.tool} size="sm" />
                  ) : (
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center font-bold shrink-0"
                      style={{
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      {item.type === 'article'
                        ? '📖'
                        : item.type === 'mini'
                        ? '🧰'
                        : item.type === 'snippet'
                        ? '📋'
                        : item.type === 'ai'
                        ? '🤖'
                        : item.type === 'quota'
                        ? '📊'
                        : '⌘'}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate">{item.title}</div>
                    <div className="truncate" style={{ color: 'var(--muted)' }}>
                      {item.sub}
                    </div>
                  </div>
                </div>
                <span
                  className="font-mono-code shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  ↵
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function BookmarkImportModal({ candidates, onClose, onConfirm }) {
  const [selectedIds, setSelectedIds] = useState(() =>
    new Set(candidates.slice(0, 30).map((c) => c.id))
  );

  if (!candidates) return null;

  const toggleOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === candidates.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(candidates.map((c) => c.id)));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-3xl p-4 sm:p-6 space-y-4 shadow-2xl"
        style={{
          background: 'var(--surface-solid)',
          color: 'var(--fg)',
          border: '1px solid var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold">导入浏览器书签预览</h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              解析到 {candidates.length} 个不重复的新站点，勾选想要收入工作台的条目：
            </p>
          </div>
          <button
            onClick={toggleAll}
            className="px-3 py-1 rounded-full text-xs font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {selectedIds.size === candidates.length ? '取消全选' : '全选'}
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 text-xs">
          {candidates.map((item) => (
            <label
              key={item.id}
              className="p-2.5 rounded-2xl flex items-center justify-between gap-3 cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <input
                  type="checkbox"
                  checked={selectedIds.has(item.id)}
                  onChange={() => toggleOne(item.id)}
                  className="accent-[var(--accent)]"
                />
                <ToolEmblem tool={item} size="sm" />
                <div className="min-w-0">
                  <div className="font-bold truncate">{item.name}</div>
                  <div
                    className="font-mono-code truncate"
                    style={{ color: 'var(--muted)' }}
                  >
                    {item.domain}
                  </div>
                </div>
              </div>
              <span
                className="px-2 py-0.5 rounded-full shrink-0"
                style={{ background: 'var(--surface-solid)' }}
              >
                {item.cat}
              </span>
            </label>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 text-xs">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            取消
          </button>
          <button
            disabled={selectedIds.size === 0}
            onClick={() =>
              onConfirm(candidates.filter((c) => selectedIds.has(c.id)))
            }
            className="px-5 py-2 rounded-full font-semibold text-white shadow-sm cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--accent)' }}
          >
            确认导入 ({selectedIds.size} 项)
          </button>
        </div>
      </div>
    </div>
  );
}
