import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, ShieldCheck } from 'lucide-react';

export default function LockScreen({ siteConfig, aura, onUnlocked }) {
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('请输入访问密码');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.ok) {
        setError(json?.message || '密码错误，请重试');
        return;
      }
      onUnlocked();
    } catch (err) {
      setError(err?.message || '无法连接服务端');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="lumen-root"
      data-aura={aura || 'porcelain'}
      className="min-h-[100dvh] relative flex items-center justify-center p-4 sm:p-6 overflow-hidden"
    >
      {/* Ambient Prism Background */}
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

      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-sm rounded-3xl p-5 sm:p-7 shadow-2xl space-y-5"
        style={{
          background: 'var(--surface-solid)',
          border: '1px solid var(--border-strong)',
          color: 'var(--fg)',
        }}
      >
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm"
            style={{ background: 'var(--fg)', color: 'var(--bg)' }}
          >
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">
              {siteConfig?.brand || 'Lumen Workbench'}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              私密云端工作台已开启访问密码保护
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <input
              type={showPass ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="输入解锁密码..."
              autoFocus
              className="w-full px-4 py-2.5 pr-10 rounded-2xl text-sm font-mono-code focus:outline-none"
              style={{
                background: 'var(--surface-subtle)',
                border: error ? '1px solid #EF4444' : '1px solid var(--border-strong)',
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
          {error && (
            <div className="text-xs text-red-500 px-1 font-medium">{error}</div>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2.5 rounded-full text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition hover:opacity-90 disabled:opacity-50"
          style={{ background: 'var(--accent)' }}
        >
          {submitting ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <ShieldCheck className="w-4 h-4" />
          )}
          <span>{submitting ? '正在验证...' : '解锁进入工作台'}</span>
        </button>

        <div
          className="text-[11px] text-center leading-relaxed"
          style={{ color: 'var(--muted)' }}
        >
          登录态通过 HttpOnly 签名 Cookie 保持 30 天，多端云同步与 24h 巡检数据均受保护。
        </div>
      </form>
    </div>
  );
}
