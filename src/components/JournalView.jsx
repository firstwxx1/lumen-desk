import React, { useState, useEffect, useRef } from 'react';
import {
  BookOpen,
  Check,
  Code,
  Download,
  Edit3,
  ExternalLink,
  Heading2,
  Plus,
  Quote,
  Search,
  Table,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import LumenCard from './LumenCard';
import ToolEmblem, { normalizeUrl } from './ToolEmblem';
import { parseMarkdown, estimateReadMinutes } from '../utils/markdown';

export default function JournalView({
  articles,
  tools,
  selectedArticleId,
  onSelectArticle,
  onSaveArticle,
  onDeleteArticle,
  onOpenToolDetail,
  onVisitTool,
  onNotify,
}) {
  const [searchText, setSearchText] = useState('');
  const mdInputRef = useRef(null);

  const visibleArticles = articles.filter((a) => {
    const q = searchText.trim().toLowerCase();
    return (
      !q ||
      a.title.toLowerCase().includes(q) ||
      (a.summary || '').toLowerCase().includes(q) ||
      (a.category || '').toLowerCase().includes(q)
    );
  });

  const activeArticle =
    visibleArticles.find((a) => a.id === selectedArticleId) ||
    visibleArticles[0] ||
    articles[0] ||
    null;

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState({
    id: '',
    title: '',
    category: '工具深潜',
    summary: '',
    date: new Date().toISOString().slice(0, 10),
    relatedTools: [],
    content: '',
  });

  useEffect(() => {
    if (!selectedArticleId && articles[0]) {
      onSelectArticle(articles[0].id);
    }
  }, [articles, selectedArticleId]);

  const startNewArticle = () => {
    setDraft({
      id: `post-${Date.now()}`,
      title: '',
      category: '工具评测',
      summary: '',
      date: new Date().toISOString().slice(0, 10),
      relatedTools: tools[0] ? [tools[0].id] : [],
      content: `## 为什么推荐这款工具\n\n写下它打动你的核心场景...\n\n> 一句话总结它的独特价值。\n\n## 常用快捷键与配置技巧\n\n- 技巧一：...\n- 技巧二：...\n`,
    });
    setIsEditing(true);
  };

  const startEditCurrent = () => {
    if (!activeArticle) return;
    setDraft({
      ...activeArticle,
      relatedTools: activeArticle.relatedTools || [],
    });
    setIsEditing(true);
  };

  const handleImportMarkdown = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const h1Match = raw.match(/^#\s+(.+)$/m);
    const title = h1Match ? h1Match[1].trim() : file.name.replace(/\.md$/i, '');
    const content = h1Match ? raw.replace(/^#\s+.+\r?\n?/, '').trim() : raw.trim();
    const newPost = {
      id: `post-${Date.now()}`,
      title,
      category: '导入笔记',
      date: new Date().toISOString().slice(0, 10),
      summary: content.replace(/[#>*`|-]/g, '').trim().slice(0, 90),
      relatedTools: [],
      content,
    };
    onSaveArticle(newPost);
    onSelectArticle(newPost.id);
    onNotify(`已导入本地 Markdown：「${title}」`);
    e.target.value = '';
  };

  const handleExportMarkdown = () => {
    if (!activeArticle) return;
    const mdContent = `# ${activeArticle.title}\n\n> ${activeArticle.category} · ${activeArticle.date}\n\n${activeArticle.content}`;
    const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeArticle.title.slice(0, 24)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('已导出为 .md 文件');
  };

  const insertSnippet = (snippet) => {
    setDraft((prev) => ({
      ...prev,
      content: `${prev.content}${prev.content.endsWith('\n') ? '' : '\n'}${snippet}\n`,
    }));
  };

  const toggleRelatedTool = (toolId) => {
    setDraft((prev) => {
      const exists = prev.relatedTools.includes(toolId);
      return {
        ...prev,
        relatedTools: exists
          ? prev.relatedTools.filter((id) => id !== toolId)
          : [...prev.relatedTools, toolId],
      };
    });
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    const summaryText =
      draft.summary.trim() ||
      draft.content.replace(/[#>*`|-]/g, '').trim().slice(0, 90);
    const saved = { ...draft, summary: summaryText };
    onSaveArticle(saved);
    onSelectArticle(saved.id);
    setIsEditing(false);
  };

  if (isEditing) {
    const previewParsed = parseMarkdown(draft.content);

    return (
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
              MARKDOWN STUDIO · 实时分栏预览
            </div>
            <h1 className="text-2xl font-bold tracking-tight mt-0.5">
              撰写与排版工具评测长文
            </h1>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="px-4 py-2 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <X className="w-3.5 h-3.5" />
              <span>取消</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 rounded-full font-semibold text-white inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              <Check className="w-3.5 h-3.5" />
              <span>保存发布</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <LumenCard className="lg:col-span-6 rounded-3xl p-5 space-y-4" lift={false}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">文章标题</label>
                <input
                  required
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder="例如：深度体验 Arc 三个月后的真实感受"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">分类专栏</label>
                <input
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  placeholder="工具评测"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block mb-1 font-medium">导语摘要（留空将自动提取）</label>
              <input
                value={draft.summary}
                onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                placeholder="一句话概括这篇文章的核心观点..."
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
              <button
                type="button"
                onClick={() => insertSnippet('## 新章节标题')}
                className="px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <Heading2 className="w-3.5 h-3.5" />
                <span>章节</span>
              </button>
              <button
                type="button"
                onClick={() => insertSnippet('> 核心观点引用句')}
                className="px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <Quote className="w-3.5 h-3.5" />
                <span>引用</span>
              </button>
              <button
                type="button"
                onClick={() => insertSnippet('```bash\n# 示例命令或配置\necho "hello"\n```')}
                className="px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <Code className="w-3.5 h-3.5" />
                <span>代码块</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  insertSnippet('| 维度 | 表现 |\n| --- | --- |\n| 启动速度 | 极快 |')
                }
                className="px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <Table className="w-3.5 h-3.5" />
                <span>对比表</span>
              </button>
            </div>

            <textarea
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              rows={14}
              placeholder="支持标准 Markdown 语法..."
              className="w-full rounded-2xl p-4 font-mono-code text-xs leading-relaxed focus:outline-none resize-y"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
                color: 'var(--fg)',
              }}
            />

            <div className="space-y-1.5 text-xs">
              <div className="font-medium">挂载关联工具卡片：</div>
              <div className="flex flex-wrap gap-1.5">
                {tools.map((t) => {
                  const picked = draft.relatedTools.includes(t.id);
                  return (
                    <button
                      type="button"
                      key={t.id}
                      onClick={() => toggleRelatedTool(t.id)}
                      className="px-2.5 py-1 rounded-full transition cursor-pointer"
                      style={
                        picked
                          ? { background: 'var(--accent)', color: '#FFFFFF' }
                          : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
                      }
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </LumenCard>

          <LumenCard
            className="lg:col-span-6 rounded-3xl p-6 sm:p-8 space-y-4 max-h-[720px] overflow-y-auto"
            lift={false}
          >
            <div
              className="text-xs font-mono-code pb-3"
              style={{ color: 'var(--accent)', borderBottom: '1px solid var(--border)' }}
            >
              LIVE PREVIEW · 排版实时预览
            </div>
            <h2 className="text-2xl sm:text-3xl font-serif-display leading-snug">
              {draft.title || '未命名文章标题'}
            </h2>
            {draft.summary && (
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                {draft.summary}
              </p>
            )}
            <div
              className="lumen-prose"
              dangerouslySetInnerHTML={{ __html: previewParsed.html }}
            />
          </LumenCard>
        </form>
      </section>
    );
  }

  const parsed = activeArticle ? parseMarkdown(activeArticle.content) : { html: '', toc: [] };
  const readMins = activeArticle ? estimateReadMinutes(activeArticle.content) : 1;
  const relatedToolObjs = activeArticle
    ? (activeArticle.relatedTools || [])
        .map((id) => tools.find((t) => t.id === id))
        .filter(Boolean)
    : [];

  return (
    <section className="space-y-6">
      <input
        ref={mdInputRef}
        type="file"
        accept=".md,.markdown,.txt"
        className="hidden"
        onChange={handleImportMarkdown}
      />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
            EDITORIAL JOURNAL
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">
            深度评测志 &amp; 折腾手记
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="检索文章..."
              className="pl-8 pr-3 py-2 rounded-full focus:outline-none w-40"
              style={{
                background: 'var(--surface)',
                border: '1px solid var(--border-strong)',
              }}
            />
          </div>

          <button
            onClick={() => mdInputRef.current?.click()}
            className="px-3.5 py-2 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>导入 .md</span>
          </button>

          {activeArticle && (
            <button
              onClick={handleExportMarkdown}
              className="px-3.5 py-2 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出 .md</span>
            </button>
          )}

          <button
            onClick={startNewArticle}
            className="px-4 py-2 rounded-full font-semibold text-white inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition hover:opacity-90"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>写新评测</span>
          </button>
        </div>
      </div>

      {visibleArticles.length > 1 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {visibleArticles.map((a) => (
            <button
              key={a.id}
              onClick={() => onSelectArticle(a.id)}
              className="px-3.5 py-2 rounded-full font-medium transition cursor-pointer inline-flex items-center gap-1.5"
              style={
                activeArticle && a.id === activeArticle.id
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { background: 'var(--surface)', border: '1px solid var(--border)' }
              }
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="truncate max-w-[220px]">{a.title}</span>
            </button>
          ))}
        </div>
      )}

      {!activeArticle ? (
        <LumenCard className="rounded-3xl p-12 text-center space-y-3" lift={false}>
          <div className="text-base font-bold">还没有任何评测笔记</div>
          <button
            onClick={startNewArticle}
            className="px-4 py-2 rounded-full text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            立即写第一篇 Markdown 笔记
          </button>
        </LumenCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <LumenCard
            as="article"
            className="lg:col-span-8 rounded-3xl p-5 sm:p-10 space-y-6"
            lift={false}
          >
            <div
              className="space-y-3 pb-6"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code">
                <span style={{ color: 'var(--accent)' }}>
                  {activeArticle.category} · {activeArticle.date} · 预计阅读 {readMins} 分钟
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={startEditCurrent}
                    className="px-3 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer transition hover:opacity-80"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>编辑</span>
                  </button>
                  {articles.length > 1 && (
                    <button
                      onClick={() => onDeleteArticle(activeArticle.id)}
                      title="删除本文"
                      className="p-1.5 rounded-full hover:text-red-500 cursor-pointer"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <h2 className="text-2xl sm:text-4xl font-serif-display leading-snug">
                {activeArticle.title}
              </h2>
              {activeArticle.summary && (
                <p className="text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {activeArticle.summary}
                </p>
              )}
            </div>

            <div
              className="lumen-prose"
              dangerouslySetInnerHTML={{ __html: parsed.html }}
            />
          </LumenCard>

          <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-6">
            {parsed.toc.length > 0 && (
              <LumenCard className="rounded-3xl p-6 space-y-3" lift={false}>
                <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
                  ON THIS PAGE
                </div>
                <div className="text-sm font-bold">章节大纲</div>
                <ul className="space-y-2 text-xs">
                  {parsed.toc.map((item) => (
                    <li
                      key={item.id}
                      style={{ paddingLeft: `${(item.level - 1) * 10}px` }}
                    >
                      <a
                        href={`#${item.id}`}
                        className="hover:underline transition"
                        style={{ color: 'var(--muted)' }}
                      >
                        {item.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </LumenCard>
            )}

            {relatedToolObjs.length > 0 && (
              <LumenCard className="rounded-3xl p-6 space-y-4" lift={false}>
                <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
                  MENTIONED TOOLS
                </div>
                <div className="text-sm font-bold">文中关联工具直达</div>
                <div className="space-y-2.5">
                  {relatedToolObjs.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => onOpenToolDetail(t.id)}
                      className="cursor-pointer p-3 rounded-2xl flex items-center justify-between gap-2 transition hover:opacity-85"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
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
                        className="p-1.5 rounded-lg shrink-0"
                        style={{ color: 'var(--accent)' }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  ))}
                </div>
              </LumenCard>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
