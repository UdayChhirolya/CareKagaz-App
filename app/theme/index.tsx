import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme, type ViewStyle } from 'react-native';

import { categoryTints, palette, type Colors } from './tokens';

export * from './tokens';

/* ───────── Light / dark / follow the phone ───────── */

export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'carekagaz.theme';

type ThemeState = { mode: ThemeMode; scheme: 'light' | 'dark'; setMode: (m: ThemeMode) => void };
const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme() === 'dark' ? 'dark' : 'light';
  const [mode, setModeState] = useState<ThemeMode>('system');

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') setModeState(v);
      })
      .catch(() => {});
  }, []);

  const value = useMemo<ThemeState>(
    () => ({
      mode,
      scheme: mode === 'system' ? system : mode,
      setMode: (m) => {
        setModeState(m);
        AsyncStorage.setItem(KEY, m).catch(() => {});
      },
    }),
    [mode, system],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext);
  const system = useColorScheme() === 'dark' ? 'dark' : 'light';
  return ctx ?? { mode: 'system', scheme: system, setMode: () => {} };
}

export function useColors(): Colors {
  return useTheme().scheme === 'dark' ? palette.dark : palette.light;
}

/** Soft colour pair for a document category: [background, icon]. */
export function useCategoryTint(category: string): [string, string] {
  const { scheme } = useTheme();
  const t = categoryTints[category] ?? categoryTints.other;
  return scheme === 'dark' ? t.dark : t.light;
}

/**
 * Card elevation that looks the same on Android, iOS and the web. Uses CSS-style
 * boxShadow everywhere: Android's `elevation` drew a heavy grey band. In dark
 * mode cards lean on their border instead, so the shadow stays faint.
 */
export function elevation(c: Colors, level: 1 | 2 | 3 = 1): ViewStyle {
  const y = level === 1 ? 1 : level === 2 ? 6 : 12;
  const blur = level === 1 ? 6 : level === 2 ? 18 : 32;
  const dark = c.shadow === '#000000';
  const alpha = dark ? 0.28 : level === 1 ? 0.05 : level === 2 ? 0.07 : 0.12;
  const rgb = dark ? '0,0,0' : '31,41,55';
  return { boxShadow: `0px ${y}px ${blur}px rgba(${rgb},${alpha})` } as ViewStyle;
}

export type Tone = 'primary' | 'warning' | 'danger' | 'success' | 'neutral' | 'gold';

export function toneColors(c: Colors, tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'primary':
      return { fg: c.onPrimarySoft, bg: c.primarySoft };
    case 'warning':
      return { fg: c.warning, bg: c.warningSoft };
    case 'danger':
      return { fg: c.danger, bg: c.dangerSoft };
    case 'success':
      return { fg: c.success, bg: c.successSoft };
    case 'gold':
      return { fg: c.gold, bg: c.goldSoft };
    default:
      return { fg: c.textMuted, bg: c.inset };
  }
}
