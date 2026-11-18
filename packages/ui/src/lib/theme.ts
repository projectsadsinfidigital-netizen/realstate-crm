/**
 * Light / dark / system theme. The choice is remembered per browser (localStorage) and applied as the
 * `dark` class on <html>; the dark palette itself is in theme-dark.css.
 */
import { useEffect, useState } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'rems-theme';
const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

export function getThemeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'light';
  } catch {
    return 'light';
  }
}

function apply(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && !!media()?.matches);
  document.documentElement.classList.toggle('dark', dark);
}

/** Call once before rendering, so the page never flashes the wrong theme. */
export function initTheme() {
  apply(getThemeChoice());
  // "System" follows the operating-system setting live.
  media()?.addEventListener('change', () => getThemeChoice() === 'system' && apply('system'));
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    /* storage unavailable – still applies for this page */
  }
  apply(choice);
  window.dispatchEvent(new Event('rems-theme'));
}

export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(getThemeChoice);
  useEffect(() => {
    const sync = () => setChoice(getThemeChoice());
    window.addEventListener('rems-theme', sync);
    return () => window.removeEventListener('rems-theme', sync);
  }, []);
  return [choice, setThemeChoice];
}
