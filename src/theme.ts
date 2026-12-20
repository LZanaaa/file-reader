import type { AppTheme } from './storage/progressStore';

export function applyTheme(theme: AppTheme): void {
  const resolved: AppTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.content = resolved === 'light' ? '#f2f0eb' : '#0d0d0d';
  }
}
