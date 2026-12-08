import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const VAULT_FILE = path.join(DATA_DIR, 'secret-vault.enc.json');
const VAULT_AUDIT_FILE = path.join(DATA_DIR, 'vault-audit.json');

const VAULT_COOKIE_NAME = 'lumen_vault_sid';
const VAULT_IDLE_TTL_MS = 15 * 60 * 1000; // 15 minutes idle auto-lock
const VAULT_MAX_TTL_MS = 60 * 60 * 1000;  // 60 minutes absolute max unlock
const MAX_KEY_FILE_BYTES = 512 * 1024;    // 512 KB per key file
const MAX_ITEMS = 400;
const MAX_AUDIT_ENTRIES = 150;

// Strong scrypt KDF params (N=32768, r=8, p=1 -> 32 MiB RAM, ~80-140ms)
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const VAULT_AAD = Buffer.from('lumen-workbench:secret-vault:v1', 'utf8');
const CHECK_PLAINTEXT = 'LUMEN_VAULT_KEY_VERIFIED_V1';

// In-memory unlocked vault sessions ONLY (zero disk persistence for DEK)
// Map<sessionId, { dek: Buffer, createdAt: number, lastAccessAt: number, ip: string, ua: string }>
const unlockedSessions = new Map();

// Brute-force protection per client IP: Map<ip, { fails: number[], lockedUntil: number }>
const vaultFailMap = new Map();
const VAULT_MAX_FAILS = 5;
const VAULT_FAIL_WINDOW_MS = 15 * 60 * 1000;
const VAULT_LOCKOUT_MS = 30 * 60 * 1000;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(DATA_DIR, 0o700);
    } catch {
      // ignore
    }
  }
}

function atomicWriteSecretFile(filePath, contentStr) {
  ensureDataDir();
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeSync(fd, contentStr, 0, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore
    }
  }
}

export function getClientIp(req) {
  const realIp = String(req?.headers?.['x-real-ip'] || '').trim();
  if (realIp) return realIp;
  const xff = String(req?.headers?.['x-forwarded-for'] || '').trim();
  if (xff) return xff.split(',')[0].trim();
  return String(req?.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

function isHttpsRequest(req) {
  const xfp = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  if (xfp.split(',')[0].trim() === 'https') return true;
  return Boolean(req?.socket?.encrypted);
}

function parseCookies(req) {
  const map = {};
  const raw = String(req?.headers?.cookie || '');
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

function setVaultCookie(req, res, sid) {
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  const maxAge = Math.floor(VAULT_MAX_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${VAULT_COOKIE_NAME}=${encodeURIComponent(sid)}; HttpOnly; SameSite=Strict${securePart}; Path=/api/vault; Max-Age=${maxAge}`
  );
}

function clearVaultCookie(req, res) {
  const securePart = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${VAULT_COOKIE_NAME}=; HttpOnly; SameSite=Strict${securePart}; Path=/api/vault; Max-Age=0`
  );
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.end(JSON.stringify(obj));
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('请求体过大（超过 2MB 上限）');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

/* ================= CRYPTO CORE (AES-256-GCM + SCRYPT) ================= */
function deriveKey(passphrase, saltHex) {
  const salt = Buffer.from(String(saltHex), 'hex');
  return crypto.scryptSync(String(passphrase), salt, 32, SCRYPT_PARAMS);
}

function encryptAesGcm(dek, plaintextBuf) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  cipher.setAAD(VAULT_AAD);
  const ct = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  };
}

function decryptAesGcm(dek, blob) {
  if (!blob || !blob.iv || !blob.tag || !blob.ct) {
    throw new Error('密文结构损坏');
  }
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const ct = Buffer.from(blob.ct, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
  decipher.setAAD(VAULT_AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function loadEnvelope() {
  if (!fs.existsSync(VAULT_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8'));
    if (parsed && parsed.version === 1 && parsed.kdf && parsed.verifier && parsed.payload) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function saveEncryptedPayload(dek, saltHex, vaultData) {
  const now = Date.now();
  const verifier = encryptAesGcm(dek, Buffer.from(CHECK_PLAINTEXT, 'utf8'));
  const payload = encryptAesGcm(dek, Buffer.from(JSON.stringify(vaultData), 'utf8'));
  const envelope = {
    version: 1,
    cipher: 'aes-256-gcm',
    kdf: {
      alg: 'scrypt',
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
      salt: saltHex,
    },
    verifier,
    payload,
    meta: {
      itemCount: Array.isArray(vaultData.items) ? vaultData.items.length : 0,
      credCount: Array.isArray(vaultData.items)
        ? vaultData.items.filter((x) => x.kind !== 'file').length
        : 0,
      fileCount: Array.isArray(vaultData.items)
        ? vaultData.items.filter((x) => x.kind === 'file').length
        : 0,
      updatedAt: now,
    },
  };
  atomicWriteSecretFile(VAULT_FILE, JSON.stringify(envelope, null, 2));
  return envelope;
}

function decryptVaultData(dek, envelope) {
  const raw = decryptAesGcm(dek, envelope.payload);
  const data = JSON.parse(raw.toString('utf8'));
  if (!data || !Array.isArray(data.items)) {
    return { items: [], updatedAt: Date.now() };
  }
  return data;
}

/* ================= AUDIT LOG (METADATA ONLY, ZERO SECRETS) ================= */
function loadAuditLogs() {
  if (!fs.existsSync(VAULT_AUDIT_FILE)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(VAULT_AUDIT_FILE, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function appendAudit(req, action, detail = '', ok = true) {
  const logs = loadAuditLogs();
  logs.unshift({
    id: `va-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    at: Date.now(),
    action: String(action),
    detail: String(detail).slice(0, 140),
    ok: Boolean(ok),
    ip: getClientIp(req),
    ua: String(req?.headers?.['user-agent'] || '').slice(0, 80),
  });
  const trimmed = logs.slice(0, MAX_AUDIT_ENTRIES);
  try {
    atomicWriteSecretFile(VAULT_AUDIT_FILE, JSON.stringify(trimmed, null, 2));
  } catch {
    // non-fatal
  }
}

/* ================= SESSION & RATE LIMITER ================= */
function pruneExpiredSessions() {
  const now = Date.now();
  for (const [sid, sess] of unlockedSessions.entries()) {
    const idleExpired = now - sess.lastAccessAt > VAULT_IDLE_TTL_MS;
    const maxExpired = now - sess.createdAt > VAULT_MAX_TTL_MS;
    if (idleExpired || maxExpired) {
      try {
        sess.dek.fill(0);
      } catch {
        // ignore
      }
      unlockedSessions.delete(sid);
    }
  }
}

export function lockAllVaultSessions() {
  for (const [, sess] of unlockedSessions.entries()) {
    try {
      sess.dek.fill(0);
    } catch {
      // ignore
    }
  }
  unlockedSessions.clear();
}

function getActiveVaultSession(req) {
  pruneExpiredSessions();
  const cookies = parseCookies(req);
  const sid = cookies[VAULT_COOKIE_NAME];
  if (!sid) return null;
  const sess = unlockedSessions.get(sid);
  if (!sess) return null;
  const now = Date.now();
  if (now - sess.lastAccessAt > VAULT_IDLE_TTL_MS || now - sess.createdAt > VAULT_MAX_TTL_MS) {
    try {
      sess.dek.fill(0);
    } catch {
      // ignore
    }
    unlockedSessions.delete(sid);
    return null;
  }
  sess.lastAccessAt = now;
  return { sid, sess };
}

function checkVaultRateLimit(ip) {
  const now = Date.now();
  const rec = vaultFailMap.get(ip);
  if (!rec) return { blocked: false, retryAfterSec: 0 };
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  rec.fails = rec.fails.filter((t) => now - t < VAULT_FAIL_WINDOW_MS);
  if (rec.fails.length === 0) vaultFailMap.delete(ip);
  return { blocked: false, retryAfterSec: 0 };
}

function recordVaultFailure(ip) {
  const now = Date.now();
  const rec = vaultFailMap.get(ip) || { fails: [], lockedUntil: 0 };
  rec.fails = rec.fails.filter((t) => now - t < VAULT_FAIL_WINDOW_MS);
  rec.fails.push(now);
  if (rec.fails.length >= VAULT_MAX_FAILS) {
    rec.lockedUntil = now + VAULT_LOCKOUT_MS;
  }
  vaultFailMap.set(ip, rec);
  return {
    remaining: Math.max(0, VAULT_MAX_FAILS - rec.fails.length),
    lockedUntil: rec.lockedUntil,
  };
}

function clearVaultFailures(ip) {
  vaultFailMap.delete(ip);
}

/* ================= ITEM SANITIZATION & MASKING ================= */
function maskSecretPreview(val) {
  const s = String(val || '');
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••••••${s.slice(-3)}`;
}

function toSafeListItem(item) {
  const base = {
    id: item.id,
    kind: item.kind === 'file' ? 'file' : 'credential',
    title: item.title || '',
    category: item.category || '其他',
    host: item.host || '',
    username: item.username || '',
    tags: Array.isArray(item.tags) ? item.tags : [],
    notes: item.notes || '',
    pinned: Boolean(item.pinned),
    createdAt: item.createdAt || 0,
    updatedAt: item.updatedAt || 0,
  };
  if (base.kind === 'file') {
    return {
      ...base,
      fileName: item.fileName || 'secret.key',
      mimeType: item.mimeType || 'application/octet-stream',
      sizeBytes: Number(item.sizeBytes || 0),
      sha256: item.sha256 || '',
      isText: Boolean(item.isText),
      hasSecret: Boolean(item.fileBase64),
    };
  }
  const extraCount = Array.isArray(item.extraFields) ? item.extraFields.length : 0;
  return {
    ...base,
    hasSecret: Boolean(item.secret),
    secretPreview: maskSecretPreview(item.secret),
    extraFieldsMeta: Array.isArray(item.extraFields)
      ? item.extraFields.map((f) => ({
          label: String(f.label || ''),
          sensitive: Boolean(f.sensitive),
          value: f.sensitive ? maskSecretPreview(f.value) : String(f.value || ''),
        }))
      : [],
    extraCount,
  };
}

function sanitizeFileName(name) {
  const base = path.basename(String(name || 'secret.key').trim()).replace(/[\r\n\0/\\<>:"|?*]/g, '_');
  return base.slice(0, 120) || 'secret.key';
}

function buildItemPayload(raw, existing = null) {
  const now = Date.now();
  const kind = raw.kind === 'file' ? 'file' : 'credential';
  const title = String(raw.title || '').trim().slice(0, 120);
  if (!title) throw new Error('条目名称不能为空');
  const category = String(raw.category || '其他').trim().slice(0, 40) || '其他';
  const host = String(raw.host || '').trim().slice(0, 260);
  const username = String(raw.username || '').trim().slice(0, 160);
  const notes = String(raw.notes || '').trim().slice(0, 2000);
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t || '').trim().slice(0, 32)).filter(Boolean).slice(0, 10)
    : String(raw.tags || '')
        .split(/[,，\s]+/)
        .map((t) => t.trim().slice(0, 32))
        .filter(Boolean)
        .slice(0, 10);
  const pinned = Boolean(raw.pinned);

  const item = {
    id: existing?.id || `sv-${now}-${crypto.randomBytes(4).toString('hex')}`,
    kind,
    title,
    category,
    host,
    username,
    tags,
    notes,
    pinned,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (kind === 'file') {
    let fileBuf = null;
    if (typeof raw.fileBase64 === 'string' && raw.fileBase64.trim()) {
      fileBuf = Buffer.from(raw.fileBase64.trim(), 'base64');
    } else if (typeof raw.fileText === 'string' && raw.fileText.length > 0) {
      fileBuf = Buffer.from(raw.fileText, 'utf8');
    } else if (existing?.fileBase64) {
      fileBuf = Buffer.from(existing.fileBase64, 'base64');
    }
    if (!fileBuf || fileBuf.length === 0) {
      throw new Error('请上传或粘贴密钥文件内容');
    }
    if (fileBuf.length > MAX_KEY_FILE_BYTES) {
      throw new Error(`单个密钥文件不能超过 ${Math.round(MAX_KEY_FILE_BYTES / 1024)} KB`);
    }
    const fileName = sanitizeFileName(raw.fileName || existing?.fileName || `${title}.key`);
    const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
    const isText =
      raw.isText !== undefined
        ? Boolean(raw.isText)
        : !fileBuf.includes(0);
    item.fileName = fileName;
    item.mimeType = String(raw.mimeType || existing?.mimeType || (isText ? 'text/plain; charset=utf-8' : 'application/octet-stream')).slice(0, 100);
    item.sizeBytes = fileBuf.length;
    item.sha256 = sha256;
    item.isText = isText;
    item.fileBase64 = fileBuf.toString('base64');
  } else {
    const incomingSecret = typeof raw.secret === 'string' ? raw.secret : undefined;
    item.secret =
      incomingSecret !== undefined && incomingSecret !== '__KEEP_EXISTING__'
        ? incomingSecret.slice(0, 8192)
        : existing?.secret || '';
    const rawExtras = Array.isArray(raw.extraFields) ? raw.extraFields : existing?.extraFields || [];
    item.extraFields = rawExtras
      .filter((f) => f && String(f.label || '').trim())
      .slice(0, 20)
      .map((f, idx) => {
        const prevField = existing?.extraFields?.[idx];
        const val =
          f.value === '__KEEP_EXISTING__' && prevField ? prevField.value : String(f.value || '').slice(0, 4096);
        return {
          label: String(f.label || '').trim().slice(0, 60),
          value: val,
          sensitive: Boolean(f.sensitive),
        };
      });
  }
  return item;
}

/* ================= SEED HELPER (FOR ADMIN CLI / DEPLOY) ================= */
export function initOrSeedEncryptedVault(passphrase, itemsToSeed = []) {
  const pass = String(passphrase || '');
  if (pass.length < 12) throw new Error('Vault passphrase must be at least 12 characters');
  const saltHex = crypto.randomBytes(32).toString('hex');
  const dek = deriveKey(pass, saltHex);
  try {
    const built = itemsToSeed.map((raw) => buildItemPayload(raw, null));
    const env = saveEncryptedPayload(dek, saltHex, { items: built, updatedAt: Date.now() });
    return { ok: true, meta: env.meta };
  } finally {
    dek.fill(0);
  }
}

/* ================= HTTP ROUTE HANDLER (/api/vault/*) ================= */
export async function handleSecretVaultApi(req, res, pathname) {
  if (!pathname.startsWith('/api/vault')) return false;

  const method = (req.method || 'GET').toUpperCase();
  const ip = getClientIp(req);
  const envelope = loadEnvelope();

  // 1. Status (never exposes secret material)
  if (pathname === '/api/vault/status' && method === 'GET') {
    const active = getActiveVaultSession(req);
    const rl = checkVaultRateLimit(ip);
    const idleLeftMs = active
      ? Math.max(
          0,
          Math.min(
            VAULT_IDLE_TTL_MS - (Date.now() - active.sess.lastAccessAt),
            VAULT_MAX_TTL_MS - (Date.now() - active.sess.createdAt)
          )
        )
      : 0;
    sendJson(res, 200, {
      ok: true,
      initialized: Boolean(envelope),
      unlocked: Boolean(active && envelope),
      idleLeftSec: Math.floor(idleLeftMs / 1000),
      meta: envelope?.meta || { itemCount: 0, credCount: 0, fileCount: 0, updatedAt: 0 },
      rateLimited: rl.blocked,
      retryAfterSec: rl.retryAfterSec,
      cipher: envelope?.cipher || 'aes-256-gcm',
      kdf: envelope ? `scrypt(N=${envelope.kdf.N})` : `scrypt(N=${SCRYPT_PARAMS.N})`,
      auditCount: loadAuditLogs().length,
    });
    return true;
  }

  // 2. First-time Vault Initialization
  if (pathname === '/api/vault/init' && method === 'POST') {
    if (envelope) {
      sendJson(res, 409, { ok: false, message: '保险库已初始化，请直接输入主密码解锁' });
      return true;
    }
    try {
      const body = await readJsonBody(req, 64 * 1024);
      const passphrase = String(body?.passphrase || '');
      if (passphrase.length < 12) {
        sendJson(res, 400, { ok: false, message: '保险库独立主密码至少需要 12 位字符（建议与工作台登录密码不同）' });
        return true;
      }
      const saltHex = crypto.randomBytes(32).toString('hex');
      const dek = deriveKey(passphrase, saltHex);
      saveEncryptedPayload(dek, saltHex, { items: [], updatedAt: Date.now() });

      const sid = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      unlockedSessions.set(sid, {
        dek,
        createdAt: now,
        lastAccessAt: now,
        ip,
        ua: String(req?.headers?.['user-agent'] || '').slice(0, 80),
      });
      setVaultCookie(req, res, sid);
      appendAudit(req, 'vault_init', '首次初始化 AES-256-GCM 加密保险库', true);
      sendJson(res, 200, { ok: true, unlocked: true, message: '加密保险库已初始化并解锁' });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '初始化失败' });
    }
    return true;
  }

  // 3. Unlock Vault
  if (pathname === '/api/vault/unlock' && method === 'POST') {
    if (!envelope) {
      sendJson(res, 400, { ok: false, message: '保险库尚未初始化，请先设置独立主密码' });
      return true;
    }
    const rl = checkVaultRateLimit(ip);
    if (rl.blocked) {
      appendAudit(req, 'vault_unlock_blocked', `触发防爆破锁定，剩余 ${rl.retryAfterSec}s`, false);
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        message: `失败次数过多，保险库已临时锁定，请 ${Math.ceil(rl.retryAfterSec / 60)} 分钟后再试`,
        retryAfterSec: rl.retryAfterSec,
      });
      return true;
    }
    try {
      const body = await readJsonBody(req, 64 * 1024);
      const passphrase = String(body?.passphrase || '');
      if (!passphrase) {
        sendJson(res, 400, { ok: false, message: '请输入保险库主密码' });
        return true;
      }
      const dek = deriveKey(passphrase, envelope.kdf.salt);
      let verified = false;
      try {
        const checkBuf = decryptAesGcm(dek, envelope.verifier);
        verified = checkBuf.toString('utf8') === CHECK_PLAINTEXT;
      } catch {
        verified = false;
      }
      if (!verified) {
        dek.fill(0);
        const failInfo = recordVaultFailure(ip);
        appendAudit(req, 'vault_unlock_fail', `主密码错误（剩余重试 ${failInfo.remaining} 次）`, false);
        await new Promise((r) => setTimeout(r, 500));
        sendJson(res, 401, {
          ok: false,
          message:
            failInfo.remaining > 0
              ? `保险库主密码错误（还可重试 ${failInfo.remaining} 次）`
              : '主密码连续错误过多，已触发 30 分钟防爆破锁定',
          remaining: failInfo.remaining,
        });
        return true;
      }
      clearVaultFailures(ip);
      const sid = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      unlockedSessions.set(sid, {
        dek,
        createdAt: now,
        lastAccessAt: now,
        ip,
        ua: String(req?.headers?.['user-agent'] || '').slice(0, 80),
      });
      setVaultCookie(req, res, sid);
      appendAudit(req, 'vault_unlock', '独立主密码验证通过，已解锁保险库', true);
      sendJson(res, 200, {
        ok: true,
        unlocked: true,
        idleLeftSec: Math.floor(VAULT_IDLE_TTL_MS / 1000),
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '解锁请求无效' });
    }
    return true;
  }

  // 4. Lock Vault immediately
  if (pathname === '/api/vault/lock' && method === 'POST') {
    const cookies = parseCookies(req);
    const sid = cookies[VAULT_COOKIE_NAME];
    if (sid && unlockedSessions.has(sid)) {
      try {
        unlockedSessions.get(sid).dek.fill(0);
      } catch {
        // ignore
      }
      unlockedSessions.delete(sid);
    }
    clearVaultCookie(req, res);
    appendAudit(req, 'vault_lock', '用户主动锁定保险库并销毁内存密钥', true);
    sendJson(res, 200, { ok: true, unlocked: false });
    return true;
  }

  // 5. Audit log (allowed for authenticated workbench user, metadata only)
  if (pathname === '/api/vault/audit' && method === 'GET') {
    sendJson(res, 200, { ok: true, logs: loadAuditLogs().slice(0, 80) });
    return true;
  }

  // 6. Export raw encrypted ciphertext backup (safe even if locked; never exports plaintext)
  if (pathname === '/api/vault/export-encrypted' && method === 'GET') {
    if (!envelope) {
      sendJson(res, 404, { ok: false, message: '保险库尚未初始化' });
      return true;
    }
    appendAudit(req, 'vault_export_cipher', '下载 AES-256-GCM 密文冷备份', true);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="lumen-secret-vault-${new Date().toISOString().slice(0, 10)}.enc.json"`
    );
    res.end(fs.readFileSync(VAULT_FILE, 'utf8'));
    return true;
  }

  // All remaining routes require an active UNLOCKED vault session!
  const active = getActiveVaultSession(req);
  if (!active || !envelope) {
    clearVaultCookie(req, res);
    sendJson(res, 423, {
      ok: false,
      vaultLocked: true,
      message: '保险库处于锁定状态，请输入独立主密码解锁',
    });
    return true;
  }

  const { dek } = active.sess;

  // 7. Change Vault Master Passphrase (re-encrypts entire vault with fresh salt + kicks all other vault sessions)
  if (pathname === '/api/vault/change-passphrase' && method === 'POST') {
    try {
      const body = await readJsonBody(req, 64 * 1024);
      const currentPass = String(body?.currentPassphrase || '');
      const nextPass = String(body?.newPassphrase || '');
      if (nextPass.length < 12) {
        sendJson(res, 400, { ok: false, message: '新主密码至少需要 12 位字符' });
        return true;
      }
      const checkDek = deriveKey(currentPass, envelope.kdf.salt);
      let okCur = false;
      try {
        okCur = decryptAesGcm(checkDek, envelope.verifier).toString('utf8') === CHECK_PLAINTEXT;
      } catch {
        okCur = false;
      }
      checkDek.fill(0);
      if (!okCur) {
        appendAudit(req, 'vault_chpass_fail', '修改主密码时原密码校验失败', false);
        await new Promise((r) => setTimeout(r, 400));
        sendJson(res, 401, { ok: false, message: '当前保险库主密码不正确' });
        return true;
      }
      const data = decryptVaultData(dek, envelope);
      const newSalt = crypto.randomBytes(32).toString('hex');
      const newDek = deriveKey(nextPass, newSalt);
      saveEncryptedPayload(newDek, newSalt, data);

      // Invalidate all existing unlocked sessions and issue fresh one
      lockAllVaultSessions();
      const newSid = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      unlockedSessions.set(newSid, {
        dek: newDek,
        createdAt: now,
        lastAccessAt: now,
        ip,
        ua: String(req?.headers?.['user-agent'] || '').slice(0, 80),
      });
      setVaultCookie(req, res, newSid);
      appendAudit(req, 'vault_chpass', '已更换保险库主密码并全量重加密', true);
      sendJson(res, 200, { ok: true, message: '主密码已更换，保险库已使用新盐全量重加密' });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '修改主密码失败' });
    }
    return true;
  }

  // 8. List Items (metadata & masked previews ONLY — no plaintext secrets or file payloads in bulk!)
  if (pathname === '/api/vault/items' && method === 'GET') {
    try {
      const data = decryptVaultData(dek, envelope);
      const items = data.items
        .map(toSafeListItem)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
      sendJson(res, 200, { ok: true, items, total: items.length });
    } catch {
      sendJson(res, 500, { ok: false, message: '解密保险库失败' });
    }
    return true;
  }

  // 9. Create Item (credential or key file)
  if (pathname === '/api/vault/items' && method === 'POST') {
    try {
      const body = await readJsonBody(req, 1536 * 1024);
      const data = decryptVaultData(dek, envelope);
      if (data.items.length >= MAX_ITEMS) {
        sendJson(res, 400, { ok: false, message: `保险库条目已达上限 (${MAX_ITEMS})` });
        return true;
      }
      const item = buildItemPayload(body, null);
      data.items.unshift(item);
      data.updatedAt = Date.now();
      saveEncryptedPayload(dek, envelope.kdf.salt, data);
      appendAudit(
        req,
        item.kind === 'file' ? 'vault_add_file' : 'vault_add_cred',
        `新增${item.kind === 'file' ? '密钥文件' : '凭据'}：${item.title}`,
        true
      );
      sendJson(res, 201, { ok: true, item: toSafeListItem(item) });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '保存失败' });
    }
    return true;
  }

  // Match /api/vault/items/:id[/action]
  const mItem = pathname.match(/^\/api\/vault\/items\/([^/]+?)(?:\/(reveal|download))?$/);
  if (mItem) {
    let itemId = '';
    try {
      itemId = decodeURIComponent(mItem[1]);
    } catch {
      sendJson(res, 400, { ok: false, message: '非法的条目 ID' });
      return true;
    }
    const subAction = mItem[2] || '';

    try {
      const data = decryptVaultData(dek, envelope);
      const idx = data.items.findIndex((x) => x.id === itemId);
      if (idx < 0) {
        sendJson(res, 404, { ok: false, message: '未找到该保险库条目' });
        return true;
      }
      const target = data.items[idx];

      // 10. Reveal ONE item's decrypted secret / text key file on explicit click
      if (subAction === 'reveal' && method === 'POST') {
        appendAudit(
          req,
          'vault_reveal',
          `查看明文：${target.title} (${target.kind === 'file' ? target.fileName : target.category})`,
          true
        );
        if (target.kind === 'file') {
          const textPreview = target.isText
            ? Buffer.from(target.fileBase64 || '', 'base64').toString('utf8')
            : null;
          sendJson(res, 200, {
            ok: true,
            id: target.id,
            kind: 'file',
            fileName: target.fileName,
            isText: Boolean(target.isText),
            sha256: target.sha256,
            sizeBytes: target.sizeBytes,
            fileText: textPreview,
          });
        } else {
          sendJson(res, 200, {
            ok: true,
            id: target.id,
            kind: 'credential',
            secret: target.secret || '',
            extraFields: Array.isArray(target.extraFields) ? target.extraFields : [],
          });
        }
        return true;
      }

      // 11. Download decrypted key file as attachment
      if (subAction === 'download' && method === 'GET') {
        if (target.kind !== 'file' || !target.fileBase64) {
          sendJson(res, 400, { ok: false, message: '该条目不是密钥文件' });
          return true;
        }
        const buf = Buffer.from(target.fileBase64, 'base64');
        const safeName = sanitizeFileName(target.fileName);
        appendAudit(req, 'vault_download_file', `下载密钥文件：${target.title} (${safeName})`, true);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
        );
        res.setHeader('Content-Length', String(buf.length));
        res.end(buf);
        return true;
      }

      // 12. Update Item
      if (!subAction && method === 'PUT') {
        const body = await readJsonBody(req, 1536 * 1024);
        const updated = buildItemPayload(body, target);
        data.items[idx] = updated;
        data.updatedAt = Date.now();
        saveEncryptedPayload(dek, envelope.kdf.salt, data);
        appendAudit(req, 'vault_update', `更新条目：${updated.title}`, true);
        sendJson(res, 200, { ok: true, item: toSafeListItem(updated) });
        return true;
      }

      // 13. Delete Item
      if (!subAction && method === 'DELETE') {
        data.items.splice(idx, 1);
        data.updatedAt = Date.now();
        saveEncryptedPayload(dek, envelope.kdf.salt, data);
        appendAudit(req, 'vault_delete', `删除条目：${target.title}`, true);
        sendJson(res, 200, { ok: true, deletedId: itemId });
        return true;
      }
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err?.message || '操作失败' });
      return true;
    }
  }

  sendJson(res, 404, { ok: false, message: 'Not Found' });
  return true;
}
