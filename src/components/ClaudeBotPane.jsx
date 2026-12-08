import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  FolderGit2,
  FolderPlus,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings2,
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
} from 'lucide-react';
import { parseMarkdown } from '../utils/markdown';
import { copyToClipboard } from '../utils/clipboard';

const UI_PREFS_KEY = 'lumen_claude_bot_ui_prefs_v1';

const DEFAULT_UI_PREFS = {
  showChannelBadge: true,
  expandToolsByDefault: false,
  autoScroll: true,
};

const QUICK_PROMPTS = [
  { label: '查看项目目录与状态', prompt: '查看当前项目目录结构、git status 和最近 5 条提交记录。' },
  { label: '梳理当前进度笔记', prompt: '结合当前项目进度笔记和上下文，简要总结目前已完成的内容和下一步计划。' },
  { label: '检查服务运行状态', prompt: '检查当前项目相关服务的运行状态和近期日志，有异常请指出。' },
  { label: '列举待优化点', prompt: '快速扫描当前项目代码，列出 3 个最值得优先处理的问题或优化项。' },
];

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
    return step.label || step.summary || step.tool || JSON.stringify(step);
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

export default function ClaudeBotPane({ modeSwitcher, onNotify, onStatusChange }) {
  const [uiPrefs, setUiPrefs] = useState(loadUiPrefs);

  // Bridge config & remote state
  const [configInfo, setConfigInfo] = useState({
    configured: false,
    url: '',
    hasToken: false,
    tokenPreview: '',
    mirrorToTg: true,
  });
  const [remoteState, setRemoteState] = useState(null);
  const [selectedProject, setSelectedProject] = useState('');
  const [loadingState, setLoadingState] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [bridgeError, setBridgeError] = useState('');

  // Connection state for live SSE /api/claude-bridge/events
  const [sseStatus, setSseStatus] = useState('idle'); // 'idle' | 'connecting' | 'connected' | 'error'

  // Unified timeline & live streaming bubble (synced across Blog + Telegram)
  const [messages, setMessages] = useState([]);
  const [hasHistory, setHasHistory] = useState(false);
  const [liveRun, setLiveRun] = useState(null); // { channel, content, thinking, activity, steps, elapsed_s }
  const [queuedHint, setQueuedHint] = useState('');
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState('');
  const [pendingImages, setPendingImages] = useState([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const fileInputRef = useRef(null);

  // Project progress notes (notes/<proj>.md)
  const [notesContent, setNotesContent] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [notesTab, setNotesTab] = useState('preview'); // 'preview' | 'edit'
  const [savingNotes, setSavingNotes] = useState(false);

  // Dropdown menus
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [confirmDeleteProj, setConfirmDeleteProj] = useState('');
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [customModelInput, setCustomModelInput] = useState('');
  const [switchWithNewSession, setSwitchWithNewSession] = useState(false);
  const [busyAction, setBusyAction] = useState('');

  // Bridge & UI Config Slide-Over Drawer
  const [configDrawerOpen, setConfigDrawerOpen] = useState(false);
  const [cfgUrlInput, setCfgUrlInput] = useState('');
  const [cfgTokenInput, setCfgTokenInput] = useState('');
  const [showCfgToken, setShowCfgToken] = useState(false);
  const [cfgMirrorInput, setCfgMirrorInput] = useState(true);
  const [testingConn, setTestingConn] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const projectMenuRef = useRef(null);
  const modelMenuRef = useRef(null);
  const chatEndRef = useRef(null);
  const activeProjectRef = useRef('');
  const chatAbortRef = useRef(null);
  const notesDrawerStateRef = useRef({ open: false, tab: 'preview' });

  notesDrawerStateRef.current = { open: notesDrawerOpen, tab: notesTab };

  const activeProject = selectedProject || remoteState?.current_project || '默认';
  activeProjectRef.current = activeProject;

  const activeProjectMeta = useMemo(() => {
    const list = remoteState?.projects || [];
    return list.find((p) => p.name === activeProject) || list.find((p) => p.current) || null;
  }, [remoteState, activeProject]);

  const isRunning = Boolean(sending || liveRun || activeProjectMeta?.running);

  // Persist UI preferences locally
  useEffect(() => {
    try {
      localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs));
    } catch {
      // ignore
    }
  }, [uiPrefs]);

  // Bubble live status up to AiLabView so the top-bar 4-way pill can show a live dot
  useEffect(() => {
    if (typeof onStatusChange === 'function') {
      onStatusChange({
        configured: Boolean(configInfo.configured),
        connected: sseStatus === 'connected',
        running: isRunning,
        project: activeProject,
      });
    }
  }, [configInfo.configured, sseStatus, isRunning, activeProject, onStatusChange]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target)) {
        setProjectMenuOpen(false);
      }
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target)) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Auto-scroll chat canvas when messages or live stream update
  useEffect(() => {
    if (!uiPrefs.autoScroll) return;
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, liveRun?.content, liveRun?.activity, uiPrefs.autoScroll]);

  const loadHistory = useCallback(async (projectName, { silent = false } = {}) => {
    if (!projectName) return;
    if (!silent) setLoadingHistory(true);
    try {
      const qs = new URLSearchParams({ project: projectName, limit: '120' });
      const resp = await fetch(`/api/claude-bridge/history?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const data = await resp.json();
      if (resp.ok && data?.ok !== false) {
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setHasHistory(Boolean(data.has_history));
        const nextNotes = String(data.notes || '');
        setNotesContent(nextNotes);
        setNotesDraft(nextNotes);
        setLiveRun(data.live || null);
      }
    } catch {
      // ignore transient network errors
    } finally {
      if (!silent) setLoadingHistory(false);
    }
  }, []);

  const loadConfigAndState = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoadingState(true);
      try {
        const cfgResp = await fetch('/api/claude-bridge/config', { credentials: 'same-origin' });
        const cfgData = await cfgResp.json();
        if (cfgResp.ok && cfgData?.ok) {
          setConfigInfo(cfgData);
          setCfgUrlInput(cfgData.url || '');
          setCfgMirrorInput(cfgData.mirrorToTg !== false);
          if (!cfgData.configured) {
            setRemoteState(null);
            setBridgeError('');
            setSseStatus('idle');
            return;
          }
        }

        const stResp = await fetch('/api/claude-bridge/state', { credentials: 'same-origin' });
        const stData = await stResp.json();
        if (stResp.ok && stData?.ok) {
          setRemoteState(stData);
          setBridgeError('');
          const nextProj = activeProjectRef.current && stData.projects?.some((p) => p.name === activeProjectRef.current)
            ? activeProjectRef.current
            : stData.current_project || '默认';
          setSelectedProject(nextProj);
          setCustomModelInput(stData.current_model || '');
          await loadHistory(nextProj, { silent });
        } else {
          setBridgeError(stData?.error || stData?.message || `连接失败 (HTTP ${stResp.status})`);
        }
      } catch (err) {
        setBridgeError(err?.message || '无法连接 Claude Bridge 代理');
      } finally {
        if (!silent) setLoadingState(false);
      }
    },
    [loadHistory]
  );

  // Initial load on mount
  useEffect(() => {
    loadConfigAndState();
  }, [loadConfigAndState]);

  // Persistent real-time SSE subscription (/api/claude-bridge/events)
  useEffect(() => {
    if (!configInfo.configured) {
      setSseStatus('idle');
      return undefined;
    }

    let closed = false;
    let es = null;
    let reconnectTimer = null;

    const connect = () => {
      if (closed) return;
      setSseStatus('connecting');
      es = new EventSource('/api/claude-bridge/events');

      es.onopen = () => {
        if (!closed) {
          setSseStatus('connected');
          setBridgeError('');
        }
      };

      es.onmessage = (evt) => {
        if (closed || !evt.data) return;
        let data;
        try {
          data = JSON.parse(evt.data);
        } catch {
          return;
        }
        const curProj = activeProjectRef.current;

        if (data.type === 'hello' && data.state) {
          setSseStatus('connected');
          setRemoteState(data.state);
          if (!curProj && data.state.current_project) {
            setSelectedProject(data.state.current_project);
          }
          return;
        }

        if (data.type === 'state_changed' && data.state) {
          setRemoteState(data.state);
          if (data.state.current_project && data.state.current_project !== curProj) {
            setSelectedProject(data.state.current_project);
            loadHistory(data.state.current_project, { silent: true });
          }
          return;
        }

        if (data.type === 'message' && data.message) {
          if (!data.project || data.project === curProj) {
            setMessages((prev) => upsertMessage(prev, data.message));
          }
          return;
        }

        if (data.type === 'job_start') {
          if (!data.project || data.project === curProj) {
            if (data.user_message) {
              setMessages((prev) => upsertMessage(prev, data.user_message));
            }
            setQueuedHint('');
            setLiveRun({
              channel: data.channel || 'telegram',
              provider: data.provider || '',
              model: data.model || '',
              content: '',
              thinking: '',
              activity: '正在启动 Claude 会话...',
              steps: [],
              elapsed_s: 0,
            });
          }
          return;
        }

        if (data.type === 'delta') {
          if (!data.project || data.project === curProj) {
            setLiveRun({
              channel: data.channel || 'telegram',
              content: data.content || '',
              thinking: data.thinking || '',
              activity: data.activity || '',
              steps: Array.isArray(data.steps) ? data.steps : [],
              elapsed_s: data.elapsed_s || 0,
            });
          }
          return;
        }

        if (data.type === 'job_end') {
          if (!data.project || data.project === curProj) {
            setLiveRun(null);
            setQueuedHint('');
            setSending(false);
            if (data.message) {
              setMessages((prev) => upsertMessage(prev, data.message));
            }
            setHasHistory(true);
            // Refresh state quietly to update running badges / notes size
            fetch('/api/claude-bridge/state', { credentials: 'same-origin' })
              .then((r) => r.json())
              .then((st) => {
                if (st?.ok) setRemoteState(st);
              })
              .catch(() => {});
          }
          return;
        }

        if (data.type === 'notes_updated') {
          if (!data.project || data.project === curProj) {
            const nextNotes = String(data.notes || '');
            setNotesContent(nextNotes);
            if (!notesDrawerStateRef.current.open || notesDrawerStateRef.current.tab !== 'edit') {
              setNotesDraft(nextNotes);
            }
          }
        }
      };

      es.onerror = () => {
        if (closed) return;
        setSseStatus('error');
        try {
          es.close();
        } catch {
          // ignore
        }
        reconnectTimer = setTimeout(connect, 4000);
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        es?.close();
      } catch {
        // ignore
      }
    };
  }, [configInfo.configured, loadHistory]);

  // Helper for calling POST /api/claude-bridge/action
  const runAction = async (payload) => {
    const resp = await fetch('/api/claude-bridge/action', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.ok === false) {
      throw new Error(data?.error || data?.message || `HTTP ${resp.status}`);
    }
    return data;
  };

  // Switch shared project (synced with Telegram)
  const handleSwitchProject = async (projName) => {
    if (!projName || projName === activeProject) {
      setProjectMenuOpen(false);
      return;
    }
    setBusyAction(`proj:${projName}`);
    try {
      const nextState = await runAction({ action: 'switch_project', project: projName });
      if (nextState?.projects) setRemoteState(nextState);
      setSelectedProject(projName);
      setProjectMenuOpen(false);
      setLiveRun(null);
      await loadHistory(projName);
      onNotify?.(`已切换项目：${projName}（Telegram 同步生效）`);
    } catch (err) {
      onNotify?.(`切换项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  // Create new project on remote server
  const handleCreateProject = async (e) => {
    e.preventDefault();
    const name = newProjName.trim();
    if (!name) return;
    setBusyAction('create_project');
    try {
      const nextState = await runAction({
        action: 'create_project',
        name,
        path: newProjPath.trim() || undefined,
      });
      if (nextState?.projects) setRemoteState(nextState);
      setSelectedProject(name);
      setNewProjName('');
      setNewProjPath('');
      setCreatingProject(false);
      setProjectMenuOpen(false);
      await loadHistory(name);
      onNotify?.(`已创建并切换项目：${name}`);
    } catch (err) {
      onNotify?.(`创建项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  // Delete shared project from registry (preserves server directory files)
  const handleDeleteProject = async (projName) => {
    if (!projName || projName === '默认') return;
    setBusyAction(`del:${projName}`);
    try {
      const nextState = await runAction({ action: 'delete_project', project: projName });
      if (nextState?.projects) setRemoteState(nextState);
      setConfirmDeleteProj('');
      if (activeProject === projName) {
        const fallback = nextState?.current_project || '默认';
        setSelectedProject(fallback);
        setLiveRun(null);
        await loadHistory(fallback);
      }
      if (nextState?.dir_skip_reason) {
        onNotify?.(`已移除项目「${projName}」并清空笔记/记录（目录未删：${nextState.dir_skip_reason}）`);
      } else {
        onNotify?.(`已彻底删除项目「${projName}」及目录 ${nextState?.deleted_cwd || ''}（笔记与会话记录已清空）`);
      }
    } catch (err) {
      onNotify?.(`删除项目失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  // Update Provider / Model / Collab on remote server
  const handleUpdateProvider = async (patch, label = '已更新配置') => {
    setBusyAction('provider');
    try {
      const data = await runAction({
        action: 'update_provider',
        ...patch,
        new_session: switchWithNewSession || undefined,
      });
      if (data?.state) {
        setRemoteState(data.state);
        setCustomModelInput(data.state.current_model || '');
      } else {
        await loadConfigAndState({ silent: true });
      }
      onNotify?.(label);
    } catch (err) {
      onNotify?.(`更新失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  // Toggle Mirror to Telegram
  const handleToggleMirror = async () => {
    const nextVal = !configInfo.mirrorToTg;
    setConfigInfo((prev) => ({ ...prev, mirrorToTg: nextVal }));
    setCfgMirrorInput(nextVal);
    try {
      await runAction({ action: 'set_mirror', mirrorToTg: nextVal });
      onNotify?.(nextVal ? '已开启：博客对话同步镜像到 Telegram' : '已关闭 Telegram 镜像（记忆仍实时共享）');
    } catch (err) {
      setConfigInfo((prev) => ({ ...prev, mirrorToTg: !nextVal }));
      onNotify?.(`保存镜像开关失败：${err.message}`);
    }
  };

  // Reset Claude --continue session (preserves notes/<proj>.md!)
  const handleNewSession = async () => {
    setBusyAction('new_session');
    try {
      const data = await runAction({ action: 'new_session', project: activeProject });
      if (data?.state) setRemoteState(data.state);
      setHasHistory(false);
      setLiveRun(null);
      await loadHistory(activeProject, { silent: true });
      onNotify?.(`项目「${activeProject}」已开启新会话（进度笔记已保留）`);
    } catch (err) {
      onNotify?.(`重置会话失败：${err.message}`);
    } finally {
      setBusyAction('');
    }
  };

  // Stop running task (works for both Blog- and Telegram-initiated runs!)
  const handleStop = async () => {
    try {
      chatAbortRef.current?.abort();
    } catch {
      // ignore
    }
    setBusyAction('stop');
    try {
      const data = await runAction({ action: 'stop', project: activeProject });
      if (data?.state) setRemoteState(data.state);
      setSending(false);
      setLiveRun(null);
      setQueuedHint('');
      onNotify?.(data?.message || '已发送停止指令');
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
              id: `cimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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
      onNotify?.(`已粘贴 ${imgFiles.length} 张图片，发送后将上传至服务器工作区供 Claude 识图`);
    }
  };

  const handleExportMarkdown = () => {
    if (!messages.length) return;
    const lines = [
      `# Claude 远程会话记录 · ${activeProject}`,
      '',
      `- 项目目录：\`${activeProjectMeta?.cwd || '-'}\``,
      `- 提供方 / 模型：\`${remoteState?.current_provider || '-'} / ${remoteState?.current_model || '-'}\``,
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
        const meta = [m.provider, m.model, typeof m.duration_s === 'number' ? `${m.duration_s}s` : '']
          .filter(Boolean)
          .join(' · ');
        lines.push(`## 🤖 Claude${meta ? ` (${meta})` : ''}\n`);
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
    a.download = `claude-${activeProject}-${dateKey}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('已导出 Claude 对话 Markdown 报告');
  };

  // Send message through dual-channel SSE chat endpoint
  const handleSend = async (overrideText = null) => {
    const text = String(overrideText ?? inputText).trim();
    const imgsToSend = overrideText === null ? [...pendingImages] : [];
    if (!text && imgsToSend.length === 0) return;
    if (!configInfo.configured) {
      setConfigDrawerOpen(true);
      onNotify?.('请先配置 Claude Bridge 连接参数');
      return;
    }

    if (overrideText === null) {
      setInputText('');
      setPendingImages([]);
    }
    setSending(true);
    setQueuedHint('');
    setBridgeError('');

    let uploadedAttachments = [];
    if (imgsToSend.length > 0) {
      setUploadingImages(true);
      try {
        uploadedAttachments = await Promise.all(
          imgsToSend.map(async (img) => {
            const upResp = await fetch('/api/claude-bridge/upload', {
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
        setSending(false);
        if (overrideText === null) setPendingImages(imgsToSend);
        onNotify?.(`图片上传失败：${err.message || String(err)}`);
        return;
      } finally {
        setUploadingImages(false);
      }
    }

    const controller = new AbortController();
    chatAbortRef.current = controller;

    try {
      const resp = await fetch('/api/claude-bridge/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text || '请查看我上传的图片并分析内容。',
          project: activeProject,
          stream: true,
          mirror_to_tg: configInfo.mirrorToTg,
          ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData?.error || errData?.message || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let carry = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        const lines = carry.split('\n');
        carry = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          let evt;
          try {
            evt = JSON.parse(payloadStr);
          } catch {
            continue;
          }
          if (evt.type === 'queued') {
            setQueuedHint(evt.message || '正在排队等待上一条任务完成...');
          } else if (evt.type === 'job_start') {
            setQueuedHint('');
            if (evt.user_message) {
              setMessages((prev) => upsertMessage(prev, evt.user_message));
            }
            setLiveRun({
              channel: 'blog',
              provider: evt.provider || '',
              model: evt.model || '',
              content: '',
              thinking: '',
              activity: 'Claude 正在思考...',
              steps: [],
              elapsed_s: 0,
            });
          } else if (evt.type === 'delta') {
            setLiveRun({
              channel: evt.channel || 'blog',
              content: evt.content || '',
              thinking: evt.thinking || '',
              activity: evt.activity || '',
              steps: Array.isArray(evt.steps) ? evt.steps : [],
              elapsed_s: evt.elapsed_s || 0,
            });
          } else if (evt.type === 'job_end') {
            setLiveRun(null);
            setQueuedHint('');
            if (evt.message) {
              setMessages((prev) => upsertMessage(prev, evt.message));
            }
            setHasHistory(true);
          } else if (evt.type === 'error') {
            setLiveRun(null);
            setQueuedHint('');
            onNotify?.(evt.error || '发送失败');
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        onNotify?.(`发送失败：${err.message || String(err)}`);
      }
    } finally {
      chatAbortRef.current = null;
      setSending(false);
    }
  };

  // Save progress notes back to server (synced with Telegram)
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
      onNotify?.(`进度笔记已保存并同步到 Telegram（${activeProject}）`);
      fetch('/api/claude-bridge/state', { credentials: 'same-origin' })
        .then((r) => r.json())
        .then((st) => {
          if (st?.ok) setRemoteState(st);
        })
        .catch(() => {});
    } catch (err) {
      onNotify?.(`保存笔记失败：${err.message}`);
    } finally {
      setSavingNotes(false);
    }
  };

  // Test Bridge Connection from Config Drawer
  const handleTestBridge = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/claude-bridge/action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          url: cfgUrlInput.trim() || undefined,
          token: cfgTokenInput.trim() || undefined,
        }),
      });
      const data = await resp.json();
      setTestResult(data);
    } catch (err) {
      setTestResult({ ok: false, error: err?.message || '网络异常' });
    } finally {
      setTestingConn(false);
    }
  };

  // Save Bridge Config to server workbench-state.json
  const handleSaveBridgeConfig = async () => {
    setSavingCfg(true);
    try {
      const resp = await fetch('/api/claude-bridge/config', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cfgUrlInput.trim(),
          token: cfgTokenInput.trim() || undefined,
          mirrorToTg: cfgMirrorInput,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      setConfigInfo(data);
      setCfgTokenInput('');
      setTestResult(null);
      onNotify?.('Claude Bridge 服务端配置已保存');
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
    : sseStatus === 'connected'
    ? '#10B981'
    : sseStatus === 'connecting'
    ? '#3B82F6'
    : '#EF4444';

  const statusLabel = !configInfo.configured
    ? '未配置'
    : sseStatus === 'connected'
    ? 'TG 实时同步'
    : sseStatus === 'connecting'
    ? '连接中...'
    : '重连中';

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* SINGLE CRISP INTEGRATED TOP BAR (matches AiLabView single-row geometry identically) */}
      <div
        className="shrink-0 px-3 sm:px-4 py-1.5 sm:py-2 flex flex-wrap lg:flex-nowrap items-center justify-between lg:justify-start gap-1.5 sm:gap-2 text-xs relative z-20"
        style={{ borderBottom: '1px solid var(--border)' }}
      >
        {/* Left: Shared Project Dropdown + Provider/Model/Collab Dropdown + Progress Notes Pill */}
        <div className="order-2 lg:order-1 flex items-center gap-1 sm:gap-2 min-w-0 flex-1 lg:flex-initial">
          {/* 1. Shared Project Switcher Pill */}
          <div className="relative shrink-0" ref={projectMenuRef}>
            <button
              type="button"
              onClick={() => {
                setProjectMenuOpen((o) => !o);
                setModelMenuOpen(false);
              }}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-semibold inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-[96px] sm:max-w-[106px] xl:max-w-[138px]"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
              }}
              title={`切换共享项目目录（与 Telegram 同步 · 状态：${statusLabel}）`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ background: statusColor }}
              />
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
                    共享服务器项目 ({remoteState?.projects?.length || 0})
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
                    {configInfo.configured ? '暂无项目数据或连接中...' : '请先在右上角「配置」中接入 Claude Bridge'}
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
                              ? '1px solid var(--accent)'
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
                                    <Loader2
                                      className="w-3 h-3 animate-spin shrink-0"
                                      style={{ color: 'var(--accent)' }}
                                    />
                                  )}
                                  {p.has_history && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.2 rounded-full"
                                      style={{
                                        background: 'rgba(16,185,129,0.14)',
                                        color: '#10B981',
                                      }}
                                    >
                                      续接记忆
                                    </span>
                                  )}
                                  {p.has_notes && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.2 rounded-full"
                                      style={{
                                        background: 'var(--accent-soft)',
                                        color: 'var(--accent)',
                                      }}
                                    >
                                      笔记
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="text-[10px] font-mono-code truncate mt-0.5"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {p.cwd}
                                </div>
                              </div>
                              {isCur && (
                                <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                              )}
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
                        placeholder="项目名称（中英文/数字/-/_）"
                        className="w-full px-2.5 py-1.5 rounded-xl text-xs focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                        autoFocus
                      />
                      <input
                        value={newProjPath}
                        onChange={(e) => setNewProjPath(e.target.value)}
                        placeholder="服务器绝对路径（留空则自动创建）"
                        className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                        }}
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
                      <span>新建服务器项目目录</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. Provider / Model / Collab Switcher Pill */}
          <div className="relative flex-1 lg:flex-initial min-w-0 max-w-[125px] xl:max-w-[180px]" ref={modelMenuRef}>
            <button
              type="button"
              onClick={() => {
                setModelMenuOpen((o) => !o);
                setProjectMenuOpen(false);
              }}
              className="px-2 xl:px-2.5 py-1.5 rounded-full font-mono-code inline-flex items-center gap-1 sm:gap-1.5 cursor-pointer transition hover:opacity-85 max-w-full"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
              title="切换 Claude 机器人的上游提供方、模型与多模型分工策略（实时同步至 Telegram）"
            >
              <Cpu className="w-3.5 h-3.5 shrink-0 opacity-70" />
              <span className="truncate">
                {remoteState
                  ? `${remoteState.current_provider || '默认'} · ${remoteState.current_model || '默认模型'}`
                  : '等待连接...'}
              </span>
              {remoteState?.collab?.enabled && (
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] font-sans font-semibold shrink-0"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  分工
                </span>
              )}
              <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
            </button>

            {modelMenuOpen && (
              <div
                className="fixed left-3 right-3 sm:left-0 sm:right-auto sm:absolute top-auto sm:top-full mt-2 z-50 sm:w-80 sm:max-w-[calc(100vw-3rem)] rounded-2xl p-3 shadow-2xl space-y-3"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                {/* Providers */}
                {remoteState?.providers?.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                      上游提供方（同步 Telegram）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {remoteState.providers.map((pv) => (
                        <button
                          key={pv.name}
                          type="button"
                          disabled={busyAction === 'provider'}
                          onClick={() =>
                            handleUpdateProvider(
                              { provider: pv.name },
                              `已切换提供方：${pv.label || pv.name}`
                            )
                          }
                          className="px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition"
                          style={
                            pv.current
                              ? { background: 'var(--accent)', color: '#FFFFFF' }
                              : {
                                  background: 'var(--surface-subtle)',
                                  color: 'var(--fg)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          {pv.label || pv.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Model Selection */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold" style={{ color: 'var(--muted)' }}>
                    主模型（回车生效）
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={customModelInput}
                      onChange={(e) => setCustomModelInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleUpdateProvider(
                            { model: customModelInput.trim() },
                            `已切换模型：${customModelInput.trim() || '默认'}`
                          );
                          setModelMenuOpen(false);
                        }
                      }}
                      placeholder="留空使用提供方默认模型"
                      className="flex-1 px-2.5 py-1.5 rounded-xl font-mono-code text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                    <button
                      type="button"
                      disabled={busyAction === 'provider'}
                      onClick={() => {
                        handleUpdateProvider(
                          { model: customModelInput.trim() },
                          `已切换模型：${customModelInput.trim() || '默认'}`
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
                    <div className="max-h-36 overflow-y-auto lumen-scroll space-y-0.5 pr-0.5">
                      {remoteState.model_choices.map((mc) => {
                        const isCur = remoteState.current_model === mc.id;
                        return (
                          <button
                            key={mc.id}
                            type="button"
                            onClick={() => {
                              setCustomModelInput(mc.id);
                              handleUpdateProvider({ model: mc.id }, `已切换模型：${mc.id}`);
                              setModelMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg text-left font-mono-code text-[11px] truncate cursor-pointer transition"
                            style={
                              isCur
                                ? { background: 'var(--accent)', color: '#FFFFFF' }
                                : { color: 'var(--fg)' }
                            }
                          >
                            {mc.label || mc.id}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Effort Selection */}
                <div
                  className="pt-2 space-y-1.5"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold" style={{ color: 'var(--muted)' }}>
                      推理强度 (--effort · 同步 TG)
                    </span>
                    <span className="font-mono-code text-[10px]" style={{ color: 'var(--muted)' }}>
                      {remoteState?.current_effort || 'auto'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {[
                      { id: '', label: '自动' },
                      { id: 'low', label: 'low' },
                      { id: 'medium', label: 'medium' },
                      { id: 'high', label: 'high' },
                      { id: 'xhigh', label: 'xhigh' },
                      { id: 'max', label: 'max' },
                    ].map((ef) => {
                      const activeEff = String(remoteState?.current_effort || '');
                      const isSel = activeEff === ef.id;
                      return (
                        <button
                          key={ef.id || 'auto'}
                          type="button"
                          disabled={busyAction === 'provider'}
                          onClick={() =>
                            handleUpdateProvider(
                              { effort: ef.id },
                              `推理强度已设为：${ef.id || '自动'}`
                            )
                          }
                          className="px-2 py-0.5 rounded-full text-[11px] font-mono-code font-medium cursor-pointer transition"
                          style={
                            isSel
                              ? { background: 'var(--accent)', color: '#FFFFFF' }
                              : {
                                  background: 'var(--surface-subtle)',
                                  color: 'var(--fg)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          {ef.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Multi-Model Collab */}
                {remoteState?.collab?.supported && (
                  <div
                    className="pt-2 space-y-2"
                    style={{ borderTop: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold inline-flex items-center gap-1" style={{ color: 'var(--muted)' }}>
                        <Layers className="w-3 h-3" />
                        <span>多模型协作分工</span>
                      </span>
                      <button
                        type="button"
                        disabled={busyAction === 'provider'}
                        onClick={() =>
                          handleUpdateProvider(
                            { collab_enabled: !remoteState.collab.enabled },
                            remoteState.collab.enabled ? '已切换为单模型模式' : '已开启多模型协作分工'
                          )
                        }
                        className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer"
                        style={
                          remoteState.collab.enabled
                            ? { background: 'rgba(16,185,129,0.16)', color: '#10B981' }
                            : { background: 'var(--surface-subtle)', color: 'var(--muted)' }
                        }
                      >
                        {remoteState.collab.enabled ? '● 分工开启' : '单干模式'}
                      </button>
                    </div>
                    {remoteState.collab.enabled && remoteState.collab.options?.length > 0 && (
                      <select
                        value={remoteState.collab.worker || ''}
                        onChange={(e) =>
                          handleUpdateProvider(
                            { collab_worker: e.target.value },
                            `执行模型已更新：${e.target.value}`
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-xl text-xs font-mono-code focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border)',
                          color: 'var(--fg)',
                        }}
                      >
                        {remoteState.collab.options.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            执行模型: {opt.label || opt.id}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <label
                  className="pt-2 flex items-center gap-2 text-[11px] cursor-pointer select-none"
                  style={{ borderTop: '1px solid var(--border)', color: 'var(--muted)' }}
                >
                  <input
                    type="checkbox"
                    checked={switchWithNewSession}
                    onChange={(e) => setSwitchWithNewSession(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>切换提供方时同时重置会话上下文</span>
                </label>
              </div>
            )}
          </div>

          {/* 3. Progress Notes Pill (sits in the exact 3rd left slot matching 会话 in Chat mode) */}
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
            title={`查看或编辑共享项目进度笔记 notes/${activeProject}.md${
              activeProjectMeta?.notes_bytes > 0 ? ` (${fmtBytes(activeProjectMeta.notes_bytes)})` : ''
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">笔记</span>
            {activeProjectMeta?.notes_bytes > 0 && (
              <span className="hidden 2xl:inline text-[10px] font-mono-code opacity-80">
                {fmtBytes(activeProjectMeta.notes_bytes)}
              </span>
            )}
          </button>
        </div>

        {/* Anchored 5-Way Mode Switcher */}
        <div className="order-1 lg:order-2 w-full lg:w-auto lg:ml-auto flex justify-center lg:justify-end">
          {modeSwitcher}
        </div>

        {/* Right: TG Mirror + New Session + Config */}
        <div className="order-3 flex items-center gap-1 sm:gap-1.5 shrink-0">

          {/* Mirror to Telegram Toggle Pill */}
          <button
            type="button"
            onClick={handleToggleMirror}
            disabled={!configInfo.configured}
            className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-45 shrink-0 whitespace-nowrap"
            style={
              configInfo.mirrorToTg
                ? {
                    background: 'rgba(14,165,233,0.16)',
                    color: '#0EA5E9',
                    border: '1px solid rgba(14,165,233,0.34)',
                  }
                : {
                    background: 'var(--surface-subtle)',
                    color: 'var(--muted)',
                    border: '1px solid var(--border)',
                  }
            }
            title={
              configInfo.mirrorToTg
                ? '已开启：在博客发送的提问与回复将自动同步推送到 Telegram（点击关闭）'
                : '已关闭 Telegram 推送（共享记忆与实时同步依然生效，点击开启推送）'
            }
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">{configInfo.mirrorToTg ? '同步TG' : '仅网页'}</span>
          </button>

          {/* New Session Button */}
          <button
            type="button"
            onClick={handleNewSession}
            disabled={!configInfo.configured || busyAction === 'new_session'}
            className="px-2 py-1.5 xl:px-2.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 disabled:opacity-45 shrink-0"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--fg)',
            }}
            title="重置当前项目的 Claude 会话上下文（保留共享进度笔记 notes/<proj>.md）"
          >
            {busyAction === 'new_session' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden 2xl:inline">新会话</span>
          </button>

          {/* Bridge & UI Config Slide-Over Drawer Button */}
          <button
            type="button"
            onClick={() => setConfigDrawerOpen(true)}
            className="px-2 xl:px-2.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-85 relative shrink-0 whitespace-nowrap"
            style={{
              background: 'var(--surface-solid)',
              border: '1px solid var(--border-strong)',
            }}
            title="配置 Claude Bridge 连接地址、Token 与界面同步偏好"
          >
            <Settings2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline">配置</span>
            {!configInfo.configured && (
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: '#F59E0B' }}
              />
            )}
          </button>
        </div>
      </div>

      {/* SLIM CONTEXT RIBBON (only visible on error, queued state, or active Telegram remote task) */}
      {(bridgeError || queuedHint || (liveRun && liveRun.channel === 'telegram')) && (
        <div
          className="shrink-0 px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            background: bridgeError
              ? 'rgba(239, 68, 68, 0.08)'
              : 'rgba(14, 165, 233, 0.09)',
            borderBottom: `1px solid ${
              bridgeError ? 'rgba(239, 68, 68, 0.22)' : 'rgba(14, 165, 233, 0.22)'
            }`,
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {bridgeError ? (
              <>
                <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                <span className="text-red-500 truncate">{bridgeError}</span>
              </>
            ) : queuedHint ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                <span>{queuedHint}</span>
              </>
            ) : (
              <>
                <Smartphone className="w-3.5 h-3.5 shrink-0" style={{ color: '#0284C7' }} />
                <span style={{ color: '#0284C7' }} className="font-medium">
                  Telegram 端正在运行任务 · 实时画面同步中（已耗时 {liveRun.elapsed_s || 0}s）
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {bridgeError ? (
              <button
                type="button"
                onClick={() => setConfigDrawerOpen(true)}
                className="font-semibold cursor-pointer hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                检查桥接配置 →
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStop}
                className="px-2 py-0.5 rounded-full font-semibold bg-red-500/15 text-red-500 cursor-pointer hover:bg-red-500/25"
              >
                停止任务
              </button>
            )}
          </div>
        </div>
      )}

      {/* MAIN EDITORIAL DUAL-CHANNEL CHAT CANVAS */}
      <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll px-3 sm:px-5 py-3 sm:py-4">
        {loadingState ? (
          <div className="h-full flex flex-col items-center justify-center gap-2.5 text-xs" style={{ color: 'var(--muted)' }}>
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent)' }} />
            <span>正在连接 Claude 服务器机器人并加载共享记忆...</span>
          </div>
        ) : !configInfo.configured ? (
          <div className="h-full max-w-xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Bot className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold tracking-tight">接入 Claude 服务器机器人</h2>
              <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                将你服务器上的 <code className="font-mono-code px-1.5 py-0.5 rounded" style={{ background: 'var(--surface-subtle)' }}>claude-telegram-bot</code> 融入博客工作台。
                配置后即可在 Telegram 与博客之间实时双通道对话，完全共享 Claude 会话上下文（<code className="font-mono-code">--continue</code>）与项目进度笔记。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfigDrawerOpen(true)}
              className="px-5 py-2.5 rounded-full text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer shadow-sm transition hover:opacity-90"
              style={{ background: 'var(--accent)' }}
            >
              <Settings2 className="w-4 h-4" />
              <span>立即配置 Bridge 地址与令牌</span>
            </button>
          </div>
        ) : loadingHistory && messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent)' }} />
            <span>正在同步「{activeProject}」的双通道记忆记录...</span>
          </div>
        ) : messages.length === 0 && !liveRun ? (
          <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Bot className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                Claude 机器人 · 双通道共享记忆
              </h2>
              <p className="text-xs sm:text-sm max-w-xl mx-auto leading-relaxed" style={{ color: 'var(--muted)' }}>
                当前项目{' '}
                <span className="font-semibold" style={{ color: 'var(--fg)' }}>
                  {activeProject}
                </span>{' '}
                ·{' '}
                <code
                  className="font-mono-code px-1.5 py-0.5 rounded text-xs"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  {remoteState?.current_provider || '默认'} / {remoteState?.current_model || '默认模型'}
                </code>
                <br />
                这里与 Telegram 机器人共享同一份 Claude Code 会话与进度笔记，任意一端对话都会实时同步。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl pt-1">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => handleSend(q.prompt)}
                  className="px-3.5 py-2.5 rounded-2xl text-left text-xs transition hover:opacity-90 cursor-pointer"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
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
              const key = msg.id || `msg-${idx}-${msg.ts || ''}`;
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
              const isTg = msg.channel === 'telegram';
              const steps = Array.isArray(msg.steps) ? msg.steps.filter(Boolean) : [];

              return (
                <div
                  key={key}
                  className={`flex items-start gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div
                      className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center mt-0.5"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <Bot className="w-3.5 h-3.5" />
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
                        ? {
                            background: 'var(--accent)',
                            color: '#FFFFFF',
                          }
                        : {
                            background: 'var(--surface-solid)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {/* Channel Origin & Time Header */}
                    {uiPrefs.showChannelBadge && (
                      <div
                        className="flex items-center gap-1.5 text-[10px] font-medium"
                        style={{ opacity: isUser ? 0.85 : 0.72, color: isUser ? '#FFFFFF' : 'var(--muted)' }}
                      >
                        {isTg ? (
                          <span className="inline-flex items-center gap-1">
                            <Smartphone className="w-2.5 h-2.5" />
                            <span>{msg.source === 'claude-transcript' ? 'Telegram · 历史恢复' : 'Telegram'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-2.5 h-2.5" />
                            <span>博客工作台</span>
                          </span>
                        )}
                        {msg.ts ? <span className="font-mono-code">· {fmtTime(msg.ts)}</span> : null}
                      </div>
                    )}

                    {isUser ? (
                      <div className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed break-words">
                        {msg.text}
                      </div>
                    ) : (
                      <>
                        {msg.thinking && (
                          <details
                            className="p-2.5 rounded-xl text-xs"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <summary
                              className="cursor-pointer font-medium select-none"
                              style={{ color: 'var(--muted)' }}
                            >
                              💭 思考过程 (Thinking)
                            </summary>
                            <div
                              className="mt-1.5 whitespace-pre-wrap leading-relaxed font-mono-code text-[11px] max-h-56 overflow-y-auto lumen-scroll"
                              style={{ color: 'var(--muted)' }}
                            >
                              {msg.thinking}
                            </div>
                          </details>
                        )}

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
                            <ul className="mt-1.5 space-y-1 font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
                              {steps.map((st, sIdx) => (
                                <li key={sIdx} className="truncate">
                                  • {fmtStep(st)}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}

                        <div
                          className="lumen-prose lumen-prose-compact"
                          dangerouslySetInnerHTML={{
                            __html: parseMarkdown(msg.text || '(无文本输出)').html,
                          }}
                        />

                        {/* Assistant Footer Metadata */}
                        <div
                          className="pt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code"
                          style={{
                            borderTop: '1px solid var(--border)',
                            color: 'var(--muted)',
                          }}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {msg.provider && <span>{msg.provider}</span>}
                            {msg.model && <span>{msg.model}</span>}
                            {typeof msg.duration_s === 'number' && (
                              <span>耗时 {msg.duration_s}s</span>
                            )}
                            {msg.usage &&
                              (msg.usage.input_tokens > 0 || msg.usage.output_tokens > 0) && (
                                <span
                                  title={`输入 ${msg.usage.input_tokens || 0} / 输出 ${msg.usage.output_tokens || 0}${
                                    msg.usage.cache_read_tokens
                                      ? ` / 缓存命中 ${msg.usage.cache_read_tokens}`
                                      : ''
                                  }${
                                    typeof msg.usage.cost_usd === 'number'
                                      ? ` / 费用 $${msg.usage.cost_usd.toFixed(4)}`
                                      : ''
                                  }`}
                                >
                                  · ↑{(msg.usage.input_tokens || 0).toLocaleString()} ↓
                                  {(msg.usage.output_tokens || 0).toLocaleString()}
                                  {msg.usage.cache_read_tokens > 0 && msg.usage.input_tokens > 0
                                    ? ` (缓存 ${Math.round(
                                        (msg.usage.cache_read_tokens /
                                          (msg.usage.input_tokens + msg.usage.cache_read_tokens)) *
                                          100
                                      )}%)`
                                    : ''}
                                </span>
                              )}
                            {msg.status && msg.status !== 'ok' && (
                              <span
                                className="px-1.5 py-0.2 rounded text-[10px]"
                                style={{
                                  background: 'rgba(245,158,11,0.16)',
                                  color: '#D97706',
                                }}
                              >
                                {msg.status}
                              </span>
                            )}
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
                              style={{ color: 'var(--accent)' }}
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

            {/* LIVE STREAMING BUBBLE (works for both Blog & Telegram turns in real time!) */}
            {liveRun && (
              <div className="flex items-start gap-2 justify-start">
                <div
                  className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center mt-0.5"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                </div>
                <div
                  className="rounded-2xl px-3.5 sm:px-5 py-2.5 sm:py-3.5 space-y-2 flex-1 min-w-0 max-w-[calc(100%-2.25rem)]"
                  style={{
                    background: 'var(--surface-solid)',
                    border: '1px solid var(--accent)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--accent)' }}>
                      {liveRun.channel === 'telegram' ? (
                        <Smartphone className="w-3 h-3" />
                      ) : (
                        <Globe className="w-3 h-3" />
                      )}
                      <span>
                        {liveRun.channel === 'telegram' ? 'Telegram 实时同步生成中' : 'Claude 实时执行中'}
                      </span>
                    </span>
                    <span className="font-mono-code" style={{ color: 'var(--muted)' }}>
                      {liveRun.elapsed_s ? `${liveRun.elapsed_s}s` : '启动中...'}
                    </span>
                  </div>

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

                  {liveRun.thinking && (
                    <details
                      className="p-2 rounded-xl text-[11px]"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <summary className="cursor-pointer font-medium select-none" style={{ color: 'var(--muted)' }}>
                        💭 思考中...
                      </summary>
                      <div
                        className="mt-1 whitespace-pre-wrap font-mono-code max-h-40 overflow-y-auto lumen-scroll"
                        style={{ color: 'var(--muted)' }}
                      >
                        {liveRun.thinking}
                      </div>
                    </details>
                  )}

                  {liveRun.content ? (
                    <div
                      className="lumen-prose lumen-prose-compact"
                      dangerouslySetInnerHTML={{
                        __html: parseMarkdown(liveRun.content).html,
                      }}
                    />
                  ) : (
                    <div className="flex items-center gap-2 text-xs py-1" style={{ color: 'var(--muted)' }}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>等待 Claude 输出内容...</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>
        )}
      </div>

      {/* CENTERED AIRY COMPOSER DOCK (matches AiLabView composer identically) */}
      <div
        className="shrink-0 px-3 sm:px-5 pt-1.5 pb-1.5 sm:pb-2"
        style={{
          borderTop: '1px solid var(--border)',
          background: 'var(--surface-subtle)',
        }}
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
            style={{
              background: 'var(--surface-solid)',
              border: '1px solid var(--border-strong)',
            }}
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
              disabled={!configInfo.configured || isRunning}
              className="p-2 rounded-xl transition hover:opacity-85 cursor-pointer disabled:opacity-40 shrink-0"
              style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
              title="上传图片或截图（也支持直接 Ctrl+V 粘贴）供远程 Claude 识图排障"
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
                configInfo.configured
                  ? `向「${activeProject}」发消息（Enter 发送 · Ctrl+V 贴图）`
                  : '请先点击右上角「配置」接入 Claude Bridge...'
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
                style={{ background: 'var(--accent)' }}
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
                onClick={() => setConfigDrawerOpen(true)}
                className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                style={{ color: sseStatus === 'connected' ? '#10B981' : 'var(--muted)' }}
              >
                {sseStatus === 'connected' ? (
                  <Wifi className="w-3 h-3" />
                ) : (
                  <WifiOff className="w-3 h-3" />
                )}
                <span>{statusLabel}</span>
              </button>
              <span className="inline-flex items-center gap-1">
                <span>·</span>
                <span>{hasHistory ? '续接记忆 (--continue)' : '新会话'}</span>
              </span>
              {activeProjectMeta?.cwd && (
                <span className="hidden sm:inline font-mono-code opacity-80 truncate max-w-[240px]">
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
              {activeProjectMeta?.notes_bytes > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setNotesDraft(notesContent);
                    setNotesDrawerOpen(true);
                  }}
                  className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  <FileText className="w-3 h-3" />
                  <span>笔记 {fmtBytes(activeProjectMeta.notes_bytes)}</span>
                </button>
              )}
              <span>{configInfo.mirrorToTg ? '🌐 ⇄ 📱 双向镜像' : '🌐 仅网页'}</span>
              {remoteState?.server?.mem_available_mb ? (
                <span className="hidden md:inline font-mono-code opacity-75">
                  · 可用内存 {remoteState.server.mem_available_mb} MB
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* PORTALED SLIDE-OVER DRAWER 1: SHARED PROGRESS NOTES (notes/<proj>.md) */}
      {notesDrawerOpen &&
        portalRoot &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex justify-end bg-black/30 backdrop-blur-[2px]"
            onClick={() => setNotesDrawerOpen(false)}
          >
            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[480px] h-full flex flex-col shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                borderLeft: '1px solid var(--border-strong)',
              }}
            >
              <div
                className="shrink-0 px-5 py-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-bold flex items-center gap-1.5 truncate">
                    <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                    <span>共享进度笔记 · {activeProject}</span>
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    与 Telegram 共用 notes/{activeProject}.md，新会话首轮自动注入记忆
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotesDrawerOpen(false)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div
                className="shrink-0 px-5 py-2.5 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-subtle)' }}
              >
                <div
                  className="inline-flex items-center p-0.5 rounded-full"
                  style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
                >
                  <button
                    type="button"
                    onClick={() => setNotesTab('preview')}
                    className="px-3 py-1 rounded-full font-semibold inline-flex items-center gap-1 cursor-pointer"
                    style={
                      notesTab === 'preview'
                        ? { background: 'var(--accent)', color: '#FFFFFF' }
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
                        ? { background: 'var(--accent)', color: '#FFFFFF' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Markdown 编辑</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono-code text-[11px]" style={{ color: 'var(--muted)' }}>
                    {fmtBytes(new Blob([notesDraft]).size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(notesDraft, '进度笔记已复制')}
                    className="p-1.5 rounded-lg cursor-pointer"
                    style={{ background: 'var(--surface-solid)' }}
                    title="复制笔记全文"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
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
                      className="py-12 text-center rounded-2xl space-y-2"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      <FileText className="w-6 h-6 mx-auto opacity-50" />
                      <div>当前项目尚无进度笔记</div>
                      <button
                        type="button"
                        onClick={() => setNotesTab('edit')}
                        className="font-semibold cursor-pointer hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        点击开始编写 →
                      </button>
                    </div>
                  )
                ) : (
                  <textarea
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="# 项目进度笔记&#10;- 当前目标&#10;- 关键路径与注意事项..."
                    className="w-full h-full min-h-[380px] p-3 rounded-2xl font-mono-code text-xs leading-relaxed focus:outline-none resize-none"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border-strong)',
                      color: 'var(--fg)',
                    }}
                  />
                )}
              </div>

              <div
                className="shrink-0 px-5 py-3 flex items-center justify-between gap-2"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <button
                  type="button"
                  onClick={() => loadHistory(activeProject)}
                  className="px-3 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>从服务器重载</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveNotes}
                  disabled={savingNotes || notesDraft === notesContent}
                  className="px-4 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  style={{ background: 'var(--accent)' }}
                >
                  {savingNotes ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>保存并同步到 Telegram</span>
                </button>
              </div>
            </aside>
          </div>,
          portalRoot
        )}

      {/* PORTALED SLIDE-OVER DRAWER 2: BRIDGE & UI CONFIGURATION */}
      {configDrawerOpen &&
        portalRoot &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex justify-end bg-black/30 backdrop-blur-[2px]"
            onClick={() => setConfigDrawerOpen(false)}
          >
            <aside
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] h-full flex flex-col shadow-2xl overflow-hidden text-xs"
              style={{
                background: 'var(--surface-solid)',
                color: 'var(--fg)',
                borderLeft: '1px solid var(--border-strong)',
              }}
            >
              <div
                className="shrink-0 px-5 py-4 flex items-center justify-between gap-2"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <Settings2 className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>Claude 机器人桥接与 UI 配置</span>
                  </h3>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    令牌仅保存在博客服务端，浏览器零明文暴露
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfigDrawerOpen(false)}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto lumen-scroll p-5 space-y-5">
                {/* 1. Connection Settings */}
                <div className="space-y-3">
                  <div className="font-bold flex items-center justify-between">
                    <span>服务端 Bridge 连接</span>
                    <span
                      className="text-[10px] px-2 py-0.5 rounded-full font-mono-code"
                      style={{
                        background:
                          sseStatus === 'connected'
                            ? 'rgba(16,185,129,0.14)'
                            : 'var(--surface-subtle)',
                        color: sseStatus === 'connected' ? '#10B981' : 'var(--muted)',
                      }}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                      Bridge 接口地址（HTTPS 反向代理前缀）
                    </label>
                    <input
                      value={cfgUrlInput}
                      onChange={(e) => setCfgUrlInput(e.target.value)}
                      placeholder="https://your-domain.example.com/_claude_bridge"
                      className="w-full px-3 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                        Bearer 访问令牌（留空保持当前已存令牌）
                      </label>
                      {configInfo.hasToken && (
                        <span className="text-[10px] font-mono-code" style={{ color: '#10B981' }}>
                          已配置 {configInfo.tokenPreview}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showCfgToken ? 'text' : 'password'}
                        value={cfgTokenInput}
                        onChange={(e) => setCfgTokenInput(e.target.value)}
                        placeholder={
                          configInfo.hasToken
                            ? '留空则沿用服务端已有令牌...'
                            : '粘贴服务器 /etc/claude-telegram.env 中的 BRIDGE_TOKEN'
                        }
                        className="w-full pl-3 pr-9 py-2 rounded-xl font-mono-code text-xs focus:outline-none"
                        style={{
                          background: 'var(--surface-subtle)',
                          border: '1px solid var(--border-strong)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowCfgToken((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-65 hover:opacity-100 cursor-pointer"
                      >
                        {showCfgToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <label
                    className="p-3 rounded-2xl flex items-center justify-between gap-2 cursor-pointer select-none"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <div>
                      <div className="font-semibold">默认双向镜像到 Telegram</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                        在博客发送对话时自动抄送至绑定 Telegram 会话
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={cfgMirrorInput}
                      onChange={(e) => setCfgMirrorInput(e.target.checked)}
                      className="accent-[var(--accent)] w-4 h-4 shrink-0"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestBridge}
                      disabled={testingConn}
                      className="flex-1 py-2 rounded-xl font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{
                        background: 'var(--surface-subtle)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      {testingConn ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Activity className="w-3.5 h-3.5" />
                      )}
                      <span>测试连通</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveBridgeConfig}
                      disabled={savingCfg}
                      className="flex-1 py-2 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{ background: 'var(--accent)' }}
                    >
                      {savingCfg ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>保存至服务端</span>
                    </button>
                  </div>

                  {testResult && (
                    <div
                      className="p-3 rounded-2xl text-[11px] space-y-1"
                      style={{
                        background: testResult.ok
                          ? 'rgba(16,185,129,0.10)'
                          : 'rgba(239,68,68,0.10)',
                        border: `1px solid ${
                          testResult.ok ? 'rgba(16,185,129,0.28)' : 'rgba(239,68,68,0.28)'
                        }`,
                      }}
                    >
                      <div
                        className="font-bold flex items-center gap-1.5"
                        style={{ color: testResult.ok ? '#10B981' : '#EF4444' }}
                      >
                        {testResult.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {testResult.ok
                            ? `连通正常 · ${testResult.ms}ms`
                            : testResult.error || '连接失败'}
                        </span>
                      </div>
                      {testResult.ok && testResult.state && (
                        <div className="font-mono-code" style={{ color: 'var(--muted)' }}>
                          项目 {testResult.state.projects?.length || 0} 个 · 当前 {testResult.state.current_project} ·{' '}
                          {testResult.state.current_provider}/{testResult.state.current_model}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. UI Display Preferences */}
                <div
                  className="pt-4 space-y-2.5"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <div className="font-bold">界面显示与交互配置</div>
                  {[
                    {
                      key: 'showChannelBadge',
                      title: '显示消息通道徽章',
                      desc: '在每条消息顶部区分 📱 Telegram 与 🌐 博客工作台来源',
                    },
                    {
                      key: 'expandToolsByDefault',
                      title: '默认展开工具调用步骤',
                      desc: '自动展开 Claude Code 的 Read / Edit / Bash 执行轨迹',
                    },
                    {
                      key: 'autoScroll',
                      title: '流式输出自动跟随滚动',
                      desc: '接收 Telegram 或博客实时回复时自动滚动至底部',
                    },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="p-3 rounded-2xl flex items-center justify-between gap-2 cursor-pointer select-none"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <div>
                        <div className="font-semibold">{item.title}</div>
                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                          {item.desc}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(uiPrefs[item.key])}
                        onChange={(e) =>
                          setUiPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="accent-[var(--accent)] w-4 h-4 shrink-0"
                      />
                    </label>
                  ))}
                </div>

                {/* 3. Live Dual-Channel Diagnostics Card */}
                {remoteState && (
                  <div
                    className="pt-4 space-y-2"
                    style={{ borderTop: '1px solid var(--border)' }}
                  >
                    <div className="font-bold">实时运行态与共享记忆</div>
                    <div
                      className="p-3 rounded-2xl space-y-1.5 text-[11px] font-mono-code"
                      style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                    >
                      <div className="flex justify-between gap-2">
                        <span>绑定 Telegram Chat</span>
                        <span style={{ color: 'var(--fg)' }}>{remoteState.chat_id || '-'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>当前项目路径</span>
                        <span className="truncate max-w-[210px]" style={{ color: 'var(--fg)' }}>
                          {activeProjectMeta?.cwd || '-'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>记忆共享模式</span>
                        <span style={{ color: '#10B981' }}>--continue + notes + SSE</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span>服务器可用内存</span>
                        <span style={{ color: 'var(--fg)' }}>
                          {remoteState.server?.mem_available_mb ?? '-'} MB（并发上限{' '}
                          {remoteState.server?.max_parallel ?? '-'}）
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>,
          portalRoot
        )}
    </div>
  );
}
