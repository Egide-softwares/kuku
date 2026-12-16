export type Theme = 'system' | 'light' | 'dark';
const dark = matchMedia('(prefers-color-scheme: dark)');

export const readTheme = () => (localStorage.getItem('pf.theme') as Theme | null) ?? 'system';

export function applyTheme(theme: Theme) {
  localStorage.setItem('pf.theme', theme);
  document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && dark.matches));
}
dark.addEventListener('change', () => applyTheme(readTheme()));
