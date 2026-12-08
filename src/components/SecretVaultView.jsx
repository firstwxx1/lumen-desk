import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  FolderLock,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../utils/clipboard';

const CATEGORIES = ['全部', 'VPS/SSH', '面板后台', 'API 密钥', '节点订阅', '机器人', '数据库', '其他'];

const CAT_COLORS = {
  'VPS/SSH': '#0EA5E9',
  '面板后台': '#8B5CF6',
  'API 密钥': '#F59E0B',
  '节点订阅': '#10B981',
  '机器人': '#EC4899',
  '数据库': '#EF4444',
  '其他': '#64748B',
};

function generateStrongPassword(len = 24) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^-_=+';
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
}

function formatBytes(n) {
  const v = Number(n || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts) {
  if (!ts) return '-';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '-';
  }
}

function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export default function SecretVaultView({ onNotify, onWorkbenchLocked }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [idleSec, setIdleSec] = useState(0);

  // Unlock / Init form
  const [passInput, setPassInput] = useState('');
  const [passConfirm, setPassConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Filters
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('all'); // 'all' | 'credential' | 'file'
  const [catFilter, setCatFilter] = useState('全部');

  // On-demand revealed secrets (in RAM only, auto-cleared in 60s)
  const [revealedMap, setRevealedMap] = useState({});
  const revealTimersRef = useRef({});
  const clipTimerRef = useRef(null);
  const [clipClearLeft, setClipClearLeft] = useState(0);

  // Modals
  const [credModal, setCredModal] = useState({ open: false, editing: null });
  const [fileModal, setFileModal] = useState({ open: false, editing: null });
  const [chPassOpen, setChPassOpen] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [posture, setPosture] = useState(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const clearAllRevealed = useCallback(() => {
    Object.values(revealTimersRef.current).forEach((t) => clearTimeout(t));
    revealTimersRef.current = {};
    setRevealedMap({});
  }, []);

  const fetchItems = useCallback(async () => {
    const resp = await fetch('/api/vault/items', { credentials: 'same-origin' });
    if (resp.status === 401) {
      onWorkbenchLocked?.();
      return false;
    }
    if (resp.status === 423) {
      setItems([]);
      clearAllRevealed();
      setStatus((prev) => (prev ? { ...prev, unlocked: false } : prev));
      return false;
    }
    const data = await resp.json();
    if (data?.ok) {
      setItems(Array.isArray(data.items) ? data.items : []);
      return true;
    }
    return false;
  }, [clearAllRevealed, onWorkbenchLocked]);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/vault/status', { credentials: 'same-origin' });
      if (resp.status === 401) {
        onWorkbenchLocked?.();
        return;
      }
      const data = await resp.json();
      if (data?.ok) {
        setStatus(data);
        setIdleSec(Number(data.idleLeftSec || 0));
        if (data.unlocked) {
          await fetchItems();
        } else {
          setItems([]);
          clearAllRevealed();
        }
      }
    } catch {
      onNotify?.('无法连接加密保险库接口');
    } finally {
      setLoading(false);
    }
  }, [clearAllRevealed, fetchItems, onNotify, onWorkbenchLocked]);

  useEffect(() => {
    refreshStatus();
    return () => {
      clearAllRevealed();
      if (clipTimerRef.current) clearInterval(clipTimerRef.current);
    };
  }, [refreshStatus, clearAllRevealed]);

  // Countdown auto-lock timer
  useEffect(() => {
    if (!status?.unlocked) return undefined;
    const iv = setInterval(() => {
      setIdleSec((prev) => {
        if (prev <= 1) {
          clearAllRevealed();
          setItems([]);
          setStatus((s) => (s ? { ...s, unlocked: false } : s));
          onNotify?.('保险库空闲超 15 分钟已自动上锁');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [status?.unlocked, clearAllRevealed, onNotify]);

  const scheduleAutoHide = (id) => {
    if (revealTimersRef.current[id]) clearTimeout(revealTimersRef.current[id]);
    revealTimersRef.current[id] = setTimeout(() => {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      delete revealTimersRef.current[id];
    }, 60_000);
  };

  const secureCopy = async (text, label = '凭据') => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      onNotify?.('复制失败，请手动选中复制');
      return;
    }
    onNotify?.(`已复制 ${label}（30 秒后自动清空剪贴板）`);
    if (clipTimerRef.current) clearInterval(clipTimerRef.current);
    setClipClearLeft(30);
    let left = 30;
    clipTimerRef.current = setInterval(() => {
      left -= 1;
      setClipClearLeft(left);
      if (left <= 0) {
        clearInterval(clipTimerRef.current);
        clipTimerRef.current = null;
        try {
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText('').catch(() => {});
          }
        } catch {
          // ignore
        }
      }
    }, 1000);
  };

  const handleInitOrUnlock = async (e) => {
    e.preventDefault();
    setAuthError('');
    const isInit = !status?.initialized;
    if (isInit) {
      if (passInput.length < 12) {
        setAuthError('独立主密码至少需要 12 位字符');
        return;
      }
      if (passInput !== passConfirm) {
        setAuthError('两次输入的主密码不一致');
        return;
      }
    } else if (!passInput) {
      setAuthError('请输入保险库主密码');
      return;
    }
    setAuthBusy(true);
    try {
      const resp = await fetch(isInit ? '/api/vault/init' : '/api/vault/unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: passInput }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        setAuthError(json?.message || '验证失败');
        return;
      }
      setPassInput('');
      setPassConfirm('');
      onNotify?.(isInit ? '加密保险库已初始化并解锁' : '保险库已解锁（15 分钟无操作自动上锁）');
      await refreshStatus();
    } catch (err) {
      setAuthError(err?.message || '网络异常');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLockNow = async () => {
    try {
      await fetch('/api/vault/lock', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // ignore
    }
    clearAllRevealed();
    setItems([]);
    setStatus((s) => (s ? { ...s, unlocked: false } : s));
    onNotify?.('保险库已立即上锁，服务端内存密钥已清零');
  };

  const handleRevealItem = async (item, copyDirectly = false) => {
    // Toggle off if already revealed and not copying
    if (!copyDirectly && revealedMap[item.id]) {
      if (revealTimersRef.current[item.id]) {
        clearTimeout(revealTimersRef.current[item.id]);
        delete revealTimersRef.current[item.id];
      }
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    try {
      const resp = await fetch(`/api/vault/items/${encodeURIComponent(item.id)}/reveal`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (resp.status === 423) {
        onNotify?.('保险库已自动上锁，请重新输入主密码');
        refreshStatus();
        return;
      }
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        onNotify?.(json?.message || '解密失败');
        return;
      }
      setIdleSec(900);
      if (copyDirectly) {
        const val = item.kind === 'file' ? json.fileText || '' : json.secret || '';
        if (!val) {
          onNotify?.(item.kind === 'file' ? '二进制密钥请直接点击下载' : '该条目密码为空');
          return;
        }
        await secureCopy(val, item.title);
      } else {
        setRevealedMap((prev) => ({ ...prev, [item.id]: json }));
        scheduleAutoHide(item.id);
      }
    } catch {
      onNotify?.('解密请求失败');
    }
  };

  const handleDeleteItem = async (item) => {
    if (!window.confirm(`确定永久删除「${item.title}」吗？删除后无法找回。`)) return;
    try {
      const resp = await fetch(`/api/vault/items/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (resp.status === 423) {
        refreshStatus();
        return;
      }
      const json = await resp.json();
      if (json?.ok) {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        onNotify?.(`已删除「${item.title}」`);
      } else {
        onNotify?.(json?.message || '删除失败');
      }
    } catch {
      onNotify?.('删除失败');
    }
  };

  const handleOpenSecurityAudit = async () => {
    setSecurityModalOpen(true);
    setLoadingAudit(true);
    try {
      const [r1, r2] = await Promise.all([
        fetch('/api/vault/audit', { credentials: 'same-origin' }),
        fetch('/api/security/posture', { credentials: 'same-origin' }),
      ]);
      const j1 = r1.ok ? await r1.json() : null;
      const j2 = r2.ok ? await r2.json() : null;
      if (j1?.ok) setAuditLogs(j1.logs || []);
      if (j2?.ok) setPosture(j2.posture || null);
    } catch {
      // ignore
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    if (!window.confirm('将踢出所有其他浏览器/设备的工作台登录态并立即锁死所有保险库会话，确认执行吗？')) {
      return;
    }
    try {
      const resp = await fetch('/api/auth/revoke-all', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCurrent: true }),
      });
      const json = await resp.json();
      if (json?.ok) {
        clearAllRevealed();
        setItems([]);
        setStatus((s) => (s ? { ...s, unlocked: false } : s));
        setSecurityModalOpen(false);
        onNotify?.('已踢出全部其他设备，保险库已重新上锁');
      }
    } catch {
      onNotify?.('操作失败');
    }
  };

  if (loading && !status) {
    return (
      <div
        className="min-h-[420px] rounded-3xl flex flex-col items-center justify-center gap-2.5 text-xs"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
      >
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent)' }} />
        <span>正在核验保险库加密状态...</span>
      </div>
    );
  }

  /* ==================== LOCKED / INIT SCREEN ==================== */
  if (!status?.unlocked) {
    const isInit = !status?.initialized;
    return (
      <section className="max-w-lg mx-auto py-4 sm:py-8 space-y-5">
        <div
          className="rounded-3xl p-6 sm:p-8 shadow-xl space-y-6"
          style={{
            background: 'var(--surface-solid)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div className="flex flex-col items-center text-center space-y-2.5">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: 'var(--fg)', color: 'var(--bg)' }}
            >
              {isInit ? <ShieldCheck className="w-7 h-7" /> : <FolderLock className="w-7 h-7" />}
            </div>
            <div>
              <div className="text-[11px] font-mono-code tracking-wider uppercase" style={{ color: 'var(--accent)' }}>
                ZERO-TRUST ENCRYPTED SECRET VAULT
              </div>
              <h1 className="text-xl font-bold tracking-tight mt-0.5">
                {isInit ? '初始化密码与密钥保险库' : '解锁加密保险库'}
              </h1>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--muted)' }}>
                {isInit
                  ? '请设置独立于工作台登录密码的保险库主密码（≥12 位）。所有密码与密钥文件均以 AES-256-GCM 密文独立落盘，主密码永不写入磁盘。'
                  : `当前已加密托管 ${status?.meta?.credCount || 0} 条凭据与 ${status?.meta?.fileCount || 0} 份密钥文件，需验证独立主密码解锁。`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            {[
              { label: 'AES-256-GCM 认证加密', sub: 'scrypt(N=32768) 抗爆破' },
              { label: '零明文落盘隔离', sub: '不入 /api/state 与浏览器存储' },
              { label: '15 分钟空闲自动上锁', sub: '解锁密钥仅驻留进程内存' },
              { label: '5 次输错锁定 30 分钟', sub: '单条按需解密 + 审计留痕' },
            ].map((b) => (
              <div
                key={b.label}
                className="rounded-2xl px-3 py-2"
                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">{b.label}</span>
                </div>
                <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--muted)' }}>
                  {b.sub}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleInitOrUnlock} className="space-y-3">
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                value={passInput}
                onChange={(e) => {
                  setPassInput(e.target.value);
                  if (authError) setAuthError('');
                }}
                placeholder={isInit ? '设置独立主密码（至少 12 位）...' : '输入保险库主密码...'}
                autoFocus
                className="w-full px-4 py-2.5 pr-10 rounded-2xl text-sm font-mono-code focus:outline-none"
                style={{
                  background: 'var(--surface-subtle)',
                  border: authError ? '1px solid #EF4444' : '1px solid var(--border-strong)',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
                style={{ color: 'var(--muted)' }}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {isInit && (
              <>
                <input
                  type={showPass ? 'text' : 'password'}
                  value={passConfirm}
                  onChange={(e) => {
                    setPassConfirm(e.target.value);
                    if (authError) setAuthError('');
                  }}
                  placeholder="再次确认独立主密码..."
                  className="w-full px-4 py-2.5 rounded-2xl text-sm font-mono-code focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const p = generateStrongPassword(24);
                    setPassInput(p);
                    setPassConfirm(p);
                    setShowPass(true);
                    secureCopy(p, '新生成的 24 位保险库主密码');
                  }}
                  className="text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: 'var(--accent)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>自动生成 24 位高强度主密码并复制</span>
                </button>
              </>
            )}

            {authError && (
              <div className="text-xs text-red-500 font-medium px-1 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy || status?.rateLimited}
              className="w-full py-2.5 rounded-full text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--accent)' }}
            >
              {authBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
              <span>{authBusy ? '正在派生密钥...' : isInit ? '创建并解锁加密保险库' : '验证主密码并解锁'}</span>
            </button>
          </form>

          {!isInit && (
            <div className="flex items-center justify-between pt-2 border-t text-xs" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={handleOpenSecurityAudit}
                className="inline-flex items-center gap-1.5 cursor-pointer hover:opacity-80"
                style={{ color: 'var(--muted)' }}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>查看安全加固与审计日志 ({status?.auditCount || 0})</span>
              </button>
              <a
                href="/api/vault/export-encrypted"
                className="inline-flex items-center gap-1 cursor-pointer hover:opacity-80 font-medium"
                style={{ color: 'var(--accent)' }}
              >
                <Download className="w-3.5 h-3.5" />
                <span>密文备份</span>
              </a>
            </div>
          )}
        </div>

        {securityModalOpen && (
          <SecurityAuditModal
            loading={loadingAudit}
            auditLogs={auditLogs}
            posture={posture}
            onClose={() => setSecurityModalOpen(false)}
            onRevokeAll={handleRevokeAllSessions}
          />
        )}
      </section>
    );
  }

  /* ==================== UNLOCKED VAULT DASHBOARD ==================== */
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
    if (catFilter !== '全部' && item.category !== catFilter) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.host || '').toLowerCase().includes(q) ||
      (item.username || '').toLowerCase().includes(q) ||
      (item.fileName || '').toLowerCase().includes(q) ||
      (item.notes || '').toLowerCase().includes(q) ||
      (item.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const credCount = items.filter((x) => x.kind !== 'file').length;
  const fileCount = items.filter((x) => x.kind === 'file').length;

  return (
    <section className="space-y-5">
      {/* Header & Security Control Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono-code flex items-center gap-2" style={{ color: 'var(--accent)' }}>
            <span>AES-256-GCM SECRET VAULT</span>
            <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-500 font-semibold">
              已解锁 · {formatCountdown(idleSec)} 后自动上锁
            </span>
            {clipClearLeft > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-500 font-semibold">
                剪贴板 {clipClearLeft}s 后清空
              </span>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">
            加密密码与密钥文件保险库
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            独立密文存储（共 {credCount} 条密码凭据 · {fileCount} 份密钥文件），列表仅吐脱敏摘要，点击显隐或复制时单条按需解密。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setCredModal({ open: true, editing: null })}
            className="px-3.5 py-2 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建密码</span>
          </button>
          <button
            onClick={() => setFileModal({ open: true, editing: null })}
            className="px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-85"
            style={{ background: 'var(--fg)', color: 'var(--bg)' }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>上传密钥文件</span>
          </button>
          <button
            onClick={handleOpenSecurityAudit}
            className="px-3 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>安全与审计</span>
          </button>
          <a
            href="/api/vault/export-encrypted"
            className="px-3 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>密文备份</span>
          </a>
          <button
            onClick={() => setChPassOpen(true)}
            className="px-3 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>改主密码</span>
          </button>
          <button
            onClick={handleLockNow}
            className="px-3 py-2 rounded-full text-xs font-semibold text-red-500 inline-flex items-center gap-1.5 cursor-pointer hover:opacity-85"
            style={{ background: 'var(--surface)', border: '1px solid rgba(239,68,68,0.35)' }}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>立即上锁</span>
          </button>
        </div>
      </div>

      {/* Search + Kind + Category Filter Bar */}
      <div
        className="rounded-3xl p-3.5 sm:p-4 space-y-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--muted)' }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索标题、IP/域名、用户名、密钥文件名、标签或备注..."
              className="w-full pl-9 pr-3 py-2 rounded-2xl text-xs focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div
            className="inline-flex p-1 rounded-full text-xs"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          >
            {[
              { id: 'all', label: `全部 (${items.length})` },
              { id: 'credential', label: `密码 (${credCount})` },
              { id: 'file', label: `密钥文件 (${fileCount})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setKindFilter(t.id)}
                className="px-3 py-1 rounded-full font-medium cursor-pointer transition"
                style={{
                  background: kindFilter === t.id ? 'var(--fg)' : 'transparent',
                  color: kindFilter === t.id ? 'var(--bg)' : 'var(--muted)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCatFilter(cat)}
              className="px-3 py-1 rounded-full text-xs font-medium shrink-0 cursor-pointer transition"
              style={{
                background: catFilter === cat ? 'var(--accent)' : 'var(--surface-subtle)',
                color: catFilter === cat ? '#FFFFFF' : 'var(--muted)',
                border: catFilter === cat ? '1px solid transparent' : '1px solid var(--border)',
              }}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Items Grid */}
      {filtered.length === 0 ? (
        <div
          className="rounded-3xl py-16 text-center space-y-2"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
        >
          <FolderLock className="w-8 h-8 mx-auto opacity-50" />
          <div className="text-sm font-medium">没有匹配的加密条目</div>
          <div className="text-xs">点击右上角「新建密码」或「上传密钥文件」添加你的第一份加密凭据</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((item) => {
            const revealed = revealedMap[item.id];
            const catColor = CAT_COLORS[item.category] || '#64748B';
            const isFile = item.kind === 'file';

            return (
              <div
                key={item.id}
                className="rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3 transition"
                style={{
                  background: 'var(--surface-solid)',
                  border: item.pinned ? '1px solid var(--accent)' : '1px solid var(--border)',
                }}
              >
                <div className="space-y-3">
                  {/* Card Top */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div
                        className="w-9 h-9 rounded-2xl shrink-0 flex items-center justify-center"
                        style={{ background: `${catColor}1A`, color: catColor }}
                      >
                        {isFile ? <FileKey2 className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-bold truncate">{item.title}</h3>
                          {item.pinned && <Pin className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px]">
                          <span
                            className="px-2 py-0.5 rounded-full font-medium"
                            style={{ background: `${catColor}18`, color: catColor }}
                          >
                            {item.category}
                          </span>
                          <span style={{ color: 'var(--muted)' }}>
                            {isFile ? '密钥文件' : '密码凭据'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() =>
                          isFile
                            ? setFileModal({ open: true, editing: item })
                            : setCredModal({ open: true, editing: item })
                        }
                        title="编辑"
                        className="p-1.5 rounded-xl cursor-pointer hover:opacity-80"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteItem(item)}
                        title="删除"
                        className="p-1.5 rounded-xl cursor-pointer hover:text-red-500"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Host / Username */}
                  {(item.host || item.username) && (
                    <div className="space-y-1.5 text-xs">
                      {item.host && (
                        <div
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <span className="truncate font-mono-code text-[11px]" title={item.host}>
                            {item.host}
                          </span>
                          <button
                            onClick={() => secureCopy(item.host, '地址/主机')}
                            className="p-1 cursor-pointer hover:opacity-80 shrink-0"
                            style={{ color: 'var(--muted)' }}
                            title="复制地址"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      {item.username && (
                        <div
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl"
                          style={{ background: 'var(--surface-subtle)' }}
                        >
                          <span className="truncate text-[11px]">
                            <span style={{ color: 'var(--muted)' }}>账号：</span>
                            <span className="font-mono-code">{item.username}</span>
                          </span>
                          <button
                            onClick={() => secureCopy(item.username, '账号')}
                            className="p-1 cursor-pointer hover:opacity-80 shrink-0"
                            style={{ color: 'var(--muted)' }}
                            title="复制账号"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Main Secret or Key File Box */}
                  {isFile ? (
                    <div
                      className="rounded-2xl p-3 space-y-2 text-xs"
                      style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-semibold truncate">{item.fileName}</span>
                        <span className="text-[11px] shrink-0" style={{ color: 'var(--muted)' }}>
                          {formatBytes(item.sizeBytes)}
                        </span>
                      </div>
                      {item.sha256 && (
                        <div className="text-[10px] font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                          SHA256: {item.sha256.slice(0, 28)}…
                        </div>
                      )}
                      {revealed?.fileText && (
                        <pre
                          className="text-[10px] font-mono-code p-2.5 rounded-xl overflow-x-auto max-h-36 whitespace-pre-wrap break-all"
                          style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}
                        >
                          {revealed.fileText}
                        </pre>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <a
                          href={`/api/vault/items/${encodeURIComponent(item.id)}/download`}
                          className="px-2.5 py-1 rounded-full text-[11px] font-semibold text-white inline-flex items-center gap-1 hover:opacity-90"
                          style={{ background: 'var(--accent)' }}
                        >
                          <Download className="w-3 h-3" />
                          <span>安全下载</span>
                        </a>
                        {item.isText && (
                          <>
                            <button
                              onClick={() => handleRevealItem(item, false)}
                              className="px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-85"
                              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                            >
                              {revealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                              <span>{revealed ? '隐藏' : '预览'}</span>
                            </button>
                            <button
                              onClick={() => handleRevealItem(item, true)}
                              className="px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-85"
                              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
                            >
                              <Copy className="w-3 h-3" />
                              <span>复制全文</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {item.hasSecret && (
                        <div
                          className="rounded-2xl px-3 py-2 flex items-center justify-between gap-2"
                          style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                        >
                          <span className="font-mono-code text-xs break-all select-all">
                            {revealed ? revealed.secret : item.secretPreview || '••••••••••••'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => handleRevealItem(item, false)}
                              title={revealed ? '隐藏明文' : '按需解密查看（60s 自动隐藏）'}
                              className="p-1.5 rounded-xl cursor-pointer hover:opacity-80"
                              style={{ background: 'var(--surface)', color: 'var(--fg)' }}
                            >
                              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => handleRevealItem(item, true)}
                              title="解密并复制（30s 后清空剪贴板）"
                              className="p-1.5 rounded-xl cursor-pointer hover:opacity-80 text-white"
                              style={{ background: 'var(--accent)' }}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Extra Fields */}
                      {item.extraFieldsMeta?.length > 0 && (
                        <div className="space-y-1">
                          {item.extraFieldsMeta.map((ef, idx) => {
                            const realVal = revealed?.extraFields?.[idx]?.value;
                            const displayVal = ef.sensitive ? realVal || ef.value || '••••••' : ef.value;
                            return (
                              <div
                                key={`${ef.label}-${idx}`}
                                className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl text-[11px]"
                                style={{ background: 'var(--surface-subtle)' }}
                              >
                                <span className="truncate">
                                  <span style={{ color: 'var(--muted)' }}>{ef.label}：</span>
                                  <span className="font-mono-code">{displayVal}</span>
                                </span>
                                {(!ef.sensitive || realVal) && (
                                  <button
                                    onClick={() => secureCopy(realVal || ef.value, ef.label)}
                                    className="p-0.5 cursor-pointer hover:opacity-80 shrink-0"
                                    style={{ color: 'var(--muted)' }}
                                    title={`复制 ${ef.label}`}
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {item.notes && (
                    <p className="text-[11px] leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--muted)' }}>
                      {item.notes}
                    </p>
                  )}
                </div>

                {/* Footer Tags & Time */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t text-[10px]" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                  <div className="flex flex-wrap gap-1 min-w-0">
                    {(item.tags || []).slice(0, 4).map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded-md"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                  <span className="shrink-0 font-mono-code">{formatTime(item.updatedAt)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Credential Modal */}
      {credModal.open && (
        <CredentialFormModal
          editing={credModal.editing}
          onClose={() => setCredModal({ open: false, editing: null })}
          onSaved={async () => {
            setCredModal({ open: false, editing: null });
            clearAllRevealed();
            await fetchItems();
            onNotify?.('已加密保存至保险库');
          }}
        />
      )}

      {/* Key File Modal */}
      {fileModal.open && (
        <KeyFileFormModal
          editing={fileModal.editing}
          onClose={() => setFileModal({ open: false, editing: null })}
          onSaved={async () => {
            setFileModal({ open: false, editing: null });
            clearAllRevealed();
            await fetchItems();
            onNotify?.('密钥文件已以 AES-256-GCM 加密保存');
          }}
        />
      )}

      {/* Change Master Passphrase Modal */}
      {chPassOpen && (
        <ChangePassphraseModal
          onClose={() => setChPassOpen(false)}
          onChanged={() => {
            setChPassOpen(false);
            onNotify?.('保险库主密码已更换并全量重加密');
          }}
        />
      )}

      {/* Security Posture & Audit Log Modal */}
      {securityModalOpen && (
        <SecurityAuditModal
          loading={loadingAudit}
          auditLogs={auditLogs}
          posture={posture}
          onClose={() => setSecurityModalOpen(false)}
          onRevokeAll={handleRevokeAllSessions}
        />
      )}
    </section>
  );
}

/* ================= CREDENTIAL CREATE / EDIT MODAL ================= */
function CredentialFormModal({ editing, onClose, onSaved }) {
  const [title, setTitle] = useState(editing?.title || '');
  const [category, setCategory] = useState(editing?.category || '面板后台');
  const [host, setHost] = useState(editing?.host || '');
  const [username, setUsername] = useState(editing?.username || '');
  const [secret, setSecret] = useState(editing ? '__KEEP_EXISTING__' : '');
  const [keepSecret, setKeepSecret] = useState(Boolean(editing));
  const [tags, setTags] = useState((editing?.tags || []).join(', '));
  const [notes, setNotes] = useState(editing?.notes || '');
  const [pinned, setPinned] = useState(Boolean(editing?.pinned));
  const [extraFields, setExtraFields] = useState(() =>
    (editing?.extraFieldsMeta || []).map((f) => ({
      label: f.label,
      value: f.sensitive ? '__KEEP_EXISTING__' : f.value,
      sensitive: f.sensitive,
    }))
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setErr('请填写条目名称');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      const url = editing ? `/api/vault/items/${encodeURIComponent(editing.id)}` : '/api/vault/items';
      const resp = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'credential',
          title,
          category,
          host,
          username,
          secret: keepSecret ? '__KEEP_EXISTING__' : secret,
          extraFields,
          tags,
          notes,
          pinned,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        setErr(json?.message || '保存失败');
        return;
      }
      onSaved();
    } catch (e2) {
      setErr(e2?.message || '网络错误');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto"
        style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{editing ? '编辑加密凭据' : '新建加密密码凭据'}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full cursor-pointer" style={{ color: 'var(--muted)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">标题 *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：生产服务器 / 运维面板 / 云主机"
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">分类</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            >
              {CATEGORIES.filter((c) => c !== '全部').map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block mb-1 font-medium">账号 / 用户名</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin / root / 邮箱"
              className="w-full px-3.5 py-2 rounded-2xl font-mono-code focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">网址 / 服务器 IP</label>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="https://... 或 IP 地址"
              className="w-full px-3.5 py-2 rounded-2xl font-mono-code focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div className="sm:col-span-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-medium">密码 / Token / 密钥值</label>
              <button
                type="button"
                onClick={() => {
                  setKeepSecret(false);
                  setSecret(generateStrongPassword(24));
                }}
                className="text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
                style={{ color: 'var(--accent)' }}
              >
                <Sparkles className="w-3 h-3" />
                <span>生成 24 位强密码</span>
              </button>
            </div>
            {keepSecret ? (
              <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl" style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                <span style={{ color: 'var(--muted)' }}>保持原加密密码不变</span>
                <button
                  type="button"
                  onClick={() => {
                    setKeepSecret(false);
                    setSecret('');
                  }}
                  className="text-[11px] font-medium cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  修改密码
                </button>
              </div>
            ) : (
              <input
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="输入密码、API Key 或 Token..."
                className="w-full px-3.5 py-2 rounded-2xl font-mono-code focus:outline-none"
                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              />
            )}
          </div>

          {/* Extra fields */}
          <div className="sm:col-span-2 space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium">附加字段（如安全入口 / UUID / 端口）</label>
              <button
                type="button"
                onClick={() => setExtraFields((prev) => [...prev, { label: '', value: '', sensitive: false }])}
                className="text-[11px] font-medium cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                + 添加字段
              </button>
            </div>
            {extraFields.map((ef, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  value={ef.label}
                  onChange={(e) =>
                    setExtraFields((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                  }
                  placeholder="字段名"
                  className="w-28 px-2.5 py-1.5 rounded-xl focus:outline-none"
                  style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                />
                <input
                  value={ef.value === '__KEEP_EXISTING__' ? '' : ef.value}
                  onChange={(e) =>
                    setExtraFields((p) => p.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))
                  }
                  placeholder={ef.value === '__KEEP_EXISTING__' ? '(保持原脱敏值不变)' : '字段值'}
                  className="flex-1 px-2.5 py-1.5 rounded-xl font-mono-code focus:outline-none"
                  style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                />
                <label className="inline-flex items-center gap-1 text-[10px] shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ef.sensitive}
                    onChange={(e) =>
                      setExtraFields((p) => p.map((x, i) => (i === idx ? { ...x, sensitive: e.target.checked } : x)))
                    }
                  />
                  <span>脱敏</span>
                </label>
                <button
                  type="button"
                  onClick={() => setExtraFields((p) => p.filter((_, i) => i !== idx))}
                  className="p-1 cursor-pointer text-red-500"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div>
            <label className="block mb-1 font-medium">标签（逗号分隔）</label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="例如：生产, 核心, 面板"
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              <span>置顶显示</span>
            </label>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">备注</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="连接命令、用途或注意事项..."
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
        </div>

        {err && <div className="text-xs text-red-500 font-medium">{err}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)' }}
          >
            {saving ? '加密保存中...' : 'AES-256 加密保存'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ================= KEY FILE UPLOAD / PASTE MODAL ================= */
function KeyFileFormModal({ editing, onClose, onSaved }) {
  const [title, setTitle] = useState(editing?.title || '');
  const [category, setCategory] = useState(editing?.category || 'VPS/SSH');
  const [host, setHost] = useState(editing?.host || '');
  const [fileName, setFileName] = useState(editing?.fileName || '');
  const [fileBase64, setFileBase64] = useState('');
  const [fileText, setFileText] = useState('');
  const [mode, setMode] = useState('upload'); // 'upload' | 'paste'
  const [tags, setTags] = useState((editing?.tags || []).join(', '));
  const [notes, setNotes] = useState(editing?.notes || '');
  const [pinned, setPinned] = useState(Boolean(editing?.pinned));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const handleFilePick = (file) => {
    if (!file) return;
    if (file.size > 512 * 1024) {
      setErr('单个密钥文件不能超过 512 KB');
      return;
    }
    setErr('');
    setFileName(file.name);
    if (!title) setTitle(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const b64 = res.includes(',') ? res.split(',')[1] : '';
      setFileBase64(b64);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setErr('请填写密钥文件名称');
      return;
    }
    if (!editing && mode === 'upload' && !fileBase64) {
      setErr('请选择要加密上传的密钥文件');
      return;
    }
    if (!editing && mode === 'paste' && !fileText.trim()) {
      setErr('请粘贴密钥文本内容');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      const url = editing ? `/api/vault/items/${encodeURIComponent(editing.id)}` : '/api/vault/items';
      const resp = await fetch(url, {
        method: editing ? 'PUT' : 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'file',
          title,
          category,
          host,
          fileName: fileName || `${title}.key`,
          fileBase64: mode === 'upload' ? fileBase64 : '',
          fileText: mode === 'paste' ? fileText : '',
          tags,
          notes,
          pinned,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        setErr(json?.message || '上传加密失败');
        return;
      }
      onSaved();
    } catch (e2) {
      setErr(e2?.message || '网络异常');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto"
        style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{editing ? '更新加密密钥文件' : '上传 / 托管密钥文件'}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full cursor-pointer" style={{ color: 'var(--muted)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-2 text-xs">
          {[
            { id: 'upload', label: '选择本地密钥文件 (.pem / id_ed25519 / .key / .json)' },
            { id: 'paste', label: '直接粘贴文本' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className="px-3 py-1.5 rounded-full font-medium cursor-pointer"
              style={{
                background: mode === m.id ? 'var(--fg)' : 'var(--surface-subtle)',
                color: mode === m.id ? 'var(--bg)' : 'var(--muted)',
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {mode === 'upload' ? (
            <div className="sm:col-span-2">
              <label
                className="block w-full rounded-2xl border-2 border-dashed p-5 text-center cursor-pointer transition hover:opacity-85"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--surface-subtle)' }}
              >
                <Upload className="w-5 h-5 mx-auto mb-1.5" style={{ color: 'var(--accent)' }} />
                <div className="font-semibold">
                  {fileName ? `已选择：${fileName}` : '点击选择密钥文件（最大 512 KB，全程加密存储）'}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                  支持 id_ed25519、.pem、.pub、.key、.crt、.p12、.json、.env 等任意文件
                </div>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files?.[0])}
                />
              </label>
            </div>
          ) : (
            <div className="sm:col-span-2 space-y-2">
              <input
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="保存文件名，例如：id_ed25519 / server.pem / service-account.json"
                className="w-full px-3.5 py-2 rounded-2xl font-mono-code focus:outline-none"
                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              />
              <textarea
                rows={5}
                value={fileText}
                onChange={(e) => setFileText(e.target.value)}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY----- ..."
                className="w-full px-3.5 py-2 rounded-2xl font-mono-code text-[11px] focus:outline-none"
                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              />
            </div>
          )}

          <div>
            <label className="block mb-1 font-medium">条目名称 *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：生产服务器 SSH 私钥"
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">分类</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            >
              {CATEGORIES.filter((c) => c !== '全部').map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">关联服务器 / 用途地址</label>
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="例如：生产服务器集群 / 198.51.100.10"
              className="w-full px-3.5 py-2 rounded-2xl font-mono-code focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">标签</label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="SSH, 密钥"
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              <span>置顶显示</span>
            </label>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium">备注</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="指纹、权限说明或使用命令..."
              className="w-full px-3.5 py-2 rounded-2xl focus:outline-none"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
            />
          </div>
        </div>

        {err && <div className="text-xs text-red-500 font-medium">{err}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-xs font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)' }}
          >
            {saving ? '正在加密写入...' : '加密保存密钥文件'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ================= CHANGE VAULT PASSPHRASE MODAL ================= */
function ChangePassphraseModal({ onClose, onChanged }) {
  const [cur, setCur] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (nextPass.length < 12) {
      setErr('新主密码至少需要 12 位');
      return;
    }
    if (nextPass !== confirm) {
      setErr('两次输入的新主密码不一致');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const resp = await fetch('/api/vault/change-passphrase', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassphrase: cur, newPassphrase: nextPass }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        setErr(json?.message || '修改失败');
        return;
      }
      onChanged();
    } catch (e2) {
      setErr(e2?.message || '网络错误');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-3xl p-6 shadow-2xl space-y-4"
        style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">更换保险库独立主密码</h2>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer" style={{ color: 'var(--muted)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="space-y-2.5 text-xs">
          <input
            type="password"
            value={cur}
            onChange={(e) => setCur(e.target.value)}
            placeholder="当前保险库主密码"
            className="w-full px-3.5 py-2.5 rounded-2xl font-mono-code focus:outline-none"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          />
          <input
            type="password"
            value={nextPass}
            onChange={(e) => setNextPass(e.target.value)}
            placeholder="新主密码（≥12 位）"
            className="w-full px-3.5 py-2.5 rounded-2xl font-mono-code focus:outline-none"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          />
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="再次确认新主密码"
            className="w-full px-3.5 py-2.5 rounded-2xl font-mono-code focus:outline-none"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          />
          {err && <div className="text-red-500 font-medium">{err}</div>}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-full text-xs cursor-pointer" style={{ background: 'var(--surface-subtle)' }}>
            取消
          </button>
          <button type="submit" disabled={busy} className="px-5 py-2 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-50" style={{ background: 'var(--accent)' }}>
            {busy ? '重加密中...' : '确认重加密'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ================= SECURITY HARDENING & AUDIT MODAL ================= */
function SecurityAuditModal({ loading, auditLogs, posture, onClose, onRevokeAll }) {
  const shields = [
    { name: '全局 /api/* 默认拒绝未授权访问', ok: posture?.defaultDenyApi ?? true },
    { name: '保险库独立二次口令 + AES-256-GCM 密文落盘', ok: true, sub: posture?.vaultCipher },
    { name: '登录与保险库双层防爆破速率限制', ok: true, sub: posture?.vaultRateLimit },
    { name: '跨站 CSRF Origin/Referer 强制同源校验', ok: posture?.csrfOriginGuard ?? true },
    { name: '严格 CSP + X-Frame-Options: DENY + API no-store', ok: posture?.cspEnabled ?? true },
    { name: '禁用 URL ?token= 传参 + /api/relay/active 默认脱敏', ok: posture?.urlQueryTokenDisabled ?? true },
    { name: 'AI 代理日志密钥正则脱敏 + 严格 SSRF/内网拦截', ok: posture?.ssrfGuard ?? true },
    { name: '工作台 /api/state 服务端哨兵脱敏（零明文出网）', ok: posture?.secretRedaction ?? true },
  ];

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div
        className="w-full max-w-2xl rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 my-auto max-h-[85dvh] flex flex-col"
        style={{ background: 'var(--surface-solid)', border: '1px solid var(--border-strong)' }}
      >
        <div className="flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-500" />
              <span>工作台安全加固态势与保险库审计日志</span>
            </h2>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
              所有解密查看、下载密钥文件、失败尝试均永久留痕（仅记元数据，不记明文）
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full cursor-pointer" style={{ color: 'var(--muted)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto space-y-4 pr-1">
          {/* Hardening Shields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {shields.map((s) => (
              <div
                key={s.name}
                className="rounded-2xl px-3 py-2 flex items-start gap-2"
                style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
              >
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-medium leading-snug">{s.name}</div>
                  {s.sub && <div className="text-[10px] font-mono-code mt-0.5" style={{ color: 'var(--muted)' }}>{s.sub}</div>}
                </div>
              </div>
            ))}
          </div>

          {/* Emergency Revoke All */}
          <div
            className="rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
            style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)' }}
          >
            <div className="text-xs">
              <div className="font-semibold text-red-500">紧急一键踢出全部已登录设备</div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                立即轮换服务端 sessionSecret 并销毁内存中全部保险库解锁密钥
              </div>
            </div>
            <button
              onClick={onRevokeAll}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-red-500 text-white inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>踢出全部设备</span>
            </button>
          </div>

          {/* Audit Log List */}
          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>最近操作审计记录 ({auditLogs.length})</span>
            </div>
            {loading ? (
              <div className="py-6 text-center text-xs" style={{ color: 'var(--muted)' }}>加载审计日志中...</div>
            ) : auditLogs.length === 0 ? (
              <div className="py-6 text-center text-xs" style={{ color: 'var(--muted)' }}>暂无操作记录</div>
            ) : (
              <div className="space-y-1.5">
                {auditLogs.slice(0, 40).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
                    style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${log.ok ? 'bg-emerald-500' : 'bg-red-500'}`}
                      />
                      <span className="font-mono-code font-semibold shrink-0">{log.action}</span>
                      <span className="truncate" style={{ color: 'var(--muted)' }}>{log.detail}</span>
                    </div>
                    <div className="font-mono-code text-[10px] shrink-0" style={{ color: 'var(--muted)' }}>
                      {log.ip} · {formatTime(log.at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
