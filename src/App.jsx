import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Cloud, CloudOff, Loader2, Lock, LogOut, RefreshCw, Search, Settings, ShieldAlert, Unlock } from 'lucide-react';
import {
  SITE_CONFIG,
  SEARCH_ENGINES,
  DEFAULT_TOOLS,
  DEFAULT_ARTICLES,
  DEFAULT_WORKFLOWS,
  DEFAULT_SNIPPETS,
  DEFAULT_TODOS,
} from './data/defaultData';
import AtelierView from './components/AtelierView';
import LockScreen from './components/LockScreen';
import {
  ToolDetailModal,
  ToolFormModal,
  SpotlightModal,
  BookmarkImportModal,
} from './components/Overlays';
import { parseBookmarksHtml, downloadJsonBackup } from './utils/bookmarkParser';
import { copyToClipboard } from './utils/clipboard';
import {
  isHydratingCloud,
  pullCloudState,
  queueCloudPush,
} from './utils/cloudSync';

const VaultView = lazy(() => import('./components/VaultView'));
const ToolboxView = lazy(() => import('./components/ToolboxView'));
const FlowsView = lazy(() => import('./components/FlowsView'));
const JournalView = lazy(() => import('./components/JournalView'));
const AiLabView = lazy(() => import('./components/AiLabView'));
const QuotaMonitorView = lazy(() => import('./components/QuotaMonitorView'));
const SecretVaultView = lazy(() => import('./components/SecretVaultView'));
const SiteSettingsModal = lazy(() => import('./components/SiteSettingsModal'));

function ViewLoadingFallback() {
  return (
    <div
      className="min-h-[420px] rounded-3xl flex flex-col items-center justify-center gap-2.5 text-xs"
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        color: 'var(--muted)',
      }}
    >
      <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent)' }} />
      <span>正在按需加载模块...</span>
    </div>
  );
}

const STORAGE_KEY = 'lumen_atelier_state_v3';

function loadPersistedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export default function App() {
  const saved = loadPersistedState();

  const [siteConfig, setSiteConfig] = useState(saved?.siteConfig || SITE_CONFIG);
  const [aura, setAura] = useState(saved?.aura || SITE_CONFIG.defaultAura);
  const [view, setView] = useState(() => {
    try {
      const savedView = sessionStorage.getItem('lumen_active_view');
      if (['atelier', 'vault', 'secrets', 'toolbox', 'ai', 'quota', 'flows', 'journal'].includes(savedView)) {
        return savedView;
      }
    } catch {
      // ignore
    }
    return 'atelier';
  }); // 'atelier' | 'vault' | 'toolbox' | 'ai' | 'quota' | 'flows' | 'journal'
  const [tools, setTools] = useState(saved?.tools || DEFAULT_TOOLS);
  const [articles, setArticles] = useState(saved?.articles || DEFAULT_ARTICLES);
  const [workflows, setWorkflows] = useState(saved?.workflows || DEFAULT_WORKFLOWS);
  const [snippets, setSnippets] = useState(saved?.snippets || DEFAULT_SNIPPETS);
  const [todos, setTodos] = useState(saved?.todos || DEFAULT_TODOS);
  const [quickMemo, setQuickMemo] = useState(
    saved?.quickMemo ??
      '✦ 工作台速记：\n1. 部署上线后先在顶部「云同步」入口启用 12 位以上访问密码锁\n2. 定期在「保险库」下载 AES-256-GCM 密文冷备份\n3. 公开推送代码前务必执行一次零泄露安全扫描'
  );

  const [selectedArticleId, setSelectedArticleId] = useState(() => {
    try {
      const savedArt = sessionStorage.getItem('lumen_journal_article');
      if (savedArt && (saved?.articles || DEFAULT_ARTICLES).some((a) => a.id === savedArt)) {
        return savedArt;
      }
    } catch {
      // ignore
    }
    return (saved?.articles || DEFAULT_ARTICLES)[0]?.id || '';
  });
  const [activeMiniToolId, setActiveMiniToolId] = useState(() => {
    try {
      return sessionStorage.getItem('lumen_toolbox_tool') || 'json';
    } catch {
      return 'json';
    }
  });
  const [quotaTab, setQuotaTab] = useState(() => {
    try {
      const savedTab = sessionStorage.getItem('lumen_quota_tab');
      if (['quotas', 'history', 'requests', 'usage'].includes(savedTab)) {
        return savedTab;
      }
    } catch {
      // ignore
    }
    return 'quotas';
  });

  const updateQuotaTab = (nextTab) => {
    const safe = ['quotas', 'history', 'requests', 'usage'].includes(nextTab)
      ? nextTab
      : 'quotas';
    setQuotaTab(safe);
    try {
      sessionStorage.setItem('lumen_quota_tab', safe);
    } catch {
      // ignore
    }
  };

  const updateSelectedArticleId = (nextId) => {
    setSelectedArticleId(nextId);
    try {
      if (nextId) sessionStorage.setItem('lumen_journal_article', nextId);
    } catch {
      // ignore
    }
  };

  const updateActiveMiniToolId = (nextToolId) => {
    setActiveMiniToolId(nextToolId);
    try {
      if (nextToolId) sessionStorage.setItem('lumen_toolbox_tool', nextToolId);
    } catch {
      // ignore
    }
  };

  // Auth Lock & Cloud Sync State
  const [authInfo, setAuthInfo] = useState({
    checked: false,
    locked: false,
    authenticated: true,
    hasPassword: false,
    hasEnvPassword: false,
  });
  const [cloudStatus, setCloudStatus] = useState('idle'); // 'idle' | 'syncing' | 'synced' | 'offline' | 'locked'

  // Modals & Toast
  const [detailToolId, setDetailToolId] = useState(null);
  const [formState, setFormState] = useState({ open: false, tool: null });
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiZen, setAiZen] = useState(false);
  const [bookmarkCandidates, setBookmarkCandidates] = useState(null);
  const [toast, setToast] = useState(null);

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  useEffect(() => {
    const payload = {
      siteConfig,
      aura,
      tools,
      articles,
      workflows,
      snippets,
      todos,
      quickMemo,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
    if (authInfo.checked && authInfo.authenticated && !isHydratingCloud()) {
      queueCloudPush({ atelier: payload }, 1400);
    }
  }, [siteConfig, aura, tools, articles, workflows, snippets, todos, quickMemo]);

  // Boot: Check Auth Lock & Pull Server Cloud State
  const refreshAuthAndSync = async () => {
    try {
      const resp = await fetch('/api/auth/status', { credentials: 'same-origin' });
      if (resp.ok) {
        const info = await resp.json();
        setAuthInfo({
          checked: true,
          locked: Boolean(info.locked),
          authenticated: Boolean(info.authenticated),
          hasPassword: Boolean(info.hasPassword),
          hasEnvPassword: Boolean(info.hasEnvPassword),
        });
        if (info.authenticated) {
          await pullCloudState({ seedIfEmpty: true });
        }
        return;
      }
    } catch {
      // offline/static fallback
    }
    setAuthInfo((prev) => ({ ...prev, checked: true, authenticated: true }));
  };

  useEffect(() => {
    refreshAuthAndSync();
    const onCloudStatus = (e) => {
      if (e.detail?.status) setCloudStatus(e.detail.status);
    };
    const onAuthChanged = () => {
      refreshAuthAndSync();
    };
    const onHydrated = (e) => {
      const atl = e.detail?.atelier;
      if (atl && typeof atl === 'object') {
        if (atl.siteConfig) setSiteConfig(atl.siteConfig);
        if (atl.aura) setAura(atl.aura);
        if (Array.isArray(atl.tools)) setTools(atl.tools);
        if (Array.isArray(atl.articles)) setArticles(atl.articles);
        if (Array.isArray(atl.workflows)) setWorkflows(atl.workflows);
        if (Array.isArray(atl.snippets)) setSnippets(atl.snippets);
        if (Array.isArray(atl.todos)) setTodos(atl.todos);
        if (typeof atl.quickMemo === 'string') setQuickMemo(atl.quickMemo);
      }
    };
    window.addEventListener('lumen-cloud-status', onCloudStatus);
    window.addEventListener('lumen-auth-changed', onAuthChanged);
    window.addEventListener('lumen-cloud-hydrated', onHydrated);
    return () => {
      window.removeEventListener('lumen-cloud-status', onCloudStatus);
      window.removeEventListener('lumen-auth-changed', onAuthChanged);
      window.removeEventListener('lumen-cloud-hydrated', onHydrated);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setSpotlightOpen(false);
        setDetailToolId(null);
        setFormState({ open: false, tool: null });
        setSettingsOpen(false);
        setBookmarkCandidates(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const switchView = (nextView) => {
    setView(nextView);
    try {
      sessionStorage.setItem('lumen_active_view', nextView);
    } catch {
      // ignore
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenMiniTool = (toolId) => {
    updateActiveMiniToolId(toolId);
    switchView('toolbox');
  };

  const handleVisitTool = (id) => {
    setTools((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, clicks: (t.clicks || 0) + 1, lastUsedAt: Date.now() }
          : t
      )
    );
  };

  const handleCopyText = async (txt, msg = '已复制到剪贴板') => {
    const ok = await copyToClipboard(txt);
    notify(ok ? msg : '复制失败，请手动选中复制');
  };

  const handleSaveTool = (toolObj) => {
    setTools((prev) => {
      const exists = prev.some((t) => t.id === toolObj.id);
      if (exists) {
        notify(`已更新「${toolObj.name}」`);
        return prev.map((t) =>
          t.id === toolObj.id
            ? { ...toolObj, clicks: t.clicks || 0, lastUsedAt: t.lastUsedAt || Date.now() }
            : t
        );
      }
      notify(`已收录「${toolObj.name}」`);
      return [{ ...toolObj, clicks: 0, lastUsedAt: Date.now() }, ...prev];
    });
    setFormState({ open: false, tool: null });
  };

  const handleDeleteTool = (id) => {
    const target = tools.find((t) => t.id === id);
    if (!target) return;
    setTools((prev) => prev.filter((t) => t.id !== id));
    notify(`已移除「${target.name}」`);
  };

  const handleToggleDeck = (id) => {
    setTools((prev) =>
      prev.map((t) => (t.id === id ? { ...t, deck: !t.deck } : t))
    );
  };

  // Todos Handlers
  const handleToggleTodo = (id) => {
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t))
    );
  };
  const handleAddTodo = (text) => {
    setTodos((prev) => [{ id: `todo-${Date.now()}`, text, done: false }, ...prev]);
  };
  const handleDeleteTodo = (id) => {
    setTodos((prev) => prev.filter((t) => t.id !== id));
  };

  // Snippets Handlers
  const handleSaveSnippet = (snip) => {
    setSnippets((prev) => {
      const exists = prev.some((s) => s.id === snip.id);
      if (exists) {
        notify(`已更新片段「${snip.title}」`);
        return prev.map((s) => (s.id === snip.id ? snip : s));
      }
      notify(`已保存新片段「${snip.title}」`);
      return [snip, ...prev];
    });
  };
  const handleDeleteSnippet = (id) => {
    setSnippets((prev) => prev.filter((s) => s.id !== id));
    notify('片段已删除');
  };

  // Workflows Handlers
  const handleSaveWorkflow = (wf) => {
    setWorkflows((prev) => {
      const exists = prev.some((w) => w.id === wf.id);
      if (exists) {
        notify(`工作流「${wf.name}」已更新`);
        return prev.map((w) => (w.id === wf.id ? wf : w));
      }
      notify(`已创建工作流「${wf.name}」`);
      return [...prev, wf];
    });
  };
  const handleDeleteWorkflow = (id) => {
    setWorkflows((prev) => prev.filter((w) => w.id !== id));
    notify('工作流已删除');
  };

  // Articles Handlers
  const handleSaveArticle = (articleObj) => {
    setArticles((prev) => {
      const exists = prev.some((a) => a.id === articleObj.id);
      if (exists) {
        notify('文章修改已保存');
        return prev.map((a) => (a.id === articleObj.id ? articleObj : a));
      }
      notify('新评测文章已发布');
      return [articleObj, ...prev];
    });
  };

  const handleDeleteArticle = (id) => {
    setArticles((prev) => {
      const next = prev.filter((a) => a.id !== id);
      if (selectedArticleId === id && next[0]) {
        setSelectedArticleId(next[0].id);
      }
      return next;
    });
    notify('文章已删除');
  };

  // Backup / Sync Handlers
  const handleExportBackup = () => {
    downloadJsonBackup({
      exportedAt: new Date().toISOString(),
      siteConfig,
      aura,
      quickMemo,
      todos,
      tools,
      snippets,
      articles,
      workflows,
    });
    notify('已导出全量 JSON 备份文件');
  };

  const handleCopyDefaultJs = () => {
    const code = `export const SITE_CONFIG = ${JSON.stringify(siteConfig, null, 2)};\n\nexport const SEARCH_ENGINES = ${JSON.stringify(SEARCH_ENGINES, null, 2)};\n\nexport const DEFAULT_TOOLS = ${JSON.stringify(tools, null, 2)};\n\nexport const DEFAULT_SNIPPETS = ${JSON.stringify(snippets, null, 2)};\n\nexport const DEFAULT_TODOS = ${JSON.stringify(todos, null, 2)};\n\nexport const DEFAULT_ARTICLES = ${JSON.stringify(articles, null, 2)};\n\nexport const DEFAULT_WORKFLOWS = ${JSON.stringify(workflows, null, 2)};\n`;
    handleCopyText(code, '已复制完整 defaultData.js 源码，可直接替换项目配置');
  };

  const handleImportBackupJson = (jsonText) => {
    try {
      const data = JSON.parse(jsonText);
      if (data.siteConfig) setSiteConfig(data.siteConfig);
      if (Array.isArray(data.tools)) setTools(data.tools);
      if (Array.isArray(data.articles)) setArticles(data.articles);
      if (Array.isArray(data.workflows)) setWorkflows(data.workflows);
      if (Array.isArray(data.snippets)) setSnippets(data.snippets);
      if (Array.isArray(data.todos)) setTodos(data.todos);
      if (typeof data.quickMemo === 'string') setQuickMemo(data.quickMemo);
      if (data.aura) setAura(data.aura);
      notify('备份数据恢复成功');
    } catch {
      notify('JSON 文件格式无法解析，请检查文件');
    }
  };

  const handleImportBookmarksFile = (htmlText) => {
    const existingDomains = new Set(tools.map((t) => t.domain));
    const parsed = parseBookmarksHtml(htmlText, existingDomains);
    if (parsed.length === 0) {
      notify('未发现可导入的新网站书签');
      return;
    }
    setBookmarkCandidates(parsed);
  };

  const handleConfirmBookmarks = (pickedList) => {
    setTools((prev) => [...pickedList, ...prev]);
    setBookmarkCandidates(null);
    notify(`成功导入 ${pickedList.length} 个书签网站`);
  };

  const handleResetDefault = () => {
    setSiteConfig(SITE_CONFIG);
    setTools(DEFAULT_TOOLS);
    setArticles(DEFAULT_ARTICLES);
    setWorkflows(DEFAULT_WORKFLOWS);
    setSnippets(DEFAULT_SNIPPETS);
    setTodos(DEFAULT_TODOS);
    notify('已恢复初始示例数据');
  };

  const detailTool = detailToolId
    ? tools.find((t) => t.id === detailToolId) || null
    : null;

  const totalClicks = tools.reduce((acc, t) => acc + (t.clicks || 0), 0);

  const dockItemRefs = useRef({});
  useEffect(() => {
    const el = dockItemRefs.current[view];
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      } catch {
        // ignore older browsers
      }
    }
  }, [view]);

  const AURA_ITEMS = [
    { id: 'porcelain', label: '日光白瓷', shortLabel: '白瓷', dot: '#E04F33' },
    { id: 'glacier', label: '薄荷冰川', shortLabel: '冰川', dot: '#0D9488' },
    { id: 'obsidian', label: '流金暗夜', shortLabel: '暗夜', dot: '#F59E0B' },
  ];
  const currentAuraMeta = AURA_ITEMS.find((x) => x.id === aura) || AURA_ITEMS[0];
  const cycleAura = () => {
    const idx = AURA_ITEMS.findIndex((x) => x.id === aura);
    const next = AURA_ITEMS[(idx + 1) % AURA_ITEMS.length];
    setAura(next.id);
    notify(`已切换主题：${next.label}`);
  };

  // Render Lock Screen if server password protection is active and session not unlocked
  if (authInfo.checked && authInfo.locked && !authInfo.authenticated) {
    return (
      <LockScreen
        siteConfig={siteConfig}
        aura={aura}
        onUnlocked={() => {
          refreshAuthAndSync();
          notify('工作台已解锁，正在同步云端配置...');
        }}
      />
    );
  }

  return (
    <div
      id="lumen-root"
      data-aura={aura}
      className={`min-h-[100dvh] relative overflow-x-clip ${
        view === 'ai'
          ? 'pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:pb-12'
          : 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))]'
      }`}
    >
      {/* Ambient Sunlit Prism Background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div
          className="orb-a absolute -top-24 -left-16 w-[480px] h-[480px] rounded-full blur-3xl"
          style={{ background: 'var(--orb-1)' }}
        />
        <div
          className="orb-b absolute top-12 -right-20 w-[440px] h-[440px] rounded-full blur-3xl"
          style={{ background: 'var(--orb-2)' }}
        />
        <div
          className="orb-a absolute bottom-0 left-1/3 w-[520px] h-[360px] rounded-full blur-3xl"
          style={{ background: 'var(--orb-3)' }}
        />
        <div className="grain-overlay absolute inset-0" />
      </div>

      {/* Toast Notification Pill */}
      {toast && (
        <div
          className="fixed top-[max(0.85rem,env(safe-area-inset-top))] sm:top-5 left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100vw-2rem)] text-center px-4 py-2 rounded-2xl sm:rounded-full text-xs font-semibold shadow-lg"
          style={{ background: 'var(--fg)', color: 'var(--bg)' }}
        >
          ✦ {toast}
        </div>
      )}

      {/* Top Editorial Masthead (Unified 1360px width across all tabs, zero layout jump) */}
      <header className="relative z-20 max-w-[1360px] mx-auto px-3 sm:px-6 pt-[max(0.65rem,env(safe-area-inset-top))] sm:pt-3.5 pb-1.5 sm:pb-2 flex items-center justify-between gap-2 sm:gap-3">
        <div
          className="flex items-center gap-2 sm:gap-3 cursor-pointer min-w-0"
          onClick={() => switchView('atelier')}
        >
          <div
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl sm:rounded-2xl shrink-0 flex items-center justify-center shadow-sm"
            style={{ background: 'var(--fg)', color: 'var(--bg)' }}
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
            >
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-sm font-bold tracking-tight truncate">
                {siteConfig.brand}
              </span>
              <span
                className="hidden sm:inline text-xs px-2 py-0.5 rounded-full font-mono-code shrink-0"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {siteConfig.version}
              </span>
            </div>
            <div className="hidden sm:block text-xs truncate" style={{ color: 'var(--muted)' }}>
              {siteConfig.subtitle}
            </div>
          </div>
        </div>

        {/* Right Controls: Spotlight + Aura Switcher + Cloud + Site Settings */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            onClick={() => setSpotlightOpen(true)}
            title="全局秒搜 (⌘K)"
            className="p-2 sm:px-3.5 sm:py-1.5 rounded-full text-xs flex items-center gap-2.5 transition cursor-pointer hover:opacity-85"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color: 'var(--muted)',
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">全局秒搜...</span>
            <kbd
              className="hidden md:inline font-mono-code px-1.5 py-0.5 rounded text-xs"
              style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
            >
              ⌘K
            </kbd>
          </button>

          {/* Compact 1-tap theme cycler on mobile */}
          <button
            type="button"
            onClick={cycleAura}
            title={`切换主题（当前：${currentAuraMeta.label}）`}
            className="sm:hidden px-2.5 py-1.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition hover:opacity-85 whitespace-nowrap"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ background: currentAuraMeta.dot }}
            />
            <span>{currentAuraMeta.shortLabel}</span>
          </button>

          {/* Full 3-theme pill switcher on sm+ */}
          <div
            className="hidden sm:flex items-center p-1 rounded-full text-xs"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
            }}
          >
            {AURA_ITEMS.map((item) => (
              <button
                key={item.id}
                onClick={() => setAura(item.id)}
                className="px-2.5 py-1 rounded-full font-medium transition cursor-pointer whitespace-nowrap"
                style={{
                  background: aura === item.id ? 'var(--fg)' : 'transparent',
                  color: aura === item.id ? 'var(--bg)' : 'var(--muted)',
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              switchView('quota');
              setTimeout(() => {
                window.dispatchEvent(new CustomEvent('lumen-open-quota-settings', { detail: { tab: 'sync' } }));
              }, 80);
            }}
            title={
              authInfo.locked
                ? '云同步已开启 · 已启用登录密码锁（点击管理安全锁与 24h 巡检）'
                : '云同步已开启 · 点击设置登录密码锁与 24h 后台巡检'
            }
            className="px-2 sm:px-2.5 py-1.5 rounded-full text-xs inline-flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer hover:opacity-85 whitespace-nowrap md:min-w-[104px]"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color:
                cloudStatus === 'synced'
                  ? '#10B981'
                  : cloudStatus === 'syncing'
                  ? 'var(--accent)'
                  : 'var(--muted)',
            }}
          >
            {cloudStatus === 'syncing' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : cloudStatus === 'offline' ? (
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Cloud className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden md:inline-block w-[48px] text-center font-medium">
              {cloudStatus === 'syncing'
                ? '同步中'
                : cloudStatus === 'offline'
                ? '仅本地'
                : '已云同步'}
            </span>
            {authInfo.locked ? (
              <Lock className="w-3 h-3 text-emerald-500 shrink-0" />
            ) : (
              <Unlock className="w-3 h-3 opacity-60 shrink-0" />
            )}
          </button>

          {authInfo.locked && (
            <button
              onClick={async () => {
                try {
                  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
                } catch {
                  // ignore
                }
                setAuthInfo((prev) => ({ ...prev, authenticated: false }));
                notify('工作台与保险库已立即锁屏退出');
              }}
              title="一键锁屏并退出工作台"
              className="p-2 rounded-full transition cursor-pointer hover:text-red-500"
              style={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                color: 'var(--muted)',
              }}
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={() => setSettingsOpen(true)}
            title="站点设置与数据中心"
            className="p-2 rounded-full transition cursor-pointer hover:opacity-85"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
            }}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Dynamic Stage */}
      <main
        className={`relative ${
          aiZen && view === 'ai' ? 'z-[48]' : 'z-10'
        } max-w-[1360px] mx-auto px-3 sm:px-6 pt-1 sm:pt-2`}
      >
        <Suspense fallback={<ViewLoadingFallback />}>
        {view === 'atelier' && (
          <AtelierView
            siteConfig={siteConfig}
            tools={tools}
            articles={articles}
            todos={todos}
            quickMemo={quickMemo}
            onChangeMemo={setQuickMemo}
            onToggleTodo={handleToggleTodo}
            onAddTodo={handleAddTodo}
            onDeleteTodo={handleDeleteTodo}
            onVisitTool={handleVisitTool}
            onOpenToolDetail={setDetailToolId}
            onSwitchView={switchView}
            onOpenMiniTool={handleOpenMiniTool}
            onOpenAiLab={() => switchView('ai')}
            onOpenQuota={(layout) => {
              if (layout) {
                try {
                  const cur = JSON.parse(localStorage.getItem('lumen_quota_prefs_v2') || '{}');
                  localStorage.setItem(
                    'lumen_quota_prefs_v2',
                    JSON.stringify({ ...cur, viewLayout: layout })
                  );
                } catch {
                  // ignore
                }
              }
              updateQuotaTab('quotas');
              switchView('quota');
            }}
            onNotify={notify}
            onOpenArticle={(id) => {
              updateSelectedArticleId(id);
              switchView('journal');
            }}
          />
        )}

        {view === 'vault' && (
          <VaultView
            tools={tools}
            onVisitTool={handleVisitTool}
            onCopyUrl={(url, name) => handleCopyText(url, `已复制 ${name} 网址`)}
            onOpenToolDetail={setDetailToolId}
            onOpenAddTool={() => setFormState({ open: true, tool: null })}
            onEditTool={(tool) => setFormState({ open: true, tool })}
            onDeleteTool={handleDeleteTool}
            onToggleDeck={handleToggleDeck}
            onExportBackup={handleExportBackup}
            onImportBackupJson={handleImportBackupJson}
            onImportBookmarksFile={handleImportBookmarksFile}
            onResetDefault={handleResetDefault}
          />
        )}

        {view === 'toolbox' && (
          <ToolboxView
            snippets={snippets}
            onSaveSnippet={handleSaveSnippet}
            onDeleteSnippet={handleDeleteSnippet}
            onNotify={notify}
            initialToolId={activeMiniToolId}
            onToolChange={updateActiveMiniToolId}
          />
        )}

        {view === 'ai' && <AiLabView onNotify={notify} onZenChange={setAiZen} />}

        {view === 'quota' && (
          <QuotaMonitorView
            onNotify={notify}
            initialTab={quotaTab}
            onTabChange={updateQuotaTab}
          />
        )}

        {view === 'secrets' && (
          <SecretVaultView
            onNotify={notify}
            onWorkbenchLocked={() => setAuthInfo((prev) => ({ ...prev, authenticated: false }))}
          />
        )}

        {view === 'flows' && (
          <FlowsView
            workflows={workflows}
            tools={tools}
            onVisitTool={handleVisitTool}
            onOpenToolDetail={setDetailToolId}
            onSaveWorkflow={handleSaveWorkflow}
            onDeleteWorkflow={handleDeleteWorkflow}
          />
        )}

        {view === 'journal' && (
          <JournalView
            articles={articles}
            tools={tools}
            selectedArticleId={selectedArticleId}
            onSelectArticle={updateSelectedArticleId}
            onSaveArticle={handleSaveArticle}
            onDeleteArticle={handleDeleteArticle}
            onOpenToolDetail={setDetailToolId}
            onVisitTool={handleVisitTool}
            onNotify={notify}
          />
        )}
        </Suspense>
      </main>

      {/* Floating Dynamic Island Navigation Dock (Safe-Area + Auto-Center Active Tab on Mobile) */}
      <div className="fixed bottom-[max(0.625rem,env(safe-area-inset-bottom))] sm:bottom-4 inset-x-0 z-40 px-2 sm:px-4 flex justify-center pointer-events-none">
        <nav className="dynamic-dock no-scrollbar pointer-events-auto rounded-2xl sm:rounded-full px-1 sm:px-2 py-1 sm:py-1.5 flex items-center gap-0.5 text-[10px] sm:text-xs overflow-x-auto max-w-full">
          {[
            { id: 'atelier', icon: '✦', label: '工作台', shortLabel: '主页' },
            { id: 'ai', icon: '🤖', label: 'AI 测联', shortLabel: 'AI' },
            { id: 'quota', icon: '📊', label: '额度', shortLabel: '额度' },
            { id: 'secrets', icon: '🔐', label: '保险库', shortLabel: '保险库' },
            { id: 'vault', icon: '❖', label: '工具库', shortLabel: '工具' },
            { id: 'toolbox', icon: '🧰', label: '百宝箱', shortLabel: '宝箱' },
            { id: 'flows', icon: '⚡', label: '工作流', shortLabel: '流程' },
            { id: 'journal', icon: '📖', label: '评测志', shortLabel: '笔记' },
          ].map((nav) => (
            <button
              key={nav.id}
              ref={(el) => {
                dockItemRefs.current[nav.id] = el;
              }}
              onClick={() => switchView(nav.id)}
              className="px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-xl sm:rounded-full font-medium transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 shrink-0 cursor-pointer whitespace-nowrap min-w-[39px] sm:min-w-0 leading-none sm:leading-normal"
              style={{
                background: view === nav.id ? 'var(--bg)' : 'transparent',
                color: view === nav.id ? 'var(--fg)' : 'inherit',
              }}
            >
              <span className="text-xs sm:text-xs">{nav.icon}</span>
              <span className="sm:hidden">{nav.shortLabel}</span>
              <span className="hidden sm:inline">{nav.label}</span>
            </button>
          ))}
          <span className="w-px h-5 sm:h-4 mx-0.5 sm:mx-1 opacity-20 bg-current shrink-0" />
          <button
            onClick={() => setFormState({ open: true, tool: null })}
            className="px-2 sm:px-3 py-1.5 rounded-xl sm:rounded-full font-semibold transition shrink-0 cursor-pointer hover:opacity-90 whitespace-nowrap"
            style={{ background: 'var(--accent)', color: '#FFFFFF' }}
          >
            <span className="sm:hidden">+ 增</span>
            <span className="hidden sm:inline">+ 收录</span>
          </button>
        </nav>
      </div>

      {/* Overlays */}
      <ToolDetailModal
        tool={detailTool}
        onClose={() => setDetailToolId(null)}
        onEdit={(tool) => setFormState({ open: true, tool })}
        onToggleDeck={handleToggleDeck}
        onVisitTool={handleVisitTool}
      />

      {formState.open && (
        <ToolFormModal
          initialTool={formState.tool}
          totalCount={tools.length}
          onClose={() => setFormState({ open: false, tool: null })}
          onSave={handleSaveTool}
        />
      )}

      <SpotlightModal
        open={spotlightOpen}
        tools={tools}
        articles={articles}
        snippets={snippets}
        onClose={() => setSpotlightOpen(false)}
        onSelectTool={setDetailToolId}
        onSelectArticle={(id) => {
          updateSelectedArticleId(id);
          switchView('journal');
        }}
        onOpenMiniTool={handleOpenMiniTool}
        onOpenAiLab={() => switchView('ai')}
        onOpenQuota={(tab = 'quotas') => {
          updateQuotaTab(tab);
          switchView('quota');
        }}
        onCopySnippet={handleCopyText}
        onOpenAddTool={() => setFormState({ open: true, tool: null })}
        onChangeAura={setAura}
      />

      {settingsOpen && (
        <Suspense fallback={null}>
          <SiteSettingsModal
            open={settingsOpen}
            siteConfig={siteConfig}
            stats={{
              tools: tools.length,
              totalClicks,
              articles: articles.length,
              snippets: snippets.length,
            }}
            onClose={() => setSettingsOpen(false)}
            onSaveConfig={(cfg) => {
              setSiteConfig(cfg);
              notify('站点个性化配置已更新');
            }}
            onExportBackup={handleExportBackup}
            onCopyDefaultJs={handleCopyDefaultJs}
            onResetAll={handleResetDefault}
          />
        </Suspense>
      )}

      {bookmarkCandidates && (
        <BookmarkImportModal
          candidates={bookmarkCandidates}
          onClose={() => setBookmarkCandidates(null)}
          onConfirm={handleConfirmBookmarks}
        />
      )}
    </div>
  );
}
