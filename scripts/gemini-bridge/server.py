#!/usr/bin/env python3
"""
Antigravity CLI (agy) Remote Bridge Server for Lumen Workbench.
Runs locally on 127.0.0.1:8766 behind an authenticated reverse proxy at /_gemini_bridge/.
Features:
  - Official Antigravity CLI (agy) streaming (--output-format stream-json)
  - Warm multi-turn process pool (--input-format stream-json) with auto idle & RAM reaping
  - Smart --model / --effort conflict resolution for Gemini 4 effort-suffixed slugs
  - Persistent disk model cache + async background refresh (<50ms /api/state)
  - Automatic agy debug log rotation & upload cleanup
  - Auto-injection & live watch of shared project progress notes (notes/<proj>.md)
  - Full tool output/error previews, token/cache telemetry, and multi-device SSE sync
  - Image upload endpoint (/api/upload) into project workspace (.desk-uploads/)
  - Optional Telegram mirroring (reusing claude-telegram bot credentials if present)
"""
import base64
import fcntl
import hmac
import json
import os
import pty
import queue
import re
import select
import shutil
import signal
import struct
import subprocess
import termios
import threading
import time
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = os.environ.get("GEMINI_BRIDGE_HOST", "127.0.0.1")
PORT = int(os.environ.get("GEMINI_BRIDGE_PORT", "8766"))
BRIDGE_TOKEN = os.environ.get("GEMINI_BRIDGE_TOKEN", "").strip()
AGY_BIN = os.environ.get("AGY_BIN", str(Path.home() / ".local" / "bin" / "agy"))

DATA_DIR = Path(os.environ.get("GEMINI_BRIDGE_DATA", "/var/lib/gemini-bridge"))
HISTORY_DIR = DATA_DIR / "history"
CONFIG_FILE = DATA_DIR / "config.json"
SESSIONS_FILE = DATA_DIR / "sessions.json"
MODELS_CACHE_FILE = DATA_DIR / "models_cache.json"

SHARED_CHAT_DIR = Path(os.environ.get("CLAUDE_SHARED_DIR", "/var/lib/claude-telegram/shared"))
SHARED_PROJECTS_FILE = SHARED_CHAT_DIR / "projects.json"
SHARED_NOTES_DIR = SHARED_CHAT_DIR / "notes"
FALLBACK_PROJECTS_FILE = DATA_DIR / "projects.json"
FALLBACK_NOTES_DIR = DATA_DIR / "notes"

AGY_HOME = Path(os.environ.get("HOME", str(Path.home()))) / ".gemini" / "antigravity-cli"
AGY_LOG_DIR = AGY_HOME / "log"
CLAUDE_ENV_FILE = Path(os.environ.get("CLAUDE_TELEGRAM_ENV", "/etc/claude-telegram.env"))

DEFAULT_PROJECT = "默认"
FALLBACK_MODELS = [
    {"id": "auto", "label": "默认模型 (Antigravity 自动选择)"},
]
VALID_APPROVAL_MODES = ("yolo", "auto_edit", "plan")
VALID_AUTH_MODES = ("oauth-personal", "gemini-api-key")
VALID_EFFORTS = ("default", "low", "medium", "high", "xhigh", "max")
EFFORT_SUFFIX_RE = re.compile(r"^(.+)-(low|medium|high|xhigh|max)$", re.I)

MODELS_TTL_SEC = 600.0
WARM_IDLE_TTL_SEC = 300.0
WARM_MIN_FREE_MEM_MB = 320
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
MIME_TO_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}

STATE_LOCK = threading.RLock()
ACTIVE_RUNS = {}
WARM_PROCS = {}
OAUTH_SESSIONS = {}
SSE_SUBSCRIBERS = set()
SSE_LOCK = threading.Lock()
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\([A-Z0-9]|\r")
OAUTH_URL_RE = re.compile(r"(https://accounts\.google\.com/o/oauth2/[^\s\"'<>]+)")

AGY_VERSION_CACHE = None
MODELS_CACHE = {"ts": 0.0, "logged_in": False, "models": [], "error": ""}
_MODELS_REFRESHING = False
_TG_CREDS_CACHE = None


def ensure_dirs():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    if not SHARED_CHAT_DIR.exists():
        FALLBACK_NOTES_DIR.mkdir(parents=True, exist_ok=True)
    _load_models_cache_from_disk()


def atomic_write_json(path: Path, data: dict, mode: int = 0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{threading.get_ident()}")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, mode)
    except OSError:
        pass
    os.replace(tmp, path)


def read_json(path: Path, default):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return default


def mask_secret(s: str) -> str:
    s = (s or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return s[:2] + "••••" + s[-2:]
    return s[:5] + "••••••" + s[-4:]


def safe_proj_filename(project: str) -> str:
    cleaned = re.sub(r"[/\\\x00]", "_", (project or DEFAULT_PROJECT).strip())
    return cleaned or DEFAULT_PROJECT


def _load_models_cache_from_disk():
    raw = read_json(MODELS_CACHE_FILE, {})
    if isinstance(raw, dict) and raw.get("ts"):
        with STATE_LOCK:
            MODELS_CACHE.update({
                "ts": float(raw.get("ts") or 0.0),
                "logged_in": bool(raw.get("logged_in")),
                "models": raw.get("models") if isinstance(raw.get("models"), list) else [],
                "error": str(raw.get("error") or ""),
            })


def _save_models_cache_to_disk(data: dict):
    try:
        atomic_write_json(MODELS_CACHE_FILE, data, mode=0o600)
    except Exception:
        pass


def get_telegram_creds() -> tuple[str, str]:
    global _TG_CREDS_CACHE
    if _TG_CREDS_CACHE is not None:
        return _TG_CREDS_CACHE
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if (not token or not chat_id) and CLAUDE_ENV_FILE.exists():
        try:
            for raw in CLAUDE_ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k == "TELEGRAM_BOT_TOKEN" and not token:
                    token = v
                elif k in ("TELEGRAM_CHAT_ID", "BRIDGE_CHAT_ID", "ALLOWED_TELEGRAM_IDS") and not chat_id:
                    first_id = v.split(",")[0].strip()
                    if first_id:
                        chat_id = first_id
        except Exception:
            pass
    _TG_CREDS_CACHE = (token, chat_id)
    return _TG_CREDS_CACHE


def mirror_to_telegram_async(text: str):
    token, chat_id = get_telegram_creds()
    if not token or not chat_id or not (text or "").strip():
        return

    def _send():
        chunks = []
        raw = text.strip()
        while raw:
            chunks.append(raw[:3800])
            raw = raw[3800:]
        for chunk in chunks[:4]:
            try:
                url = f"https://api.telegram.org/bot{token}/sendMessage"
                payload = json.dumps({
                    "chat_id": chat_id,
                    "text": chunk,
                    "disable_web_page_preview": True,
                }).encode("utf-8")
                req = urllib.request.Request(
                    url,
                    data=payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=12) as resp:
                    resp.read()
            except Exception:
                break

    threading.Thread(target=_send, daemon=True).start()


def cleanup_agy_logs(max_files: int = 30, max_age_days: int = 7):
    """Prune old agy CLI debug logs so bridge host disk never bloats."""
    try:
        if not AGY_LOG_DIR.exists():
            return
        active_target = None
        symlink = AGY_HOME / "cli.log"
        if symlink.is_symlink():
            try:
                active_target = symlink.resolve()
            except Exception:
                active_target = None

        logs = sorted(
            [p for p in AGY_LOG_DIR.glob("*.log") if p.is_file()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        cutoff = time.time() - max_age_days * 86400
        for idx, fp in enumerate(logs):
            if active_target and fp.resolve() == active_target:
                continue
            if idx >= max_files or fp.stat().st_mtime < cutoff:
                try:
                    fp.unlink()
                except OSError:
                    pass
    except Exception:
        pass


def load_config() -> dict:
    with STATE_LOCK:
        cfg = read_json(CONFIG_FILE, {})
        if not isinstance(cfg, dict):
            cfg = {}
        auth_mode = cfg.get("auth_mode")
        if auth_mode not in VALID_AUTH_MODES:
            auth_mode = "oauth-personal"
        approval_mode = cfg.get("approval_mode")
        if approval_mode not in VALID_APPROVAL_MODES:
            approval_mode = "yolo"
        effort = str(cfg.get("effort") or "default").strip().lower()
        if effort not in VALID_EFFORTS:
            effort = "default"
        return {
            "auth_mode": auth_mode,
            "api_key": str(cfg.get("api_key") or ""),
            "base_url": str(cfg.get("base_url") or "").strip().rstrip("/"),
            "proxy_url": str(cfg.get("proxy_url") or "").strip(),
            "model": str(cfg.get("model") or "auto").strip() or "auto",
            "effort": effort,
            "approval_mode": approval_mode,
            "current_project": str(cfg.get("current_project") or "").strip(),
            "inject_notes": bool(cfg.get("inject_notes", True)),
            "mirror_to_tg": bool(cfg.get("mirror_to_tg", False)),
            "warm_pool": bool(cfg.get("warm_pool", True)),
        }


def resolve_model_and_effort(model: str, effort: str, available_models: list | None = None) -> tuple[str, str]:
    """
    Prevent `agy` fatal error `--model <slug> conflicts with --effort=<x>`:
    All `agy models` slugs (e.g. `gemini-4-neon-high`) already bake effort into the slug.
    If a suffixed model is combined with a non-default effort:
      - If `<base>-<effort>` exists in available_models, remap cleanly to that variant.
      - Always omit `--effort` when model ends with `-(low|medium|high|xhigh|max)`.
    """
    m = (model or "auto").strip() or "auto"
    e = (effort or "default").strip().lower()
    if e not in VALID_EFFORTS:
        e = "default"

    if m == "auto":
        return "auto", (e if e != "default" else "")

    match = EFFORT_SUFFIX_RE.match(m)
    if match:
        base, cur_suffix = match.group(1), match.group(2).lower()
        if e != "default" and e != cur_suffix:
            avail_ids = {
                str(x.get("id") or "")
                for x in (available_models or [])
                if isinstance(x, dict)
            }
            candidate = f"{base}-{e}"
            if candidate in avail_ids:
                return candidate, ""
        # Suffixed model slug must NEVER be paired with --effort
        return m, ""

    return m, (e if e != "default" else "")


def save_config(patch: dict) -> dict:
    with STATE_LOCK:
        cur = load_config()
        model_touched = False
        effort_touched = False
        for k in ("auth_mode", "base_url", "proxy_url", "model", "effort", "approval_mode", "current_project"):
            if k in patch and patch[k] is not None:
                val = str(patch[k]).strip()
                if k == "auth_mode" and val not in VALID_AUTH_MODES:
                    continue
                if k == "approval_mode" and val not in VALID_APPROVAL_MODES:
                    continue
                if k == "effort":
                    val = val.lower()
                    if val not in VALID_EFFORTS:
                        continue
                    effort_touched = True
                if k == "base_url":
                    val = val.rstrip("/")
                if k == "model":
                    val = val or "auto"
                    model_touched = True
                cur[k] = val
        for bk in ("inject_notes", "mirror_to_tg", "warm_pool"):
            if bk in patch and patch[bk] is not None:
                cur[bk] = bool(patch[bk])

        # Smart synchronization between effort-suffixed model slugs and effort setting
        avail = list(MODELS_CACHE.get("models") or [])
        if effort_touched and not model_touched and cur["model"] != "auto":
            eff_model, cli_eff = resolve_model_and_effort(cur["model"], cur["effort"], avail)
            if eff_model != cur["model"]:
                cur["model"] = eff_model
                cur["effort"] = "default"
            elif EFFORT_SUFFIX_RE.match(cur["model"]):
                cur["effort"] = "default"
        elif model_touched and EFFORT_SUFFIX_RE.match(cur["model"]):
            cur["effort"] = "default"

        if patch.get("clear_api_key"):
            cur["api_key"] = ""
        elif "api_key" in patch and isinstance(patch["api_key"], str) and patch["api_key"].strip():
            cur["api_key"] = patch["api_key"].strip()
        atomic_write_json(CONFIG_FILE, cur, mode=0o600)
        return cur


def cached_agy_version() -> str:
    global AGY_VERSION_CACHE
    if not AGY_VERSION_CACHE:
        try:
            r = subprocess.run([AGY_BIN, "--version"], capture_output=True, text=True, timeout=8)
            if r.returncode == 0 and r.stdout.strip():
                AGY_VERSION_CACHE = r.stdout.strip().splitlines()[-1].strip()
        except Exception:
            pass
    return AGY_VERSION_CACHE or "unknown"


def build_cli_env(cfg: dict) -> dict:
    env = os.environ.copy()
    home_dir = os.environ.get("HOME", str(Path.home()))
    env["HOME"] = home_dir
    env["PATH"] = f"{home_dir}/.local/bin:{env.get('PATH', '/usr/local/bin:/usr/bin:/bin')}"
    env["NO_BROWSER"] = "true"
    if cfg["auth_mode"] == "gemini-api-key" and cfg["api_key"]:
        env["GEMINI_API_KEY"] = cfg["api_key"]
        if cfg["base_url"]:
            env["GOOGLE_GEMINI_BASE_URL"] = cfg["base_url"]
        else:
            env.pop("GOOGLE_GEMINI_BASE_URL", None)
    else:
        env.pop("GEMINI_API_KEY", None)
        env.pop("GOOGLE_API_KEY", None)
        env.pop("GOOGLE_GEMINI_BASE_URL", None)
    if cfg["proxy_url"]:
        env["HTTPS_PROXY"] = cfg["proxy_url"]
        env["HTTP_PROXY"] = cfg["proxy_url"]
    return env


def parse_agy_models_output(text: str) -> list:
    models = []
    seen = set()
    for raw_line in (text or "").splitlines():
        line = ANSI_RE.sub("", raw_line).strip()
        if not line:
            continue
        low = line.lower()
        if low.startswith(("fetching", "available", "error:", "warning:", "usage:", "please sign", "model", "---")):
            continue
        cleaned = re.sub(r"^[\*\-\u2022>\s]+", "", line).strip()
        parts = re.split(r"\t+|\s{2,}", cleaned, maxsplit=1)
        if not parts:
            continue
        slug = parts[0].strip()
        if not re.match(r"^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,}$", slug):
            continue
        if slug in seen:
            continue
        seen.add(slug)
        label = parts[1].strip() if len(parts) > 1 and parts[1].strip() else slug
        models.append({"id": slug, "label": label})
    return models


def _run_agy_models_probe() -> dict:
    cfg = load_config()
    env = build_cli_env(cfg)
    try:
        r = subprocess.run(
            [AGY_BIN, "models"],
            capture_output=True,
            text=True,
            timeout=18,
            cwd=str(DATA_DIR),
            env=env,
        )
        combined = (r.stdout or "") + "\n" + (r.stderr or "")
        parsed = parse_agy_models_output(r.stdout or combined)
        logged_in = r.returncode == 0 and len(parsed) > 0
        err_txt = "" if logged_in else ANSI_RE.sub("", (r.stderr or r.stdout or "")).strip()[:300]
        res = {"ts": time.time(), "logged_in": logged_in, "models": parsed, "error": err_txt}
    except Exception as exc:
        res = {"ts": time.time(), "logged_in": False, "models": [], "error": str(exc)}

    with STATE_LOCK:
        MODELS_CACHE.update(res)
        snap = dict(MODELS_CACHE)
    _save_models_cache_to_disk(snap)
    return snap


def _trigger_async_models_refresh():
    global _MODELS_REFRESHING
    with STATE_LOCK:
        if _MODELS_REFRESHING:
            return
        _MODELS_REFRESHING = True

    def _worker():
        global _MODELS_REFRESHING
        try:
            _run_agy_models_probe()
            broadcast_event("state", build_state_snapshot(force_probe=False))
        finally:
            with STATE_LOCK:
                _MODELS_REFRESHING = False

    threading.Thread(target=_worker, daemon=True).start()


def probe_agy_models(force: bool = False) -> dict:
    now = time.time()
    with STATE_LOCK:
        has_cache = bool(MODELS_CACHE["ts"])
        fresh = has_cache and (now - MODELS_CACHE["ts"] < MODELS_TTL_SEC)
        if not force and fresh:
            return dict(MODELS_CACHE)
        if not force and has_cache:
            # Serve instant cached snapshot (<5ms) and refresh in background!
            cached_copy = dict(MODELS_CACHE)
            _trigger_async_models_refresh()
            return cached_copy

    return _run_agy_models_probe()


def get_oauth_status(force_probe: bool = False) -> dict:
    probe = probe_agy_models(force=force_probe)
    email = ""
    pbtxt = AGY_HOME / "jetski_state.pbtxt"
    if pbtxt.exists():
        try:
            txt = pbtxt.read_text(encoding="utf-8", errors="ignore")
            m = re.search(r'email\s*:\s*"([^"@]+@[^"]+)"', txt)
            if m:
                email = m.group(1).strip()
        except Exception:
            pass
    return {
        "logged_in": bool(probe.get("logged_in")),
        "email": email,
        "model_count": len(probe.get("models") or []),
        "creds_path": str(AGY_HOME),
    }


def load_projects_map() -> tuple[dict, str]:
    with STATE_LOCK:
        pfile = SHARED_PROJECTS_FILE if SHARED_PROJECTS_FILE.exists() else FALLBACK_PROJECTS_FILE
        raw = read_json(pfile, {})
        projects = raw.get("projects") if isinstance(raw, dict) and isinstance(raw.get("projects"), dict) else {}
        if not projects:
            default_dir = str(SHARED_CHAT_DIR if SHARED_CHAT_DIR.exists() else Path("/root/work"))
            projects = {DEFAULT_PROJECT: default_dir}
        cur_cfg = load_config()
        cur = cur_cfg.get("current_project") or (raw.get("current") if isinstance(raw, dict) else "") or DEFAULT_PROJECT
        if cur not in projects:
            cur = next(iter(projects.keys()))
        return dict(projects), cur


def save_shared_projects(projects: dict, current: str):
    with STATE_LOCK:
        pfile = SHARED_PROJECTS_FILE if SHARED_PROJECTS_FILE.exists() else FALLBACK_PROJECTS_FILE
        raw = read_json(pfile, {})
        if not isinstance(raw, dict):
            raw = {}
        raw["projects"] = projects
        if "current" not in raw:
            raw["current"] = current
        atomic_write_json(pfile, raw, mode=0o644)
        save_config({"current_project": current})


def notes_file_for(project: str) -> Path:
    base = SHARED_NOTES_DIR if SHARED_CHAT_DIR.exists() else FALLBACK_NOTES_DIR
    base.mkdir(parents=True, exist_ok=True)
    return base / f"{safe_proj_filename(project)}.md"


def read_notes(project: str) -> str:
    nf = notes_file_for(project)
    if nf.exists():
        try:
            return nf.read_text(encoding="utf-8")
        except Exception:
            return ""
    return ""


def write_notes(project: str, content: str) -> int:
    nf = notes_file_for(project)
    nf.write_text(content, encoding="utf-8")
    return nf.stat().st_size


def load_sessions() -> dict:
    with STATE_LOCK:
        s = read_json(SESSIONS_FILE, {})
        return s if isinstance(s, dict) else {}


def set_project_session(project: str, conversation_id: str | None):
    with STATE_LOCK:
        s = load_sessions()
        if conversation_id:
            s[project] = {"session_id": conversation_id, "updated_at": int(time.time())}
        else:
            s.pop(project, None)
        atomic_write_json(SESSIONS_FILE, s, mode=0o600)


def history_file_for(project: str) -> Path:
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    return HISTORY_DIR / f"{safe_proj_filename(project)}.jsonl"


def append_history(project: str, msg: dict):
    hf = history_file_for(project)
    with STATE_LOCK:
        with hf.open("a", encoding="utf-8") as f:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")


def load_history(project: str, limit: int = 120) -> list:
    hf = history_file_for(project)
    if not hf.exists():
        return []
    rows = []
    try:
        for line in hf.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except Exception:
                continue
    except Exception:
        return []
    return rows[-limit:]


def get_mem_available_mb() -> int:
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) // 1024
    except Exception:
        pass
    return 0


def broadcast_event(event_name: str, payload: dict):
    msg = f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
    dead = []
    with SSE_LOCK:
        for q in list(SSE_SUBSCRIBERS):
            try:
                q.put_nowait(msg)
            except Exception:
                dead.append(q)
        for q in dead:
            SSE_SUBSCRIBERS.discard(q)


# ==================== WARM AGY PROCESS POOL ====================
def kill_proc_tree(proc):
    if not proc:
        return
    try:
        if proc.stdin:
            try:
                proc.stdin.close()
            except Exception:
                pass
        if proc.poll() is None:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            except Exception:
                proc.terminate()
            try:
                proc.wait(timeout=3)
            except Exception:
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                except Exception:
                    proc.kill()
    except Exception:
        pass


def evict_warm_proc(project: str | None = None):
    """Kill and remove warm agy process for one project (or all when project is None)."""
    victims = []
    with STATE_LOCK:
        keys = [project] if project is not None else list(WARM_PROCS.keys())
        for k in keys:
            w = WARM_PROCS.pop(k, None)
            if w:
                victims.append(w)
    for w in victims:
        kill_proc_tree(w.get("proc"))


def get_or_spawn_warm_proc(project: str, cwd: str, effective_model: str, cli_effort: str, approval_mode: str, resume_cid: str, cfg: dict) -> dict | None:
    """Return an existing matching warm agy process or spawn a fresh stream-json warm process."""
    if not cfg.get("warm_pool", True):
        return None
    if get_mem_available_mb() and get_mem_available_mb() < WARM_MIN_FREE_MEM_MB:
        evict_warm_proc()
        return None

    sig = (cwd, effective_model, cli_effort, approval_mode, cfg["auth_mode"], cfg.get("base_url", ""), cfg.get("proxy_url", ""))
    with STATE_LOCK:
        existing = WARM_PROCS.get(project)
        if existing:
            proc = existing.get("proc")
            cid_ok = (not resume_cid) or (existing.get("conversation_id") == resume_cid)
            if proc and proc.poll() is None and existing.get("sig") == sig and cid_ok:
                existing["last_used"] = time.time()
                return existing
            # Mismatched config or dead process -> evict
            WARM_PROCS.pop(project, None)
            threading.Thread(target=kill_proc_tree, args=(proc,), daemon=True).start()

    # Keep at most 2 warm processes simultaneously on lightweight hosts
    with STATE_LOCK:
        if len(WARM_PROCS) >= 2:
            oldest_proj = min(WARM_PROCS.keys(), key=lambda k: WARM_PROCS[k].get("last_used", 0))
            if oldest_proj != project and oldest_proj not in ACTIVE_RUNS:
                old = WARM_PROCS.pop(oldest_proj, None)
                if old:
                    threading.Thread(target=kill_proc_tree, args=(old.get("proc"),), daemon=True).start()

    cmd = [
        AGY_BIN,
        "--print", "",
        "--input-format", "stream-json",
        "--output-format", "stream-json",
    ]
    if effective_model and effective_model != "auto":
        cmd.extend(["--model", effective_model])
    if cli_effort:
        cmd.extend(["--effort", cli_effort])
    if approval_mode == "yolo":
        cmd.append("--dangerously-skip-permissions")
    elif approval_mode == "auto_edit":
        cmd.extend(["--mode", "accept-edits"])
    elif approval_mode == "plan":
        cmd.extend(["--mode", "plan"])
    if resume_cid:
        cmd.extend(["--conversation", resume_cid])

    env = build_cli_env(cfg)
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=cwd,
            env=env,
            text=True,
            bufsize=1,
            start_new_session=True,
        )
    except Exception:
        return None

    stderr_lines = []

    def _drain_stderr():
        try:
            for line in proc.stderr:
                clean = ANSI_RE.sub("", line).strip()
                if clean:
                    stderr_lines.append(clean)
                    if len(stderr_lines) > 80:
                        del stderr_lines[:40]
        except Exception:
            pass

    threading.Thread(target=_drain_stderr, daemon=True).start()
    entry = {
        "proc": proc,
        "sig": sig,
        "conversation_id": resume_cid,
        "active_model": effective_model,
        "last_used": time.time(),
        "stderr_lines": stderr_lines,
        "warm_turns": 0,
    }
    with STATE_LOCK:
        WARM_PROCS[project] = entry
    return entry


def maintenance_loop():
    last_log_clean = 0.0
    while True:
        time.sleep(30)
        now = time.time()
        # Reap idle warm agy processes or reclaim RAM under pressure
        low_mem = 0 < get_mem_available_mb() < WARM_MIN_FREE_MEM_MB
        to_kill = []
        with STATE_LOCK:
            for proj, entry in list(WARM_PROCS.items()):
                if proj in ACTIVE_RUNS:
                    continue
                proc = entry.get("proc")
                idle_s = now - float(entry.get("last_used") or 0)
                if not proc or proc.poll() is not None or idle_s >= WARM_IDLE_TTL_SEC or low_mem:
                    WARM_PROCS.pop(proj, None)
                    to_kill.append(proc)
        for p in to_kill:
            kill_proc_tree(p)

        # Rotate agy CLI logs every 30 min
        if now - last_log_clean >= 1800:
            cleanup_agy_logs(max_files=30, max_age_days=7)
            last_log_clean = now


def build_state_snapshot(force_probe: bool = False) -> dict:
    cfg = load_config()
    probe = probe_agy_models(force=force_probe)
    oauth = get_oauth_status(force_probe=False)
    projects_map, current_project = load_projects_map()
    sessions = load_sessions()
    projects_list = []
    for name, cwd in projects_map.items():
        nf = notes_file_for(name)
        nbytes = nf.stat().st_size if nf.exists() else 0
        sess = sessions.get(name) or {}
        run = ACTIVE_RUNS.get(name)
        warm = WARM_PROCS.get(name)
        projects_list.append({
            "name": name,
            "cwd": cwd,
            "current": name == current_project,
            "running": bool(run),
            "warm": bool(warm and warm.get("proc") and warm["proc"].poll() is None),
            "has_history": bool(sess.get("session_id")),
            "session_id": sess.get("session_id") or "",
            "has_notes": nbytes > 0,
            "notes_bytes": nbytes,
        })

    live_models = probe.get("models") or []
    model_choices = list(FALLBACK_MODELS) + live_models
    auth_ready = (
        bool(oauth["logged_in"])
        if cfg["auth_mode"] == "oauth-personal"
        else bool(cfg["api_key"])
    )
    tg_token, tg_chat_id = get_telegram_creds()
    eff_model, eff_cli_effort = resolve_model_and_effort(cfg["model"], cfg["effort"], live_models)
    return {
        "ok": True,
        "service": "gemini-bridge",
        "engine": "agy",
        "gemini_version": cached_agy_version(),
        "current_project": current_project,
        "projects": projects_list,
        "model": cfg["model"],
        "effective_model": eff_model,
        "effort": cfg["effort"],
        "effective_effort": eff_cli_effort or (EFFORT_SUFFIX_RE.match(eff_model).group(2).lower() if EFFORT_SUFFIX_RE.match(eff_model) else "default"),
        "model_choices": model_choices,
        "approval_mode": cfg["approval_mode"],
        "inject_notes": cfg["inject_notes"],
        "mirror_to_tg": cfg["mirror_to_tg"],
        "warm_pool": cfg["warm_pool"],
        "telegram_available": bool(tg_token and tg_chat_id),
        "auth": {
            "mode": cfg["auth_mode"],
            "ready": auth_ready,
            "has_api_key": bool(cfg["api_key"]),
            "api_key_preview": mask_secret(cfg["api_key"]),
            "base_url": cfg["base_url"],
            "proxy_url": cfg["proxy_url"],
            "oauth": oauth,
        },
        "server": {
            "host": os.uname().nodename,
            "mem_available_mb": get_mem_available_mb(),
            "warm_procs": len(WARM_PROCS),
            "shared_projects_with_claude": SHARED_PROJECTS_FILE.exists(),
        },
    }


def fmt_tool_step(tool_name: str, params: dict) -> str:
    if not isinstance(params, dict) or not params:
        return tool_name
    for k in (
        "CommandLine", "command", "cmd",
        "Path", "file_path", "path", "TargetFile",
        "Query", "query", "pattern", "Url", "url", "dir_path",
    ):
        if k in params and params[k]:
            val = str(params[k]).replace("\n", " ").strip()
            if len(val) > 90:
                val = val[:87] + "..."
            return f"{tool_name}: {val}"
    compact = json.dumps(params, ensure_ascii=False)
    if len(compact) > 90:
        compact = compact[:87] + "..."
    return f"{tool_name} {compact}"


def fmt_tool_output(val) -> str:
    if val is None or val == "":
        return ""
    if isinstance(val, (dict, list)):
        try:
            txt = json.dumps(val, ensure_ascii=False, indent=2)
        except Exception:
            txt = str(val)
    else:
        txt = str(val)
    txt = ANSI_RE.sub("", txt).strip()
    if len(txt) > 2400:
        txt = txt[:2400] + "\n... (输出已截断)"
    return txt


def cleanup_oauth_session(sid: str):
    sess = OAUTH_SESSIONS.pop(sid, None)
    if not sess:
        return
    kill_proc_tree(sess.get("proc"))
    try:
        os.close(sess["master_fd"])
    except Exception:
        pass


def perform_agy_logout():
    evict_warm_proc()
    for sid in list(OAUTH_SESSIONS.keys()):
        cleanup_oauth_session(sid)
    cfg = load_config()
    env = build_cli_env(cfg)
    env["SSH_CONNECTION"] = "127.0.0.1 55555 127.0.0.1 22"
    try:
        subprocess.run(
            [AGY_BIN, "-p", "/logout"],
            capture_output=True,
            text=True,
            timeout=10,
            cwd=str(DATA_DIR),
            env=env,
        )
    except Exception:
        pass
    for fname in ("antigravity-oauth-token", "auth.json", "oauth_creds.json", "credentials.json", "token.json", "jetski_state.pbtxt"):
        p = AGY_HOME / fname
        if p.exists():
            try:
                p.unlink()
            except OSError:
                pass
    for extra in (
        Path("/root/.gemini/config"),
        Path("/root/.config/antigravity"),
        Path("/root/.local/share/antigravity"),
    ):
        if extra.exists():
            for fp in extra.rglob("*"):
                if fp.is_file() and any(k in fp.name.lower() for k in ("oauth", "token", "cred", "auth")):
                    try:
                        fp.unlink()
                    except OSError:
                        pass
    with STATE_LOCK:
        MODELS_CACHE.update({"ts": 0.0, "logged_in": False, "models": [], "error": ""})
    try:
        MODELS_CACHE_FILE.unlink(missing_ok=True)
    except OSError:
        pass


def start_oauth_pty_session(force: bool = False) -> dict:
    now = time.time()
    for sid in list(OAUTH_SESSIONS.keys()):
        if now - OAUTH_SESSIONS[sid]["created_at"] > 360:
            cleanup_oauth_session(sid)

    if force:
        perform_agy_logout()
    else:
        probe = probe_agy_models(force=True)
        if probe.get("logged_in"):
            return {"ok": True, "already_logged_in": True, "oauth": get_oauth_status(force_probe=False)}

    cfg = load_config()
    env = build_cli_env(cfg)
    env["TERM"] = "xterm-256color"
    env["SSH_CONNECTION"] = "127.0.0.1 55555 127.0.0.1 22"
    env["NO_BROWSER"] = "true"
    env.pop("DISPLAY", None)
    env.pop("WAYLAND_DISPLAY", None)
    env.pop("GEMINI_API_KEY", None)
    env.pop("GOOGLE_API_KEY", None)

    master_fd, slave_fd = pty.openpty()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 800, 0, 0))
    except Exception:
        pass

    proc = subprocess.Popen(
        [AGY_BIN],
        stdin=slave_fd,
        stdout=slave_fd,
        stderr=slave_fd,
        cwd=str(DATA_DIR),
        env=env,
        close_fds=True,
        start_new_session=True,
    )
    os.close(slave_fd)

    sid = uuid.uuid4().hex[:16]
    sess = {
        "proc": proc,
        "master_fd": master_fd,
        "buf": "",
        "auth_url": "",
        "sent_select": False,
        "ready_for_code": False,
        "done": False,
        "created_at": now,
        "lock": threading.Lock(),
        "ready_event": threading.Event(),
        "done_event": threading.Event(),
    }
    OAUTH_SESSIONS[sid] = sess

    def reader():
        try:
            while True:
                rlist, _, _ = select.select([master_fd], [], [], 0.25)
                if rlist:
                    try:
                        chunk = os.read(master_fd, 16384)
                    except OSError:
                        break
                    if not chunk:
                        break
                    text = ANSI_RE.sub("", chunk.decode("utf-8", errors="replace"))
                    with sess["lock"]:
                        sess["buf"] += text
                        if not sess["sent_select"] and "Google OAuth" in sess["buf"]:
                            sess["sent_select"] = True
                            threading.Timer(0.25, lambda: _safe_write(master_fd, b"\r")).start()

                        if not sess["auth_url"]:
                            m = OAUTH_URL_RE.search(sess["buf"])
                            if m:
                                end_pos = m.end()
                                if end_pos < len(sess["buf"]) and sess["buf"][end_pos] in ("\n", " ", "\t"):
                                    sess["auth_url"] = m.group(1).strip()

                        if sess["auth_url"] and (
                            "authorization code" in sess["buf"].lower()
                            or "paste it below" in sess["buf"].lower()
                        ):
                            sess["ready_for_code"] = True
                            sess["ready_event"].set()
                if proc.poll() is not None:
                    break
        finally:
            with sess["lock"]:
                sess["done"] = True
            sess["ready_event"].set()
            sess["done_event"].set()

    threading.Thread(target=reader, daemon=True).start()
    sess["ready_event"].wait(timeout=22.0)

    with sess["lock"]:
        auth_url = sess["auth_url"]
        done = sess["done"]
        buf_tail = sess["buf"][-800:].strip()

    if auth_url:
        return {"ok": True, "session_id": sid, "auth_url": auth_url, "already_logged_in": False}
    probe = probe_agy_models(force=True)
    if probe.get("logged_in"):
        cleanup_oauth_session(sid)
        return {"ok": True, "already_logged_in": True, "oauth": get_oauth_status(force_probe=False)}
    cleanup_oauth_session(sid)
    return {
        "ok": False,
        "error": f"未能获取到 Antigravity CLI 官方 OAuth 登录链接（done={done}）",
        "detail": buf_tail,
    }


def _safe_write(fd: int, data: bytes):
    try:
        os.write(fd, data)
    except OSError:
        pass


def submit_oauth_code(sid: str, code: str) -> dict:
    sess = OAUTH_SESSIONS.get(sid)
    if not sess:
        return {"ok": False, "error": "OAuth 会话不存在或已超时，请重新点击获取登录链接"}
    code = (code or "").strip()
    if not code:
        return {"ok": False, "error": "授权码不能为空"}
    try:
        os.write(sess["master_fd"], code.encode("utf-8"))
        time.sleep(0.2)
        os.write(sess["master_fd"], b"\r")
    except OSError as exc:
        cleanup_oauth_session(sid)
        return {"ok": False, "error": f"写入授权码失败：{exc}"}

    deadline = time.time() + 25.0
    time.sleep(1.5)
    while time.time() < deadline:
        probe = probe_agy_models(force=True)
        if probe.get("logged_in"):
            save_config({"auth_mode": "oauth-personal"})
            cleanup_oauth_session(sid)
            snap = build_state_snapshot(force_probe=True)
            broadcast_event("state", snap)
            return {
                "ok": True,
                "oauth": snap["auth"]["oauth"],
                "state": snap,
                "message": f"Antigravity CLI Google OAuth 登录成功（已获取 {len(probe.get('models') or [])} 个可用模型）",
            }
        if sess["done_event"].is_set():
            break
        time.sleep(1.2)

    with sess["lock"]:
        buf_tail = sess["buf"][-800:].strip()
    probe = probe_agy_models(force=True)
    cleanup_oauth_session(sid)
    if probe.get("logged_in"):
        save_config({"auth_mode": "oauth-personal"})
        snap = build_state_snapshot(force_probe=True)
        broadcast_event("state", snap)
        return {"ok": True, "oauth": snap["auth"]["oauth"], "state": snap, "message": "Google 官方 OAuth 登录成功"}
    return {
        "ok": False,
        "error": "授权码校验未通过或超时，请确认复制完整授权码后重试",
        "detail": buf_tail,
    }


PROTECTED_DELETE_PATHS = {
    "/", "/root", "/home", "/etc", "/var", "/var/lib", "/usr", "/bin", "/sbin",
    "/lib", "/lib64", "/opt", "/tmp", "/boot", "/dev", "/proc", "/sys", "/run",
    "/srv", "/mnt", "/media", "/root/work", "/opt/1panel", "/opt/claude-telegram",
    "/opt/gemini-bridge", "/var/lib/claude-telegram", "/var/lib/gemini-bridge",
}


def is_safe_dir_to_delete(raw_cwd: str, remaining_projects: dict) -> tuple[bool, str]:
    if not raw_cwd or not str(raw_cwd).strip():
        return False, "目录路径为空"
    p_raw = Path(raw_cwd)
    if not p_raw.is_absolute():
        return False, "仅允许删除绝对路径目录"
    p_res = p_raw.resolve()
    p_str = str(p_res)
    if p_str in PROTECTED_DELETE_PATHS or p_res == SHARED_CHAT_DIR.resolve() or p_res == DATA_DIR.resolve():
        return False, f"受保护的系统/服务目录禁止删除：{p_str}"
    if len(p_res.parts) < 3:
        return False, f"路径层级过浅，拒绝删除：{p_str}"
    for other_name, other_cwd in (remaining_projects or {}).items():
        try:
            other_res = Path(other_cwd).resolve()
            if p_res == other_res or p_res in other_res.parents:
                return False, f"目录与其他保留项目「{other_name}」重叠，已跳过目录删除"
        except Exception:
            continue
    return True, ""


def purge_project_artifacts(name: str, raw_cwd: str, remaining_projects: dict) -> dict:
    """Completely delete project directory (with safety checks), notes, and Claude/Gemini histories."""
    deleted_dir = False
    dir_skip_reason = ""
    if raw_cwd:
        safe, reason = is_safe_dir_to_delete(raw_cwd, remaining_projects)
        if safe:
            p_raw = Path(raw_cwd)
            if p_raw.is_symlink():
                p_raw.unlink(missing_ok=True)
                deleted_dir = True
            elif p_raw.exists():
                if p_raw.is_dir():
                    shutil.rmtree(p_raw)
                else:
                    p_raw.unlink(missing_ok=True)
                deleted_dir = True
        else:
            dir_skip_reason = reason

    # Remove shared notes + fallback notes
    for nf in (notes_file_for(name), FALLBACK_NOTES_DIR / f"{safe_proj_filename(name)}.md"):
        try:
            nf.unlink(missing_ok=True)
        except OSError:
            pass

    # Remove Gemini history + session
    try:
        history_file_for(name).unlink(missing_ok=True)
    except OSError:
        pass
    set_project_session(name, None)

    # Remove Claude history + .hist-<proj> marker so both bots are 100% clean
    if SHARED_CHAT_DIR.exists():
        claude_safe = re.sub(r"[^\w.\-\u4e00-\u9fff]", "_", name) or "default"
        for cp in (
            SHARED_CHAT_DIR / "history" / f"{claude_safe}.jsonl",
            SHARED_CHAT_DIR / f".hist-{name}",
        ):
            try:
                cp.unlink(missing_ok=True)
            except OSError:
                pass

    return {
        "deleted_dir": deleted_dir,
        "dir_skip_reason": dir_skip_reason,
    }


def stop_project_run(project: str) -> bool:
    proc = None
    with STATE_LOCK:
        run = ACTIVE_RUNS.get(project)
        if run:
            run["stopped"] = True
            proc = run.get("proc")
        warm = WARM_PROCS.pop(project, None)
        if not proc and warm:
            proc = warm.get("proc")
    if not proc:
        return False
    kill_proc_tree(proc)
    return True


def build_cli_prompt(text: str, project: str, cwd: str, resume_cid: str, inject_notes: bool, attachments: list) -> str:
    parts = []
    if attachments:
        lines = ["[用户附加图片文件（位于服务器工作区，请使用读图/文件工具查看后结合内容回答）："]
        for att in attachments[:4]:
            if isinstance(att, dict) and att.get("path"):
                lines.append(f"- {att['path']} ({att.get('name') or 'image'})")
        lines.append("]")
        parts.append("\n".join(lines))

    notes_path = notes_file_for(project)
    has_shared_notes = False
    if inject_notes and project != DEFAULT_PROJECT:
        notes_text = read_notes(project).strip()
        if not resume_cid and notes_text:
            has_shared_notes = True
            parts.append(
                f"[共享项目进度上下文 - 项目「{project}」，工作目录 `{cwd}`，与 Claude 机器人共享进度笔记 `{notes_path}`]\n"
                f"以下是该项目此前的进度笔记，请据此接续工作：\n\n{notes_text[:6000]}\n\n"
                f"[进度笔记结束]"
            )

    parts.append(text)

    if inject_notes and project != DEFAULT_PROJECT:
        hint = (
            f"（附注：项目「{project}」共享进度笔记位于 `{notes_path}`；"
            f"{'本次新会话已注入历史笔记，' if has_shared_notes else ''}"
            f"若本轮推进了多步骤或阶段性任务，结束前请用简洁 Markdown 更新该笔记，不超过 60 行；纯闲聊或一次性问答无需更新。）"
        )
        parts.append(hint)

    return "\n\n".join(parts)


class GeminiBridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def _send_json(self, status: int, payload: dict):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _check_auth(self) -> bool:
        if not BRIDGE_TOKEN:
            self._send_json(500, {"ok": False, "error": "BRIDGE_TOKEN not configured"})
            return False
        hdr = (self.headers.get("Authorization") or "").strip()
        token = hdr[7:].strip() if hdr.startswith("Bearer ") else ""
        if not token or not hmac.compare_digest(token, BRIDGE_TOKEN):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return False
        return True

    def _read_json(self, max_bytes: int = 12 * 1024 * 1024) -> dict:
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return {}
        if length > max_bytes:
            raise ValueError("Payload too large")
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {}

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/health":
            self._send_json(200, {
                "ok": True,
                "service": "gemini-bridge",
                "engine": "agy",
                "version": "2.1.0",
                "gemini_version": cached_agy_version(),
            })
            return

        if not self._check_auth():
            return

        if path == "/api/state":
            force = (qs.get("refresh") or [""])[0] in ("1", "true")
            self._send_json(200, build_state_snapshot(force_probe=force))
            return

        if path == "/api/history":
            projects_map, cur = load_projects_map()
            project = (qs.get("project") or [cur])[0].strip() or cur
            limit = max(10, min(300, int((qs.get("limit") or ["120"])[0])))
            sessions = load_sessions()
            with STATE_LOCK:
                run = ACTIVE_RUNS.get(project)
                live_snap = dict(run["live"]) if (run and isinstance(run.get("live"), dict)) else None
            self._send_json(200, {
                "ok": True,
                "project": project,
                "cwd": projects_map.get(project, ""),
                "has_history": bool((sessions.get(project) or {}).get("session_id")),
                "session_id": (sessions.get(project) or {}).get("session_id") or "",
                "messages": load_history(project, limit),
                "notes": read_notes(project),
                "live": live_snap,
            })
            return

        if path == "/api/notes":
            _, cur = load_projects_map()
            project = (qs.get("project") or [cur])[0].strip() or cur
            content = read_notes(project)
            self._send_json(200, {"ok": True, "project": project, "content": content, "bytes": len(content.encode("utf-8"))})
            return

        if path == "/api/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            q = queue.Queue(maxsize=250)
            with SSE_LOCK:
                SSE_SUBSCRIBERS.add(q)
            try:
                init_evt = f"event: state\ndata: {json.dumps(build_state_snapshot(), ensure_ascii=False)}\n\n"
                self.wfile.write(init_evt.encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=20)
                        self.wfile.write(msg.encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                with SSE_LOCK:
                    SSE_SUBSCRIBERS.discard(q)
            return

        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_PUT(self):
        parsed = urlparse(self.path)
        if not self._check_auth():
            return
        if parsed.path == "/api/notes":
            try:
                body = self._read_json()
                _, cur = load_projects_map()
                project = str(body.get("project") or cur).strip() or cur
                content = str(body.get("content") or "")
                nbytes = write_notes(project, content)
                broadcast_event("notes_updated", {"project": project, "notes": content, "bytes": nbytes})
                broadcast_event("state", build_state_snapshot())
                self._send_json(200, {"ok": True, "project": project, "bytes": nbytes})
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if not self._check_auth():
            return
        try:
            body = self._read_json()
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
            return

        if path == "/api/upload":
            projects_map, cur = load_projects_map()
            project = str(body.get("project") or cur).strip() or cur
            cwd = Path(projects_map.get(project) or projects_map.get(cur) or "/root")
            b64 = str(body.get("base64") or "").strip()
            if "," in b64 and b64.startswith("data:"):
                b64 = b64.split(",", 1)[1]
            if not b64:
                self._send_json(400, {"ok": False, "error": "缺少图片数据"})
                return
            try:
                raw_bytes = base64.b64decode(b64, validate=False)
            except Exception:
                self._send_json(400, {"ok": False, "error": "Base64 解码失败"})
                return
            if not raw_bytes or len(raw_bytes) > MAX_UPLOAD_BYTES:
                self._send_json(400, {"ok": False, "error": "图片体积超限（单张上限 8MB）"})
                return

            mime_type = str(body.get("mime_type") or "image/png").lower().strip()
            orig_name = Path(str(body.get("filename") or "image.png")).name
            ext = Path(orig_name).suffix.lower()
            if ext not in ALLOWED_IMAGE_EXTS:
                ext = MIME_TO_EXT.get(mime_type, ".png")
            safe_stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", Path(orig_name).stem).strip("._")[:40] or "img"
            up_dir = cwd / ".desk-uploads"
            up_dir.mkdir(parents=True, exist_ok=True)
            fname = f"{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}-{safe_stem}{ext}"
            target = up_dir / fname
            target.write_bytes(raw_bytes)
            self._send_json(200, {
                "ok": True,
                "project": project,
                "path": str(target),
                "name": orig_name,
                "mime_type": mime_type,
                "size": len(raw_bytes),
            })
            return

        if path == "/api/projects/switch":
            projects_map, _ = load_projects_map()
            target = str(body.get("project") or "").strip()
            if target not in projects_map:
                self._send_json(404, {"ok": False, "error": f"项目不存在：{target}"})
                return
            save_config({"current_project": target})
            snap = build_state_snapshot()
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/projects/create":
            projects_map, _ = load_projects_map()
            name = str(body.get("name") or "").strip()
            if not name or "/" in name or "\\" in name or ".." in name:
                self._send_json(400, {"ok": False, "error": "项目名称不合法"})
                return
            raw_path = str(body.get("path") or "").strip()
            target_dir = Path(raw_path).resolve() if raw_path else (Path("/root/work") / safe_proj_filename(name)).resolve()
            target_dir.mkdir(parents=True, exist_ok=True)
            projects_map[name] = str(target_dir)
            save_shared_projects(projects_map, name)
            snap = build_state_snapshot()
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/projects/delete":
            projects_map, cur = load_projects_map()
            name = str(body.get("project") or body.get("name") or "").strip()
            if not name:
                self._send_json(400, {"ok": False, "error": "请指定要删除的项目名称"})
                return
            if name == DEFAULT_PROJECT:
                self._send_json(400, {"ok": False, "error": "默认项目不能删除"})
                return
            if name not in projects_map:
                self._send_json(404, {"ok": False, "error": f"项目不存在：{name}"})
                return
            stop_project_run(name)
            evict_warm_proc(name)
            removed_cwd = projects_map.pop(name)
            next_cur = DEFAULT_PROJECT if cur == name or cur not in projects_map else cur
            if next_cur not in projects_map:
                next_cur = next(iter(projects_map.keys()))
            purge_info = purge_project_artifacts(name, removed_cwd, projects_map)
            with STATE_LOCK:
                pfile = SHARED_PROJECTS_FILE if SHARED_PROJECTS_FILE.exists() else FALLBACK_PROJECTS_FILE
                raw = read_json(pfile, {})
                if not isinstance(raw, dict):
                    raw = {}
                raw["projects"] = projects_map
                if raw.get("current") == name or raw.get("current") not in projects_map:
                    raw["current"] = next_cur
                atomic_write_json(pfile, raw, mode=0o644)
                save_config({"current_project": next_cur})
            snap = build_state_snapshot()
            snap["deleted"] = name
            snap["deleted_cwd"] = removed_cwd
            snap["deleted_dir"] = purge_info["deleted_dir"]
            if purge_info["dir_skip_reason"]:
                snap["dir_skip_reason"] = purge_info["dir_skip_reason"]
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/session/new":
            _, cur = load_projects_map()
            project = str(body.get("project") or cur).strip() or cur
            stop_project_run(project)
            evict_warm_proc(project)
            set_project_session(project, None)
            sys_msg = {
                "id": f"sys-{uuid.uuid4().hex[:10]}",
                "role": "system",
                "text": "已重置 Antigravity CLI (agy) 会话上下文（保留共享项目进度笔记）",
                "ts": time.time(),
            }
            append_history(project, sys_msg)
            broadcast_event("message", {"project": project, "message": sys_msg})
            snap = build_state_snapshot()
            broadcast_event("state", snap)
            self._send_json(200, {"ok": True, "project": project, "system_message": sys_msg, "state": snap})
            return

        if path == "/api/stop":
            _, cur = load_projects_map()
            project = str(body.get("project") or cur).strip() or cur
            stopped = stop_project_run(project)
            self._send_json(200, {"ok": True, "stopped": stopped, "project": project})
            return

        if path == "/api/models/refresh":
            snap = build_state_snapshot(force_probe=True)
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/settings":
            prev_cfg = load_config()
            next_cfg = save_config({
                "model": body.get("model"),
                "effort": body.get("effort"),
                "approval_mode": body.get("approval_mode"),
                "inject_notes": body.get("inject_notes"),
                "mirror_to_tg": body.get("mirror_to_tg"),
                "warm_pool": body.get("warm_pool"),
            })
            if (
                prev_cfg["model"] != next_cfg["model"]
                or prev_cfg["effort"] != next_cfg["effort"]
                or prev_cfg["approval_mode"] != next_cfg["approval_mode"]
                or not next_cfg["warm_pool"]
            ):
                evict_warm_proc()
            if body.get("new_session"):
                _, cur = load_projects_map()
                proj = str(body.get("project") or cur).strip() or cur
                evict_warm_proc(proj)
                set_project_session(proj, None)
            snap = build_state_snapshot()
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/auth/config":
            evict_warm_proc()
            save_config({
                "auth_mode": body.get("auth_mode"),
                "api_key": body.get("api_key"),
                "clear_api_key": bool(body.get("clear_api_key")),
                "base_url": body.get("base_url"),
                "proxy_url": body.get("proxy_url"),
            })
            snap = build_state_snapshot(force_probe=True)
            broadcast_event("state", snap)
            self._send_json(200, snap)
            return

        if path == "/api/auth/oauth/start":
            res = start_oauth_pty_session(force=bool(body.get("force")))
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/auth/oauth/submit":
            res = submit_oauth_code(str(body.get("session_id") or ""), str(body.get("code") or ""))
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/auth/oauth/logout":
            perform_agy_logout()
            snap = build_state_snapshot(force_probe=True)
            broadcast_event("state", snap)
            self._send_json(200, {"ok": True, "state": snap})
            return

        if path == "/api/chat":
            self._handle_chat(body)
            return

        self._send_json(404, {"ok": False, "error": "Not found"})

    def _handle_chat(self, body: dict):
        text = str(body.get("text") or "").strip()
        attachments = body.get("attachments") if isinstance(body.get("attachments"), list) else []
        if not text and not attachments:
            self._send_json(400, {"ok": False, "error": "消息内容不能为空"})
            return
        if not text:
            text = "请查看我上传的图片并分析内容。"

        cfg = load_config()
        if cfg["auth_mode"] == "gemini-api-key" and not cfg["api_key"]:
            self._send_json(400, {"ok": False, "error": "当前为 API Key 模式，请先在右上角「配置」中填写 GEMINI_API_KEY"})
            return
        probe = probe_agy_models(force=False)
        if cfg["auth_mode"] == "oauth-personal" and not probe.get("logged_in"):
            probe = probe_agy_models(force=True)
            if not probe.get("logged_in"):
                self._send_json(400, {"ok": False, "error": "尚未登录 Antigravity CLI，请点击右上角「配置」完成 Google 官方 OAuth 登录"})
                return

        projects_map, cur = load_projects_map()
        project = str(body.get("project") or cur).strip() or cur
        cwd = projects_map.get(project) or projects_map.get(cur) or "/root"
        if not os.path.isdir(cwd):
            os.makedirs(cwd, exist_ok=True)

        with STATE_LOCK:
            if project in ACTIVE_RUNS:
                self._send_json(409, {"ok": False, "error": f"项目「{project}」已有任务正在执行中，请等待或点击停止"})
                return

        sessions = load_sessions()
        resume_cid = (sessions.get(project) or {}).get("session_id") or ""
        req_model = str(body.get("model") or cfg["model"] or "auto").strip() or "auto"
        req_effort = str(body.get("effort") or cfg["effort"] or "default").strip().lower()
        effective_model, cli_effort = resolve_model_and_effort(req_model, req_effort, probe.get("models") or [])

        approval_mode = str(body.get("approval_mode") or cfg["approval_mode"] or "yolo").strip()
        if approval_mode not in VALID_APPROVAL_MODES:
            approval_mode = "yolo"
        mirror_tg = bool(body["mirror_to_tg"]) if isinstance(body.get("mirror_to_tg"), bool) else cfg["mirror_to_tg"]

        clean_attachments = [
            {
                "name": str(a.get("name") or "image"),
                "path": str(a.get("path") or ""),
                "mime_type": str(a.get("mime_type") or "image/png"),
                "size": int(a.get("size") or 0),
            }
            for a in attachments[:4]
            if isinstance(a, dict) and a.get("path")
        ]

        user_msg = {
            "id": f"usr-{uuid.uuid4().hex[:10]}",
            "role": "user",
            "text": text,
            "attachments": clean_attachments if clean_attachments else None,
            "ts": time.time(),
            "project": project,
        }
        if not user_msg["attachments"]:
            user_msg.pop("attachments", None)
        append_history(project, user_msg)

        if mirror_tg:
            att_note = f"\n[附带 {len(clean_attachments)} 张图片]" if clean_attachments else ""
            mirror_to_telegram_async(f"✨ [Gemini · {project}] 你：\n{text[:3200]}{att_note}")

        notes_path = notes_file_for(project)
        notes_mtime_before = notes_path.stat().st_mtime if notes_path.exists() else 0.0
        cli_prompt = build_cli_prompt(text, project, cwd, resume_cid, cfg["inject_notes"], clean_attachments)

        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        def emit(evt_name: str, data: dict):
            try:
                chunk = f"event: {evt_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                self.wfile.write(chunk.encode("utf-8"))
                self.wfile.flush()
            except Exception:
                pass

        emit("user_message", {"message": user_msg})
        broadcast_event("message", {"project": project, "message": user_msg})

        t0 = time.time()
        run_id = uuid.uuid4().hex[:12]
        live_state = {
            "run_id": run_id,
            "project": project,
            "model": effective_model,
            "content": "",
            "activity": "正在连接远程 Antigravity CLI...",
            "steps": [],
            "elapsed_s": 0.0,
            "warm": False,
        }

        # Try warm process pool first; fall back to cold one-shot agy -p if unavailable
        warm_entry = get_or_spawn_warm_proc(project, cwd, effective_model, cli_effort, approval_mode, resume_cid, cfg)
        use_warm = False
        proc = None
        stderr_lines = []
        t_err = None

        if warm_entry is not None:
            proc = warm_entry["proc"]
            stderr_lines = warm_entry["stderr_lines"]
            try:
                # Drain any leftover stale output lines before sending new turn
                while select.select([proc.stdout], [], [], 0.0)[0]:
                    if not proc.stdout.readline():
                        break
                msg_line = json.dumps({
                    "event": "user",
                    "message": {"role": "user", "content": cli_prompt},
                }, ensure_ascii=False) + "\n"
                proc.stdin.write(msg_line)
                proc.stdin.flush()
                use_warm = True
                live_state["warm"] = warm_entry["warm_turns"] > 0
                if warm_entry["warm_turns"] > 0:
                    live_state["activity"] = f"热进程复用 ({effective_model})，等待输出..."
            except Exception:
                evict_warm_proc(project)
                warm_entry = None
                proc = None

        if not use_warm:
            cmd = [
                AGY_BIN,
                "-p", cli_prompt,
                "--output-format", "stream-json",
            ]
            if effective_model and effective_model != "auto":
                cmd.extend(["--model", effective_model])
            if cli_effort:
                cmd.extend(["--effort", cli_effort])
            if approval_mode == "yolo":
                cmd.append("--dangerously-skip-permissions")
            elif approval_mode == "auto_edit":
                cmd.extend(["--mode", "accept-edits"])
            elif approval_mode == "plan":
                cmd.extend(["--mode", "plan"])
            if resume_cid:
                cmd.extend(["--conversation", resume_cid])

            env = build_cli_env(cfg)
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                cwd=cwd,
                env=env,
                text=True,
                bufsize=1,
                start_new_session=True,
            )
            stderr_lines = []

            def drain_stderr():
                try:
                    for line in proc.stderr:
                        clean = ANSI_RE.sub("", line).strip()
                        if clean:
                            stderr_lines.append(clean)
                except Exception:
                    pass

            t_err = threading.Thread(target=drain_stderr, daemon=True)
            t_err.start()

        run_record = {"proc": proc, "run_id": run_id, "started_at": t0, "stopped": False, "live": live_state}
        with STATE_LOCK:
            ACTIVE_RUNS[project] = run_record
        broadcast_event("run_start", dict(live_state))
        broadcast_event("state", build_state_snapshot())

        content_buf = ""
        steps = []
        step_index_map = {}
        active_model = effective_model
        new_cid = resume_cid
        usage_stats = {}
        result_status = ""
        error_msgs = []
        active_tools = 0
        saw_user_input = not use_warm
        last_agent_done_ts = 0.0
        last_broadcast_ts = 0.0
        warm_broken = False

        if use_warm and warm_entry and warm_entry.get("warm_turns", 0) > 0:
            if warm_entry.get("active_model"):
                active_model = warm_entry["active_model"]
            if warm_entry.get("conversation_id"):
                new_cid = warm_entry["conversation_id"]
            emit("init", {"session_id": new_cid, "model": active_model, "elapsed_s": 0.0, "warm": True})

        def maybe_broadcast_delta(force: bool = False):
            nonlocal last_broadcast_ts
            now = time.time()
            if force or (now - last_broadcast_ts >= 0.25):
                last_broadcast_ts = now
                broadcast_event("run_delta", dict(live_state))

        try:
            while True:
                if use_warm:
                    rlist, _, _ = select.select([proc.stdout], [], [], 0.25)
                    if not rlist:
                        if proc.poll() is not None:
                            warm_broken = True
                            break
                        if (
                            last_agent_done_ts > 0
                            and active_tools == 0
                            and content_buf.strip()
                            and (time.time() - last_agent_done_ts) >= 1.1
                        ):
                            result_status = "SUCCESS"
                            break
                        continue
                    raw_line = proc.stdout.readline()
                    if not raw_line:
                        warm_broken = True
                        break
                else:
                    raw_line = proc.stdout.readline()
                    if not raw_line:
                        break

                line = raw_line.strip()
                if not line or not line.startswith("{"):
                    continue
                elapsed_s = round(time.time() - t0, 1)
                try:
                    evt = json.loads(line)
                except Exception:
                    continue

                ename = evt.get("event", "")
                if ename == "init":
                    cid = str(evt.get("conversation_id") or "")
                    if cid:
                        new_cid = cid
                        set_project_session(project, new_cid)
                        if warm_entry:
                            warm_entry["conversation_id"] = new_cid
                    init_obj = evt.get("init") if isinstance(evt.get("init"), dict) else {}
                    if init_obj.get("model"):
                        active_model = str(init_obj["model"])
                        if warm_entry:
                            warm_entry["active_model"] = active_model
                    live_state["model"] = active_model
                    live_state["elapsed_s"] = elapsed_s
                    live_state["activity"] = f"已连接 {active_model}，等待输出..."
                    emit("init", {"session_id": new_cid, "model": active_model, "elapsed_s": elapsed_s, "warm": live_state["warm"]})
                    maybe_broadcast_delta(force=True)

                elif ename == "step_update":
                    su = evt.get("step_update") if isinstance(evt.get("step_update"), dict) else {}
                    cid = str(su.get("conversation_id") or "")
                    if cid and not new_cid:
                        new_cid = cid
                        set_project_session(project, new_cid)
                        if warm_entry:
                            warm_entry["conversation_id"] = new_cid
                    stype = str(su.get("step_type") or "")
                    st_state = str(su.get("state") or "")
                    sidx = str(su.get("step_index", len(steps)))

                    if stype == "user_input":
                        saw_user_input = True
                        last_agent_done_ts = 0.0
                        continue

                    if isinstance(su.get("usage"), dict) and su["usage"]:
                        usage_stats = su["usage"]

                    if stype == "agent_response":
                        delta = str(su.get("text_delta") or "")
                        if delta:
                            content_buf += delta
                            live_state["content"] = content_buf
                            live_state["elapsed_s"] = elapsed_s
                            live_state["activity"] = ""
                            emit("delta", {
                                "content": content_buf,
                                "elapsed_s": elapsed_s,
                                "model": active_model,
                            })
                            maybe_broadcast_delta()
                        if st_state == "DONE":
                            last_agent_done_ts = time.time()
                        else:
                            last_agent_done_ts = 0.0

                    elif stype == "tool":
                        last_agent_done_ts = 0.0
                        ti = su.get("tool_info") if isinstance(su.get("tool_info"), dict) else {}
                        tname = str(su.get("tool_name") or ti.get("name") or "tool")
                        params = ti.get("parameters") if isinstance(ti.get("parameters"), dict) else {}
                        label = fmt_tool_step(tname, params)
                        step_status = "running" if st_state == "ACTIVE" else ("error" if ti.get("error") else "success")
                        out_preview = fmt_tool_output(ti.get("output"))
                        err_preview = fmt_tool_output(ti.get("error"))
                        dur = su.get("duration_seconds")
                        dur_s = round(float(dur), 2) if isinstance(dur, (int, float)) else None

                        if sidx in step_index_map:
                            item = steps[step_index_map[sidx]]
                            prev_running = item.get("status") == "running"
                            item["label"] = label
                            item["status"] = step_status
                            if out_preview:
                                item["output"] = out_preview
                            if err_preview:
                                item["error"] = err_preview
                            if dur_s is not None:
                                item["duration_s"] = dur_s
                            if prev_running and step_status != "running":
                                active_tools = max(0, active_tools - 1)
                        else:
                            step_index_map[sidx] = len(steps)
                            if step_status == "running":
                                active_tools += 1
                            entry_obj = {"id": sidx, "tool": tname, "label": label, "status": step_status}
                            if out_preview:
                                entry_obj["output"] = out_preview
                            if err_preview:
                                entry_obj["error"] = err_preview
                            if dur_s is not None:
                                entry_obj["duration_s"] = dur_s
                            steps.append(entry_obj)

                        live_state["activity"] = label
                        live_state["steps"] = list(steps)
                        live_state["elapsed_s"] = elapsed_s
                        emit("tool", {
                            "activity": label,
                            "steps": steps,
                            "elapsed_s": elapsed_s,
                        })
                        maybe_broadcast_delta(force=True)

                    elif su.get("subagent_info"):
                        last_agent_done_ts = 0.0
                        sa = su.get("subagent_info")
                        subs = sa.get("subagents") if isinstance(sa, dict) else []
                        roles = ", ".join(str(x.get("role") or x.get("type_name") or "subagent") for x in subs if isinstance(x, dict))
                        label = f"subagent: {roles or 'running'}"
                        step_status = "running" if st_state == "ACTIVE" else "success"
                        if sidx in step_index_map:
                            prev_running = steps[step_index_map[sidx]].get("status") == "running"
                            steps[step_index_map[sidx]]["status"] = step_status
                            if prev_running and step_status != "running":
                                active_tools = max(0, active_tools - 1)
                        else:
                            step_index_map[sidx] = len(steps)
                            if step_status == "running":
                                active_tools += 1
                            steps.append({"id": sidx, "tool": "subagent", "label": label, "status": step_status})
                        live_state["activity"] = label
                        live_state["steps"] = list(steps)
                        live_state["elapsed_s"] = elapsed_s
                        emit("tool", {"activity": label, "steps": steps, "elapsed_s": elapsed_s})
                        maybe_broadcast_delta(force=True)

                elif ename == "result":
                    # In warm mode, ignore any stale result line left over before our turn's user_input
                    if use_warm and not saw_user_input:
                        continue
                    res_obj = evt.get("result") if isinstance(evt.get("result"), dict) else {}
                    cid = str(res_obj.get("conversation_id") or "")
                    if cid:
                        new_cid = cid
                        set_project_session(project, new_cid)
                        if warm_entry:
                            warm_entry["conversation_id"] = new_cid
                    result_status = str(res_obj.get("status") or "")
                    if isinstance(res_obj.get("usage"), dict) and res_obj["usage"]:
                        usage_stats = res_obj["usage"]
                    final_resp = str(res_obj.get("response") or "")
                    if final_resp.strip() and not content_buf.strip():
                        content_buf = final_resp
                    if res_obj.get("error"):
                        error_msgs.append(str(res_obj["error"]))
                    if use_warm:
                        break

            if use_warm:
                rc = 0 if (proc.poll() is None and not warm_broken) else (proc.poll() if proc.poll() is not None else -1)
                if warm_entry and rc == 0 and not run_record["stopped"] and result_status in ("", "SUCCESS"):
                    warm_entry["warm_turns"] += 1
                    warm_entry["last_used"] = time.time()
                else:
                    evict_warm_proc(project)
            else:
                rc = proc.wait(timeout=15)
        except Exception as exc:
            error_msgs.append(str(exc))
            kill_proc_tree(proc)
            if use_warm:
                evict_warm_proc(project)
            rc = proc.poll() if proc.poll() is not None else -1
        finally:
            if t_err:
                t_err.join(timeout=2)
            with STATE_LOCK:
                if ACTIVE_RUNS.get(project, {}).get("run_id") == run_id:
                    ACTIVE_RUNS.pop(project, None)

        duration_s = round(time.time() - t0, 1)
        status = "ok"
        if run_record["stopped"] or (rc in (-15, -9, 143, 137) and not content_buf.strip()):
            status = "stopped"
            if not content_buf.strip():
                content_buf = "(任务已手动停止)"
        elif rc != 0 and not content_buf.strip():
            status = "error"
            err_detail = "\n".join(error_msgs or stderr_lines[-8:]) or f"agy 退出码 {rc}"
            if resume_cid and ("conversation" in err_detail.lower() or "not found" in err_detail.lower()):
                set_project_session(project, None)
            content_buf = f"⚠️ Antigravity CLI (agy) 执行失败：\n\n```\n{err_detail[:1800]}\n```"
        elif result_status and result_status != "SUCCESS" and not content_buf.strip():
            status = "stopped" if result_status in ("CANCELED", "INTERRUPTED") else "error"
            err_detail = "\n".join(error_msgs or stderr_lines[-6:]) or f"状态：{result_status}"
            content_buf = f"⚠️ Antigravity CLI 返回 {result_status}：\n\n```\n{err_detail[:1800]}\n```"

        assistant_msg = {
            "id": f"ast-{uuid.uuid4().hex[:10]}",
            "role": "assistant",
            "text": content_buf.strip() or "(无文本输出)",
            "steps": steps,
            "model": active_model,
            "effort": cli_effort or (EFFORT_SUFFIX_RE.match(active_model).group(2).lower() if EFFORT_SUFFIX_RE.match(active_model) else ""),
            "auth_mode": cfg["auth_mode"],
            "approval_mode": approval_mode,
            "duration_s": duration_s,
            "warm": bool(live_state.get("warm")),
            "stats": usage_stats,
            "status": status,
            "ts": time.time(),
            "project": project,
        }
        append_history(project, assistant_msg)

        # Check if agy updated shared notes/<proj>.md during this turn
        if notes_path.exists():
            try:
                if notes_path.stat().st_mtime > notes_mtime_before:
                    new_notes = read_notes(project)
                    broadcast_event("notes_updated", {"project": project, "notes": new_notes, "bytes": len(new_notes.encode("utf-8"))})
            except Exception:
                pass

        if mirror_tg and assistant_msg["text"]:
            mirror_to_telegram_async(f"✨ [Gemini · {project} · {active_model}]\n{assistant_msg['text']}")

        emit("done", {"message": assistant_msg, "session_id": new_cid})
        broadcast_event("run_end", {"project": project, "run_id": run_id, "message": assistant_msg, "session_id": new_cid})
        broadcast_event("state", build_state_snapshot())


def main():
    ensure_dirs()
    cleanup_agy_logs(max_files=30, max_age_days=7)
    # Kick off non-blocking background warm cache refresh if disk cache is missing/stale
    if not MODELS_CACHE.get("ts") or (time.time() - MODELS_CACHE["ts"] >= MODELS_TTL_SEC):
        _trigger_async_models_refresh()
    threading.Thread(target=maintenance_loop, daemon=True).start()
    srv = ThreadingHTTPServer((HOST, PORT), GeminiBridgeHandler)
    srv.daemon_threads = True
    print(f"[gemini-bridge/agy] listening on http://{HOST}:{PORT} (agy={cached_agy_version()})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        evict_warm_proc()
        srv.server_close()


if __name__ == "__main__":
    main()
