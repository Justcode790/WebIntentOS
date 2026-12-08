/** Shared constants so the no-flash script and the React toggle cannot drift. */
export const THEME_STORAGE_KEY = 'intentos:theme';
export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

/**
 * Runs before first paint, inlined into <head>.
 *
 * It must be synchronous and dependency-free: if the attribute is set after
 * hydration instead, a light-mode user sees a dark flash on every navigation.
 * Written as a string because it has to execute outside React entirely.
 */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem('${THEME_STORAGE_KEY}');
    var mode = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
    var prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    var resolved = mode === 'system' ? (prefersLight ? 'light' : 'dark') : mode;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themeMode = mode;
  } catch (e) {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.themeMode = 'system';
  }
})();
`.trim();
