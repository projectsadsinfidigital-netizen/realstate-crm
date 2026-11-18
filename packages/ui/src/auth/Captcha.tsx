import { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile CAPTCHA for sign-in. Only shown when VITE_TURNSTILE_SITE_KEY is set.
 * The token is checked by Supabase Auth itself (Authentication → Attack Protection → CAPTCHA),
 * so a script calling Supabase directly cannot skip it once that setting is on.
 */
export const captchaSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || null;

interface Turnstile {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<void> | null = null;
function loadScript() {
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('Could not load the security check.'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Renders the widget; calls onToken with a fresh token (or null when it expires). Bump `resetKey` after each attempt – tokens are single-use. */
export function Captcha({ onToken, resetKey }: { onToken: (token: string | null) => void; resetKey: number }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;

  useEffect(() => {
    if (!captchaSiteKey) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: captchaSiteKey,
          callback: (t: string) => cb.current(t),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => cb.current(null));
    return () => {
      cancelled = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey && widget.current) {
      cb.current(null);
      window.turnstile?.reset(widget.current);
    }
  }, [resetKey]);

  if (!captchaSiteKey) return null;
  return <div ref={box} className="min-h-[65px]" />;
}
