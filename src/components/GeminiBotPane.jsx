import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderGit2,
  FolderPlus,
  ImagePlus,
  KeyRound,
  Loader2,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  Wifi,
  WifiOff,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { parseMarkdown } from '../utils/markdown';
import { copyToClipboard } from '../utils/clipboard';

const UI_PREFS_KEY = 'lumen_gemini_bot_ui_prefs_v1';

const DEFAULT_UI_PREFS = {
  expandToolsByDefault: false,
  autoScroll: true,
};

const QUICK_PROMPTS = [
  { label: '查看项目目录与状态', prompt: '查看当前项目目录结构、git status 和最近 5 条提交记录。' },
  { label: '梳理当前进度笔记', prompt: '结合当前项目目录和近期代码变更，总结目前已完成内容与下一步建议。' },
  { label: '检查服务与系统资源', prompt: '检查当前服务器磁盘、内存与关键服务状态，如有异常请给出排查建议。' },
  { label: '代码审查与优化建议', prompt: '快速浏览当前项目核心代码，列出 3 个最值得优先修复或优化的问题。' },
];

const EFFORT_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh|max)$/i;

const EFFORT_OPTIONS = [
  { id: 'default', label: '默认' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
  { id: 'max', label: 'Max' },
];

const APPROVAL_META = {
  yolo: {
    label: '全自动',
    fullLabel: '全自动执行 (--dangerously-skip-permissions)',
    desc: '自动批准文件读写与 Shell 命令，适合远程全权操作服务器',
    bg: 'rgba(16,185,129,0.14)',
    color: '#10B981',
    border: 'rgba(16,185,129,0.32)',
  },
  auto_edit: {
    label: '自动编辑',
    fullLabel: '自动编辑 (--mode accept-edits)',
    desc: '自动批准工作区文件修改，高危 Shell 命令在无头模式下自动跳过',
    bg: 'rgba(59,130,246,0.14)',
    color: '#3B82F6',
    border: 'rgba(59,130,246,0.32)',
  },
  plan: {
    label: '只读规划',
    fullLabel: '只读规划 (--mode plan)',
    desc: '仅分析代码与制定方案，绝不修改文件或执行写操作',
    bg: 'rgba(245,158,11,0.14)',
    color: '#D97706',
    border: 'rgba(245,158,11,0.32)',
  },
};

function loadUiPrefs() {
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return DEFAULT_UI_PREFS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_UI_PREFS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return DEFAULT_UI_PREFS;
  }
}

function fmtBytes(n) {
  const v = Number(n || 0);
  if (!v) return '0 B';
  if (v < 1024) return `${v} B`;
  return `${(v / 1024).toFixed(1)} KB`;
}

function fmtTime(ts) {
  if (!ts) return '';
  const ms = ts > 1e12 ? ts : ts * 1000;
  try {
    return new Date(ms).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function fmtStep(step) {
  if (typeof step === 'string') return step;
  if (step && typeof step === 'object') {
    return step.label || step.tool || JSON.stringify(step);
  }
  return String(step || '');
}

function upsertMessage(prev, incoming) {
  if (!incoming || typeof incoming !== 'object') return prev;
  const id = incoming.id;
  if (id) {
    const idx = prev.findIndex((m) => m.id === id);
    if (idx >= 0) {
      const next = [...prev];
      next[idx] = { ...next[idx], ...incoming };
      return next;
    }
  }
  return [...prev, incoming];
}

export default function GeminiBotPane({ modeSwitcher, onNotify, onStatusChange }) {
  const [uiPrefs, setUiPrefs] = useState(loadUiPrefs);

  // Bridge config & remote state
  const [configInfo, setConfigInfo] = useState({
    configured: false,
    url: '',
    hasToken: false,
    tokenPreview: '',
  });
  const [remoteState, setRemoteState] = useState(null);
  const [selectedProject, setSelectedProject] = useState('');
  const [loadingState, setLoadingState] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [bridgeError, setBridgeError] = useState('');
  const [sseStatus, setSseStatus] = useState('idle');

  // Chat timeline & live streaming bubble
  const [messages, setMessages] = useState([]);
  const [hasHistory, setHasHistory] = useState(false);
  const [liveRun, setLiveRun] = useState(null);
  const [liveStartedAt, setLiveStartedAt] = useState(0);
  const [liveElapsedLocal, setLiveElapsedLocal] = useState(0);
  const [sendingProject, setSendingProject] = useState('');
  const [inputText, setInputText] = useState('');
  const [pendingImages, setPendingImages] = useState([]);
  const [uploadingImages, setUploadingImages] = useState(false);

  // Shared Progress Notes drawer
  const [notesContent, setNotesContent] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [notesTab, setNotesTab] = useState('preview');
  const [savingNotes, setSavingNotes] = useState(false);

  // Dropdown menus
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [confirmDeleteProj, setConfirmDeleteProj] = useState('');
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [customModelInput, setCustomModelInput] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [busyAction, setBusyAction] = useState('');

  // Config & Auth Slide-Over Drawer
  const [configDrawerOpen, setConfigDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState('auth'); // 'auth' | 'bridge'
  const [cfgUrlInput, setCfgUrlInput] = useState('');
  const [cfgTokenInput, setCfgTokenInput] = useState('');
  const [showCfgToken, setShowCfgToken] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [testResult, setTestResult] = useState(null);

  // Dual Auth inputs (Google OAuth + Gemini API Key)
  const [authModeInput, setAuthModeInput] = useState('oauth-personal');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [proxyUrlInput, setProxyUrlInput] = useState('');
  const [savingAuth, setSavingAuth] = useState(false);

  // Official OAuth headless flow state
  const [oauthSessionId, setOauthSessionId] = useState('');
  const [oauthAuthUrl, setOauthAuthUrl] = useState('');
  const [oauthCodeInput, setOauthCodeInput] = useState('');
  const [oauthBusy, setOauthBusy] = useState(''); // '' | 'start' | 'submit' | 'logout'
  const [oauthFeedback, setOauthFeedback] = useState(null);

  const projectMenuRef = useRef(null);
  const modelMenuRef = useRef(null);
  const chatEndRef = useRef(null);
  const chatAbortRef = useRef(null);
  const fileInputRef = useRef(null);
  const activeProjectRef = useRef('');
  const notesDrawerStateRef = useRef({ open: false, tab: 'preview' });

  notesDrawerStateRef.current = { open: notesDrawerOpen, tab: notesTab };

  const activeProject = selectedProject || remoteState?.current_project || '默认';
  activeProjectRef.current = activeProject;
  const activeProjectMeta = useMemo(() => {
    const list = remoteState?.projects || [];
    return list.find((p) => p.name === activeProject) || list.find((p) => p.current) || null;
  }, [remoteState, activeProject]);

  const authInfo = remoteState?.auth || null;
  const authReady = Boolean(authInfo?.ready);
  const approvalMode = remoteState?.approval_mode || 'yolo';
  const currentModelId = remoteState?.effective_model || remoteState?.model || 'auto';
  const modelEffortMatch = useMemo(() => EFFORT_SUFFIX_RE.exec(currentModelId), [currentModelId]);
  const effortLevel = remoteState?.effective_effort || remoteState?.effort || 'default';
  const availableEffortsForModel = useMemo(() => {
    if (!modelEffortMatch) return null;
    const base = modelEffortMatch[1];
    const choices = new Set((remoteState?.model_choices || []).map((c) => c.id));
    const map = {};
    for (const opt of EFFORT_OPTIONS) {
      if (opt.id !== 'default' && choices.has(`${base}-${opt.id}`)) {
        map[opt.id] = `${base}-${opt.id}`;
      }
    }
    return map;
  }, [modelEffortMatch, remoteState?.model_choices]);
  const approvalMeta = APPROVAL_META[approvalMode] || APPROVAL_META.yolo;
  const isRunning = Boolean(
    (sendingProject && sendingProject === activeProject) || liveRun || activeProjectMeta?.running
  );

  // Group and filter model choices for effortless scanning across 28+ Antigravity models
  const groupedModelChoices = useMemo(() => {
    const raw = Array.isArray(remoteState?.model_choices) ? remoteState.model_choices : [];
    const q = modelSearch.trim().toLowerCase();
    const filtered = q
      ? raw.filter(
          (mc) =>
            String(mc.id || '').toLowerCase().includes(q) ||
            String(mc.label || '').toLowerCase().includes(q)
        )
      : raw;
    const buckets = [
      { key: 'auto', title: '智能推荐', items: [] },
      { key: 'g4', title: 'Gemini 4 系列', items: [] },
      { key: 'orch', title: 'Orchestrator 编排', items: [] },
      { key: 'g3', title: 'Gemini 3.8 Flash', items: [] },
      { key: 'other', title: 'Claude 5.5 / 其他模型', items: [] },
    ];
    for (const mc of filtered) {
      const id = String(mc.id || '').toLowerCase();
      if (id === 'auto') buckets[0].items.push(mc);
      else if (id.startsWith('gemini-4-')) buckets[1].items.push(mc);
      else if (id.includes('orchestrator')) buckets[2].items.push(mc);
      else if (id.startsWith('gemini-3')) buckets[3].items.push(mc);
      else buckets[4].items.push(mc);
    }
    return buckets.filter((b) => b.items.length > 0);
  }, [remoteState?.model_choices, modelSearch]);

  // Smooth 1-second local elapsed timer while liveRun is active (never freezes during silent thinking)
  useEffect(() => {
    if (!liveRun) {
      setLiveStartedAt(0);
      setLiveElapsedLocal(0);
      return undefined;
    }
    const baseMs = liveStartedAt || Date.now() - Math.round((Number(liveRun.elapsed_s) || 0) * 1000);
    if (!liveStartedAt) setLiveStartedAt(baseMs);
    const tick = () => setLiveElapsedLocal(Math.max(0, Math.round((Date.now() - baseMs) / 100) / 10));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [Boolean(liveRun), liveStartedAt]);

  useEffect(() => {
    try {
      localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs));
    } catch {
      // ignore
    }
  }, [uiPrefs]);

  useEffect(() => {
    if (typeof onStatusChange === 'function') {
      onStatusChange({
        configured: Boolean(configInfo.configured),
        connected: sseStatus === 'connected',
        authReady,
        running: isRunning,
        project: activeProject,
      });
    }
  }, [configInfo.configured, sseStatus, authReady, isRunning, activeProject, onStatusChange]);

  // Close dropdown menus on outside click or Escape
  useEffect(() => {
    const onDocClick = (e) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target)) {
        setProjectMenuOpen(false);
        setConfirmDeleteProj('');
        setCreatingProject(false);
      }
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target)) {
        setModelMenuOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setProjectMenuOpen(false);
        setModelMenuOpen(false);
        setConfirmDeleteProj('');
        setCreatingProject(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const syncAuthInputsFromState = useCallback((st) => {
    if (!st) return;
    if (st.model) setCustomModelInput(st.model);
    if (st.auth) {
      setAuthModeInput(st.auth.mode || 'oauth-personal');
      setBaseUrlInput(st.auth.base_url || '');
      setProxyUrlInput(st.auth.proxy_url || '');
    }
  }, []);

  const loadHistoryForProject = useCallback(async (projName) => {
    setLoadingHistory(true);
    try {
      const qs = new URLSearchParams({ limit: '120' });
      if (projName) qs.set('project', projName);
      const resp = await fetch(`/api/gemini-bridge/history?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const data = await resp.json();
      if (resp.ok && data?.ok) {
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setHasHistory(Boolean(data.has_history));
        const nextNotes = String(data.notes || '');
        setNotesContent(nextNotes);
        setNotesDraft(nextNotes);
        setLiveRun(data.live || null);
      }
    } catch {
      // keep existing state
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const loadConfigAndState = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoadingState(true);
      try {
        const cfgResp = await fetch('/api/gemini-bridge/config', { credentials: 'same-origin' });
        const cfg = await cfgResp.json();
        if (cfgResp.ok && cfg?.ok) {
          setConfigInfo(cfg);
          setCfgUrlInput(cfg.url || '');
          if (!cfg.configured) {
            setRemoteState(null);
            setBridgeError('');
            setLoadingState(false);
            return;
          }
        }

        const stResp = await fetch('/api/gemini-bridge/state', { credentials: 'same-origin' });
        const st = await stResp.json();
        if (stResp.ok && st?.ok) {
          setRemoteState(st);
          setBridgeError('');
          syncAuthInputsFromState(st);
          const proj = st.current_project || '默认';
          setSelectedProject((prev) => prev || proj);
          await loadHistoryForProject(selectedProject || proj);
        } else {
          setBridgeError(st?.error || `无法连接 Gemini Bridge (HTTP ${stResp.status})`);
        }
      } catch (err) {
        setBridgeError(`连接异常：${err?.message || String(err)}`);
      } finally {
        if (!silent) setLoadingState(false);
      }
    },
    [loadHistoryForProject, selectedProject, syncAuthInputsFromState]
  );

  useEffect(() => {
    loadConfigAndState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to SSE state stream
  useEffect(() => {
    if (!configInfo.configured) {
      setSseStatus('idle');
      return undefined;
    }
    let closed = false;
    let es = null;
    let retryTimer = null;

    const connect = () => {
      if (closed) return;
      setSseStatus('connecting');
      es = new EventSource('/api/gemini-bridge/events');
      es.onopen = () => {
        if (!closed) {
          setSseStatus('connected');
          setBridgeError('');
        }
      };
      es.addEventListener('state', (ev) => {
        try {
          const st = JSON.parse(ev.data);
          if (st?.ok) {
            setRemoteState(st);
            syncAuthInputsFromState(st);
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('message', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data?.message && (!data.project || data.project === activeProjectRef.current)) {
            setMessages((prev) => upsertMessage(prev, data.message));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('run_start', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (!data.project || data.project === activeProjectRef.current) {
            setLiveRun({
              content: data.content || '',
              thinking: data.thinking || '',
              activity: data.activity || 'Antigravity CLI 执行中...',
              steps: Array.isArray(data.steps) ? data.steps : [],
              elapsed_s: data.elapsed_s || 0,
              model: data.model || 'auto',
              warm: Boolean(data.warm),
            });
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('run_delta', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (!data.project || data.project === activeProjectRef.current) {
            setLiveRun((prev) => ({
              ...(prev || {}),
              content: data.content ?? prev?.content ?? '',
              thinking: data.thinking ?? prev?.thinking ?? '',
              activity: data.activity ?? '',
              steps: Array.isArray(data.steps) ? data.steps : prev?.steps || [],
              elapsed_s: data.elapsed_s ?? prev?.elapsed_s ?? 0,
              model: data.model || prev?.model || 'auto',
              warm: data.warm !== undefined ? Boolean(data.warm) : Boolean(prev?.warm),
            }));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('run_end', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (!data.project || data.project === activeProjectRef.current) {
            if (data.session_id) setHasHistory(true);
            if (data.message) {
              setMessages((prev) => upsertMessage(prev, data.message));
            }
            setLiveRun(null);
            setSendingProject((prev) => (prev === activeProjectRef.current ? '' : prev));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('notes_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (!data.project || data.project === activeProjectRef.current) {
            const nextNotes = String(data.notes || '');
            setNotesContent(nextNotes);
            if (!notesDrawerStateRef.current.open || notesDrawerStateRef.current.tab !== 'edit') {
              setNotesDraft(nextNotes);
            }
          }
        } catch {
          // ignore
        }
      });
      es.onerror = () => {
        if (closed) return;
        setSseStatus('error');
        try {
          es.close();
        } catch {
          // ignore
        }
        retryTimer = setTimeout(connect, 4000);
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (es) {
        try {
          es.close();
        } catch {
          // ignore
        }
      }
    };
  }, [configInfo.configured, syncAuthInputsFromState]);

  useEffect(() => {
    if (uiPrefs.autoScroll && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, liveRun?.content, liveRun?.steps?.length, uiPrefs.autoScroll]);

  const runAction = async (payload) => {
    const resp = await fetch('/api/gemini-bridge/action', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok || data?.ok === false) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    return data;
  };

  const handleSwitchProject = async (projName) => {
    if (!projName) return;
    setBusyAction(`proj:${projName}`);
    try {
      const st = await runAction({ action: 'switch_project', project: projName });
      setSelectedProject(projName);
      if (st?.projects) setRemoteState(st);
      setProjectMenuOpen(false);
      await loadHistoryForProject(projName);
      onNotify?.(`已切换 Gemini 工作目录：${projName}`);
    } catch (err) {
      onNotify?.(`切换项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setBusyAction('create_project');
    try {
      const st = await runAction({
        action: 'create_project',
        name: newProjName.trim(),
        path: newProjPath.trim() || undefined,
      });
      const created = newProjName.trim();
      setRemoteState(st);
      setSelectedProject(created);
      setNewProjName('');
      setNewProjPath('');
      setCreatingProject(false);
      setProjectMenuOpen(false);
      await loadHistoryForProject(created);
      onNotify?.(`已创建共享项目目录：${created}`);
    } catch (err) {
      onNotify?.(`创建项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleDeleteProject = async (projName) => {
    if (!projName || projName === '默认') return;
    setBusyAction(`del:${projName}`);
    try {
      const st = await runAction({ action: 'delete_project', project: projName });
      if (st?.projects) setRemoteState(st);
      setConfirmDeleteProj('');
      if (activeProject === projName) {
        const fallback = st?.current_project || '默认';
        setSelectedProject(fallback);
        setLiveRun(null);
        await loadHistoryForProject(fallback);
      }
      if (st?.dir_skip_reason) {
        onNotify?.(`已移除项目「${projName}」并清空笔记/记录（目录未删：${st.dir_skip_reason}）`);
      } else {
        onNotify?.(`已彻底删除项目「${projName}」及目录 ${st?.deleted_cwd || ''}（笔记与会话记录已清空）`);
      }
    } catch (err) {
      onNotify?.(`删除项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleUpdateSettings = async (patch, successMsg) => {
    setBusyAction('settings');
    try {
      const st = await runAction({
        action: 'update_settings',
        project: activeProject,
        ...patch,
      });
      if (st?.ok) {
        setRemoteState(st);
        syncAuthInputsFromState(st);
      }
      if (successMsg) onNotify?.(successMsg);
    } catch (err) {
      onNotify?.(`更新失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleCycleApproval = () => {
    const order = ['yolo', 'auto_edit', 'plan'];
    const next = order[(order.indexOf(approvalMode) + 1) % order.length];
    handleUpdateSettings(
      { approval_mode: next },
      `已切换执行权限：${APPROVAL_META[next].fullLabel}`
    );
  };

  const handleNewSession = async () => {
    setBusyAction('new_session');
    try {
      if (chatAbortRef.current && sendingProject === activeProject) {
        chatAbortRef.current.abort();
      }
      const res = await runAction({ action: 'new_session', project: activeProject });
      setHasHistory(false);
      setLiveRun(null);
      setSendingProject((prev) => (prev === activeProject ? '' : prev));
      if (res.system_message) {
        setMessages((prev) => upsertMessage(prev, res.system_message));
      }
      if (res.state) setRemoteState(res.state);
      onNotify?.(`已开启「${activeProject}」的新 Gemini 会话`);
    } catch (err) {
      onNotify?.(`新建会话失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleStop = async () => {
    setBusyAction('stop');
    try {
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
      }
      await runAction({ action: 'stop', project: activeProject });
      onNotify?.('已发送停止指令');
    } catch (err) {
      onNotify?.(`停止失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  const handleAttachImages = (fileList) => {
    const files = Array.from(fileList || []).filter((f) => String(f.type || '').startsWith('image/'));
    if (!files.length) return;
    files.slice(0, 4).forEach((file) => {
      if (file.size > 6 * 1024 * 1024) {
        onNotify?.(`图片 ${file.name} 超过 6MB，已跳过`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const comma = dataUrl.indexOf(',');
        if (comma <= 0) return;
        setPendingImages((prev) =>
          [
            ...prev,
            {
              id: `gimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: file.name || 'clipboard.png',
              mimeType: file.type || 'image/png',
              base64: dataUrl.slice(comma + 1),
              dataUrl,
            },
          ].slice(-4)
        );
      };
      reader.readAsDataURL(file);
    });
  };

  const handleComposerPaste = (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles = items
      .filter((it) => it.kind === 'file' && String(it.type || '').startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      e.preventDefault();
      handleAttachImages(imgFiles);
      onNotify?.(`已粘贴 ${imgFiles.length} 张图片，发送后将上传至服务器工作区供 Gemini 识图`);
    }
  };

  const handleExportMarkdown = () => {
    if (!messages.length) return;
    const lines = [
      `# Antigravity CLI (Gemini 4) 远程会话 · ${activeProject}`,
      '',
      `- 项目目录：\`${activeProjectMeta?.cwd || '-'}\``,
      `- 当前模型：\`${currentModelId}\``,
      `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      '---',
      '',
    ];
    messages.forEach((m) => {
      if (m.role === 'system') {
        lines.push(`> ℹ️ ${m.text || ''}\n`);
      } else if (m.role === 'user') {
        lines.push(`## 👤 用户${m.ts ? ` (${fmtTime(m.ts)})` : ''}\n\n${m.text || ''}\n`);
      } else {
        const meta = [m.model, typeof m.duration_s === 'number' ? `${m.duration_s}s` : '', m.stats?.total_tokens ? `${m.stats.total_tokens} tok` : '']
          .filter(Boolean)
          .join(' · ');
        lines.push(`## ✨ Gemini${meta ? ` (${meta})` : ''}\n`);
        if (Array.isArray(m.steps) && m.steps.length > 0) {
          lines.push(`<details><summary>工具执行步骤 (${m.steps.length})</summary>\n\n${m.steps.map((s) => `- ${fmtStep(s)}`).join('\n')}\n\n</details>\n`);
        }
        lines.push(`${m.text || ''}\n`);
      }
    });
    const d = new Date();
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gemini-${activeProject}-${dateKey}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('已导出 Gemini 对话 Markdown 报告');
  };

  const handleSend = async (overrideText) => {
    const text = String(overrideText ?? inputText).trim();
    const imgsToSend = overrideText === undefined ? [...pendingImages] : [];
    if ((!text && imgsToSend.length === 0) || isRunning) return;
    if (!configInfo.configured) {
      setDrawerTab('bridge');
      setConfigDrawerOpen(true);
      return;
    }
    if (!authReady) {
      setDrawerTab('auth');
      setConfigDrawerOpen(true);
      onNotify?.('请先完成 Google 官方 OAuth 登录或填入 Gemini API Key');
      return;
    }

    if (overrideText === undefined) {
      setInputText('');
      setPendingImages([]);
    }
    const targetProject = activeProject;
    setSendingProject(targetProject);

    let uploadedAttachments = [];
    if (imgsToSend.length > 0) {
      setUploadingImages(true);
      try {
        uploadedAttachments = await Promise.all(
          imgsToSend.map(async (img) => {
            const upResp = await fetch('/api/gemini-bridge/upload', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                project: activeProject,
                filename: img.name,
                mime_type: img.mimeType,
                base64: img.base64,
              }),
            });
            const upData = await upResp.json();
            if (!upResp.ok || !upData?.ok) {
              throw new Error(upData?.error || `上传图片失败 (HTTP ${upResp.status})`);
            }
            return {
              name: upData.name || img.name,
              path: upData.path,
              mime_type: upData.mime_type || img.mimeType,
              size: upData.size || 0,
            };
          })
        );
      } catch (err) {
        setUploadingImages(false);
        setSendingProject('');
        if (overrideText === undefined) setPendingImages(imgsToSend);
        onNotify?.(`图片上传失败：${err.message || String(err)}`);
        return;
      } finally {
        setUploadingImages(false);
      }
    }

    setLiveStartedAt(Date.now());
    setLiveElapsedLocal(0);
    setLiveRun({
      content: '',
      thinking: '',
      activity: activeProjectMeta?.warm ? '热进程已就绪，正在发送请求...' : '正在启动远程 Antigravity CLI...',
      steps: [],
      elapsed_s: 0,
      model: currentModelId,
      warm: Boolean(activeProjectMeta?.warm),
    });

    const controller = new AbortController();
    chatAbortRef.current = controller;

    try {
      const resp = await fetch('/api/gemini-bridge/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text || '请查看我上传的图片并分析内容。',
          project: activeProject,
          model: remoteState?.model || 'auto',
          effort: remoteState?.effort || 'default',
          approval_mode: approvalMode,
          ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData?.error || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let sawTerminalEvent = false;

      const processBlock = (block) => {
        const lines = block.split('\n');
        let evtName = 'message';
        const dataLines = [];
        for (const l of lines) {
          if (l.startsWith('event:')) evtName = l.slice(6).trim();
          else if (l.startsWith('data:')) dataLines.push(l.slice(5).trim());
        }
        if (!dataLines.length) return;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          return;
        }

        if (evtName === 'user_message' && payload.message) {
          setMessages((prev) => upsertMessage(prev, payload.message));
        } else if (evtName === 'init') {
          if (payload.session_id) setHasHistory(true);
          setLiveRun((prev) =>
            prev
              ? {
                  ...prev,
                  model: payload.model || prev.model,
                  elapsed_s: payload.elapsed_s ?? prev.elapsed_s,
                  activity: `已连接 ${payload.model || 'Gemini'}，等待输出...`,
                }
              : prev
          );
        } else if (evtName === 'delta') {
          if (activeProjectRef.current !== targetProject) return;
          setLiveRun((prev) => ({
            ...(prev || { steps: [] }),
            content: payload.content ?? prev?.content ?? '',
            thinking: payload.thinking ?? prev?.thinking ?? '',
            elapsed_s: payload.elapsed_s ?? prev?.elapsed_s ?? 0,
            model: payload.model || prev?.model || 'auto',
            activity: payload.content ? '' : prev?.activity || '',
          }));
        } else if (evtName === 'tool') {
          setLiveRun((prev) => ({
            ...(prev || { content: '' }),
            activity: payload.activity || prev?.activity || '',
            steps: Array.isArray(payload.steps) ? payload.steps : prev?.steps || [],
            elapsed_s: payload.elapsed_s ?? prev?.elapsed_s ?? 0,
          }));
        } else if (evtName === 'warning') {
          setLiveRun((prev) =>
            prev ? { ...prev, activity: `提示：${payload.message || ''}` } : prev
          );
        } else if (evtName === 'done') {
          sawTerminalEvent = true;
          if (payload.session_id) setHasHistory(true);
          if (payload.message) {
            setMessages((prev) => upsertMessage(prev, payload.message));
          }
          setLiveRun(null);
        } else if (evtName === 'error') {
          sawTerminalEvent = true;
          onNotify?.(`执行异常：${payload.error || '未知错误'}`);
          setLiveRun(null);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const part of parts) {
          if (part.trim()) processBlock(part);
        }
      }
      if (buf.trim()) processBlock(buf);
      // If proxy/network closed the POST stream early while server is still running, resync live state.
      if (!sawTerminalEvent) {
        await loadHistoryForProject(targetProject);
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        setLiveRun(null);
      } else {
        // Re-sync with server: task may still be actively running via /api/events despite transient stream drop.
        await loadHistoryForProject(targetProject);
        onNotify?.(`流式连接波动，已自动同步远程任务状态（${err.message || String(err)}）`);
      }
    } finally {
      chatAbortRef.current = null;
      setSendingProject((prev) => (prev === targetProject ? '' : prev));
    }
  };

  // Save shared progress notes
  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      await runAction({
        action: 'update_notes',
        project: activeProject,
        content: notesDraft,
      });
      setNotesContent(notesDraft);
      setNotesTab('preview');
      onNotify?.(`共享进度笔记已保存（${activeProject}）`);
    } catch (err) {
      onNotify?.(`保存笔记失败：${err.message}`);
    } finally {
      setSavingNotes(false);
    }
  };

  // Auth config save (Switch mode / save API Key / Base URL / Proxy)
  const handleSaveAuthConfig = async (overrideMode) => {
    setSavingAuth(true);
    try {
      const modeToSave = overrideMode || authModeInput;
      const st = await runAction({
        action: 'update_auth',
        auth_mode: modeToSave,
        api_key: apiKeyInput.trim() || undefined,
        base_url: baseUrlInput.trim(),
        proxy_url: proxyUrlInput.trim(),
      });
      setRemoteState(st);
      setApiKeyInput('');
      setAuthModeInput(st?.auth?.mode || modeToSave);
      onNotify?.(
        modeToSave === 'gemini-api-key'
          ? '已保存并切换至 Gemini API Key 模式'
          : '已切换至 Google 官方 OAuth 模式'
      );
    } catch (err) {
      onNotify?.(`保存鉴权配置失败：${err.message}`);
    } finally {
      setSavingAuth(false);
    }
  };

  const handleClearApiKey = async () => {
    setSavingAuth(true);
    try {
      const st = await runAction({ action: 'update_auth', clear_api_key: true });
      setRemoteState(st);
      onNotify?.('已清除服务器上的 Gemini API Key');
    } catch (err) {
      onNotify?.(`清除失败：${err.message}`);
    } finally {
      setSavingAuth(false);
    }
  };

  // Official Google OAuth headless flow
  const handleStartOAuth = async (force = false) => {
    setOauthBusy('start');
    setOauthFeedback(null);
    setOauthAuthUrl('');
    setOauthSessionId('');
    setOauthCodeInput('');
    try {
      const res = await runAction({ action: 'oauth_start', force });
      if (res.already_logged_in) {
        setOauthFeedback({ ok: true, text: '服务器已存在有效的 Google 官方 OAuth 凭证，可直接使用。' });
        await loadConfigAndState({ silent: true });
      } else if (res.auth_url) {
        setOauthSessionId(res.session_id || '');
        setOauthAuthUrl(res.auth_url);
        setOauthFeedback({
          ok: true,
          text: '已生成官方 Google OAuth 登录链接：请点击链接登录授权，然后复制页面上的授权码粘贴到下方提交。',
        });
      }
    } catch (err) {
      setOauthFeedback({ ok: false, text: err.message || '启动 OAuth 失败' });
    } finally {
      setOauthBusy('');
    }
  };

  const handleSubmitOAuthCode = async () => {
    if (!oauthSessionId || !oauthCodeInput.trim()) return;
    setOauthBusy('submit');
    setOauthFeedback(null);
    try {
      const res = await runAction({
        action: 'oauth_submit',
        session_id: oauthSessionId,
        code: oauthCodeInput.trim(),
      });
      setOauthAuthUrl('');
      setOauthSessionId('');
      setOauthCodeInput('');
      setOauthFeedback({
        ok: true,
        text: `Google 官方 OAuth 登录成功${res?.oauth?.email ? `（${res.oauth.email}）` : ''}！`,
      });
      onNotify?.('Gemini CLI Google 官方登录成功');
      await loadConfigAndState({ silent: true });
    } catch (err) {
      setOauthFeedback({ ok: false, text: err.message || '授权码提交失败' });
    } finally {
      setOauthBusy('');
    }
  };

  const handleOAuthLogout = async () => {
    setOauthBusy('logout');
    setOauthFeedback(null);
    try {
      const res = await runAction({ action: 'oauth_logout' });
      if (res.state) setRemoteState(res.state);
      setOauthAuthUrl('');
      setOauthSessionId('');
      setOauthCodeInput('');
      onNotify?.('已清除服务器 Google OAuth 登录凭证');
    } catch (err) {
      onNotify?.(`退出失败：${err.message}`);
    } finally {
      setOauthBusy('');
    }
  };

  // Bridge connection test & save
  const handleTestBridge = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/gemini-bridge/action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          url: cfgUrlInput.trim() || undefined,
          token: cfgTokenInput.trim() || undefined,
        }),
      });
      setTestResult(await resp.json());
    } catch (err) {
      setTestResult({ ok: false, error: err?.message || '网络异常' });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSaveBridgeConfig = async () => {
    setSavingCfg(true);
    try {
      const resp = await fetch('/api/gemini-bridge/config', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cfgUrlInput.trim(),
          token: cfgTokenInput.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
      setConfigInfo(data);
      setCfgTokenInput('');
      setTestResult(null);
      onNotify?.('Gemini Bridge 配置已保存');
      await loadConfigAndState();
    } catch (err) {
      onNotify?.(`保存配置失败：${err.message}`);
    } finally {
      setSavingCfg(false);
    }
  };

  const handleCopy = async (text, msg = '内容已复制') => {
    const ok = await copyToClipboard(text);
    onNotify?.(ok ? msg : '复制失败，请手动复制');
  };

  const portalRoot =
    typeof document !== 'undefined'
      ? document.getElementById('lumen-root') || document.body
      : null;

  const statusColor = !configInfo.configured
    ? '#F59E0B'
    : sseStatus !== 'connected'
    ? '#EF4444'
    : authReady
    ? '#10B981'
    : '#3B82F6';

  const statusLabel = !configInfo.configured
    ? '未配置桥接'
    : sseStatus !== 'connected'
    ? '连接中...'
    : authReady
    ? authInfo?.mode === 'oauth-personal'
      ? `OAuth 已登录${authInfo?.oauth?.email ? ` (${authInfo.oauth.email})` : ''}`
      : 'API Key 已就绪'
    : '待完成鉴权';

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* SINGLE CRISP INTEGRATED TOP BAR (matches AiLabView & ClaudeBotPane identically) */}
      <div
        className="shrink-0 px-3 sm:px-4 py-1.5 sm:py-2 flex flex-wrap lg:flex-nowrap items-center justify-between lg:justify-start gap-1.5 sm:gap-2 text-xs relative z-20"
        style={{ borderBottom: '1px solid var(--border)' }}
      >
        {/* Left: Shared Project Dropdown + Model Dropdown + Shared Progress Notes */}
        <div className="order-2 lg:order-1 flex items-center gap-1 sm:gap-2 min-w-0 flex-1 lg:flex-initial">
          {/* 1. Shared Project Switcher */}
          <div className="relative shrink-0" ref={projectMenuRef}>
            <button
              type="button"
              onClick={() => {
                setProjectMenuOpen((o) => !o);
                setModelMenuOpen(false);
              }}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-semibold inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-[96px] sm:max-w-[106px] xl:max-w-[132px]"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
              }}
              title={`切换远程共享项目目录（状态：${statusLabel}）`}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: statusColor }} />
              <FolderGit2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
              <span className="truncate">{activeProject}</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </button>

            {projectMenuOpen && (
              <div
                className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-2.5 shadow-2xl space-y-2"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <div className="px-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold" style={{ color: 'var(--muted)' }}>
                    远程共享项目 ({remoteState?.projects?.length || 0})
                  </span>
                  <button
                    type="button"
                    onClick={() => loadConfigAndState({ silent: true })}
                    className="inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>刷新</span>
                  </button>
                </div>

                {!remoteState?.projects?.length ? (
                  <div
                    className="py-5 px-3 text-center rounded-xl text-[11px]"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                  >
                    {configInfo.configured ? '正在读取项目目录...' : '请先在右上角「配置」接入 Gemini Bridge'}
                  </div>
                ) : (
                  <div className="max-h-60 overflow-y-auto lumen-scroll space-y-1">
                    {remoteState.projects.map((p) => {
                      const isCur = p.name === activeProject;
                      const isDefault = p.name === '默认';
                      const isConfirming = confirmDeleteProj === p.name;
                      const isDeleting = busyAction === `del:${p.name}`;
                      return (
                        <div
                          key={p.name}
                          className="rounded-xl transition"
                          style={{
                            background: isConfirming
                              ? 'rgba(239,68,68,0.08)'
                              : isCur
                              ? 'var(--surface-subtle)'
                              : 'transparent',
                            border: isConfirming
                              ? '1px solid rgba(239,68,68,0.35)'
                              : isCur
                              ? '1px solid #2563EB'
                              : '1px solid transparent',
                          }}
                        >
                          <div className="flex items-center gap-1 pr-1.5">
                            <button
                              type="button"
                              onClick={() => handleSwitchProject(p.name)}
                              disabled={busyAction === `proj:${p.name}` || isDeleting}
                              className="flex-1 min-w-0 px-2.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-xs truncate">{p.name}</span>
                                  {p.running && (
                                    <Loader2 className="w-3 h-3 animate-spin shrink-0" style={{ color: '#2563EB' }} />
                                  )}
                                  {p.has_history && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.2 rounded-full"
                                      style={{ background: 'rgba(16,185,129,0.14)', color: '#10B981' }}
                                    >
                                      续接会话
                                    </span>
                                  )}
                                  {p.has_notes && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.2 rounded-full"
                                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                                    >
                                      笔记
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono-code truncate mt-0.5" style={{ color: 'var(--muted)' }}>
                                  {p.cwd}
                                </div>
                              </div>
                              {isCur && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: '#2563EB' }} />}
                            </button>
                            {!isDefault && !isConfirming && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteProj(p.name);
                                }}
                                disabled={Boolean(busyAction)}
                                className="p-1.5 rounded-lg opacity-55 hover:opacity-100 hover:bg-red-500/12 hover:text-red-500 transition cursor-pointer shrink-0"
                                title={`彻底删除项目「${p.name}」及服务器目录 ${p.cwd}（不可恢复）`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {isConfirming && (
                            <div
                              className="px-2.5 pb-2 pt-1.5 space-y-1.5 text-[11px]"
                              style={{ borderTop: '1px solid rgba(239,68,68,0.22)' }}
                            >
                              <div className="text-red-500 font-medium leading-snug">
                                彻底删除目录与全部数据？（不可恢复）
                              </div>
                              <div className="text-[10px] font-mono-code text-red-500/80 truncate" title={p.cwd}>
                                rm -rf {p.cwd}
                              </div>
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => handleDeleteProject(p.name)}
                                  className="px-2.5 py-1 rounded-lg font-semibold bg-red-500 text-white cursor-pointer disabled:opacity-50"
                                >
                                  {isDeleting ? '删除中...' : '确认彻底删除'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteProj('')}
                                  className="px-2.5 py-1 rounded-lg cursor-pointer"
                                  style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                  {creatingProject ? (
                    <form onSubmit={handleCreateProject} className="space-y-1.5">
                      <input
                        value={newProjName}
                        onChange={(e) => setNewProjName(e.target.value)}
                        placeholder="项目名称（与 Claude 共享）"
                        className="w-full px-2.5 py-1.5 rounded-xl text-xs focus:outline-none"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                        autoFocus
                      />
                      <input
                        value={newProjPath}
                        onChange={(e) => setNewProjPath(e.target.value)}
                        placeholder="服务器绝对路径（留空自动建于 /root/work/）"
                        className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono-code focus:outline-none"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="submit"
                          disabled={!newProjName.trim() || busyAction === 'create_project'}
                          className="flex-1 py-1.5 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-50"
                          style={{ background: 'var(--accent)' }}
                        >
                          {busyAction === 'create_project' ? '创建中...' : '确认创建'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreatingProject(false)}
                          className="px-3 py-1.5 rounded-xl cursor-pointer"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          取消
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreatingProject(true)}
                      disabled={!configInfo.configured}
                      className="w-full py-1.5 rounded-xl font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--fg)' }}
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>新建共享项目目录</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. Gemini Model Switcher Pill */}
          <div className="relative flex-1 lg:flex-initial min-w-0 max-w-[125px] xl:max-w-[185px]" ref={modelMenuRef}>
            <button
              type="button"
              onClick={() => {
                setModelMenuOpen((o) => !o);
                setProjectMenuOpen(false);
              }}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-mono-code inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-full"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              title="切换 Gemini CLI 模型、推理深度与执行权限模式"
            >
              <Cpu className="w-3.5 h-3.5 shrink-0 opacity-70" />
              <span className="truncate">
                {currentModelId}
                {!modelEffortMatch && effortLevel && effortLevel !== 'default' ? ` · ${effortLevel}` : ''}
              </span>
              <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
            </button>

            {modelMenuOpen && (
              <div
                className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-3 shadow-2xl space-y-3"
                style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold" style={{ color: 'var(--muted)' }}>
                      Antigravity 模型 / Gemini 4 系列
                    </span>
                    <button
                      type="button"
                      disabled={busyAction === 'refresh_models'}
                      onClick={async () => {
                        setBusyAction('refresh_models');
                        try {
                          const st = await runAction({ action: 'refresh_models' });
                          if (st?.ok) {
                            setRemoteState(st);
                            onNotify?.(`已刷新模型列表（共 ${(st.model_choices?.length || 1) - 1} 个远程可用模型）`);
                          }
                        } catch (err) {
                          onNotify?.(`刷新模型失败：${err.message}`);
                        } finally {
                          setBusyAction('');
                        }
                      }}
                      className="inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline disabled:opacity-50"
                      style={{ color: '#2563EB' }}
                    >
                      <RefreshCw className={`w-3 h-3 ${busyAction === 'refresh_models' ? 'animate-spin' : ''}`} />
                      <span>拉取模型</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={customModelInput}
                      onChange={(e) => setCustomModelInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleUpdateSettings(
                            { model: customModelInput.trim() || 'auto' },
                            `已切换模型：${customModelInput.trim() || 'auto'}`
                          );
                          setModelMenuOpen(false);
                        }
                      }}
                      placeholder="auto 或输入 agy models 返回的模型名"
                      className="flex-1 px-2.5 py-1.5 rounded-xl font-mono-code text-xs focus:outline-none"
                      style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                    />
                    <button
                      type="button"
                      disabled={busyAction === 'settings'}
                      onClick={() => {
                        handleUpdateSettings(
                          { model: customModelInput.trim() || 'auto' },
                          `已切换模型：${customModelInput.trim() || 'auto'}`
                        );
                        setModelMenuOpen(false);
                      }}
                      className="px-2.5 py-1.5 rounded-xl font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent)' }}
                    >
                      应用
                    </button>
                  </div>

                  {remoteState?.model_choices?.length > 0 && (
                    <div className="space-y-1.5">
                      {remoteState.model_choices.length > 8 && (
                        <input
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder={`搜索模型（共 ${remoteState.model_choices.length} 个，如 neon / opus / flash）`}
                          className="w-full px-2.5 py-1 rounded-lg text-[11px] focus:outline-none"
                          style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                        />
                      )}
                      <div className="max-h-52 overflow-y-auto lumen-scroll space-y-2 pr-0.5">
                        {groupedModelChoices.length === 0 ? (
                          <div className="py-3 text-center text-[11px]" style={{ color: 'var(--muted)' }}>
                            未匹配到模型「{modelSearch}」
                          </div>
                        ) : (
                          groupedModelChoices.map((group) => (
                            <div key={group.key} className="space-y-0.5">
                              <div className="px-2 text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                                {group.title}
                              </div>
                              {group.items.map((mc) => {
                                const isCur = (remoteState.model || 'auto') === mc.id;
                                return (
                                  <button
                                    key={mc.id}
                                    type="button"
                                    onClick={() => {
                                      setCustomModelInput(mc.id);
                                      setModelSearch('');
                                      handleUpdateSettings({ model: mc.id }, `已切换模型：${mc.id}`);
                                      setModelMenuOpen(false);
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg text-left font-mono-code text-[11px] truncate cursor-pointer transition"
                                    style={isCur ? { background: '#2563EB', color: '#FFFFFF' } : { color: 'var(--fg)' }}
                                    title={mc.label || mc.id}
                                  >
                                    {mc.label || mc.id}
                                  </button>
                                );
                              })}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Reasoning Effort (--effort / Smart Slug Mapping) */}
                <div className="pt-2 space-y-1.5" style={{ borderTop: '1px solid var(--border)' }}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold" style={{ color: 'var(--muted)' }}>
                      推理深度 {modelEffortMatch ? '(同系列档位映射)' : '(--effort)'}
                    </span>
                    {modelEffortMatch && (
                      <span className="font-mono-code text-[10px]" style={{ color: '#2563EB' }}>
                        {effortLevel}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
                    {EFFORT_OPTIONS.map((opt) => {
                      const active = effortLevel === opt.id;
                      const isSuffixed = Boolean(modelEffortMatch);
                      const mappedSlug = isSuffixed ? availableEffortsForModel?.[opt.id] : null;
                      const disabled = isSuffixed && opt.id !== 'default' && !mappedSlug;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabled || busyAction === 'settings'}
                          onClick={() => {
                            if (isSuffixed) {
                              if (opt.id === 'default') {
                                handleUpdateSettings({ model: 'auto', effort: 'default' }, '已切换为自动选模（默认档位）');
                              } else if (mappedSlug) {
                                setCustomModelInput(mappedSlug);
                                handleUpdateSettings({ model: mappedSlug, effort: 'default' }, `已切换同系列模型：${mappedSlug}`);
                              }
                            } else {
                              handleUpdateSettings({ effort: opt.id }, `已切换推理深度：${opt.label}`);
                            }
                          }}
                          className="py-1 rounded-lg text-[10px] font-semibold cursor-pointer transition disabled:opacity-35 disabled:cursor-not-allowed"
                          style={
                            active
                              ? { background: '#2563EB', color: '#FFFFFF' }
                              : { background: 'var(--surface-subtle)', color: 'var(--muted)', border: '1px solid var(--border)' }
                          }
                          title={
                            disabled
                              ? `当前系列暂无 -${opt.id} 变体`
                              : mappedSlug
                              ? `切换为 ${mappedSlug}`
                              : `推理深度：${opt.label}`
                          }
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 space-y-1.5" style={{ borderTop: '1px solid var(--border)' }}>
                  <div className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                    远程执行权限策略
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {Object.entries(APPROVAL_META).map(([k, meta]) => {
                      const active = approvalMode === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() =>
                            handleUpdateSettings({ approval_mode: k }, `已切换执行权限：${meta.fullLabel}`)
                          }
                          className="px-2 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer transition"
                          style={
                            active
                              ? { background: meta.bg, color: meta.color, border: `1px solid ${meta.border}` }
                              : { background: 'var(--surface-subtle)', color: 'var(--muted)', border: '1px solid var(--border)' }
                          }
                          title={meta.desc}
                        >
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 3. Shared Progress Notes Pill */}
          <button
            type="button"
            onClick={() => {
              setNotesDraft(notesContent);
              setNotesDrawerOpen(true);
            }}
            disabled={!configInfo.configured}
            className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-45 shrink-0 whitespace-nowrap"
            style={{
              background: notesContent.trim() ? 'var(--accent-soft)' : 'var(--surface-subtle)',
              color: notesContent.trim() ? 'var(--accent)' : 'var(--fg)',
              border: '1px solid var(--border)',
            }}
            title={`查看或编辑与 Claude 共享的项目进度笔记 notes/${activeProject}.md`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">笔记</span>
          </button>
        </div>

        {/* Anchored 5-Way Mode Switcher */}
        <div className="order-1 lg:order-2 w-full lg:w-auto lg:ml-auto flex justify-center lg:justify-end">
          {modeSwitcher}
        </div>

        {/* Right: Approval Mode + New Session + Config */}
        <div className="order-3 flex items-center gap-1 sm:gap-1.5 shrink-0">

          {/* Quick Approval Mode Pill */}
          <button
            type="button"
            onClick={handleCycleApproval}
            disabled={!configInfo.configured || busyAction === 'settings'}
            className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-45 shrink-0 whitespace-nowrap"
            style={{
              background: approvalMeta.bg,
              color: approvalMeta.color,
              border: `1px solid ${approvalMeta.border}`,
            }}
            title={`当前：${approvalMeta.fullLabel} — ${approvalMeta.desc}（点击循环切换）`}
          >
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">{approvalMeta.label}</span>
          </button>

          {/* New Session */}
          <button
            type="button"
            onClick={handleNewSession}
            disabled={!configInfo.configured || busyAction === 'new_session'}
            className="px-2 py-1.5 xl:px-2.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-45 shrink-0 whitespace-nowrap"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
            title="重置当前项目的 Gemini CLI 会话上下文（保留共享项目笔记）"
          >
            {busyAction === 'new_session' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden 2xl:inline">新会话</span>
          </button>

          {/* Auth & Bridge Config Drawer Trigger */}
          <button
            type="button"
            onClick={() => {
              setDrawerTab(configInfo.configured ? 'auth' : 'bridge');
              setConfigDrawerOpen(true);
            }}
            className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 relative shrink-0 whitespace-nowrap"
            style={{
              background: 'var(--surface-solid)',
              border: '1px solid var(--border-strong)',
            }}
            title="配置 Google 官方 OAuth 登录 / Gemini API Key 与桥接连接"
          >
            <Settings2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">配置</span>
            {(!configInfo.configured || !authReady) && (
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: !configInfo.configured ? '#F59E0B' : '#3B82F6' }}
              />
            )}
          </button>
        </div>
      </div>

      {/* SLIM ERROR RIBBON */}
      {bridgeError && (
        <div
          className="shrink-0 px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            background: 'rgba(239, 68, 68, 0.08)',
            borderBottom: '1px solid rgba(239, 68, 68, 0.22)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
            <span className="text-red-500 truncate">{bridgeError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setDrawerTab('bridge');
              setConfigDrawerOpen(true);
            }}
            className="font-semibold cursor-pointer hover:underline shrink-0"
            style={{ color: 'var(--accent)' }}
          >
            检查桥接配置 →
          </button>
        </div>
      )}

      {/* MAIN CANVAS */}
      <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll px-3 sm:px-5 py-3 sm:py-4">
        {loadingState ? (
          <div className="h-full flex flex-col items-center justify-center gap-2.5 text-xs" style={{ color: 'var(--muted)' }}>
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent)' }} />
            <span>正在连接远程 Gemini CLI Bridge 服务...</span>
          </div>
        ) : !configInfo.configured ? (
          <div className="h-full max-w-xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'rgba(59,130,246,0.14)', color: '#2563EB' }}
            >
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold tracking-tight">接入远程 Gemini CLI</h2>
              <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                请在配置中填写远程服务器上的 Gemini Bridge 地址与 Bearer Token，即可远程使用官方 Gemini CLI。
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDrawerTab('bridge');
                setConfigDrawerOpen(true);
              }}
              className="px-5 py-2.5 rounded-full text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer shadow-sm transition hover:opacity-90"
              style={{ background: '#2563EB' }}
            >
              <Settings2 className="w-4 h-4" />
              <span>配置 Gemini Bridge</span>
            </button>
          </div>
        ) : !authReady && messages.length === 0 ? (
          <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'rgba(59,130,246,0.14)', color: '#2563EB' }}
            >
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                Antigravity CLI (Gemini 4) 已就绪 · 请登录
              </h2>
              <p className="text-xs sm:text-sm max-w-xl mx-auto leading-relaxed" style={{ color: 'var(--muted)' }}>
                远程服务器 <code className="font-mono-code px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-subtle)' }}>Gemini Bridge</code> 已切换至官方{' '}
                <code className="font-mono-code px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-subtle)' }}>
                  Antigravity CLI (agy v{remoteState?.gemini_version || '1.5.15'})
                </code>
                ，支持完整 <strong>Gemini 4 系列</strong>、推理深度控制与 Claude 共享项目目录。使用 Google 账号完成官方 OAuth 登录即可自动拉取全部可用模型：
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setAuthModeInput('oauth-personal');
                  setDrawerTab('auth');
                  setConfigDrawerOpen(true);
                }}
                className="px-5 py-2.5 rounded-full text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer shadow-sm transition hover:opacity-90"
                style={{ background: '#2563EB' }}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Google 账号官方 OAuth 登录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthModeInput('gemini-api-key');
                  setDrawerTab('auth');
                  setConfigDrawerOpen(true);
                }}
                className="px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition hover:opacity-85"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--fg)',
                }}
              >
                <KeyRound className="w-4 h-4" />
                <span>填入 Gemini API Key</span>
              </button>
            </div>
          </div>
        ) : loadingHistory && messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: '#2563EB' }} />
            <span>正在加载「{activeProject}」的 Gemini 对话记录...</span>
          </div>
        ) : messages.length === 0 && !liveRun ? (
          <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'rgba(59,130,246,0.14)', color: '#2563EB' }}
            >
              <Sparkles className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                远程 Antigravity CLI · Gemini 4 终端
              </h2>
              <p className="text-xs sm:text-sm max-w-xl mx-auto leading-relaxed" style={{ color: 'var(--muted)' }}>
                当前项目{' '}
                <span className="font-semibold" style={{ color: 'var(--fg)' }}>
                  {activeProject}
                </span>{' '}
                ·{' '}
                <code className="font-mono-code px-1.5 py-0.5 rounded text-xs" style={{ background: 'var(--surface-subtle)' }}>
                  {remoteState?.model || 'auto'}
                  {effortLevel && effortLevel !== 'default' ? ` (${effortLevel})` : ''} · {approvalMeta.label}
                </code>
                <br />
                运行在远程 Gemini Bridge 节点（agy v{remoteState?.gemini_version || '1.5.15'}），支持 Gemini 4 系列、多轮上下文续接并与 Claude 共享项目目录与笔记。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl pt-1">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => handleSend(q.prompt)}
                  className="px-3.5 py-2.5 rounded-2xl text-left text-xs transition hover:opacity-90 cursor-pointer"
                  style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: '#2563EB' }} />
                    <span>{q.label}</span>
                  </div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--muted)' }}>
                    {q.prompt}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-[1440px] mx-auto space-y-4">
            {messages.map((msg, idx) => {
              const key = msg.id || `gmsg-${idx}-${msg.ts || ''}`;
              if (msg.role === 'system') {
                return (
                  <div key={key} className="flex justify-center">
                    <div
                      className="px-3.5 py-1.5 rounded-full text-[11px] inline-flex items-center gap-1.5"
                      style={{
                        background: 'var(--surface-subtle)',
                        color: 'var(--muted)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <span>{msg.text}</span>
                      {msg.ts ? <span className="font-mono-code opacity-70">{fmtTime(msg.ts)}</span> : null}
                    </div>
                  </div>
                );
              }

              const isUser = msg.role === 'user';
              const steps = Array.isArray(msg.steps) ? msg.steps.filter(Boolean) : [];
              const totalTokens = msg.stats?.total_tokens;
              const inputTokens = msg.stats?.input_tokens || 0;
              const thinkingTokens = msg.stats?.thinking_tokens;
              const cacheReadTokens = msg.stats?.cache_read_tokens || 0;
              const cacheHitPct =
                cacheReadTokens > 0 && inputTokens + cacheReadTokens > 0
                  ? Math.round((cacheReadTokens * 100) / (inputTokens + cacheReadTokens))
                  : 0;

              return (
                <div
                  key={key}
                  className={`flex items-start gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div
                      className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center mt-0.5"
                      style={{ background: 'rgba(59,130,246,0.14)', color: '#2563EB' }}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </div>
                  )}

                  <div
                    className={`rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 space-y-2 min-w-0 break-words ${
                      isUser
                        ? 'max-w-[84%] sm:max-w-[74%]'
                        : 'flex-1 max-w-[calc(100%-2.25rem)]'
                    }`}
                    style={
                      isUser
                        ? { background: '#2563EB', color: '#FFFFFF' }
                        : { background: 'var(--surface-solid)', border: '1px solid var(--border)' }
                    }
                  >
                    {isUser ? (
                      <div className="space-y-1.5">
                        {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {msg.attachments.map((att, aIdx) => (
                              <span
                                key={aIdx}
                                className="px-2 py-0.5 rounded-lg text-[10px] font-mono-code inline-flex items-center gap-1"
                                style={{ background: 'rgba(255,255,255,0.18)', color: '#FFFFFF' }}
                                title={att.path || att.name}
                              >
                                <ImagePlus className="w-3 h-3" />
                                <span className="max-w-[140px] truncate">{att.name || 'image'}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed break-words">
                          {msg.text}
                        </div>
                      </div>
                    ) : (
                      <>
                        {steps.length > 0 && (
                          <details
                            open={uiPrefs.expandToolsByDefault}
                            className="p-2.5 rounded-xl text-xs"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <summary
                              className="cursor-pointer font-medium select-none inline-flex items-center gap-1.5"
                              style={{ color: 'var(--muted)' }}
                            >
                              <Wrench className="w-3 h-3" />
                              <span>工具执行步骤 ({steps.length} 步)</span>
                            </summary>
                            <ul className="mt-1.5 space-y-1.5 font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
                              {steps.map((st, sIdx) => {
                                const isObj = st && typeof st === 'object';
                                const stStatus = isObj ? st.status : 'success';
                                const dotColor =
                                  stStatus === 'error' ? '#EF4444' : stStatus === 'running' ? '#2563EB' : '#10B981';
                                const hasDetail = isObj && (st.output || st.error);
                                return (
                                  <li key={sIdx} className="space-y-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: dotColor }} />
                                      <span className="truncate flex-1">{fmtStep(st)}</span>
                                      {isObj && typeof st.duration_s === 'number' && (
                                        <span className="text-[10px] opacity-70 shrink-0">{st.duration_s}s</span>
                                      )}
                                    </div>
                                    {hasDetail && (
                                      <details className="ml-3">
                                        <summary className="cursor-pointer text-[10px] opacity-80 select-none hover:underline">
                                          {st.error ? '查看报错详情' : '查看输出详情'}
                                        </summary>
                                        <pre
                                          className="mt-1 p-2 rounded-lg text-[10px] whitespace-pre-wrap break-all max-h-44 overflow-y-auto lumen-scroll"
                                          style={{
                                            background: st.error ? 'rgba(239,68,68,0.08)' : 'var(--surface-solid)',
                                            color: st.error ? '#DC2626' : 'var(--fg)',
                                            border: '1px solid var(--border)',
                                          }}
                                        >
                                          {st.error || st.output}
                                        </pre>
                                      </details>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          </details>
                        )}

                        {msg.thinking && (
                          <details
                            className="p-2.5 rounded-xl text-xs"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <summary
                              className="cursor-pointer font-medium select-none"
                              style={{ color: 'var(--muted)' }}
                            >
                              思考过程
                            </summary>
                            <pre
                              className="mt-1.5 text-[11px] font-mono-code whitespace-pre-wrap break-words max-h-44 overflow-y-auto lumen-scroll"
                              style={{ color: 'var(--muted)' }}
                            >
                              {msg.thinking}
                            </pre>
                          </details>
                        )}

                        <div
                          className="lumen-prose lumen-prose-compact"
                          dangerouslySetInnerHTML={{
                            __html: parseMarkdown(msg.text || '(无文本输出)').html,
                          }}
                        />

                        <div
                          className="pt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
                          style={{ borderTop: '1px solid var(--border)', color: 'var(--muted)' }}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {msg.model && <span>{msg.model}</span>}
                            {msg.warm && (
                              <span
                                className="px-1.5 py-0.2 rounded text-[10px] font-sans inline-flex items-center gap-0.5"
                                style={{ background: 'rgba(16,185,129,0.14)', color: '#10B981' }}
                              >
                                <Zap className="w-2.5 h-2.5" />
                                <span>热复用</span>
                              </span>
                            )}
                            {typeof msg.duration_s === 'number' && <span>耗时 {msg.duration_s}s</span>}
                            {totalTokens ? <span>{totalTokens} tok</span> : null}
                            {thinkingTokens ? <span>思考 {thinkingTokens}</span> : null}
                            {cacheReadTokens ? (
                              <span style={{ color: '#10B981' }}>
                                缓存 {cacheReadTokens}
                                {cacheHitPct ? ` (${cacheHitPct}%)` : ''}
                              </span>
                            ) : null}
                            {msg.ts ? <span>{fmtTime(msg.ts)}</span> : null}
                          </div>
                          <div className="flex items-center gap-3 font-sans">
                            {(() => {
                              const prevUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user' && m.text);
                              if (!prevUser) return null;
                              return (
                                <button
                                  type="button"
                                  disabled={isRunning}
                                  onClick={() => handleSend(prevUser.text)}
                                  className="inline-flex items-center gap-1 cursor-pointer hover:underline disabled:opacity-40"
                                  style={{ color: msg.status && msg.status !== 'ok' ? '#EF4444' : 'var(--muted)' }}
                                  title="重新发送上一条提问"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>重试</span>
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.text || '', '回复内容已复制')}
                              className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                              style={{ color: '#2563EB' }}
                            >
                              <Copy className="w-3 h-3" />
                              <span>复制</span>
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {isUser && (
                    <div
                      className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center mt-0.5"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <User className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })}

            {/* LIVE STREAMING BUBBLE */}
            {liveRun && (
              <div className="flex items-start gap-2 justify-start">
                <div
                  className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center mt-0.5"
                  style={{ background: 'rgba(59,130,246,0.14)', color: '#2563EB' }}
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                </div>
                <div
                  className="rounded-2xl px-3.5 sm:px-5 py-2.5 sm:py-3.5 space-y-2 flex-1 min-w-0 max-w-[calc(100%-2.25rem)]"
                  style={{ background: 'var(--surface-solid)', border: '1px solid #2563EB' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: '#2563EB' }}>
                      <Sparkles className="w-3 h-3" />
                      <span>Antigravity CLI 实时执行中 ({liveRun.model || 'auto'})</span>
                    </span>
                    <span className="font-mono-code tabular-nums" style={{ color: 'var(--muted)' }}>
                      {Math.max(Number(liveRun.elapsed_s) || 0, liveElapsedLocal) > 0
                        ? `${Math.max(Number(liveRun.elapsed_s) || 0, liveElapsedLocal).toFixed(1)}s`
                        : '启动中...'}
                    </span>
                  </div>

                  {liveRun.thinking && (
                    <div
                      className="px-2.5 py-1.5 rounded-xl font-mono-code text-[11px] max-h-24 overflow-y-auto lumen-scroll whitespace-pre-wrap break-words"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      💭 {liveRun.thinking.slice(-450)}
                    </div>
                  )}

                  {liveRun.activity && (
                    <div
                      className="px-2.5 py-1.5 rounded-xl font-mono-code text-[11px] flex items-center gap-1.5"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      <Terminal className="w-3 h-3 shrink-0" />
                      <span className="truncate">{liveRun.activity}</span>
                    </div>
                  )}

                  {liveRun.steps?.length > 0 && (
                    <details
                      open={uiPrefs.expandToolsByDefault}
                      className="p-2 rounded-xl text-[11px]"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <summary className="cursor-pointer font-medium select-none" style={{ color: 'var(--muted)' }}>
                        🔧 已执行 {liveRun.steps.length} 个步骤
                      </summary>
                      <ul className="mt-1 space-y-0.5 font-mono-code" style={{ color: 'var(--muted)' }}>
                        {liveRun.steps.map((st, idx) => (
                          <li key={idx} className="truncate">
                            • {fmtStep(st)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {liveRun.content ? (
                    <div
                      className="lumen-prose lumen-prose-compact"
                      dangerouslySetInnerHTML={{ __html: parseMarkdown(liveRun.content).html }}
                    />
                  ) : (
                    <div className="flex items-center gap-2 text-xs py-1" style={{ color: 'var(--muted)' }}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>等待 Gemini 输出内容...</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>
        )}
      </div>

      {/* CENTERED AIRY COMPOSER DOCK */}
      <div
        className="shrink-0 px-3 sm:px-5 pt-1.5 pb-1.5 sm:pb-2"
        style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-subtle)' }}
      >
        <div className="w-full space-y-1">
          {pendingImages.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              {pendingImages.map((img) => (
                <div
                  key={img.id}
                  className="relative group rounded-xl overflow-hidden border flex items-center gap-1.5 pr-2"
                  style={{ background: 'var(--surface-solid)', borderColor: 'var(--border-strong)' }}
                >
                  <img src={img.dataUrl} alt={img.name} className="w-9 h-9 object-cover" />
                  <span className="text-[11px] max-w-[110px] truncate" style={{ color: 'var(--fg)' }}>
                    {img.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingImages((prev) => prev.filter((x) => x.id !== img.id))}
                    className="p-0.5 rounded-full hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                    title="移除图片"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div
            className="rounded-2xl p-1.5 flex items-end gap-2 shadow-sm"
            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleAttachImages(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!configInfo.configured || !authReady || isRunning}
              className="p-2 rounded-xl transition hover:opacity-85 cursor-pointer disabled:opacity-40 shrink-0"
              style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
              title="上传图片或截图（也支持直接 Ctrl+V 粘贴）供远程 Gemini 4 识图排障"
            >
              <ImagePlus className="w-4 h-4" />
            </button>
            <textarea
              rows={1}
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 136)}px`;
              }}
              onPaste={handleComposerPaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!isRunning) handleSend();
                }
              }}
              placeholder={
                !configInfo.configured
                  ? '请先点击右上角「配置」接入 Gemini Bridge...'
                  : !authReady
                  ? '请先在右上角「配置」完成登录或填写 Key...'
                  : `向「${activeProject}」发消息（Enter 发送 · Ctrl+V 贴图）`
              }
              className="flex-1 min-w-0 min-h-[36px] max-h-[136px] overflow-y-auto bg-transparent px-1.5 sm:px-2 py-1.5 text-xs sm:text-sm focus:outline-none resize-none"
              style={{ color: 'var(--fg)', ...(!inputText ? { height: 'auto' } : {}) }}
            />
            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                disabled={busyAction === 'stop'}
                className="px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-red-500 text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition hover:opacity-90"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={(!inputText.trim() && pendingImages.length === 0) || !configInfo.configured || uploadingImages}
                className="px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-45 transition hover:opacity-90"
                style={{ background: '#2563EB' }}
              >
                {uploadingImages ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{uploadingImages ? '上传中' : '发送'}</span>
              </button>
            )}
          </div>

          <div
            className="px-1 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            style={{ color: 'var(--muted)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerTab('auth');
                  setConfigDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                style={{ color: authReady && sseStatus === 'connected' ? '#10B981' : 'var(--muted)' }}
              >
                {sseStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                <span>{statusLabel}</span>
              </button>
              <span>· {hasHistory ? '续接记忆' : '新会话'}</span>
              {activeProjectMeta?.warm && (
                <span className="inline-flex items-center gap-0.5" style={{ color: '#10B981' }} title="已复用常驻 agy 热进程，免冷启动延迟">
                  <Zap className="w-3 h-3" />
                  <span>热进程</span>
                </span>
              )}
              {activeProjectMeta?.cwd && (
                <span className="hidden sm:inline font-mono-code opacity-80 truncate max-w-[200px]">
                  · {activeProjectMeta.cwd}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                  style={{ color: 'var(--muted)' }}
                  title="导出当前项目对话为 Markdown 文件"
                >
                  <Download className="w-3 h-3" />
                  <span>导出 .md</span>
                </button>
              )}
              {remoteState?.telegram_available && (
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings(
                      { mirror_to_tg: !remoteState.mirror_to_tg },
                      !remoteState.mirror_to_tg ? '已开启 Gemini 对话同步推送到 Telegram' : '已关闭 Gemini 的 Telegram 推送'
                    )
                  }
                  className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                  style={{ color: remoteState.mirror_to_tg ? '#0EA5E9' : 'var(--muted)' }}
                  title="切换是否把 Gemini 问答镜像推送到 Telegram"
                >
                  <Smartphone className="w-3 h-3" />
                  <span>{remoteState.mirror_to_tg ? '同步TG' : '仅网页'}</span>
                </button>
              )}
              {remoteState?.gemini_version && (
                <span className="font-mono-code opacity-80">agy v{remoteState.gemini_version}</span>
              )}
              {remoteState?.server?.mem_available_mb ? (
                <span className="hidden md:inline font-mono-code opacity-75">
                  · 可用内存 {remoteState.server.mem_available_mb} MB
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* PORTALED DRAWER 1: SHARED PROGRESS NOTES */}
      {notesDrawerOpen &&
        portalRoot &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex justify-end"
            style={{ background: 'rgba(15, 23, 42, 0.35)', backdropFilter: 'blur(3px)' }}
            onClick={() => setNotesDrawerOpen(false)}
          >
            <div
              className="w-full max-w-lg h-full flex flex-col shadow-2xl"
              style={{ background: 'var(--surface-solid)', borderLeft: '1px solid var(--border-strong)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="px-5 py-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <FileText className="w-4 h-4" style={{ color: '#2563EB' }} />
                    <span>共享进度笔记 · {activeProject}</span>
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    与 Claude 机器人及 Telegram 共用 notes/{activeProject}.md
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotesDrawerOpen(false)}
                  className="p-1.5 rounded-full cursor-pointer hover:opacity-80"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-5 pt-3 flex items-center justify-between text-xs">
                <div className="inline-flex p-0.5 rounded-full" style={{ background: 'var(--surface-subtle)' }}>
                  <button
                    type="button"
                    onClick={() => setNotesTab('preview')}
                    className="px-3 py-1 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer"
                    style={
                      notesTab === 'preview'
                        ? { background: '#2563EB', color: '#FFFFFF' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <Eye className="w-3 h-3" />
                    <span>阅读预览</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotesTab('edit')}
                    className="px-3 py-1 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer"
                    style={
                      notesTab === 'edit'
                        ? { background: '#2563EB', color: '#FFFFFF' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Markdown 编辑</span>
                  </button>
                </div>
                <span className="font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
                  {fmtBytes(new Blob([notesDraft]).size)}
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5">
                {notesTab === 'preview' ? (
                  notesDraft.trim() ? (
                    <div
                      className="lumen-prose lumen-prose-compact"
                      dangerouslySetInnerHTML={{ __html: parseMarkdown(notesDraft).html }}
                    />
                  ) : (
                    <div
                      className="py-12 text-center rounded-2xl text-xs space-y-2"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      <p>当前项目尚无进度笔记</p>
                      <button
                        type="button"
                        onClick={() => setNotesTab('edit')}
                        className="font-semibold cursor-pointer hover:underline"
                        style={{ color: '#2563EB' }}
                      >
                        点击开始编写 →
                      </button>
                    </div>
                  )
                ) : (
                  <textarea
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    className="w-full h-full min-h-[360px] p-3 rounded-2xl font-mono-code text-xs focus:outline-none resize-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border-strong)',
                      color: 'var(--fg)',
                    }}
                    placeholder="记录项目背景、关键路径与下一步计划..."
                  />
                )}
              </div>

              <div
                className="px-5 py-3 flex items-center justify-between gap-2 text-xs"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <button
                  type="button"
                  onClick={() => loadHistoryForProject(activeProject)}
                  className="px-3 py-1.5 rounded-xl font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>重载</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveNotes}
                  disabled={savingNotes}
                  className="px-4 py-1.5 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ background: '#2563EB' }}
                >
                  {savingNotes ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>保存共享笔记</span>
                </button>
              </div>
            </div>
          </div>,
          portalRoot
        )}

      {/* PORTALED DRAWER 2: DUAL AUTH (GOOGLE OAUTH + API KEY) & BRIDGE CONFIG */}
      {configDrawerOpen &&
        portalRoot &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex justify-end"
            style={{ background: 'rgba(15, 23, 42, 0.35)', backdropFilter: 'blur(3px)' }}
            onClick={() => setConfigDrawerOpen(false)}
          >
            <div
              className="w-full max-w-md h-full flex flex-col shadow-2xl"
              style={{ background: 'var(--surface-solid)', borderLeft: '1px solid var(--border-strong)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="px-5 py-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4" style={{ color: '#2563EB' }} />
                    <span>Antigravity CLI (Gemini 4) 配置与鉴权</span>
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    Gemini Bridge · agy 官方 Google OAuth（支持 Gemini 4 系列）与 API Key
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfigDrawerOpen(false)}
                  className="p-1.5 rounded-full cursor-pointer hover:opacity-80"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Drawer Tabs */}
              <div className="px-5 pt-3">
                <div className="grid grid-cols-2 p-0.5 rounded-xl text-xs" style={{ background: 'var(--surface-subtle)' }}>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('auth')}
                    className="py-1.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                    style={
                      drawerTab === 'auth'
                        ? { background: 'var(--surface-solid)', color: 'var(--fg)', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>鉴权与登录</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('bridge')}
                    className="py-1.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                    style={
                      drawerTab === 'bridge'
                        ? { background: 'var(--surface-solid)', color: 'var(--fg)', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>桥接与界面</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5 space-y-4 text-xs">
                {drawerTab === 'auth' ? (
                  <>
                    {/* Auth Mode Selector */}
                    <div className="space-y-2">
                      <label className="font-bold text-[11px]" style={{ color: 'var(--muted)' }}>
                        当前生效鉴权模式
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setAuthModeInput('oauth-personal')}
                          className="p-3 rounded-2xl text-left cursor-pointer transition space-y-1"
                          style={{
                            background: authModeInput === 'oauth-personal' ? 'rgba(59,130,246,0.1)' : 'var(--surface-subtle)',
                            border: authModeInput === 'oauth-personal' ? '1.5px solid #2563EB' : '1px solid var(--border)',
                          }}
                        >
                          <div className="font-semibold flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5" style={{ color: '#2563EB' }} />
                            <span>Google OAuth</span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            {authInfo?.oauth?.logged_in ? '● 已登录官方账号' : '官方登录链接授权'}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAuthModeInput('gemini-api-key')}
                          className="p-3 rounded-2xl text-left cursor-pointer transition space-y-1"
                          style={{
                            background: authModeInput === 'gemini-api-key' ? 'rgba(59,130,246,0.1)' : 'var(--surface-subtle)',
                            border: authModeInput === 'gemini-api-key' ? '1.5px solid #2563EB' : '1px solid var(--border)',
                          }}
                        >
                          <div className="font-semibold flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5" style={{ color: '#2563EB' }} />
                            <span>API Key 模式</span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                            {authInfo?.has_api_key ? `● ${authInfo.api_key_preview}` : 'AI Studio / 中转 Key'}
                          </div>
                        </button>
                      </div>
                    </div>

                    {authModeInput === 'oauth-personal' ? (
                      <div
                        className="p-4 rounded-2xl space-y-3"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold">Google 官方账号 OAuth 登录</span>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                            style={
                              authInfo?.oauth?.logged_in
                                ? { background: 'rgba(16,185,129,0.16)', color: '#10B981' }
                                : { background: 'rgba(245,158,11,0.16)', color: '#D97706' }
                            }
                          >
                            {authInfo?.oauth?.logged_in ? '已登录' : '未登录'}
                          </span>
                        </div>

                        {authInfo?.oauth?.logged_in && (
                          <div className="text-[11px] space-y-1" style={{ color: 'var(--muted)' }}>
                            <div>
                              配置目录：<code className="font-mono-code">~/.gemini/antigravity-cli</code>
                              {authInfo.oauth.model_count > 0 ? `（可用模型 ${authInfo.oauth.model_count} 个）` : ''}
                            </div>
                            {authInfo.oauth.email && (
                              <div>
                                账号：<span className="font-semibold" style={{ color: 'var(--fg)' }}>{authInfo.oauth.email}</span>
                              </div>
                            )}
                          </div>
                        )}

                        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                          使用官方 <code className="font-mono-code">Antigravity CLI (agy)</code> 远程 Google OAuth 流程（支持 Gemini 4 系列）：点击下方按钮生成官方授权链接，登录后复制页面展示的授权码粘贴提交即可。
                        </p>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={Boolean(oauthBusy)}
                            onClick={() => handleStartOAuth(Boolean(authInfo?.oauth?.logged_in))}
                            className="flex-1 py-2 px-3 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            style={{ background: '#2563EB' }}
                          >
                            {oauthBusy === 'start' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5" />
                            )}
                            <span>{authInfo?.oauth?.logged_in ? '重新授权 / 切换账号' : '获取官方 Google 登录链接'}</span>
                          </button>
                          {authInfo?.oauth?.logged_in && (
                            <button
                              type="button"
                              disabled={Boolean(oauthBusy)}
                              onClick={handleOAuthLogout}
                              className="py-2 px-3 rounded-xl font-medium inline-flex items-center gap-1 cursor-pointer text-red-500"
                              style={{ background: 'rgba(239,68,68,0.1)' }}
                              title="清除服务器上的 OAuth 凭证"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>退出</span>
                            </button>
                          )}
                        </div>

                        {oauthAuthUrl && (
                          <div
                            className="p-3 rounded-xl space-y-2.5"
                            style={{ background: 'var(--surface-solid)', border: '1px solid #2563EB' }}
                          >
                            <div className="text-[11px] font-semibold" style={{ color: '#2563EB' }}>
                              第一步：在新窗口打开官方授权页并登录 Google
                            </div>
                            <div className="flex items-center gap-2">
                              <a
                                href={oauthAuthUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 py-1.5 px-3 rounded-lg text-center font-semibold text-white inline-flex items-center justify-center gap-1.5"
                                style={{ background: '#2563EB' }}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>打开 Google 官方授权页</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopy(oauthAuthUrl, '官方授权链接已复制')}
                                className="py-1.5 px-2.5 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                style={{ background: 'var(--surface-subtle)' }}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="text-[11px] font-semibold pt-1" style={{ color: 'var(--fg)' }}>
                              第二步：粘贴 Google 返回的授权码
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                value={oauthCodeInput}
                                onChange={(e) => setOauthCodeInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && oauthCodeInput.trim() && oauthBusy !== 'submit') {
                                    e.preventDefault();
                                    handleSubmitOAuthCode();
                                  }
                                }}
                                placeholder="粘贴授权码 (4/0A...) 或完整回调链接"
                                className="flex-1 px-2.5 py-1.5 rounded-lg font-mono-code text-xs focus:outline-none"
                                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                              />
                              <button
                                type="button"
                                disabled={!oauthCodeInput.trim() || oauthBusy === 'submit'}
                                onClick={handleSubmitOAuthCode}
                                className="px-3 py-1.5 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-50"
                                style={{ background: '#10B981' }}
                              >
                                {oauthBusy === 'submit' ? '验证中...' : '提交'}
                              </button>
                            </div>
                          </div>
                        )}

                        {oauthFeedback && (
                          <div
                            className="p-2.5 rounded-xl text-[11px] leading-relaxed"
                            style={{
                              background: oauthFeedback.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.1)',
                              color: oauthFeedback.ok ? '#059669' : '#DC2626',
                            }}
                          >
                            {oauthFeedback.text}
                          </div>
                        )}

                        {authInfo?.mode !== 'oauth-personal' && (
                          <button
                            type="button"
                            disabled={savingAuth}
                            onClick={() => handleSaveAuthConfig('oauth-personal')}
                            className="w-full py-2 rounded-xl font-semibold cursor-pointer"
                            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
                          >
                            切换为 Google OAuth 模式
                          </button>
                        )}
                      </div>
                    ) : (
                      <div
                        className="p-4 rounded-2xl space-y-3"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold">Gemini API Key 配置</span>
                          {authInfo?.has_api_key && (
                            <button
                              type="button"
                              onClick={handleClearApiKey}
                              className="text-[11px] text-red-500 cursor-pointer hover:underline"
                            >
                              清除 Key
                            </button>
                          )}
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                            GEMINI_API_KEY {authInfo?.has_api_key ? `(已保存：${authInfo.api_key_preview})` : ''}
                          </label>
                          <div className="relative">
                            <input
                              type={showApiKey ? 'text' : 'password'}
                              value={apiKeyInput}
                              onChange={(e) => setApiKeyInput(e.target.value)}
                              placeholder={authInfo?.has_api_key ? '留空保持当前已保存 Key 不变' : 'AIza...'}
                              className="w-full pl-3 pr-9 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                              style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
                            />
                            <button
                              type="button"
                              onClick={() => setShowApiKey((v) => !v)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 cursor-pointer"
                            >
                              {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                            自定义 Base URL（可选，支持中转站 / GOOGLE_GEMINI_BASE_URL）
                          </label>
                          <input
                            value={baseUrlInput}
                            onChange={(e) => setBaseUrlInput(e.target.value)}
                            placeholder="留空走 Google 官方 generativelanguage.googleapis.com"
                            className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                            HTTP(S) 代理地址（可选，若服务器可直连 Google 可留空）
                          </label>
                          <input
                            value={proxyUrlInput}
                            onChange={(e) => setProxyUrlInput(e.target.value)}
                            placeholder="例如 http://127.0.0.1:7890（留空直连）"
                            className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
                          />
                        </div>

                        <button
                          type="button"
                          disabled={savingAuth}
                          onClick={() => handleSaveAuthConfig('gemini-api-key')}
                          className="w-full py-2 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          style={{ background: '#2563EB' }}
                        >
                          {savingAuth ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          <span>保存并启用 API Key 模式</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="space-y-2">
                      <label className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        Gemini Bridge 地址
                      </label>
                      <input
                        value={cfgUrlInput}
                        onChange={(e) => setCfgUrlInput(e.target.value)}
                        placeholder="https://your-domain.example.com/_gemini_bridge"
                        className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        Bearer Token {configInfo.hasToken ? `(已保存：${configInfo.tokenPreview})` : ''}
                      </label>
                      <div className="relative">
                        <input
                          type={showCfgToken ? 'text' : 'password'}
                          value={cfgTokenInput}
                          onChange={(e) => setCfgTokenInput(e.target.value)}
                          placeholder={configInfo.hasToken ? '留空保持服务端已保存 Token 不变' : '填入 GEMINI_BRIDGE_TOKEN'}
                          className="w-full pl-3 pr-9 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                          style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                        />
                        <button
                          type="button"
                          onClick={() => setShowCfgToken((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-60 cursor-pointer"
                        >
                          {showCfgToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={testingConn}
                        onClick={handleTestBridge}
                        className="flex-1 py-2 rounded-xl font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}
                      >
                        {testingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        <span>测试连通</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingCfg}
                        onClick={handleSaveBridgeConfig}
                        className="flex-1 py-2 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        style={{ background: '#2563EB' }}
                      >
                        {savingCfg ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        <span>保存配置</span>
                      </button>
                    </div>

                    {testResult && (
                      <div
                        className="p-3 rounded-xl text-[11px]"
                        style={{
                          background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.1)',
                          color: testResult.ok ? '#059669' : '#DC2626',
                        }}
                      >
                        {testResult.ok
                          ? `✅ 连接成功（${testResult.ms}ms · CLI v${testResult.health?.gemini_version || '?'}）`
                          : `❌ ${testResult.error || '连接失败'}`}
                      </div>
                    )}

                    <div className="pt-3 space-y-2.5" style={{ borderTop: '1px solid var(--border)' }}>
                      <div className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        远程运行时策略
                      </div>
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <div>
                          <div>新会话自动注入共享项目笔记</div>
                          <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                            从 Claude 切到 Gemini 时自动接续 notes/&lt;项目&gt;.md 进度
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={remoteState?.inject_notes !== false}
                          onChange={(e) =>
                            handleUpdateSettings(
                              { inject_notes: e.target.checked },
                              e.target.checked ? '已开启新会话自动注入共享笔记' : '已关闭新会话自动注入笔记'
                            )
                          }
                          className="accent-[#2563EB] shrink-0"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <div>
                          <div>启用 agy 热进程复用加速</div>
                          <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                            连续多轮免冷启动提速约 3–5 秒，空闲 5 分钟自动回收内存
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={remoteState?.warm_pool !== false}
                          onChange={(e) =>
                            handleUpdateSettings(
                              { warm_pool: e.target.checked },
                              e.target.checked ? '已开启 agy 热进程复用加速' : '已切换为单轮冷启动模式'
                            )
                          }
                          className="accent-[#2563EB] shrink-0"
                        />
                      </label>
                      {remoteState?.telegram_available && (
                        <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                          <div>
                            <div>镜像推送 Gemini 对话到 Telegram</div>
                            <div className="text-[10px]" style={{ color: 'var(--muted)' }}>
                              与 Claude 的「同步TG」一致，远程提问与回复同步发往 TG
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(remoteState?.mirror_to_tg)}
                            onChange={(e) =>
                              handleUpdateSettings(
                                { mirror_to_tg: e.target.checked },
                                e.target.checked ? '已开启 Gemini 对话同步到 Telegram' : '已关闭 Gemini Telegram 推送'
                              )
                            }
                            className="accent-[#2563EB] shrink-0"
                          />
                        </label>
                      )}
                    </div>

                    <div className="pt-3 space-y-2.5" style={{ borderTop: '1px solid var(--border)' }}>
                      <div className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                        界面偏好
                      </div>
                      <label className="flex items-center justify-between cursor-pointer select-none">
                        <span>默认展开工具执行步骤</span>
                        <input
                          type="checkbox"
                          checked={uiPrefs.expandToolsByDefault}
                          onChange={(e) => setUiPrefs((p) => ({ ...p, expandToolsByDefault: e.target.checked }))}
                          className="accent-[#2563EB]"
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer select-none">
                        <span>输出时自动滚动到底部</span>
                        <input
                          type="checkbox"
                          checked={uiPrefs.autoScroll}
                          onChange={(e) => setUiPrefs((p) => ({ ...p, autoScroll: e.target.checked }))}
                          className="accent-[#2563EB]"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>,
          portalRoot
        )}
    </div>
  );
}
