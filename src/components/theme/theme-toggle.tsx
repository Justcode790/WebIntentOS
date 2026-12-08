'use client';

import * as React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/misc';
import { THEME_MODES, THEME_STORAGE_KEY, isThemeMode, type ThemeMode } from './theme';

const ICON: Record<ThemeMode, React.ComponentType<{ className?: string }>> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

const LABEL: Record<ThemeMode, string> = {
  system: 'Following your system theme',
  light: 'Light theme',
  dark: 'Dark theme',
};

function resolve(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function apply(mode: ThemeMode): void {
  document.documentElement.dataset.theme = resolve(mode);
  document.documentElement.dataset.themeMode = mode;
}

/**
 * `<html data-theme-mode>` is the single source of truth — the inline boot
 * script sets it before the first paint, so React must *read* it rather than
 * hold its own copy. `useSyncExternalStore` is the right tool for that: it
 * subscribes to external mutable state, renders the server snapshot during
 * hydration (no mismatch) and re-renders once the real value is readable.
 */
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  const query = window.matchMedia('(prefers-color-scheme: light)');
  // While following the system, the OS flipping must re-resolve the theme.
  const onSystemChange = () => {
    if (document.documentElement.dataset.themeMode === 'system') apply('system');
    onStoreChange();
  };
  query.addEventListener('change', onSystemChange);
  return () => {
    listeners.delete(onStoreChange);
    query.removeEventListener('change', onSystemChange);
  };
}

function getSnapshot(): ThemeMode {
  const value = document.documentElement.dataset.themeMode;
  return isThemeMode(value) ? value : 'system';
}

/** Server and hydration both assume "system": the neutral, flash-free default. */
function getServerSnapshot(): ThemeMode {
  return 'system';
}

/** Cycles system → light → dark. */
export function ThemeToggle() {
  const mode = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const Icon = ICON[mode];

  function cycle() {
    const next = THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length]!;
    apply(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* private mode: the choice simply does not persist */
    }
    notify();
  }

  return (
    <Tooltip label={LABEL[mode]}>
      <Button
        size="icon-sm"
        variant="ghost"
        onClick={cycle}
        aria-label={`Theme: ${mode}. Click to change.`}
      >
        <Icon className="size-4" />
      </Button>
    </Tooltip>
  );
}
