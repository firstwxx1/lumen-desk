import React, { useState, useEffect } from 'react';
import { Code, Download, RotateCcw, X } from 'lucide-react';

export default function SiteSettingsModal({
  open,
  siteConfig,
  stats,
  onClose,
  onSaveConfig,
  onExportBackup,
  onCopyDefaultJs,
  onResetAll,
}) {
  const [draft, setDraft] = useState(siteConfig);

  useEffect(() => {
    if (open) setDraft(siteConfig);
  }, [open, siteConfig]);

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSaveConfig(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl p-6 space-y-5 shadow-2xl my-auto text-xs"
        style={{
          background: 'var(--surface-solid)',
          color: 'var(--fg)',
          border: '1px solid var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between pb-3"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <div>
            <h3 className="text-base font-bold">⚙ 工作台个性化设置与数据中心</h3>
            <p style={{ color: 'var(--muted)' }}>自定义你的博客名称、首屏文案或导出配置源码</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Usage Overview Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          {[
            { label: '收录网站', val: stats.tools },
            { label: '累计直达', val: stats.totalClicks },
            { label: '评测文章', val: stats.articles },
            { label: '常用片段', val: stats.snippets },
          ].map((item) => (
            <div
              key={item.label}
              className="p-2.5 rounded-2xl"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <div className="text-lg font-bold font-mono-code" style={{ color: 'var(--accent)' }}>
                {item.val}
              </div>
              <div style={{ color: 'var(--muted)' }}>{item.label}</div>
            </div>
          ))}
        </div>

        {/* Site Brand Form */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-medium">站点名称</label>
              <input
                value={draft.brand}
                onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border-strong)',
                }}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">版本号 / 标签</label>
              <input
                value={draft.version}
                onChange={(e) => setDraft({ ...draft, version: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">顶部副标题</label>
            <input
              value={draft.subtitle}
              onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-medium">首屏强调词（彩色斜体）</label>
              <input
                value={draft.heroHighlight}
                onChange={(e) => setDraft({ ...draft, heroHighlight: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">首屏第一行标题</label>
              <input
                value={draft.heroTitleLine1}
                onChange={(e) => setDraft({ ...draft, heroTitleLine1: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">首屏简介文案</label>
            <textarea
              rows={2}
              value={draft.heroDescription}
              onChange={(e) => setDraft({ ...draft, heroDescription: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl focus:outline-none resize-none"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            保存站点个性设置
          </button>
        </form>

        {/* Export / Code Sync Actions */}
        <div
          className="pt-4 space-y-2.5"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <div className="font-semibold">数据同步与源码固化</div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={onExportBackup}
              className="px-3.5 py-2 rounded-full inline-flex items-center gap-1.5 cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载完整 JSON 备份</span>
            </button>
            <button
              onClick={onCopyDefaultJs}
              className="px-3.5 py-2 rounded-full inline-flex items-center gap-1.5 cursor-pointer"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Code className="w-3.5 h-3.5" />
              <span>复制 defaultData.js 源码</span>
            </button>
            <button
              onClick={() => {
                onResetAll();
                onClose();
              }}
              className="px-3.5 py-2 rounded-full inline-flex items-center gap-1.5 cursor-pointer hover:text-red-500"
              style={{ background: 'var(--surface-subtle)' }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>恢复出厂数据</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
