import React, { useState, useEffect } from 'react';
import {
  Braces,
  Check,
  Clock,
  Code2,
  Copy,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Palette,
  Pencil,
  Plus,
  Radar,
  Regex,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import LumenCard from './LumenCard';
import IpQualityHub from './IpQualityHub';
import { copyToClipboard } from '../utils/clipboard';

// Pure-JS SHA-256 fallback for plain HTTP deployments where crypto.subtle is unavailable
function sha256HexFallback(bytes) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

const MINI_TOOLS = [
  { id: 'json', name: 'JSON 格式化', icon: Braces, desc: '美化、压缩、校验语法' },
  { id: 'codec', name: '编解码 & JWT', icon: ShieldCheck, desc: 'Base64 / URL / JWT / SHA-256' },
  { id: 'time', name: '时间戳转换', icon: Clock, desc: '实时 Unix 秒/毫秒互转' },
  { id: 'regex', name: '正则实验室', icon: Regex, desc: '实时高亮匹配与常用模板' },
  { id: 'password', name: '密码 & UUID', icon: KeyRound, desc: '强密码与批量 UUID 生成' },
  { id: 'image', name: '本地图片压缩', icon: ImageIcon, desc: '离线转 WebP/JPEG 并压缩' },
  { id: 'color', name: '配色 & 对比度', icon: Palette, desc: 'HEX/RGB/HSL 与 WCAG 检测' },
  { id: 'text', name: '文本清洗统计', icon: FileText, desc: '字数统计、去重、排序、转换' },
];

/* ---------- Helpers ---------- */
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(b64.trim());
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function decodeJwtPart(segment) {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return JSON.parse(base64ToUtf8(padded + '='.repeat(padLen)));
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }
  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function luminance(r, g, b) {
  const a = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;
}

function contrastRatio(rgb1, rgb2) {
  const l1 = luminance(rgb1.r, rgb1.g, rgb1.b);
  const l2 = luminance(rgb2.r, rgb2.g, rgb2.b);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return ((bright + 0.05) / (dark + 0.05)).toFixed(2);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/* ---------- Individual Tool Panels ---------- */

function JsonTool({ onCopy }) {
  const [input, setInput] = useState(
    '{"name":"Lumen Atelier","version":2,"features":["JSON","JWT","ImageCompress"],"active":true}'
  );
  const [output, setOutput] = useState('');
  const [err, setErr] = useState('');

  const run = (mode) => {
    try {
      const parsed = JSON.parse(input);
      setErr('');
      if (mode === 'pretty') setOutput(JSON.stringify(parsed, null, 2));
      else if (mode === 'minify') setOutput(JSON.stringify(parsed));
      else if (mode === 'escape') setOutput(JSON.stringify(JSON.stringify(parsed)));
    } catch (e) {
      setErr(e.message);
    }
  };

  useEffect(() => {
    run('pretty');
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => run('pretty')}
            className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            格式化美化
          </button>
          <button
            onClick={() => run('minify')}
            className="px-3.5 py-1.5 rounded-full font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            一行压缩
          </button>
          <button
            onClick={() => run('escape')}
            className="px-3.5 py-1.5 rounded-full font-medium cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            转义字符串
          </button>
          <button
            onClick={() => {
              setInput('');
              setOutput('');
              setErr('');
            }}
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
          >
            清空
          </button>
        </div>
        {output && (
          <button
            onClick={() => onCopy(output, 'JSON 结果已复制')}
            className="px-3.5 py-1.5 rounded-full font-medium inline-flex items-center gap-1.5 cursor-pointer"
            style={{ background: 'var(--fg)', color: 'var(--bg)' }}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制输出</span>
          </button>
        )}
      </div>

      {err && (
        <div className="p-3 rounded-2xl text-xs bg-red-500/10 text-red-500 border border-red-500/20 font-mono-code">
          语法错误：{err}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <textarea
          rows={11}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="在此粘贴原始 JSON..."
          className="w-full rounded-2xl p-4 font-mono-code text-xs leading-relaxed focus:outline-none resize-none"
          style={{
            background: 'var(--surface-solid)',
            border: '1px solid var(--border-strong)',
          }}
        />
        <textarea
          rows={11}
          readOnly
          value={output}
          placeholder="处理结果..."
          className="w-full rounded-2xl p-4 font-mono-code text-xs leading-relaxed focus:outline-none resize-none"
          style={{
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border)',
          }}
        />
      </div>
    </div>
  );
}

function CodecJwtTool({ onCopy }) {
  const [mode, setMode] = useState('base64');
  const [input, setInput] = useState('你好，Lumen Atelier 工作台！');
  const [output, setOutput] = useState('');
  const [hashVal, setHashVal] = useState('');
  const [err, setErr] = useState('');

  const handleAction = async (dir) => {
    setErr('');
    try {
      if (mode === 'base64') {
        setOutput(dir === 'enc' ? utf8ToBase64(input) : base64ToUtf8(input));
      } else if (mode === 'url') {
        setOutput(
          dir === 'enc' ? encodeURIComponent(input) : decodeURIComponent(input)
        );
      } else if (mode === 'jwt') {
        const parts = input.trim().split('.');
        if (parts.length < 2) throw new Error('请输入有效的三段式 JWT Token');
        const header = decodeJwtPart(parts[0]);
        const payload = decodeJwtPart(parts[1]);
        const expText = payload.exp
          ? `\n// 过期时间: ${new Date(payload.exp * 1000).toLocaleString()}`
          : '';
        setOutput(
          `// HEADER\n${JSON.stringify(header, null, 2)}\n\n// PAYLOAD${expText}\n${JSON.stringify(payload, null, 2)}`
        );
      } else if (mode === 'sha256') {
        const data = new TextEncoder().encode(input);
        let hex = '';
        if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
          const buf = await crypto.subtle.digest('SHA-256', data);
          hex = Array.from(new Uint8Array(buf))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        } else {
          hex = sha256HexFallback(data);
        }
        setHashVal(hex);
        setOutput(hex);
      }
    } catch (e) {
      setErr(e.message || '解析失败');
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'base64', label: 'Base64 (UTF-8)' },
            { id: 'url', label: 'URL 编解码' },
            { id: 'jwt', label: 'JWT 解码器' },
            { id: 'sha256', label: 'SHA-256 哈希' },
          ].map((m) => (
            <button
              key={m.id}
              onClick={() => {
                setMode(m.id);
                setErr('');
                if (m.id === 'jwt') {
                  setInput(
                    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJsdW1lbi0wMSIsIm5hbWUiOiJMdW1lbiBVc2VyIiwicm9sZSI6ImFkbWluIiwiZXhwIjoxODkzNDU2MDAwfQ.signature'
                  );
                }
              }}
              className="px-3 py-1.5 rounded-full font-medium cursor-pointer transition"
              style={
                mode === m.id
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { background: 'var(--surface-subtle)' }
              }
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {(mode === 'base64' || mode === 'url') && (
            <>
              <button
                onClick={() => handleAction('enc')}
                className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent)' }}
              >
                编码 →
              </button>
              <button
                onClick={() => handleAction('dec')}
                className="px-3.5 py-1.5 rounded-full font-medium cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                ← 解码
              </button>
            </>
          )}
          {mode === 'jwt' && (
            <button
              onClick={() => handleAction('dec')}
              className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              解析 JWT Payload
            </button>
          )}
          {mode === 'sha256' && (
            <button
              onClick={() => handleAction('enc')}
              className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              计算 SHA-256
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="p-3 rounded-2xl bg-red-500/10 text-red-500 font-mono-code">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <textarea
          rows={9}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入待处理内容..."
          className="w-full rounded-2xl p-4 font-mono-code text-xs leading-relaxed focus:outline-none resize-none"
          style={{
            background: 'var(--surface-solid)',
            border: '1px solid var(--border-strong)',
          }}
        />
        <div className="relative">
          <textarea
            rows={9}
            readOnly
            value={output || hashVal}
            placeholder="输出结果将显示在此处..."
            className="w-full rounded-2xl p-4 font-mono-code text-xs leading-relaxed focus:outline-none resize-none"
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
            }}
          />
          {output && (
            <button
              onClick={() => onCopy(output, '结果已复制')}
              className="absolute top-3 right-3 px-2.5 py-1 rounded-full text-xs inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
            >
              <Copy className="w-3 h-3" />
              <span>复制</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function TimestampTool({ onCopy }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [dateInput, setDateInput] = useState(() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  });

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const parsedTsDate = (() => {
    const num = Number(tsInput.trim());
    if (!Number.isFinite(num) || !tsInput.trim()) return null;
    const ms = Math.abs(num) < 1e12 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  })();

  const parsedFromDate = (() => {
    const d = new Date(dateInput);
    return Number.isNaN(d.getTime()) ? null : d;
  })();

  return (
    <div className="space-y-5 text-xs">
      {/* Live Clock Strip */}
      <div
        className="p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4"
        style={{ background: 'var(--surface-subtle)' }}
      >
        <div>
          <div style={{ color: 'var(--muted)' }}>当前实时时间戳（点击直接复制）</div>
          <div className="flex flex-wrap items-center gap-3 mt-1 font-mono-code">
            <button
              onClick={() => onCopy(String(Math.floor(nowMs / 1000)), '已复制秒级时间戳')}
              className="text-lg font-bold cursor-pointer hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              {Math.floor(nowMs / 1000)} <span className="text-xs font-normal">(秒)</span>
            </button>
            <button
              onClick={() => onCopy(String(nowMs), '已复制毫秒时间戳')}
              className="text-sm font-semibold cursor-pointer hover:underline"
            >
              {nowMs} <span className="text-xs font-normal">(毫秒)</span>
            </button>
          </div>
        </div>
        <div className="font-mono-code text-right">
          <div className="font-bold">{new Date(nowMs).toLocaleString()}</div>
          <div style={{ color: 'var(--muted)' }}>{new Date(nowMs).toISOString()}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Timestamp -> Date */}
        <div
          className="p-4 rounded-2xl space-y-3"
          style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
        >
          <div className="font-bold">Unix 时间戳 → 日期时间</div>
          <input
            value={tsInput}
            onChange={(e) => setTsInput(e.target.value)}
            placeholder="输入 10 位秒或 13 位毫秒时间戳"
            className="w-full px-3.5 py-2 rounded-xl font-mono-code focus:outline-none"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          />
          {parsedTsDate ? (
            <div className="space-y-1.5 font-mono-code">
              <div className="flex justify-between">
                <span style={{ color: 'var(--muted)' }}>本地时间：</span>
                <span className="font-semibold">{parsedTsDate.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--muted)' }}>ISO 8601：</span>
                <span>{parsedTsDate.toISOString()}</span>
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--muted)' }}>请输入合法数字时间戳</div>
          )}
        </div>

        {/* Date -> Timestamp */}
        <div
          className="p-4 rounded-2xl space-y-3"
          style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
        >
          <div className="font-bold">日期时间 → Unix 时间戳</div>
          <input
            type="datetime-local"
            value={dateInput}
            onChange={(e) => setDateInput(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl font-mono-code focus:outline-none"
            style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)' }}
          />
          {parsedFromDate && (
            <div className="space-y-1.5 font-mono-code">
              <div className="flex justify-between items-center">
                <span style={{ color: 'var(--muted)' }}>秒级 (s)：</span>
                <button
                  onClick={() =>
                    onCopy(String(Math.floor(parsedFromDate.getTime() / 1000)), '已复制秒级时间戳')
                  }
                  className="font-bold cursor-pointer hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  {Math.floor(parsedFromDate.getTime() / 1000)}
                </button>
              </div>
              <div className="flex justify-between items-center">
                <span style={{ color: 'var(--muted)' }}>毫秒级 (ms)：</span>
                <button
                  onClick={() => onCopy(String(parsedFromDate.getTime()), '已复制毫秒时间戳')}
                  className="font-semibold cursor-pointer hover:underline"
                >
                  {parsedFromDate.getTime()}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function RegexTool() {
  const [pattern, setPattern] = useState('https?:\\/\\/[\\w.-]+(?:\\/[\\w./?%&=-]*)?');
  const [flags, setFlags] = useState('gi');
  const [sample, setSample] = useState(
    '我的工具库包含 https://raycast.com 、 https://obsidian.md/plugins 和 https://pages.cloudflare.com ，邮箱是 hello@lumen.dev。'
  );

  const presets = [
    { name: '提取网址 URL', p: 'https?:\\/\\/[\\w.-]+(?:\\/[\\w./?%&=-]*)?' },
    { name: '电子邮箱', p: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+' },
    { name: 'IPv4 地址', p: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b' },
    { name: '日期 YYYY-MM-DD', p: '\\d{4}-\\d{2}-\\d{2}' },
    { name: '提取中文', p: '[\\u4e00-\\u9fa5]+' },
  ];

  let matches = [];
  let regexErr = '';
  try {
    if (pattern) {
      const safeFlags = flags.includes('g') ? flags : `${flags}g`;
      const re = new RegExp(pattern, safeFlags);
      matches = Array.from(sample.matchAll(re)).map((m) => ({
        text: m[0],
        index: m.index,
      }));
    }
  } catch (e) {
    regexErr = e.message;
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((pr) => (
          <button
            key={pr.name}
            onClick={() => setPattern(pr.p)}
            className="px-3 py-1 rounded-full cursor-pointer transition"
            style={{ background: 'var(--surface-subtle)' }}
          >
            {pr.name}
          </button>
        ))}
      </div>

      <div className="flex gap-2">
        <input
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="输入正则表达式..."
          className="flex-1 px-3.5 py-2 rounded-xl font-mono-code focus:outline-none"
          style={{
            background: 'var(--surface-solid)',
            border: '1px solid var(--border-strong)',
          }}
        />
        <input
          value={flags}
          onChange={(e) => setFlags(e.target.value)}
          placeholder="gi"
          className="w-20 px-3 py-2 rounded-xl font-mono-code text-center focus:outline-none"
          style={{
            background: 'var(--surface-solid)',
            border: '1px solid var(--border-strong)',
          }}
        />
      </div>

      {regexErr && (
        <div className="p-2.5 rounded-xl bg-red-500/10 text-red-500 font-mono-code">
          正则语法错误：{regexErr}
        </div>
      )}

      <textarea
        rows={4}
        value={sample}
        onChange={(e) => setSample(e.target.value)}
        className="w-full rounded-2xl p-3.5 font-mono-code leading-relaxed focus:outline-none resize-none"
        style={{
          background: 'var(--surface-solid)',
          border: '1px solid var(--border)',
        }}
      />

      <div
        className="p-4 rounded-2xl space-y-2"
        style={{ background: 'var(--surface-subtle)' }}
      >
        <div className="font-bold">匹配结果：共找到 {matches.length} 处</div>
        <div className="flex flex-wrap gap-2">
          {matches.length === 0 ? (
            <span style={{ color: 'var(--muted)' }}>暂无匹配项</span>
          ) : (
            matches.map((m, idx) => (
              <span
                key={idx}
                className="px-2.5 py-1 rounded-lg font-mono-code"
                style={{
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  border: '1px solid var(--border)',
                }}
              >
                {m.text}
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function PasswordUuidTool({ onCopy }) {
  const [length, setLength] = useState(18);
  const [useSymbols, setUseSymbols] = useState(true);
  const [passwords, setPasswords] = useState([]);
  const [uuids, setUuids] = useState([]);

  const genAll = () => {
    const chars =
      'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789' +
      (useSymbols ? '!@#$%^&*_-+=?' : '');
    const nextPwds = Array.from({ length: 4 }, () => {
      const arr = new Uint32Array(length);
      crypto.getRandomValues(arr);
      return Array.from(arr, (n) => chars[n % chars.length]).join('');
    });
    const nextUuids = Array.from({ length: 4 }, () =>
      crypto.randomUUID
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
          })
    );
    setPasswords(nextPwds);
    setUuids(nextUuids);
  };

  useEffect(() => {
    genAll();
  }, [length, useSymbols]);

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">
            <span>密码长度：{length}</span>
            <input
              type="range"
              min="8"
              max="36"
              value={length}
              onChange={(e) => setLength(Number(e.target.value))}
              className="accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={useSymbols}
              onChange={(e) => setUseSymbols(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>包含特殊符号</span>
          </label>
        </div>

        <button
          onClick={genAll}
          className="px-4 py-1.5 rounded-full font-semibold text-white cursor-pointer"
          style={{ background: 'var(--accent)' }}
        >
          重新随机生成 ↻
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="font-bold">高强度随机密码（点击复制）</div>
          {passwords.map((pwd, idx) => (
            <button
              key={idx}
              onClick={() => onCopy(pwd, '强密码已复制')}
              className="w-full p-3 rounded-xl font-mono-code text-left flex items-center justify-between cursor-pointer transition hover:opacity-85"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border)',
              }}
            >
              <span className="truncate">{pwd}</span>
              <Copy className="w-3.5 h-3.5 shrink-0 ml-2 opacity-60" />
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <div className="font-bold">标准 UUID v4（点击复制）</div>
          {uuids.map((id, idx) => (
            <button
              key={idx}
              onClick={() => onCopy(id, 'UUID 已复制')}
              className="w-full p-3 rounded-xl font-mono-code text-left flex items-center justify-between cursor-pointer transition hover:opacity-85"
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <span className="truncate">{id}</span>
              <Copy className="w-3.5 h-3.5 shrink-0 ml-2 opacity-60" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function ImageCompressTool() {
  const [sourceInfo, setSourceInfo] = useState(null);
  const [quality, setQuality] = useState(0.8);
  const [format, setFormat] = useState('image/webp');
  const [result, setResult] = useState(null);

  const processImage = (imgEl, origSize, origName, nextQuality, nextFormat) => {
    const canvas = document.createElement('canvas');
    canvas.width = imgEl.naturalWidth;
    canvas.height = imgEl.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imgEl, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        setResult((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          const ext = nextFormat.split('/')[1];
          const baseName = origName.replace(/\.[^.]+$/, '');
          return {
            url,
            size: blob.size,
            ratio: Math.round((1 - blob.size / origSize) * 100),
            filename: `${baseName}-compressed.${ext}`,
          };
        });
      },
      nextFormat,
      nextQuality
    );
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setSourceInfo({
          img,
          name: file.name,
          size: file.size,
          width: img.naturalWidth,
          height: img.naturalHeight,
          preview: reader.result,
        });
        processImage(img, file.size, file.name, quality, format);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (sourceInfo) {
      processImage(
        sourceInfo.img,
        sourceInfo.size,
        sourceInfo.name,
        quality,
        format
      );
    }
  }, [quality, format]);

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label
          className="px-4 py-2 rounded-full font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          style={{ background: 'var(--accent)' }}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>选择本地图片（完全离线压缩，不上传服务器）</span>
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
          />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value)}
            className="px-3 py-1.5 rounded-full focus:outline-none"
            style={{
              background: 'var(--surface-solid)',
              border: '1px solid var(--border-strong)',
              color: 'var(--fg)',
            }}
          >
            <option value="image/webp">输出 WebP (推荐)</option>
            <option value="image/jpeg">输出 JPEG</option>
            <option value="image/png">输出 PNG</option>
          </select>

          <label className="flex items-center gap-2">
            <span>质量 {Math.round(quality * 100)}%</span>
            <input
              type="range"
              min="0.2"
              max="1"
              step="0.05"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      {!sourceInfo ? (
        <div
          className="p-10 rounded-2xl border-2 border-dashed text-center space-y-1.5"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--muted)' }}
        >
          <div className="text-sm font-semibold" style={{ color: 'var(--fg)' }}>
            纯浏览器端 Canvas 图像优化器
          </div>
          <div>支持 PNG / JPG / WebP 极速压缩与格式转换，适合写博客前随手压配图。</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div
            className="p-3 rounded-2xl flex items-center justify-center max-h-56 overflow-hidden"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <img
              src={result?.url || sourceInfo.preview}
              alt="preview"
              className="max-h-52 object-contain rounded-xl"
            />
          </div>

          <div
            className="p-4 rounded-2xl space-y-3"
            style={{ background: 'var(--surface-solid)', border: '1px solid var(--border)' }}
          >
            <div className="font-bold truncate">{sourceInfo.name}</div>
            <div className="space-y-1 font-mono-code">
              <div>
                分辨率：{sourceInfo.width} × {sourceInfo.height}
              </div>
              <div>原始大小：{formatBytes(sourceInfo.size)}</div>
              {result && (
                <div style={{ color: 'var(--accent)', fontWeight: 700 }}>
                  压缩后：{formatBytes(result.size)}（
                  {result.ratio >= 0 ? `节省 ${result.ratio}%` : `增加 ${-result.ratio}%`}）
                </div>
              )}
            </div>
            {result && (
              <a
                href={result.url}
                download={result.filename}
                className="inline-block px-4 py-2 rounded-full font-semibold text-white"
                style={{ background: 'var(--accent)' }}
              >
                下载压缩后图片 ↓
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ColorTool({ onCopy }) {
  const [hex, setHex] = useState('#E04F33');
  const rgb = hexToRgb(hex) || { r: 224, g: 79, b: 51 };
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const vsWhite = contrastRatio(rgb, { r: 255, g: 255, b: 255 });
  const vsBlack = contrastRatio(rgb, { r: 15, g: 23, b: 42 });

  const rgbStr = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
  const hslStr = `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`;

  const shades = [20, 35, 50, 68, 86].map(
    (light) => `hsl(${hsl.h}, ${Math.min(95, hsl.s)}%, ${light}%)`
  );

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
        <div
          className="md:col-span-4 h-32 rounded-2xl p-4 flex flex-col justify-between shadow-sm"
          style={{ background: hex, color: Number(vsWhite) >= 4.5 ? '#FFFFFF' : '#0F172A' }}
        >
          <span className="font-mono-code font-bold">{hex.toUpperCase()}</span>
          <div className="font-mono-code">
            白字对比度 {vsWhite}:1 · 黑字 {vsBlack}:1
          </div>
        </div>

        <div className="md:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="color"
              value={hex.length === 7 ? hex : '#E04F33'}
              onChange={(e) => setHex(e.target.value)}
              className="w-10 h-10 rounded-xl cursor-pointer border-0 bg-transparent"
            />
            <input
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              className="px-3.5 py-2 rounded-xl font-mono-code focus:outline-none w-36"
              style={{
                background: 'var(--surface-solid)',
                border: '1px solid var(--border-strong)',
              }}
            />
            <button
              onClick={() => onCopy(rgbStr, 'RGB 已复制')}
              className="px-3 py-2 rounded-xl font-mono-code cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {rgbStr}
            </button>
            <button
              onClick={() => onCopy(hslStr, 'HSL 已复制')}
              className="px-3 py-2 rounded-xl font-mono-code cursor-pointer"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {hslStr}
            </button>
          </div>

          <div>
            <div className="mb-1.5 font-medium" style={{ color: 'var(--muted)' }}>
              同色系 5 阶和谐色板（点击复制 HSL）
            </div>
            <div className="grid grid-cols-5 gap-2">
              {shades.map((sh, i) => (
                <button
                  key={i}
                  onClick={() => onCopy(sh, '色板颜色已复制')}
                  className="h-10 rounded-xl cursor-pointer transition hover:ring-2 hover:ring-[var(--accent)] border border-black/10"
                  style={{ background: sh }}
                  title={sh}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TextCleanerTool({ onCopy }) {
  const [text, setText] = useState(
    'Raycast\nObsidian\nExcalidraw\n\nRaycast\nCloudflare Pages\nLinear'
  );

  const lines = text.split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const charsNoSpace = text.replace(/\s/g, '').length;

  const transform = (fn) => setText((prev) => fn(prev));

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() =>
              transform((t) =>
                t
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .join('\n')
              )
            }
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            去除空行
          </button>
          <button
            onClick={() =>
              transform((t) => Array.from(new Set(t.split('\n'))).join('\n'))
            }
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            按行去重
          </button>
          <button
            onClick={() =>
              transform((t) =>
                t
                  .split('\n')
                  .sort((a, b) => a.localeCompare(b, 'zh-CN'))
                  .join('\n')
              )
            }
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            字母排序
          </button>
          <button
            onClick={() => transform((t) => t.toUpperCase())}
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            转大写
          </button>
          <button
            onClick={() => transform((t) => t.toLowerCase())}
            className="px-3 py-1.5 rounded-full cursor-pointer"
            style={{ background: 'var(--surface-subtle)' }}
          >
            转小写
          </button>
        </div>

        <button
          onClick={() => onCopy(text, '文本已复制')}
          className="px-3.5 py-1.5 rounded-full font-semibold text-white cursor-pointer inline-flex items-center gap-1"
          style={{ background: 'var(--accent)' }}
        >
          <Copy className="w-3.5 h-3.5" />
          <span>复制结果</span>
        </button>
      </div>

      <textarea
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-2xl p-4 font-mono-code leading-relaxed focus:outline-none resize-none"
        style={{
          background: 'var(--surface-solid)',
          border: '1px solid var(--border-strong)',
        }}
      />

      <div
        className="flex flex-wrap gap-4 font-mono-code p-3 rounded-2xl"
        style={{ background: 'var(--surface-subtle)' }}
      >
        <span>总字符：{text.length}</span>
        <span>非空字符：{charsNoSpace}</span>
        <span>总行数：{lines.length}</span>
        <span>有效行：{nonEmptyLines.length}</span>
      </div>
    </div>
  );
}

/* ---------- Main Toolbox & Snippets View ---------- */

export default function ToolboxView({
  snippets,
  onSaveSnippet,
  onDeleteSnippet,
  onNotify,
  initialToolId,
  onToolChange,
}) {
  const [section, setSection] = useState(() => {
    if (initialToolId === 'snippets') return 'snippets';
    if (initialToolId === 'vps-scripts') return 'vps';
    try {
      const saved = sessionStorage.getItem('lumen_toolbox_section');
      if (saved === 'vps' || saved === 'snippets' || saved === 'tools') return saved;
    } catch {
      // ignore
    }
    return 'vps';
  });
  const [activeTool, setActiveTool] = useState(() => {
    if (initialToolId && initialToolId !== 'snippets' && initialToolId !== 'vps-scripts') {
      return initialToolId;
    }
    try {
      const saved = sessionStorage.getItem('lumen_toolbox_tool');
      return saved && saved !== 'snippets' && saved !== 'vps-scripts' ? saved : 'json';
    } catch {
      return 'json';
    }
  });
  const [snipCat, setSnipCat] = useState('全部');
  const [snipQuery, setSnipQuery] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [editingSnippet, setEditingSnippet] = useState(null);

  useEffect(() => {
    if (initialToolId === 'snippets') {
      setSection('snippets');
    } else if (initialToolId === 'vps-scripts') {
      setSection('vps');
    } else if (initialToolId) {
      setSection('tools');
      setActiveTool(initialToolId);
    }
  }, [initialToolId]);

  const selectSection = (nextSec) => {
    setSection(nextSec);
    try {
      sessionStorage.setItem('lumen_toolbox_section', nextSec);
    } catch {
      // ignore
    }
    if (onToolChange) {
      onToolChange(
        nextSec === 'snippets'
          ? 'snippets'
          : nextSec === 'vps'
          ? 'vps-scripts'
          : activeTool
      );
    }
  };

  const selectTool = (nextTool) => {
    setSection('tools');
    setActiveTool(nextTool);
    try {
      sessionStorage.setItem('lumen_toolbox_section', 'tools');
      sessionStorage.setItem('lumen_toolbox_tool', nextTool);
    } catch {
      // ignore
    }
    if (onToolChange) onToolChange(nextTool);
  };

  const copyText = async (txt, msg = '已复制到剪贴板', id = null) => {
    const ok = await copyToClipboard(txt);
    if (ok) {
      onNotify(msg);
      if (id) {
        setCopiedId(id);
        setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
      }
    } else {
      onNotify('复制失败，请手动选中复制');
    }
  };

  const snippetCats = ['全部', ...Array.from(new Set(snippets.map((s) => s.category)))];
  const filteredSnippets = snippets.filter((s) => {
    const mc = snipCat === '全部' || s.category === snipCat;
    const q = snipQuery.trim().toLowerCase();
    const mq =
      !q ||
      s.title.toLowerCase().includes(q) ||
      s.content.toLowerCase().includes(q) ||
      (s.note || '').toLowerCase().includes(q);
    return mc && mq;
  });

  const handleSaveSnippetForm = (e) => {
    e.preventDefault();
    if (!editingSnippet.title.trim() || !editingSnippet.content.trim()) return;
    onSaveSnippet(editingSnippet);
    setEditingSnippet(null);
  };

  return (
    <section className="space-y-6">
      {/* Header & Section Toggle */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
            BUILT-IN SWISS ARMY KNIFE
          </div>
          <h1 className="text-xl sm:text-3xl font-bold tracking-tight mt-1">
            实用百宝箱 &amp; VPS 体检脚本库
          </h1>
          <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--muted)' }}>
            在线 IP 质量检测 + 16 款高频 VPS 体检调优脚本 + 8 款离线工具与自定义命令片段。
          </p>
        </div>

        <div
          className="flex flex-wrap sm:flex-nowrap items-center p-1 rounded-2xl sm:rounded-full text-[11px] sm:text-xs max-w-full"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          <button
            onClick={() => selectSection('vps')}
            className="px-3 sm:px-4 py-1.5 rounded-full font-semibold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{
              background: section === 'vps' ? 'var(--fg)' : 'transparent',
              color: section === 'vps' ? 'var(--bg)' : 'var(--muted)',
            }}
          >
            <Radar className="w-3.5 h-3.5" />
            <span>IP 体检 &amp; 脚本</span>
          </button>
          <button
            onClick={() => selectSection('tools')}
            className="px-3 sm:px-4 py-1.5 rounded-full font-semibold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{
              background: section === 'tools' ? 'var(--fg)' : 'transparent',
              color: section === 'tools' ? 'var(--bg)' : 'var(--muted)',
            }}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>离线工具 (8)</span>
          </button>
          <button
            onClick={() => selectSection('snippets')}
            className="px-3 sm:px-4 py-1.5 rounded-full font-semibold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{
              background: section === 'snippets' ? 'var(--fg)' : 'transparent',
              color: section === 'snippets' ? 'var(--bg)' : 'var(--muted)',
            }}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>我的片段 ({snippets.length})</span>
          </button>
        </div>
      </div>

      {section === 'vps' ? (
        <IpQualityHub
          onCopy={copyText}
          onSaveToSnippets={(snip) => {
            onSaveSnippet(snip);
            onNotify(`已保存到「我的片段」：${snip.title}`);
          }}
        />
      ) : section === 'tools' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Tool Selector Sidebar */}
          <div className="lg:col-span-3 grid grid-cols-2 lg:grid-cols-1 gap-2">
            {MINI_TOOLS.map((mt) => {
              const Icon = mt.icon;
              const active = activeTool === mt.id;
              return (
                <button
                  key={mt.id}
                  onClick={() => selectTool(mt.id)}
                  className="text-left p-3 rounded-2xl transition cursor-pointer flex items-center gap-3"
                  style={{
                    background: active ? 'var(--surface-solid)' : 'var(--surface)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    boxShadow: active ? 'var(--card-shadow)' : 'none',
                  }}
                >
                  <span
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={{
                      background: active ? 'var(--accent)' : 'var(--surface-subtle)',
                      color: active ? '#FFFFFF' : 'var(--fg)',
                    }}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{mt.name}</div>
                    <div
                      className="text-xs truncate hidden sm:block"
                      style={{ color: 'var(--muted)' }}
                    >
                      {mt.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Mini-Tool Workbench */}
          <LumenCard className="lg:col-span-9 rounded-3xl p-6 space-y-4" lift={false}>
            <div
              className="flex items-center justify-between pb-3"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <div>
                <h2 className="text-base font-bold">
                  {MINI_TOOLS.find((m) => m.id === activeTool)?.name}
                </h2>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  {MINI_TOOLS.find((m) => m.id === activeTool)?.desc}
                </p>
              </div>
              <span
                className="text-xs font-mono-code px-2.5 py-1 rounded-full"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                LOCAL · 隐私安全
              </span>
            </div>

            {activeTool === 'json' && <JsonTool onCopy={copyText} />}
            {activeTool === 'codec' && <CodecJwtTool onCopy={copyText} />}
            {activeTool === 'time' && <TimestampTool onCopy={copyText} />}
            {activeTool === 'regex' && <RegexTool />}
            {activeTool === 'password' && <PasswordUuidTool onCopy={copyText} />}
            {activeTool === 'image' && <ImageCompressTool />}
            {activeTool === 'color' && <ColorTool onCopy={copyText} />}
            {activeTool === 'text' && <TextCleanerTool onCopy={copyText} />}
          </LumenCard>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {snippetCats.map((c) => (
                <button
                  key={c}
                  onClick={() => setSnipCat(c)}
                  className="px-3 py-1.5 rounded-full font-medium cursor-pointer transition"
                  style={
                    snipCat === c
                      ? { background: 'var(--fg)', color: 'var(--bg)' }
                      : { background: 'var(--surface)', border: '1px solid var(--border)' }
                  }
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                value={snipQuery}
                onChange={(e) => setSnipQuery(e.target.value)}
                placeholder="搜索命令或 Prompt..."
                className="px-3.5 py-1.5 rounded-full focus:outline-none"
                style={{
                  background: 'var(--surface-solid)',
                  border: '1px solid var(--border-strong)',
                }}
              />
              <button
                onClick={() =>
                  setEditingSnippet({
                    id: `snip-${Date.now()}`,
                    title: '',
                    category: 'AI Prompt',
                    lang: 'text',
                    content: '',
                    note: '',
                  })
                }
                className="px-4 py-1.5 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新增片段</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredSnippets.map((s) => (
              <LumenCard
                key={s.id}
                className="rounded-3xl p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className="text-xs px-2 py-0.5 rounded-full font-medium"
                        style={{
                          background: 'var(--accent-soft)',
                          color: 'var(--accent)',
                        }}
                      >
                        {s.category}
                      </span>
                      <h3 className="text-sm font-bold mt-1.5">{s.title}</h3>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => setEditingSnippet({ ...s })}
                        className="p-1.5 rounded-full opacity-65 hover:opacity-100 cursor-pointer"
                        title="编辑片段"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => onDeleteSnippet(s.id)}
                        className="p-1.5 rounded-full opacity-65 hover:text-red-500 cursor-pointer"
                        title="删除片段"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <pre
                    className="p-3 rounded-2xl font-mono-code text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap"
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {s.content}
                  </pre>

                  {s.note && (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {s.note}
                    </p>
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    onClick={() => copyText(s.content, `已复制「${s.title}」`, s.id)}
                    className="px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                    style={{
                      background: copiedId === s.id ? '#10B981' : 'var(--fg)',
                      color: copiedId === s.id ? '#FFFFFF' : 'var(--bg)',
                    }}
                  >
                    {copiedId === s.id ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>一键复制</span>
                      </>
                    )}
                  </button>
                </div>
              </LumenCard>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Snippet Modal */}
      {editingSnippet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-sm overflow-y-auto"
          onClick={() => setEditingSnippet(null)}
        >
          <form
            onSubmit={handleSaveSnippetForm}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl text-xs"
            style={{
              background: 'var(--surface-solid)',
              color: 'var(--fg)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">编辑常用命令 / Prompt 片段</h3>
              <button
                type="button"
                onClick={() => setEditingSnippet(null)}
                className="p-1.5 rounded-full cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block mb-1 font-medium">片段标题 *</label>
                <input
                  required
                  value={editingSnippet.title}
                  onChange={(e) =>
                    setEditingSnippet({ ...editingSnippet, title: e.target.value })
                  }
                  placeholder="例如：Docker 清理无用镜像"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">分类</label>
                <input
                  value={editingSnippet.category}
                  onChange={(e) =>
                    setEditingSnippet({ ...editingSnippet, category: e.target.value })
                  }
                  placeholder="Git 命令 / AI Prompt / 终端脚本"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">片段内容 *</label>
                <textarea
                  required
                  rows={5}
                  value={editingSnippet.content}
                  onChange={(e) =>
                    setEditingSnippet({ ...editingSnippet, content: e.target.value })
                  }
                  placeholder="粘贴常用命令、Prompt 或模板..."
                  className="w-full px-3.5 py-2 rounded-xl font-mono-code focus:outline-none resize-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">备注说明（选填）</label>
                <input
                  value={editingSnippet.note}
                  onChange={(e) =>
                    setEditingSnippet({ ...editingSnippet, note: e.target.value })
                  }
                  placeholder="说明适用场景..."
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              保存片段
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
