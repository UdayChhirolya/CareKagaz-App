// What each person wants on their Home screen, kept on this phone: which
// sections show, and which Vault check suggestions they marked "not needed".
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type HomeSection = 'shortcuts' | 'check' | 'family' | 'comingUp' | 'pinned' | 'recent';
export const HOME_SECTIONS: HomeSection[] = ['shortcuts', 'check', 'family', 'comingUp', 'pinned', 'recent'];

type Prefs = { hidden: HomeSection[]; skipped: string[] };

const KEY = 'carekagaz.homePrefs.v1';
let prefs: Prefs = { hidden: [], skipped: [] };
const listeners = new Set<() => void>();

function set(next: Prefs) {
  prefs = next;
  listeners.forEach((l) => l());
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (!raw) return;
    const p = JSON.parse(raw) as Partial<Prefs>;
    prefs = { hidden: p.hidden ?? [], skipped: p.skipped ?? [] };
    listeners.forEach((l) => l());
  })
  .catch(() => {});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useHomePrefs() {
  const p = useSyncExternalStore(subscribe, () => prefs, () => prefs);
  return {
    shows: (s: HomeSection) => !p.hidden.includes(s),
    setShown: (s: HomeSection, on: boolean) =>
      set({ ...prefs, hidden: on ? prefs.hidden.filter((x) => x !== s) : [...new Set([...prefs.hidden, s])] }),
    skipped: p.skipped,
    skip: (key: string) => set({ ...prefs, skipped: [...new Set([...prefs.skipped, key])] }),
    unskipAll: () => set({ ...prefs, skipped: [] }),
  };
}
