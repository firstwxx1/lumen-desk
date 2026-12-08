/**
 * Universal Clipboard Helper
 * Works seamlessly in BOTH Secure Contexts (HTTPS / localhost) AND plain HTTP
 * public-IP VPS deployments (where navigator.clipboard is undefined).
 */
export async function copyToClipboard(text) {
  const str = String(text ?? '');
  if (!str) return false;

  // 1. Prefer Async Clipboard API when available in a Secure Context
  if (
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  // 2. Reliable DOM textarea fallback (works on plain HTTP IP, modals & mobile browsers)
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.width = '2em';
    ta.style.height = '2em';
    ta.style.padding = '0';
    ta.style.border = 'none';
    ta.style.outline = 'none';
    ta.style.boxShadow = 'none';
    ta.style.background = 'transparent';
    ta.style.opacity = '0';
    ta.style.fontSize = '16px'; // prevent iOS Safari zoom

    const activeEl = document.activeElement;
    document.body.appendChild(ta);

    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, str.length);

    const ok = document.execCommand('copy');
    document.body.removeChild(ta);

    if (activeEl && typeof activeEl.focus === 'function') {
      try {
        activeEl.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
    return Boolean(ok);
  } catch {
    return false;
  }
}
